import * as vscode from 'vscode';
import {ProjectCatalog} from './catalog';
import {DiagramEditorProvider} from './diagramEditor';
import {ComponentNode, ComponentProvider, HierarchyNode, HierarchyProvider} from './hierarchy';
import {DiagramSelection, basename, normalizePath, parseProject, withoutExtension} from './model';
import {openSelectionSource, readText} from './sourceNavigation';

const decoder=new TextDecoder();
const encoder=new TextEncoder();
const serverUrl=()=>vscode.workspace.getConfiguration('openhdl').get<string>('serverUrl','http://127.0.0.1:4310');
let importOutput:vscode.OutputChannel;
let generalOutput:vscode.OutputChannel;

export async function activate(context:vscode.ExtensionContext):Promise<void> {
  importOutput=vscode.window.createOutputChannel('OpenHDL Import');
  generalOutput=vscode.window.createOutputChannel('OpenHDL');
  const catalog=new ProjectCatalog(generalOutput);
  const diagramProvider=new DiagramEditorProvider(context,catalog,generalOutput);
  const hierarchyProvider=new HierarchyProvider(catalog);
  const componentProvider=new ComponentProvider();
  const hierarchyTree=vscode.window.createTreeView<HierarchyNode>('openhdlHierarchy',{treeDataProvider:hierarchyProvider,showCollapseAll:true,canSelectMany:false});
  const componentTree=vscode.window.createTreeView<ComponentNode>('openhdlComponents',{treeDataProvider:componentProvider,showCollapseAll:false,canSelectMany:false});
  const status=vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left,70);
  status.name='OpenHDL navigation';status.tooltip='Switch between HDL source and the OpenHDL diagram';

  context.subscriptions.push(importOutput,generalOutput,catalog,diagramProvider,hierarchyProvider,componentProvider,hierarchyTree,componentTree,status);
  context.subscriptions.push(vscode.window.registerCustomEditorProvider('openhdl.diagram',diagramProvider,{webviewOptions:{retainContextWhenHidden:true},supportsMultipleEditorsPerDocument:false}));

  diagramProvider.onDidChangeActive(active=>{
    componentProvider.setProject(active?.uri,active?.project);
    if(active){status.text='$(code) Open HDL';status.command='openhdl.openCode';status.show();}
    else updateStatusForEditor(status,vscode.window.activeTextEditor);
  });
  hierarchyTree.onDidChangeSelection(event=>{
    const node=event.selection[0];
    if(node) componentProvider.setProject(node.projectUri,node.project);
  });

  const watcher=vscode.workspace.createFileSystemWatcher('**/*.ohdl.json');
  watcher.onDidCreate(uri=>void catalog.load(uri).then(()=>hierarchyProvider.refresh()));
  watcher.onDidChange(uri=>void catalog.load(uri).then(()=>hierarchyProvider.refresh()));
  watcher.onDidDelete(uri=>catalog.remove(uri));
  context.subscriptions.push(watcher);

  register(context,'openhdl.openDesigner',()=>openFullDesigner());
  register(context,'openhdl.toolchainStatus',()=>showToolchainStatus());
  register(context,'openhdl.generate',()=>generateHdl(diagramProvider));
  register(context,'openhdl.importCurrent',(uri?:vscode.Uri)=>importCurrent(uri));
  register(context,'openhdl.importWorkspace',(resource?:vscode.Uri)=>importWorkspace(resource,false));
  register(context,'openhdl.reimportWorkspace',(resource?:vscode.Uri)=>importWorkspace(resource,true));
  register(context,'openhdl.refreshHierarchy',async()=>{await catalog.refresh();hierarchyProvider.refresh();});
  register(context,'openhdl.focusHierarchy',()=>vscode.commands.executeCommand('workbench.view.extension.openhdlExplorer'));
  register(context,'openhdl.openDiagramSelection',(uri:vscode.Uri,selection:DiagramSelection)=>diagramProvider.reveal(uri,selection));
  register(context,'openhdl.openDiagramFile',(uri?:vscode.Uri)=>openDiagramFile(diagramProvider,uri));
  register(context,'openhdl.showDiagramForActiveCode',()=>showDiagramForActiveCode(catalog,diagramProvider,hierarchyProvider,hierarchyTree));
  register(context,'openhdl.showDiagramForSymbol',(uri:vscode.Uri,unitName:string,line:number)=>showDiagramForSource(catalog,diagramProvider,hierarchyProvider,hierarchyTree,uri,unitName,line));
  register(context,'openhdl.openCode',(node?:HierarchyNode)=>openCode(diagramProvider,node,false));
  register(context,'openhdl.openDefinition',(node?:HierarchyNode)=>openCode(diagramProvider,node,true));
  register(context,'openhdl.addComponentToDiagram',(node?:HierarchyNode|{module?:{id:string}})=>{
    const moduleId=(node as HierarchyNode|undefined)?.moduleId ?? (node as any)?.module?.id;
    if(moduleId)diagramProvider.addComponentToActive(moduleId);
  });
  register(context,'openhdl.autoLayout',()=>diagramProvider.autoLayoutActive());
  register(context,'openhdl.fitDiagram',()=>diagramProvider.fitActive());

  context.subscriptions.push(vscode.languages.registerCodeLensProvider([{language:'verilog'},{language:'systemverilog'},{language:'vhdl'}],new HdlCodeLensProvider()));
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor=>{
    updateStatusForEditor(status,editor);
    void revealActiveSourceInHierarchy(catalog,hierarchyProvider,hierarchyTree,editor);
  }));
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(document=>{
    if(document.uri.path.endsWith('.ohdl.json')) void catalog.load(document.uri).then(()=>hierarchyProvider.refresh());
  }));

  await catalog.refresh();
  updateStatusForEditor(status,vscode.window.activeTextEditor);
  void revealActiveSourceInHierarchy(catalog,hierarchyProvider,hierarchyTree,vscode.window.activeTextEditor);
}

function register(context:vscode.ExtensionContext,command:string,callback:(...args:any[])=>any):void {
  context.subscriptions.push(vscode.commands.registerCommand(command,callback));
}

async function openFullDesigner():Promise<void> {
  const panel=vscode.window.createWebviewPanel('openhdl.fullDesigner','OpenHDL Designer',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true});
  panel.webview.html=iframeHtml(serverUrl());
}

async function showToolchainStatus():Promise<void> {
  try {
    const data=await get('/api/toolchains/oss-cad-suite');
    const tools=Array.isArray(data.tools)?data.tools:[];
    const available=tools.filter((tool:any)=>tool.available);
    const document=await vscode.workspace.openTextDocument({language:'json',content:JSON.stringify(data,null,2)});
    await vscode.window.showTextDocument(document,{preview:true});
    void vscode.window.showInformationMessage(`OSS CAD Suite: ${available.length}/${tools.length} reported tools are available.`);
  } catch(error) { void vscode.window.showErrorMessage(`OpenHDL toolchain check failed: ${errorText(error)}`); }
}

async function generateHdl(diagramProvider:DiagramEditorProvider):Promise<void> {
  try {
    const activeDiagram=diagramProvider.activeContext();
    const activeText=vscode.window.activeTextEditor?.document;
    let project:any|undefined=activeDiagram?.project;
    if(!project&&activeText?.uri.path.endsWith('.ohdl.json'))project=parseProject(activeText.getText());
    if(project) {
      const result=await request('/api/hdl/generate-project',{project});
      const folder=await vscode.window.showOpenDialog({canSelectFolders:true,canSelectFiles:false,canSelectMany:false,openLabel:'Export generated HDL'});if(!folder)return;
      for(const [name,source] of Object.entries(result.files as Record<string,string>))await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder[0],name),encoder.encode(source));
      void vscode.window.showInformationMessage(`Generated ${Object.keys(result.files).length} HDL files.`);
      return;
    }
    if(activeText&&isHdlDocument(activeText)) {
      const parsed=await request('/api/hdl/parse',{source:activeText.getText(),file:activeText.uri.fsPath});
      const document=await vscode.workspace.openTextDocument({language:'json',content:JSON.stringify(parsed,null,2)});await vscode.window.showTextDocument(document,{viewColumn:vscode.ViewColumn.Beside,preview:true});
      return;
    }
    void vscode.window.showWarningMessage('Open an HDL source or OpenHDL project first.');
  } catch(error) {void vscode.window.showErrorMessage(`HDL generation failed: ${errorText(error)}`);}
}

async function importCurrent(uri?:vscode.Uri):Promise<void> {
  try {
    const sourceUri=uri??vscode.window.activeTextEditor?.document.uri;if(!sourceUri)return void vscode.window.showWarningMessage('Open an HDL source file first.');
    const document=await vscode.workspace.openTextDocument(sourceUri);
    const fileName=basename(sourceUri.path);
    const result=await request('/api/hdl/import-project',{files:[{path:fileName,content:document.getText()}],options:{projectName:withoutExtension(fileName),embedSources:true}});
    const target=sourceUri.with({path:sourceUri.path.replace(/\.(sv|svh|v|vh|vhd|vhdl)$/i,'.ohdl.json')});
    await vscode.workspace.fs.writeFile(target,encoder.encode(`${JSON.stringify(result.project,null,2)}\n`));
    await vscode.commands.executeCommand('vscode.openWith',target,'openhdl.diagram',vscode.ViewColumn.One);showImportReport(result);
  } catch(error) {void vscode.window.showErrorMessage(`OpenHDL import failed: ${errorText(error)}`);}
}

async function importWorkspace(resource:vscode.Uri|undefined,reimport:boolean):Promise<void> {
  try {
    const folder=resolveWorkspaceFolder(resource);if(!folder)return void vscode.window.showWarningMessage('Open a workspace folder before importing an HDL project.');
    const config=vscode.workspace.getConfiguration('openhdl.import',folder.uri);
    const exclude=config.get<string>('exclude','**/{.git,node_modules,dist,build,.cache,.venv}/**');
    const maxFiles=config.get<number>('maxFiles',5000);
    const embedSources=config.get<boolean>('embedSources',true);
    let top=config.get<string>('topModule','');
    const uris=await vscode.workspace.findFiles(new vscode.RelativePattern(folder,'**/*.{v,vh,sv,svh,vhd,vhdl}'),exclude,maxFiles+1);
    if(uris.length>maxFiles)throw new Error(`More than ${maxFiles} HDL files matched. Increase openhdl.import.maxFiles intentionally or narrow the workspace.`);
    if(!uris.length)throw new Error('No VHDL, Verilog, or SystemVerilog files were found.');
    await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:`OpenHDL: analyzing ${uris.length} HDL files`,cancellable:false},async progress=>{
      let bytes=0;const files:Array<{path:string;content:string}>=[];
      for(let index=0;index<uris.length;index++){
        const fileUri=uris[index];const content=decoder.decode(await vscode.workspace.fs.readFile(fileUri));bytes+=encoder.encode(content).byteLength;
        if(bytes>100*1024*1024)throw new Error('Workspace HDL sources exceed the 100 MiB import limit.');
        files.push({path:relativePath(folder.uri,fileUri),content});progress.report({increment:100/uris.length,message:basename(fileUri.path)});
      }
      let currentProject:any=undefined;let currentProjectUri:vscode.Uri|undefined;
      if(reimport){
        const active=vscode.window.activeTextEditor?.document;
        if(active?.uri.path.endsWith('.ohdl.json')){currentProject=parseProject(active.getText());currentProjectUri=active.uri;}
        else {const candidates=await vscode.workspace.findFiles(new vscode.RelativePattern(folder,'*.ohdl.json'),undefined,2);if(candidates.length===1){currentProjectUri=candidates[0];currentProject=parseProject(await readText(candidates[0]));}}
      }
      let result=await request('/api/hdl/import-project',{files,options:{projectName:folder.name,top:top||undefined,embedSources,roots:[folder.uri.fsPath]},currentProject});
      if(!top&&result.topCandidates?.length>1){
        const choices=result.topCandidates.map((name:string)=>({label:name,description:'uninstantiated top candidate'}));
        const picked=await vscode.window.showQuickPick<{label:string;description:string}>(choices,{title:'Select the OpenHDL top module/entity'});
        if(picked){top=picked.label;result=await request('/api/hdl/import-project',{files,options:{projectName:folder.name,top,embedSources,roots:[folder.uri.fsPath]},currentProject});}
      }
      const defaultUri=currentProjectUri??vscode.Uri.joinPath(folder.uri,`${sanitizeFileName(result.project.name)}.ohdl.json`);
      const target=await vscode.window.showSaveDialog({defaultUri,filters:{'OpenHDL Project':['ohdl.json']},saveLabel:reimport?'Save re-imported project':'Save imported project'});if(!target)return;
      await vscode.workspace.fs.writeFile(target,encoder.encode(`${JSON.stringify(result.project,null,2)}\n`));showImportReport(result);await vscode.commands.executeCommand('vscode.openWith',target,'openhdl.diagram',vscode.ViewColumn.One);
    });
  } catch(error){void vscode.window.showErrorMessage(`OpenHDL import failed: ${errorText(error)}`);}
}

async function openDiagramFile(provider:DiagramEditorProvider,uri?:vscode.Uri):Promise<void> {
  const target=uri??vscode.window.activeTextEditor?.document.uri;
  if(!target?.path.endsWith('.ohdl.json'))return void vscode.window.showWarningMessage('Select an .ohdl.json project first.');
  const project=parseProject(await readText(target));const module=project.modules.find(item=>item.id===project.top||item.name===project.top)??project.modules[0];
  if(module)await provider.reveal(target,{moduleId:module.id,kind:'module'});
}

async function openCode(provider:DiagramEditorProvider,node:HierarchyNode|undefined,preferDefinition:boolean):Promise<void> {
  if(node?.selection)return openSelectionSource(node.projectUri,node.project,node.selection,preferDefinition);
  await provider.openCodeForActive(preferDefinition);
}

async function showDiagramForActiveCode(catalog:ProjectCatalog,provider:DiagramEditorProvider,hierarchy:HierarchyProvider,tree:vscode.TreeView<HierarchyNode>):Promise<void> {
  const editor=vscode.window.activeTextEditor;if(!editor||!isHdlDocument(editor.document))return void vscode.window.showWarningMessage('Open a VHDL, Verilog, or SystemVerilog source file first.');
  const line=editor.selection.active.line;const unit=unitAtPosition(editor.document,line);
  await showDiagramForSource(catalog,provider,hierarchy,tree,editor.document.uri,unit,line);
}

async function showDiagramForSource(catalog:ProjectCatalog,provider:DiagramEditorProvider,hierarchy:HierarchyProvider,tree:vscode.TreeView<HierarchyNode>,uri:vscode.Uri,unitName?:string,line?:number):Promise<void> {
  await catalog.refresh();
  const matches=catalog.findSourceMatches(uri,unitName,line);
  if(!matches.length){
    const action=await vscode.window.showInformationMessage('This HDL source is not linked to an OpenHDL project.','Import current file','Import workspace');
    if(action==='Import current file')await vscode.commands.executeCommand('openhdl.importCurrent',uri);
    if(action==='Import workspace')await vscode.commands.executeCommand('openhdl.importWorkspace',uri);
    return;
  }
  let match=matches[0];
  if(matches.length>1&&matches[0].score===matches[1].score){
    const picked=await vscode.window.showQuickPick(matches.map(item=>({label:item.module.name,description:item.entry.project.name,detail:item.entry.uri.fsPath,item})),{title:'Select the OpenHDL diagram'});if(!picked)return;match=picked.item;
  }
  await provider.reveal(match.entry.uri,match.selection);
  const node=hierarchy.findModule(match.entry.uri,match.module.id);if(node)void tree.reveal(node,{select:true,focus:false,expand:true});
}

async function revealActiveSourceInHierarchy(catalog:ProjectCatalog,hierarchy:HierarchyProvider,tree:vscode.TreeView<HierarchyNode>,editor:vscode.TextEditor|undefined):Promise<void> {
  if(!editor||!isHdlDocument(editor.document)||!vscode.workspace.getConfiguration('openhdl.navigation').get<boolean>('followActiveEditor',true))return;
  const matches=catalog.findSourceMatches(editor.document.uri,unitAtPosition(editor.document,editor.selection.active.line),editor.selection.active.line);
  const match=matches[0];if(!match)return;
  const node=hierarchy.findModule(match.entry.uri,match.module.id);if(node)try{await tree.reveal(node,{select:true,focus:false,expand:true});}catch{ /* view may not be visible yet */ }
}

function updateStatusForEditor(status:vscode.StatusBarItem,editor:vscode.TextEditor|undefined):void {
  if(editor&&isHdlDocument(editor.document)){status.text='$(type-hierarchy-sub) OpenHDL Diagram';status.command='openhdl.showDiagramForActiveCode';status.show();void vscode.commands.executeCommand('setContext','openhdl.hdlEditorActive',true);return;}
  if(editor?.document.uri.path.endsWith('.ohdl.json')){status.text='$(circuit-board) OpenHDL Diagram';status.command='openhdl.openDiagramFile';status.show();void vscode.commands.executeCommand('setContext','openhdl.hdlEditorActive',false);return;}
  status.hide();void vscode.commands.executeCommand('setContext','openhdl.hdlEditorActive',false);
}

class HdlCodeLensProvider implements vscode.CodeLensProvider {
  provideCodeLenses(document:vscode.TextDocument):vscode.CodeLens[] {
    const text=document.getText();const values:Array<{name:string;index:number}>=[];
    const patterns=document.languageId==='vhdl'?[/\bentity\s+([A-Za-z_]\w*)\s+is\b/gi]:[/\b(?:module|interface)\s+(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\b/g];
    for(const pattern of patterns){let match:RegExpExecArray|null;while((match=pattern.exec(text)))values.push({name:match[1],index:match.index});}
    return values.map(value=>{const position=document.positionAt(value.index);return new vscode.CodeLens(new vscode.Range(position,position),{title:`$(circuit-board) Open ${value.name} diagram`,command:'openhdl.showDiagramForSymbol',arguments:[document.uri,value.name,position.line]});});
  }
}

function unitAtPosition(document:vscode.TextDocument,line:number):string|undefined {
  const text=document.getText();const offset=document.offsetAt(new vscode.Position(line,0));const values:Array<{name:string;index:number}>=[];
  const pattern=document.languageId==='vhdl'?/\bentity\s+([A-Za-z_]\w*)\s+is\b/gi:/\b(?:module|interface)\s+(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\b/g;
  let match:RegExpExecArray|null;while((match=pattern.exec(text)))if(match.index<=offset)values.push({name:match[1],index:match.index});
  return values.at(-1)?.name;
}

function isHdlDocument(document:vscode.TextDocument):boolean {return ['vhdl','verilog','systemverilog'].includes(document.languageId)||/\.(v|vh|sv|svh|vhd|vhdl)$/i.test(document.uri.path);}
function resolveWorkspaceFolder(resource?:vscode.Uri):vscode.WorkspaceFolder|undefined {if(resource){const exact=vscode.workspace.getWorkspaceFolder(resource);if(exact)return exact;}const active=vscode.window.activeTextEditor?.document.uri;return(active&&vscode.workspace.getWorkspaceFolder(active))??vscode.workspace.workspaceFolders?.[0];}
function relativePath(root:vscode.Uri,file:vscode.Uri):string {const rootPath=normalizePath(root.path).replace(/\/$/,'');const filePath=normalizePath(file.path);return filePath.startsWith(`${rootPath}/`)?file.path.slice(root.path.replace(/\/$/,'').length+1).replaceAll('\\','/'):vscode.workspace.asRelativePath(file,false).replaceAll('\\','/');}
function sanitizeFileName(value:string):string{return value.replace(/[^A-Za-z0-9_.-]+/g,'-').replace(/^-+|-+$/g,'')||'imported-project';}
function showImportReport(result:any):void {const statistics=result.statistics??{};importOutput.clear();importOutput.appendLine('OpenHDL import complete');importOutput.appendLine(`Files: ${statistics.files??0} (VHDL ${statistics.vhdlFiles??0}, Verilog ${statistics.verilogFiles??0}, SystemVerilog ${statistics.systemVerilogFiles??0})`);importOutput.appendLine(`Units: ${statistics.modules??0}, instances: ${statistics.instances??0}, nets: ${statistics.nets??0}, packages: ${statistics.packages??0}, black boxes: ${statistics.blackboxes??0}`);importOutput.appendLine(`Top candidates: ${(result.topCandidates??[]).join(', ')||'none'}`);for(const diagnostic of result.diagnostics??[])importOutput.appendLine(`${String(diagnostic.severity).toUpperCase()} ${diagnostic.code}${diagnostic.file?` ${diagnostic.file}:${diagnostic.line??''}`:''} - ${diagnostic.message}`);importOutput.show(true);void vscode.window.showInformationMessage(`OpenHDL imported ${statistics.files??0} files into ${statistics.modules??0} editable design units.`);}
function iframeHtml(url:string):string{return `<!doctype html><meta charset="utf-8"><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;overflow:hidden}</style><iframe title="OpenHDL Designer" src="${escapeHtml(url)}"></iframe>`;}
function escapeHtml(value:string):string{return value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]??char));}
function errorText(error:unknown):string{return error instanceof Error?error.message:String(error);}
async function request(pathname:string,body:unknown):Promise<any>{const response=await fetch(new URL(pathname,serverUrl()),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const text=await response.text();if(!response.ok)throw new Error(text||`${response.status} ${response.statusText}`);return text?JSON.parse(text):{};}
async function get(pathname:string):Promise<any>{const response=await fetch(new URL(pathname,serverUrl()));const text=await response.text();if(!response.ok)throw new Error(text||`${response.status} ${response.statusText}`);return text?JSON.parse(text):{};}
export function deactivate():void { }
