declare module 'vscode' { export = vscode; }
declare namespace vscode {
  type ProviderResult<T> = T | undefined | null | Thenable<T | undefined | null>;
  interface Disposable { dispose(): any }
  class EventEmitter<T> { event: Event<T>; fire(data?:T):void; dispose():void }
  type Event<T> = (listener:(e:T)=>any)=>Disposable;
  class Uri { scheme:string; path:string; fsPath:string; static file(path:string):Uri; static parse(path:string):Uri; static joinPath(base:Uri,...paths:string[]):Uri; with(change:any):Uri; toString():string }
  class Position { constructor(line:number,character:number); line:number; character:number }
  class Range { constructor(start:Position,end:Position); constructor(startLine:number,startCharacter:number,endLine:number,endCharacter:number) }
  class Selection extends Range { constructor(anchor:Position,active:Position); active:Position }
  enum ViewColumn { Active=-1, Beside=-2, One=1, Two=2 }
  enum TextEditorRevealType { InCenterIfOutsideViewport=0 }
  enum ProgressLocation { Notification=15 }
  enum StatusBarAlignment { Left=1, Right=2 }
  enum TreeItemCollapsibleState { None=0, Collapsed=1, Expanded=2 }
  class ThemeIcon { constructor(id:string) }
  class TreeItem { constructor(label:string,collapsibleState?:TreeItemCollapsibleState); id?:string;description?:string;tooltip?:any;contextValue?:string;iconPath?:any;command?:Command }
  interface Command { command:string;title:string;arguments?:any[] }
  interface TreeDataProvider<T> { onDidChangeTreeData?:Event<T|undefined|null|void>;getTreeItem(element:T):TreeItem|Thenable<TreeItem>;getChildren(element?:T):ProviderResult<T[]>;getParent?(element:T):ProviderResult<T> }
  interface TreeView<T> extends Disposable { onDidChangeSelection:Event<{selection:readonly T[]}>; reveal(element:T,options?:any):Thenable<void> }
  interface OutputChannel extends Disposable { appendLine(value:string):void;clear():void;show(preserveFocus?:boolean):void }
  interface StatusBarItem extends Disposable { name:string;text:string;tooltip:any;command:string|Command|undefined;show():void;hide():void }
  interface ExtensionContext { subscriptions:Disposable[];extensionUri:Uri }
  interface Webview { options:any;html:string;cspSource:string;asWebviewUri(uri:Uri):Uri;postMessage(message:any):Thenable<boolean>;onDidReceiveMessage:Event<any> }
  interface WebviewPanel extends Disposable { webview:Webview;active:boolean;onDidDispose:Event<void>;onDidChangeViewState:Event<{webviewPanel:WebviewPanel}> }
  interface CustomTextEditorProvider { resolveCustomTextEditor(document:TextDocument,panel:WebviewPanel,token?:any):void|Thenable<void> }
  interface TextDocument { uri:Uri;languageId:string;lineCount:number;getText():string;positionAt(offset:number):Position;offsetAt(position:Position):number;save():Thenable<boolean> }
  interface TextEditor { document:TextDocument;selection:Selection }
  interface WorkspaceFolder { uri:Uri;name:string;index:number }
  class RelativePattern { constructor(base:WorkspaceFolder|string,pattern:string) }
  class WorkspaceEdit { replace(uri:Uri,range:Range,newText:string):void }
  interface CodeLensProvider { provideCodeLenses(document:TextDocument,token?:any):ProviderResult<CodeLens[]> }
  class CodeLens { constructor(range:Range,command?:Command) }
  namespace window {
    let activeTextEditor:TextEditor|undefined;
    function createOutputChannel(name:string):OutputChannel;
    function createTreeView<T>(viewId:string,options:any):TreeView<T>;
    function registerCustomEditorProvider(viewType:string,provider:CustomTextEditorProvider,options?:any):Disposable;
    function createStatusBarItem(alignment?:StatusBarAlignment,priority?:number):StatusBarItem;
    function createWebviewPanel(viewType:string,title:string,showOptions:any,options?:any):WebviewPanel;
    function showInformationMessage<T extends string>(message:string,...items:T[]):Thenable<T|undefined>;
    function showWarningMessage<T extends string>(message:string,...items:T[]):Thenable<T|undefined>;
    function showErrorMessage<T extends string>(message:string,...items:T[]):Thenable<T|undefined>;
    function showTextDocument(document:TextDocument,options?:any):Thenable<TextEditor>;
    function showOpenDialog(options?:any):Thenable<Uri[]|undefined>;
    function showSaveDialog(options?:any):Thenable<Uri|undefined>;
    function showQuickPick<T extends {label:string}>(items:readonly T[]|Thenable<readonly T[]>,options?:any):Thenable<T|undefined>;
    function withProgress<R>(options:any,task:(progress:{report(value:any):void},token:any)=>Thenable<R>):Thenable<R>;
    function onDidChangeActiveTextEditor(listener:(editor:TextEditor|undefined)=>any):Disposable;
  }
  namespace workspace {
    let workspaceFolders:readonly WorkspaceFolder[]|undefined;
    function getConfiguration(section?:string,scope?:Uri):{get<T>(section:string,defaultValue?:T):T};
    function createFileSystemWatcher(globPattern:string):{onDidCreate(listener:(uri:Uri)=>any):Disposable;onDidChange(listener:(uri:Uri)=>any):Disposable;onDidDelete(listener:(uri:Uri)=>any):Disposable;dispose():void};
    function findFiles(include:any,exclude?:any,maxResults?:number):Thenable<Uri[]>;
    function openTextDocument(uri:Uri|{language?:string;content?:string}):Thenable<TextDocument>;
    function getWorkspaceFolder(uri:Uri):WorkspaceFolder|undefined;
    function asRelativePath(pathOrUri:string|Uri,includeWorkspaceFolder?:boolean):string;
    function applyEdit(edit:WorkspaceEdit):Thenable<boolean>;
    function onDidChangeTextDocument(listener:(event:{document:TextDocument})=>any):Disposable;
    function onDidSaveTextDocument(listener:(document:TextDocument)=>any):Disposable;
    const fs: { readFile(uri:Uri):Thenable<Uint8Array>; writeFile(uri:Uri,content:Uint8Array):Thenable<void>; stat(uri:Uri):Thenable<any>; delete(uri:Uri,options?:any):Thenable<void> };
  }
  namespace commands { function registerCommand(command:string,callback:(...args:any[])=>any):Disposable;function executeCommand<T=unknown>(command:string,...rest:any[]):Thenable<T|undefined> }
  namespace languages { function registerCodeLensProvider(selector:any,provider:CodeLensProvider):Disposable }
  namespace env { function openExternal(uri:Uri):Thenable<boolean> }
}
