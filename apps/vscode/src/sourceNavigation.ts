import * as vscode from 'vscode';
import {DiagramSelection, ProjectModel, SourceAnchor, normalizePath, sourceAnchorForSelection} from './model';

const decoder=new TextDecoder();

interface ResolvedSource { uri:vscode.Uri; anchor:SourceAnchor; embeddedContent?:string }

async function exists(uri:vscode.Uri):Promise<boolean> {
  try { await vscode.workspace.fs.stat(uri); return true; } catch { return false; }
}

function candidates(projectUri:vscode.Uri,project:ProjectModel,file:string):vscode.Uri[] {
  if(/^[A-Za-z]:[\\/]/.test(file) || file.startsWith('/')) return [vscode.Uri.file(file)];
  const values:vscode.Uri[]=[vscode.Uri.joinPath(projectUri,'..',file)];
  for(const root of project.importInfo?.roots??[]) {
    if(/^[A-Za-z]:[\\/]/.test(root) || root.startsWith('/')) values.push(vscode.Uri.joinPath(vscode.Uri.file(root),file));
  }
  for(const folder of vscode.workspace.workspaceFolders??[]) values.push(vscode.Uri.joinPath(folder.uri,file));
  const unique=new Map(values.map(uri=>[normalizePath(uri.fsPath||uri.path),uri]));
  return [...unique.values()];
}

export async function resolveSource(projectUri:vscode.Uri,project:ProjectModel,anchor:SourceAnchor):Promise<ResolvedSource|undefined> {
  for(const uri of candidates(projectUri,project,anchor.file)) if(await exists(uri)) return {uri,anchor};
  const snapshot=project.importInfo?.files?.find(file=>normalizePath(file.path)===normalizePath(anchor.file) || normalizePath(file.path).endsWith(`/${normalizePath(anchor.file)}`));
  if(snapshot?.content!==undefined) {
    const document=await vscode.workspace.openTextDocument({language:snapshot.language,content:snapshot.content});
    return {uri:document.uri,anchor,embeddedContent:snapshot.content};
  }
  return undefined;
}

export async function openSelectionSource(projectUri:vscode.Uri,project:ProjectModel,selection:DiagramSelection,preferDefinition=false,column=vscode.ViewColumn.Beside):Promise<void> {
  const anchor=sourceAnchorForSelection(project,selection,preferDefinition);
  if(!anchor) {
    void vscode.window.showWarningMessage('No source anchor is available for this diagram object.');
    return;
  }
  const resolved=await resolveSource(projectUri,project,anchor);
  if(!resolved) {
    void vscode.window.showWarningMessage(`OpenHDL could not locate ${anchor.file}. Re-import with embedded sources or configure the original workspace.`);
    return;
  }
  const document=resolved.uri.scheme==='untitled' ? await vscode.workspace.openTextDocument(resolved.uri) : await vscode.workspace.openTextDocument(resolved.uri);
  const editor=await vscode.window.showTextDocument(document,{viewColumn:column,preview:true,preserveFocus:false});
  const line=Math.max(0,(anchor.line??1)-1);
  const character=Math.max(0,(anchor.column??1)-1);
  const position=new vscode.Position(Math.min(line,Math.max(0,document.lineCount-1)),character);
  editor.selection=new vscode.Selection(position,position);
  editor.revealRange(new vscode.Range(position,position),vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

export async function readText(uri:vscode.Uri):Promise<string> { return decoder.decode(await vscode.workspace.fs.readFile(uri)); }
