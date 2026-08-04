import * as vscode from 'vscode';
import {ProjectCatalog} from './catalog';
import {DiagramSelection, ProjectModel, findModule, getTopModule, parseProject} from './model';
import {openSelectionSource} from './sourceNavigation';

interface PanelState {
  document:vscode.TextDocument;
  panel:vscode.WebviewPanel;
  project:ProjectModel;
  selection:DiagramSelection;
  ready:boolean;
}

export interface ActiveDiagramContext { uri:vscode.Uri; project:ProjectModel; selection:DiagramSelection }

export class DiagramEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly states=new Map<string,PanelState>();
  private readonly pendingFocus=new Map<string,DiagramSelection>();
  private lastActiveKey:string|undefined;
  private readonly activeEmitter=new vscode.EventEmitter<ActiveDiagramContext|undefined>();
  readonly onDidChangeActive=this.activeEmitter.event;

  constructor(private readonly context:vscode.ExtensionContext,private readonly catalog:ProjectCatalog,private readonly output:vscode.OutputChannel){ }

  dispose():void { this.activeEmitter.dispose(); }

  async resolveCustomTextEditor(document:vscode.TextDocument,panel:vscode.WebviewPanel):Promise<void> {
    let project:ProjectModel;
    try { project=parseProject(document.getText()); }
    catch(error) { panel.webview.html=this.errorHtml(error instanceof Error?error.message:String(error)); return; }

    panel.webview.options={enableScripts:true,localResourceRoots:[vscode.Uri.joinPath(this.context.extensionUri,'media')]};
    panel.webview.html=this.editorHtml(panel.webview);
    const selection=this.pendingFocus.get(document.uri.toString()) ?? {moduleId:getTopModule(project)?.id??project.top,kind:'module'};
    const state:PanelState={document,panel,project,selection,ready:false};
    this.states.set(document.uri.toString(),state);
    this.pendingFocus.delete(document.uri.toString());

    const documentSubscription=vscode.workspace.onDidChangeTextDocument(event=>{
      if(event.document.uri.toString()!==document.uri.toString()) return;
      try {
        state.project=parseProject(event.document.getText());
        void this.catalog.load(document.uri);
        this.sendState(state,false);
        if(panel.active) this.setActive(state);
      } catch(error) {
        this.post(state,{type:'documentError',message:error instanceof Error?error.message:String(error)});
      }
    });

    panel.onDidDispose(()=>{
      documentSubscription.dispose();
      this.states.delete(document.uri.toString());
      if(this.lastActiveKey===document.uri.toString()) { this.lastActiveKey=undefined;this.activeEmitter.fire(undefined);void vscode.commands.executeCommand('setContext','openhdl.diagramActive',false); }
    });
    panel.onDidChangeViewState(event=>{
      if(event.webviewPanel.active) this.setActive(state);
      else if(this.lastActiveKey===document.uri.toString()) {
        this.lastActiveKey=undefined;
        void vscode.commands.executeCommand('setContext','openhdl.diagramActive',false);
        this.activeEmitter.fire(undefined);
      }
    });
    panel.webview.onDidReceiveMessage(message=>this.handleMessage(state,message));
    if(panel.active) this.setActive(state);
  }

  private async handleMessage(state:PanelState,message:any):Promise<void> {
    try {
      switch(message?.type){
        case 'ready':
          state.ready=true;
          this.sendState(state,true);
          break;
        case 'applyProject':
          await this.applyProject(state,message.project);
          break;
        case 'selectionChanged':
          if(message.selection?.moduleId) {
            state.selection=message.selection as DiagramSelection;
            this.setActive(state);
          }
          break;
        case 'openSource':
          await openSelectionSource(state.document.uri,state.project,message.selection??state.selection,Boolean(message.preferDefinition));
          break;
        case 'save':
          await state.document.save();
          break;
        case 'showHierarchy':
          await vscode.commands.executeCommand('workbench.view.extension.openhdlExplorer');
          break;
        case 'openFull':
          await vscode.env.openExternal(vscode.Uri.parse(vscode.workspace.getConfiguration('openhdl').get<string>('serverUrl','http://127.0.0.1:4310')));
          break;
        case 'notify':
          if(message.level==='error') void vscode.window.showErrorMessage(String(message.message));
          else if(message.level==='warning') void vscode.window.showWarningMessage(String(message.message));
          else void vscode.window.showInformationMessage(String(message.message));
          break;
      }
    } catch(error) {
      const text=error instanceof Error?error.message:String(error);
      this.output.appendLine(`Diagram editor: ${text}`);
      this.post(state,{type:'operationError',message:text});
      void vscode.window.showErrorMessage(`OpenHDL diagram operation failed: ${text}`);
    }
  }

  private async applyProject(state:PanelState,raw:unknown):Promise<void> {
    const project=parseProject(JSON.stringify(raw));
    const text=`${JSON.stringify(project,null,2)}\n`;
    if(text===state.document.getText()) return;
    const edit=new vscode.WorkspaceEdit();
    edit.replace(state.document.uri,new vscode.Range(state.document.positionAt(0),state.document.positionAt(state.document.getText().length)),text);
    if(!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code rejected the OpenHDL document edit.');
  }

  private sendState(state:PanelState,initial:boolean):void {
    if(!state.ready) return;
    this.post(state,{type:'projectState',project:state.project,projectUri:state.document.uri.toString(),selection:state.selection,initial});
  }

  private post(state:PanelState,message:unknown):void { void state.panel.webview.postMessage(message); }

  private setActive(state:PanelState):void {
    this.lastActiveKey=state.document.uri.toString();
    const module=findModule(state.project,state.selection.moduleId) ?? getTopModule(state.project);
    if(module && module.id!==state.selection.moduleId) state.selection={moduleId:module.id,kind:'module'};
    void vscode.commands.executeCommand('setContext','openhdl.diagramActive',true);
    void vscode.commands.executeCommand('setContext','openhdl.hasActiveProject',true);
    this.activeEmitter.fire({uri:state.document.uri,project:state.project,selection:state.selection});
  }

  activeContext():ActiveDiagramContext|undefined {
    const state=this.lastActiveKey?this.states.get(this.lastActiveKey):undefined;
    return state?{uri:state.document.uri,project:state.project,selection:state.selection}:undefined;
  }

  async reveal(uri:vscode.Uri,selection:DiagramSelection,column:vscode.ViewColumn=vscode.ViewColumn.One):Promise<void> {
    this.pendingFocus.set(uri.toString(),selection);
    await vscode.commands.executeCommand('vscode.openWith',uri,'openhdl.diagram',column);
    const state=this.states.get(uri.toString());
    if(state) {
      state.selection=selection;
      this.setActive(state);
      this.post(state,{type:'focusSelection',selection});
    }
  }

  focusSelection(uri:vscode.Uri,selection:DiagramSelection):void {
    const state=this.states.get(uri.toString());
    if(state) {state.selection=selection;this.post(state,{type:'focusSelection',selection});this.setActive(state);}
    else this.pendingFocus.set(uri.toString(),selection);
  }

  async openCodeForActive(preferDefinition=false):Promise<void> {
    const active=this.activeContext();
    if(!active) {void vscode.window.showWarningMessage('Open an OpenHDL diagram first.');return;}
    await openSelectionSource(active.uri,active.project,active.selection,preferDefinition);
  }

  addComponentToActive(moduleId:string):void {
    const state=this.lastActiveKey?this.states.get(this.lastActiveKey):undefined;
    if(!state) {void vscode.window.showWarningMessage('Open an OpenHDL diagram before adding a component.');return;}
    this.post(state,{type:'addComponent',moduleId});
  }

  autoLayoutActive():void { const state=this.lastActiveKey?this.states.get(this.lastActiveKey):undefined;if(state)this.post(state,{type:'autoLayout'}); }
  fitActive():void { const state=this.lastActiveKey?this.states.get(this.lastActiveKey):undefined;if(state)this.post(state,{type:'fit'}); }

  private editorHtml(webview:vscode.Webview):string {
    const css=webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri,'media','diagram.css'));
    const js=webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri,'media','diagram.js'));
    const nonce=Math.random().toString(36).slice(2);
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}"><title>OpenHDL Diagram</title></head>
<body>
<div id="app" class="app">
  <header class="toolbar" role="toolbar" aria-label="OpenHDL diagram tools">
    <button id="upButton" class="icon-button" title="Parent hierarchy (Alt+Up)" aria-label="Parent hierarchy">Up</button>
    <select id="moduleSelect" aria-label="Current design unit"></select>
    <span id="breadcrumbs" class="breadcrumbs" aria-label="Hierarchy breadcrumb"></span>
    <span class="toolbar-separator"></span>
    <select id="componentSelect" aria-label="Component to instantiate"></select>
    <button id="addComponentButton" class="primary" title="Add selected component" disabled>Add component</button>
    <button id="addInputButton" title="Add top-level input port">+ Input</button>
    <button id="addOutputButton" title="Add top-level output port">+ Output</button>
    <button id="connectButton" title="Connect two ports (C)">Connect</button>
    <span class="toolbar-spacer"></span>
    <button id="autoLayoutButton" title="Auto-layout current module (A)">Auto layout</button>
    <button id="fitButton" title="Fit diagram (F)">Fit</button>
    <button id="hierarchyButton" title="Focus OpenHDL hierarchy (Ctrl+Alt+H)">Hierarchy</button>
    <button id="codeButton" title="Open HDL source (Ctrl+Alt+C)">Code</button>
    <button id="saveButton" class="primary" title="Save OpenHDL project (Ctrl+S)">Save</button>
  </header>
  <main class="workbench">
    <section id="canvasShell" class="canvas-shell" tabindex="0" aria-label="HDL component diagram">
      <div id="surface" class="surface">
        <svg id="wireLayer" class="wire-layer" width="3200" height="2000" aria-hidden="true"></svg>
        <div id="nodeLayer" class="node-layer"></div>
      </div>
      <div id="zoomReadout" class="zoom-readout">100%</div>
      <div id="connectionHint" class="connection-hint" hidden></div>
    </section>
    <aside id="inspector" class="inspector" aria-label="Selection properties">
      <div class="inspector-empty">Select a module, instance, port, or net.</div>
    </aside>
  </main>
  <footer class="statusbar"><span id="statusText">Loading project...</span><span id="selectionText"></span></footer>
</div>
<script nonce="${nonce}" src="${js}"></script>
</body></html>`;
  }

  private errorHtml(message:string):string { return `<!doctype html><meta charset="utf-8"><style>body{font:13px var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editor-background);padding:24px}pre{white-space:pre-wrap;color:var(--vscode-errorForeground)}</style><h2>OpenHDL could not open this project</h2><pre>${escapeHtml(message)}</pre>`; }
}

function escapeHtml(value:string):string { return value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]??char)); }
