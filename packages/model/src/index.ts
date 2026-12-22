export * from './component.js';
export * from './stdBuses.js';
export * from './checks.js';
export * from './demo.js';
export * from './debug.js';
export * from './xml.js';
import type { DebugSetup } from './debug.js';
import type {BusDefinition,BusInterface,MemoryMap,AddressSpace,Interconnection,FileSet,DesignColumn,Vlnv,Constraints,SimulationSetup,VendorOrigin} from './component.js';
export type HDL = 'vhdl' | 'verilog' | 'systemverilog';
export type Direction = 'input' | 'output' | 'inout';
export type ModuleKind = 'block' | 'fsm' | 'truth-table' | 'text' | 'blackbox';
export interface Point { x: number; y: number }
export interface SourceAnchor { file: string; start: number; end: number; line?: number; column?: number }
export interface Generic { id: string; name: string; type: string; defaultValue?: string; description?: string; anchor?: SourceAnchor }
export interface Port { id: string; name: string; direction: Direction; type: string; width?: string; side?: 'left'|'right'|'top'|'bottom'; description?: string; defaultValue?: string; anchor?: SourceAnchor }
export interface Instance { column?: string; id: string; name: string; module: string; position: Point; ports: Port[]; parameters?: Record<string,string>; connections?: Record<string,string>; library?: string; anchor?: SourceAnchor }
export interface NetEndpoint { instanceId?: string; portId: string }
export interface Net { id: string; name: string; type?: string; width?: string; from: NetEndpoint; to: NetEndpoint[]; waypoints?: Point[]; description?: string; anchor?: SourceAnchor }
/** `position` is in pixels at scale 1; `size` and the numbers of a `Route` are in the drawing's grid of 10 pixels. */
export interface State { id: string; name: string; position: Point; size?: [number, number]; entry?: string; during?: string; exit?: string; initial?: boolean; final?: boolean }
export type RouteEnd = { side: 'left'|'right'|'top'|'bottom'|'all'; offset: number };
/** How a transition is drawn: its corners, where it leaves and enters, and its label: [corner before it, x, y from there]. */
export interface Route { points: [number, number][]; from: RouteEnd; to: RouteEnd; label: [number, number, number] }
export interface Transition { id: string; from: string; to: string; condition?: string; action?: string; priority?: number; route?: Route }
export interface StateMachine { id: string; name: string; clock: string; reset?: string; resetActive?: 'high'|'low'; resetAsync?: boolean; stateType?: 'binary'|'onehot'|'gray'; states: State[]; transitions: Transition[]; start?: { position: Point; route?: Route } }
export type TruthValue = '0'|'1'|'x'|'-'|string;
export interface TruthTableRow { id: string; values: Record<string,TruthValue>; comment?: string }
export interface TruthTable { id: string; name: string; inputs: string[]; outputs: string[]; rows: TruthTableRow[]; defaultOutputs?: Record<string,string> }
export interface TextBlock { id: string; name: string; language: HDL; content: string; placement: 'declaration'|'architecture'|'concurrent'|'process'; sourceAnchor?: SourceAnchor; sourceOriginalHash?: string; userModified?: boolean; generated?: boolean }
export interface ImportedSource {
  file: string;
  language: HDL;
  unitName: string;
  unitKind: 'module'|'entity'|'architecture'|'package'|'blackbox';
  ownership: 'linked'|'snapshot'|'generated';
  originalHash: string;
  declaration?: SourceAnchor;
  body?: SourceAnchor;
  architecture?: string;
  library?: string;
  parser?: string;
  readOnly?: boolean;
}
export interface ModuleModel { schemaVersion: 2; id: string; name: string; library?: string; language: HDL; kind: ModuleKind; description?: string; generics?: Generic[]; ports: Port[]; instances: Instance[]; nets: Net[]; fsms?: StateMachine[]; truthTables?: TruthTable[]; textBlocks?: TextBlock[]; declarations?: string[]; sourceFiles?: string[]; position?: Point; anchor?: SourceAnchor; source?: ImportedSource; external?: boolean; vlnv?: Vlnv; busInterfaces?: BusInterface[]; memoryMaps?: MemoryMap[]; addressSpaces?: AddressSpace[]; interconnections?: Interconnection[]; fileSets?: FileSet[]; columns?: DesignColumn[]; author?: string }
export interface ToolchainConfig { command: string; args: string[]; cwd?: string; env?: Record<string,string>; kind?: 'lint'|'simulate'|'synthesize'|'program'|'custom' }
export interface ProjectSettings { outputDirectory?: string; timescale?: string; defaultLanguage?: HDL; autoSave?: boolean; preserveGeneratedRegions?: boolean }
export interface SourceFileSnapshot { path: string; language: HDL; hash: string; size: number; content?: string; library?: string; generated?: boolean; simulation?: boolean }
export interface ProjectImportInfo {
  importedAt: string;
  importerVersion: string;
  roots?: string[];
  includeDirs?: string[];
  defines?: Record<string,string>;
  files: SourceFileSnapshot[];
  topCandidates: string[];
  selectedTop?: string;
  embeddedSources: boolean;
}
export interface ProjectModel { schemaVersion: 2; name: string; top: string; modules: ModuleModel[]; libraries?: Record<string,string[]>; packages?: Array<{name:string;language:HDL;source:string;file?:string;library?:string}>; toolchains?: Record<string,ToolchainConfig>; settings?: ProjectSettings; revision?: number; importInfo?: ProjectImportInfo; busDefinitions?: BusDefinition[]; constraints?: Constraints; simulation?: SimulationSetup; vendor?: VendorOrigin; debug?: DebugSetup }
export interface Diagnostic { severity: 'error'|'warning'|'info'; code: string; message: string; moduleId?: string; objectId?: string; file?: string; line?: number; column?: number; detail?: string }

const uuid = () => globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
export const createId = uuid;
export const emptyModule = (name='top', language:HDL='systemverilog'):ModuleModel => ({schemaVersion:2,id:uuid(),name,language,kind:'block',ports:[],instances:[],nets:[],generics:[],fsms:[],truthTables:[],textBlocks:[]});
export const emptyProject = (name='untitled'):ProjectModel => { const top=emptyModule('top'); return {schemaVersion:2,name,top:top.id,modules:[top],revision:0,settings:{outputDirectory:'generated',defaultLanguage:'systemverilog',autoSave:true}} };
export const getTopModule = (project:ProjectModel) => project.modules.find(m=>m.id===project.top || m.name===project.top) ?? project.modules[0];
export const findModule = (project:ProjectModel,idOrName:string) => project.modules.find(m=>m.id===idOrName || m.name===idOrName);
export const cloneProject = (p:ProjectModel):ProjectModel => JSON.parse(JSON.stringify(p));

export function migrateProject(raw:any):ProjectModel {
  if (!raw || typeof raw !== 'object') throw new Error('Project must be an object');
  if (raw.schemaVersion === 2) {
    const modules=(raw.modules??[]).map((m:any)=>({...m,schemaVersion:2,generics:m.generics??[],ports:m.ports??[],instances:(m.instances??[]).map((i:any)=>({...i,connections:i.connections??{}})),nets:m.nets??[],fsms:m.fsms??[],truthTables:m.truthTables??[],textBlocks:m.textBlocks??[]}));
    return {...raw,modules,revision:raw.revision??0,settings:raw.settings??{outputDirectory:'generated',defaultLanguage:'systemverilog',autoSave:true}} as ProjectModel;
  }
  if (raw.schemaVersion === 1) {
    const modules=(raw.modules??[]).map((m:any)=>({...m,schemaVersion:2,generics:m.generics??[],instances:(m.instances??[]).map((i:any)=>({...i,connections:i.connections??{}})),fsms:m.fsms??[],truthTables:(m.truthTables??[]).map((t:any)=>({...t,rows:(t.rows??[]).map((r:any)=>r.id?r:{id:uuid(),values:r})})),textBlocks:m.textBlocks??[]}));
    return {...raw,schemaVersion:2,modules,revision:raw.revision??0,settings:raw.settings??{outputDirectory:'generated',defaultLanguage:'systemverilog',autoSave:true}};
  }
  throw new Error(`Unsupported schemaVersion: ${String(raw.schemaVersion)}`);
}

export function validateProject(project:ProjectModel):Diagnostic[] {
  const d:Diagnostic[]=[]; const names=new Set<string>(); const ids=new Set<string>();
  if(!project.name?.trim()) d.push({severity:'error',code:'PROJECT_NAME',message:'Project name is required'});
  for(const m of project.modules){
    if(ids.has(m.id)) d.push({severity:'error',code:'DUPLICATE_ID',message:`Duplicate module id ${m.id}`,moduleId:m.id}); ids.add(m.id);
    const moduleKey=`${m.library??'work'}:${m.name}`.toLowerCase();
    if(names.has(moduleKey)) d.push({severity:'error',code:'DUPLICATE_MODULE',message:`Duplicate module name ${m.name} in library ${m.library??'work'}`,moduleId:m.id}); names.add(moduleKey);
    if(!/^[A-Za-z_]\w*$/.test(m.name)) d.push({severity:'error',code:'INVALID_IDENTIFIER',message:`Invalid module identifier ${m.name}`,moduleId:m.id});
    const portNames=new Set<string>();
    for(const p of m.ports){ if(portNames.has(p.name.toLowerCase())) d.push({severity:'error',code:'DUPLICATE_PORT',message:`Duplicate port ${p.name}`,moduleId:m.id,objectId:p.id}); portNames.add(p.name.toLowerCase()); }
    const instNames=new Set<string>();
    for(const i of m.instances){
      if(instNames.has(i.name.toLowerCase())) d.push({severity:'error',code:'DUPLICATE_INSTANCE',message:`Duplicate instance ${i.name}`,moduleId:m.id,objectId:i.id}); instNames.add(i.name.toLowerCase());
      if(!project.modules.some(x=>x.name===i.module || x.id===i.module)) d.push({severity:'warning',code:'UNRESOLVED_MODULE',message:`Instance ${i.name} references unresolved module ${i.module}`,moduleId:m.id,objectId:i.id});
    }
    const endpointExists=(e:NetEndpoint)=> e.instanceId ? m.instances.some(i=>i.id===e.instanceId && i.ports.some(p=>p.id===e.portId || p.name===e.portId)) : m.ports.some(p=>p.id===e.portId || p.name===e.portId);
    for(const n of m.nets){ if(!endpointExists(n.from)) d.push({severity:'error',code:'BAD_NET_SOURCE',message:`Net ${n.name} has an invalid source`,moduleId:m.id,objectId:n.id}); for(const e of n.to) if(!endpointExists(e)) d.push({severity:'error',code:'BAD_NET_TARGET',message:`Net ${n.name} has an invalid target`,moduleId:m.id,objectId:n.id}); }
    for(const f of m.fsms??[]){
      const stateIds=new Set(f.states.map(s=>s.id)); if(!f.states.some(s=>s.initial)) d.push({severity:'warning',code:'FSM_NO_INITIAL',message:`FSM ${f.name} has no initial state`,moduleId:m.id,objectId:f.id});
      for(const t of f.transitions) if(!stateIds.has(t.from)||!stateIds.has(t.to)) d.push({severity:'error',code:'FSM_BAD_TRANSITION',message:`FSM ${f.name} has a transition with a missing state`,moduleId:m.id,objectId:t.id});
    }
  }
  if(!getTopModule(project)) d.push({severity:'error',code:'TOP_NOT_FOUND',message:`Top module ${project.top} was not found`});
  return d;
}

/** Where "Write generated files" puts the project's files, inside the service's data folder: the project's folder, then
 *  the Output directory setting (a sub-folder; `generated` when empty). Leading slashes and `..` steps are dropped. */
export function generatedFilesFolder(project: Pick<ProjectModel, 'name' | 'settings'>): string {
  const parts = (project.settings?.outputDirectory ?? '').split(/[\\/]+/).filter((part) => part && part !== '.' && part !== '..');
  return [project.name || 'untitled', ...(parts.length ? parts : ['generated'])].join('/');
}
