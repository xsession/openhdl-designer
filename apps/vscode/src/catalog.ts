import * as vscode from 'vscode';
import {DiagramSelection, ModuleModel, ProjectModel, normalizePath, parseProject, sourceMatches} from './model';

const decoder=new TextDecoder();

export interface ProjectEntry { uri:vscode.Uri; project:ProjectModel; error?:string }
export interface SourceMatch { entry:ProjectEntry; module:ModuleModel; selection:DiagramSelection; score:number }

export class ProjectCatalog implements vscode.Disposable {
  private readonly entries=new Map<string,ProjectEntry>();
  private readonly changedEmitter=new vscode.EventEmitter<void>();
  readonly onDidChange=this.changedEmitter.event;
  private refreshPromise:Promise<void>|undefined;

  constructor(private readonly output:vscode.OutputChannel){ }

  dispose():void { this.changedEmitter.dispose(); }

  async refresh():Promise<void> {
    if(this.refreshPromise) return this.refreshPromise;
    this.refreshPromise=this.doRefresh().finally(()=>{this.refreshPromise=undefined;});
    return this.refreshPromise;
  }

  private async doRefresh():Promise<void> {
    const uris=await vscode.workspace.findFiles('**/*.ohdl.json','**/{.git,node_modules,dist,build,.cache,.venv}/**',2000);
    const found=new Set(uris.map((uri:vscode.Uri)=>uri.toString()));
    for(const key of [...this.entries.keys()]) if(!found.has(key)) this.entries.delete(key);
    await Promise.all(uris.map((uri:vscode.Uri)=>this.load(uri,false).catch(error=>this.output.appendLine(`Catalog: ${uri.fsPath}: ${String(error)}`))));
    this.changedEmitter.fire();
  }

  async load(uri:vscode.Uri,notify=true):Promise<ProjectEntry> {
    const key=uri.toString();
    try {
      const project=parseProject(decoder.decode(await vscode.workspace.fs.readFile(uri)));
      const entry={uri,project};
      this.entries.set(key,entry);
      if(notify)this.changedEmitter.fire();
      return entry;
    } catch(error) {
      const entry={uri,project:{schemaVersion:2,name:uri.path.split('/').pop()??'Invalid project',top:'',modules:[]},error:error instanceof Error?error.message:String(error)};
      this.entries.set(key,entry);
      if(notify)this.changedEmitter.fire();
      return entry;
    }
  }

  remove(uri:vscode.Uri):void { this.entries.delete(uri.toString()); this.changedEmitter.fire(); }
  values():ProjectEntry[] { return [...this.entries.values()].sort((a,b)=>a.project.name.localeCompare(b.project.name)); }
  get(uri:vscode.Uri):ProjectEntry|undefined { return this.entries.get(uri.toString()); }

  async ensure(uri:vscode.Uri):Promise<ProjectEntry> { return this.get(uri) ?? this.load(uri); }

  findSourceMatches(sourceUri:vscode.Uri,unitName?:string,line?:number):SourceMatch[] {
    const sourcePath=normalizePath(sourceUri.fsPath || sourceUri.path);
    const matches:SourceMatch[]=[];
    for(const entry of this.entries.values()) {
      for(const module of entry.project.modules) {
        if(!sourceMatches(module,sourcePath)) continue;
        let score=10;
        if(unitName && module.name.toLowerCase()===unitName.toLowerCase()) score+=100;
        const anchor=module.source?.declaration ?? module.anchor;
        if(line!==undefined && anchor?.line!==undefined) score+=Math.max(0,30-Math.abs(anchor.line-1-line));
        matches.push({entry,module,selection:{moduleId:module.id,kind:'module'},score});
      }
    }
    return matches.sort((a,b)=>b.score-a.score || a.module.name.localeCompare(b.module.name));
  }
}
