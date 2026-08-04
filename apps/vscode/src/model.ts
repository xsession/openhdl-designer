export type HDL = 'vhdl' | 'verilog' | 'systemverilog';
export type Direction = 'input' | 'output' | 'inout';

export interface Point { x: number; y: number }
export interface SourceAnchor { file: string; start?: number; end?: number; line?: number; column?: number }
export interface Port { id: string; name: string; direction: Direction; type: string; width?: string; side?: 'left'|'right'|'top'|'bottom'; description?: string; anchor?: SourceAnchor }
export interface Instance { id: string; name: string; module: string; position: Point; ports: Port[]; parameters?: Record<string,string>; connections?: Record<string,string>; library?: string; anchor?: SourceAnchor }
export interface NetEndpoint { instanceId?: string; portId: string }
export interface Net { id: string; name: string; type?: string; width?: string; from: NetEndpoint; to: NetEndpoint[]; waypoints?: Point[]; description?: string; anchor?: SourceAnchor }
export interface TextBlock { id: string; name: string; language: HDL; content: string; placement: string; sourceAnchor?: SourceAnchor }
export interface ImportedSource { file: string; language: HDL; unitName: string; unitKind: string; ownership: string; originalHash: string; declaration?: SourceAnchor; body?: SourceAnchor; architecture?: string; library?: string }
export interface ModuleModel {
  schemaVersion: number;
  id: string;
  name: string;
  library?: string;
  language: HDL;
  kind: string;
  description?: string;
  ports: Port[];
  instances: Instance[];
  nets: Net[];
  textBlocks?: TextBlock[];
  sourceFiles?: string[];
  anchor?: SourceAnchor;
  source?: ImportedSource;
  fsms?: Array<{id:string;name:string}>;
  truthTables?: Array<{id:string;name:string}>;
  external?: boolean;
}
export interface SourceFileSnapshot { path: string; language: HDL; hash: string; size: number; content?: string; library?: string }
export interface ProjectModel {
  schemaVersion: number;
  name: string;
  top: string;
  modules: ModuleModel[];
  revision?: number;
  importInfo?: { roots?: string[]; files: SourceFileSnapshot[]; selectedTop?: string; topCandidates?: string[]; embeddedSources?: boolean };
  libraries?: Record<string,string[]>;
  settings?: Record<string,unknown>;
}

export type DiagramObjectKind = 'module'|'instance'|'port'|'net'|'fsm'|'truthTable';
export interface DiagramSelection { moduleId: string; objectId?: string; kind?: DiagramObjectKind }

export function parseProject(text:string):ProjectModel {
  const value=JSON.parse(text) as ProjectModel;
  if(!value || typeof value!=='object' || !Array.isArray(value.modules)) throw new Error('Invalid OpenHDL project: modules array is missing.');
  if(typeof value.name!=='string' || typeof value.top!=='string') throw new Error('Invalid OpenHDL project: name or top is missing.');
  return value;
}

export function getTopModule(project:ProjectModel):ModuleModel|undefined {
  return project.modules.find(module=>module.id===project.top || module.name===project.top) ?? project.modules[0];
}

export function findModule(project:ProjectModel,idOrName:string|undefined):ModuleModel|undefined {
  if(!idOrName) return undefined;
  return project.modules.find(module=>module.id===idOrName || module.name===idOrName);
}

export function findInstance(module:ModuleModel,id:string|undefined):Instance|undefined {
  return id ? module.instances.find(instance=>instance.id===id) : undefined;
}

export function sourceAnchorForModule(module:ModuleModel):SourceAnchor|undefined {
  return module.source?.declaration ?? module.anchor ?? (module.source?.file ? {file:module.source.file,line:1,column:1} : module.sourceFiles?.[0] ? {file:module.sourceFiles[0],line:1,column:1} : undefined);
}

export function sourceAnchorForSelection(project:ProjectModel,selection:DiagramSelection,preferDefinition=false):SourceAnchor|undefined {
  const module=findModule(project,selection.moduleId);
  if(!module) return undefined;
  if(!selection.objectId || selection.kind==='module') return sourceAnchorForModule(module);
  if(selection.kind==='instance') {
    const instance=findInstance(module,selection.objectId);
    if(!instance) return sourceAnchorForModule(module);
    if(preferDefinition) return sourceAnchorForModule(findModule(project,instance.module) ?? module);
    return instance.anchor ?? sourceAnchorForModule(module);
  }
  if(selection.kind==='port') return module.ports.find(port=>port.id===selection.objectId)?.anchor ?? sourceAnchorForModule(module);
  if(selection.kind==='net') return module.nets.find(net=>net.id===selection.objectId)?.anchor ?? sourceAnchorForModule(module);
  return sourceAnchorForModule(module);
}

export function sourceFileForModule(module:ModuleModel):string|undefined {
  return module.source?.file ?? module.anchor?.file ?? module.sourceFiles?.[0];
}

export function createId(prefix='id'):string {
  const random=globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

export function normalizePath(value:string):string {
  return value.replaceAll('\\','/').replace(/^\.\//,'').replace(/\/{2,}/g,'/').toLowerCase();
}

export function basename(value:string):string {
  const normalized=value.replaceAll('\\','/').replace(/\/$/,'');
  return normalized.slice(normalized.lastIndexOf('/')+1);
}

export function withoutExtension(value:string):string {
  const name=basename(value);
  const index=name.lastIndexOf('.');
  return index>0 ? name.slice(0,index) : name;
}

export function sourceMatches(module:ModuleModel,filePath:string):boolean {
  const candidate=normalizePath(filePath);
  const sourcePaths=[module.source?.file,module.anchor?.file,...(module.sourceFiles??[])].filter((item):item is string=>Boolean(item));
  return sourcePaths.some(item=>{
    const normalized=normalizePath(item);
    return candidate===normalized || candidate.endsWith(`/${normalized}`) || normalized.endsWith(`/${candidate}`) || basename(candidate)===basename(normalized);
  });
}
