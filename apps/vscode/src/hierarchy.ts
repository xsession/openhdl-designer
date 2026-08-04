import * as vscode from 'vscode';
import {ProjectCatalog, ProjectEntry} from './catalog';
import {DiagramSelection, ModuleModel, ProjectModel, findModule, getTopModule} from './model';

export type HierarchyNodeKind='project'|'group'|'module'|'instance'|'port'|'net'|'fsm'|'truthTable'|'component';

export interface HierarchyNode {
  id:string;
  kind:HierarchyNodeKind;
  label:string;
  description?:string;
  tooltip?:string;
  projectUri:vscode.Uri;
  project:ProjectModel;
  moduleId?:string;
  objectId?:string;
  selection?:DiagramSelection;
  children:HierarchyNode[];
  parent?:HierarchyNode;
  contextValue:string;
}

function attach(parent:HierarchyNode,children:HierarchyNode[]):HierarchyNode[] {
  for(const child of children) child.parent=parent;
  parent.children=children;
  return children;
}

function group(parent:HierarchyNode,id:string,label:string,children:HierarchyNode[],contextValue:string):HierarchyNode|undefined {
  if(!children.length) return undefined;
  const item:HierarchyNode={id:`${parent.id}:${id}`,kind:'group',label,projectUri:parent.projectUri,project:parent.project,moduleId:parent.moduleId,children:[],parent,contextValue};
  attach(item,children);
  return item;
}

function moduleNode(entry:ProjectEntry,module:ModuleModel):HierarchyNode {
  const top=getTopModule(entry.project);
  const node:HierarchyNode={
    id:`${entry.uri.toString()}:module:${module.id}`,
    kind:'module',
    label:module.name,
    description:`${module.library??'work'} | ${module.language}${module.id===top?.id?' | top':''}`,
    tooltip:`${module.kind} | ${module.ports.length} ports | ${module.instances.length} instances | ${module.nets.length} nets`,
    projectUri:entry.uri,
    project:entry.project,
    moduleId:module.id,
    selection:{moduleId:module.id,kind:'module'},
    children:[],
    contextValue:module.id===top?.id?'openhdl.module.top':'openhdl.module'
  };
  const instances=module.instances.map(instance=>({
    id:`${node.id}:instance:${instance.id}`,
    kind:'instance' as const,
    label:instance.name,
    description:instance.module,
    tooltip:`${instance.module}${instance.library?` | ${instance.library}`:''}`,
    projectUri:entry.uri,
    project:entry.project,
    moduleId:module.id,
    objectId:instance.id,
    selection:{moduleId:module.id,objectId:instance.id,kind:'instance' as const},
    children:[],
    contextValue:'openhdl.instance'
  }));
  const ports=module.ports.map(port=>({
    id:`${node.id}:port:${port.id}`,
    kind:'port' as const,
    label:port.name,
    description:`${port.direction} ${port.type}${port.width?` [${port.width}]`:''}`,
    tooltip:port.description,
    projectUri:entry.uri,
    project:entry.project,
    moduleId:module.id,
    objectId:port.id,
    selection:{moduleId:module.id,objectId:port.id,kind:'port' as const},
    children:[],
    contextValue:'openhdl.port'
  }));
  const nets=module.nets.map(net=>({
    id:`${node.id}:net:${net.id}`,
    kind:'net' as const,
    label:net.name,
    description:net.width?`${net.type??'logic'} [${net.width}]`:net.type,
    tooltip:`1 source | ${net.to.length} target${net.to.length===1?'':'s'}`,
    projectUri:entry.uri,
    project:entry.project,
    moduleId:module.id,
    objectId:net.id,
    selection:{moduleId:module.id,objectId:net.id,kind:'net' as const},
    children:[],
    contextValue:'openhdl.net'
  }));
  const fsms=(module.fsms??[]).map(fsm=>({
    id:`${node.id}:fsm:${fsm.id}`,kind:'fsm' as const,label:fsm.name,projectUri:entry.uri,project:entry.project,moduleId:module.id,objectId:fsm.id,selection:{moduleId:module.id,objectId:fsm.id,kind:'fsm' as const},children:[],contextValue:'openhdl.fsm'
  }));
  const tables=(module.truthTables??[]).map(table=>({
    id:`${node.id}:truth:${table.id}`,kind:'truthTable' as const,label:table.name,projectUri:entry.uri,project:entry.project,moduleId:module.id,objectId:table.id,selection:{moduleId:module.id,objectId:table.id,kind:'truthTable' as const},children:[],contextValue:'openhdl.truthTable'
  }));
  const groups=[group(node,'instances','Instances',instances,'openhdl.group.instances'),group(node,'ports','Ports',ports,'openhdl.group.ports'),group(node,'nets','Nets',nets,'openhdl.group.nets'),group(node,'fsms','State machines',fsms,'openhdl.group.fsms'),group(node,'tables','Truth tables',tables,'openhdl.group.truthTables')].filter((value):value is HierarchyNode=>Boolean(value));
  attach(node,groups);
  return node;
}

function projectNode(entry:ProjectEntry):HierarchyNode {
  const node:HierarchyNode={
    id:`${entry.uri.toString()}:project`,kind:'project',label:entry.project.name,description:entry.error?'invalid':`${entry.project.modules.length} units`,tooltip:entry.error??entry.uri.fsPath,projectUri:entry.uri,project:entry.project,children:[],contextValue:entry.error?'openhdl.project.invalid':'openhdl.project'
  };
  attach(node,entry.project.modules.map(module=>moduleNode(entry,module)).sort((a,b)=>{
    const top=getTopModule(entry.project)?.id;
    if(a.moduleId===top) return -1;
    if(b.moduleId===top) return 1;
    return a.label.localeCompare(b.label);
  }));
  return node;
}

export class HierarchyProvider implements vscode.TreeDataProvider<HierarchyNode>, vscode.Disposable {
  private readonly changedEmitter=new vscode.EventEmitter<HierarchyNode|undefined|void>();
  readonly onDidChangeTreeData=this.changedEmitter.event;
  private roots:HierarchyNode[]=[];
  private index=new Map<string,HierarchyNode>();

  constructor(private readonly catalog:ProjectCatalog){
    this.catalog.onDidChange(()=>this.rebuild());
    this.rebuild();
  }

  dispose():void { this.changedEmitter.dispose(); }
  refresh():void { this.rebuild(); }

  private rebuild():void {
    this.roots=this.catalog.values().map(projectNode);
    this.index.clear();
    const visit=(node:HierarchyNode)=>{this.index.set(node.id,node);for(const child of node.children)visit(child);};
    for(const root of this.roots) visit(root);
    this.changedEmitter.fire();
  }

  getTreeItem(node:HierarchyNode):vscode.TreeItem {
    const item=new vscode.TreeItem(node.label,node.children.length?vscode.TreeItemCollapsibleState.Collapsed:vscode.TreeItemCollapsibleState.None);
    item.id=node.id;
    item.description=node.description;
    item.tooltip=node.tooltip;
    item.contextValue=node.contextValue;
    item.iconPath=new vscode.ThemeIcon(iconFor(node));
    if(node.kind==='project' && !node.project.modules.length) item.command={command:'openhdl.importWorkspace',title:'Import HDL workspace',arguments:[node.projectUri]};
    else if(node.selection) item.command={command:'openhdl.openDiagramSelection',title:'Open diagram',arguments:[node.projectUri,node.selection]};
    return item;
  }

  getChildren(node?:HierarchyNode):HierarchyNode[] { return node?.children??this.roots; }
  getParent(node:HierarchyNode):HierarchyNode|undefined { return node.parent; }

  findModule(projectUri:vscode.Uri,moduleId:string):HierarchyNode|undefined { return this.index.get(`${projectUri.toString()}:module:${moduleId}`); }
  findSelection(projectUri:vscode.Uri,selection:DiagramSelection):HierarchyNode|undefined {
    if(!selection.objectId) return this.findModule(projectUri,selection.moduleId);
    const kind=selection.kind==='truthTable'?'truth':selection.kind;
    return this.index.get(`${projectUri.toString()}:module:${selection.moduleId}:${kind}:${selection.objectId}`) ?? this.findModule(projectUri,selection.moduleId);
  }
}

function iconFor(node:HierarchyNode):string {
  switch(node.kind){
    case 'project': return node.contextValue.endsWith('invalid')?'error':'project';
    case 'module': return node.contextValue.endsWith('.top')?'circuit-board':'symbol-class';
    case 'instance': return 'symbol-object';
    case 'port': return node.description?.startsWith('input')?'arrow-right':node.description?.startsWith('output')?'arrow-left':'arrow-swap';
    case 'net': return 'git-merge';
    case 'fsm': return 'type-hierarchy';
    case 'truthTable': return 'table';
    case 'group': return 'list-tree';
    case 'component': return 'package';
  }
}

export interface ComponentNode {
  id:string;
  label:string;
  description?:string;
  projectUri:vscode.Uri;
  project:ProjectModel;
  module:ModuleModel;
  contextValue:string;
}

export class ComponentProvider implements vscode.TreeDataProvider<ComponentNode>, vscode.Disposable {
  private readonly changedEmitter=new vscode.EventEmitter<ComponentNode|undefined|void>();
  readonly onDidChangeTreeData=this.changedEmitter.event;
  private projectUri:vscode.Uri|undefined;
  private project:ProjectModel|undefined;

  dispose():void { this.changedEmitter.dispose(); }
  setProject(projectUri:vscode.Uri|undefined,project:ProjectModel|undefined):void { this.projectUri=projectUri;this.project=project;this.changedEmitter.fire(); }
  getTreeItem(node:ComponentNode):vscode.TreeItem {
    const item=new vscode.TreeItem(node.label,vscode.TreeItemCollapsibleState.None);
    item.id=node.id;item.description=node.description;item.contextValue=node.contextValue;item.iconPath=new vscode.ThemeIcon(node.module.external?'references':'package');
    item.tooltip=`${node.module.language} | ${node.module.ports.length} ports | ${node.module.instances.length} child instances`;
    item.command={command:'openhdl.openDiagramSelection',title:'Open component diagram',arguments:[node.projectUri,{moduleId:node.module.id,kind:'module'} satisfies DiagramSelection]};
    return item;
  }
  getChildren():ComponentNode[] {
    if(!this.project || !this.projectUri) return [];
    return this.project.modules.map(module=>({id:`${this.projectUri!.toString()}:component:${module.id}`,label:module.name,description:`${module.library??'work'} | ${module.language}`,projectUri:this.projectUri!,project:this.project!,module,contextValue:'openhdl.component'})).sort((a,b)=>a.label.localeCompare(b.label));
  }
  find(moduleId:string):ModuleModel|undefined { return this.project ? findModule(this.project,moduleId) : undefined; }
}
