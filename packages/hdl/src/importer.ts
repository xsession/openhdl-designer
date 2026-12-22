import type {
  Diagnostic, Direction, Generic, HDL, Instance, ModuleModel, Net, NetEndpoint,
  Point, Port, ProjectModel, SourceAnchor, SourceFileSnapshot, TextBlock
} from '@openhdl/model';
import {createId} from '@openhdl/model';

export interface HDLSourceFile {
  path: string;
  content: string;
  language?: HDL;
  library?: string;
}

export interface ImportOptions {
  projectName?: string;
  top?: string;
  includeDirs?: string[];
  defines?: Record<string,string>;
  roots?: string[];
  embedSources?: boolean;
  preserveOriginal?: boolean;
  createBlackboxes?: boolean;
  currentProject?: ProjectModel;
}

export interface ImportStatistics {
  files: number;
  vhdlFiles: number;
  verilogFiles: number;
  systemVerilogFiles: number;
  modules: number;
  blackboxes: number;
  instances: number;
  nets: number;
  packages: number;
}

export interface ImportResult {
  project: ProjectModel;
  diagnostics: Diagnostic[];
  topCandidates: string[];
  unresolvedModules: string[];
  statistics: ImportStatistics;
}

interface RawConnection { formal?: string; actual: string; index: number }
interface RawInstance {
  name: string;
  module: string;
  library?: string;
  architecture?: string;
  parameters: Record<string,string>;
  connections: RawConnection[];
  anchor: SourceAnchor;
}
interface RawUnit {
  module: ModuleModel;
  rawInstances: RawInstance[];
  signals: Map<string,{type:string;width?:string}>;
  diagnostics: Diagnostic[];
}

const IMPORTER_VERSION='0.5.0';
const SV_KEYWORDS=new Set([
  'always','always_comb','always_ff','always_latch','assign','begin','case','casex','casez','class',
  'end','endcase','endclass','endfunction','endgenerate','endmodule','endtask','for','foreach','function',
  'generate','if','initial','interface','localparam','logic','module','package','parameter','program','reg',
  'return','task','typedef','wire','while','input','output','inout','import','export','property','sequence',
  'assert','assume','cover','rand','const','static','automatic','genvar','integer','time','real','realtime'
]);

export function detectHDLLanguage(file:string, source=''):HDL|undefined {
  const lower=file.toLowerCase();
  if(/\.(vhd|vhdl)$/.test(lower)) return 'vhdl';
  if(/\.(sv|svh)$/.test(lower)) return 'systemverilog';
  if(/\.(v|vh)$/.test(lower)) return 'verilog';
  if(/\bentity\s+[A-Za-z_]\w*\s+is\b/i.test(source)) return 'vhdl';
  if(/\b(module|interface|package)\s+[A-Za-z_$][\w$]*/.test(source)) return 'systemverilog';
  return undefined;
}

export function importHDLProject(inputFiles:HDLSourceFile[], options:ImportOptions={}):ImportResult {
  const diagnostics:Diagnostic[]=[];
  const files=inputFiles
    .map(file=>({...file,path:normalizePath(file.path),language:file.language??detectHDLLanguage(file.path,file.content)}))
    .filter((file):file is HDLSourceFile&{language:HDL}=>Boolean(file.language));
  if(!files.length) diagnostics.push({severity:'error',code:'IMPORT_NO_HDL',message:'No VHDL, Verilog or SystemVerilog source files were supplied.'});

  const units:RawUnit[]=[];
  const packages:Array<{name:string;language:HDL;source:string;file?:string;library?:string}>=[];
  for(const file of files){
    try {
      if(file.language==='vhdl') {
        const parsed=parseVhdlFile(file);
        units.push(...parsed.units); packages.push(...parsed.packages); diagnostics.push(...parsed.diagnostics);
      } else {
        const parsed=parseVerilogFile(file);
        units.push(...parsed.units); packages.push(...parsed.packages); diagnostics.push(...parsed.diagnostics);
      }
    } catch(error) {
      diagnostics.push({severity:'error',code:'IMPORT_PARSER_CRASH',message:`Failed to parse ${file.path}: ${error instanceof Error?error.message:String(error)}`,file:file.path});
    }
  }

  const resolved=resolveHierarchy(units, diagnostics, options.createBlackboxes!==false);
  let modules=resolved.modules;
  const instantiated=new Set<string>();
  for(const module of modules) for(const instance of module.instances) instantiated.add(unitKey(instance.library,instance.module));
  let topCandidates=modules.filter(module=>!module.external&&!instantiated.has(unitKey(module.library,module.name))).map(module=>module.name);
  if(!topCandidates.length&&modules.length) topCandidates=[modules[0].name];
  topCandidates=sortTopCandidates(topCandidates,modules);
  const selectedTop=selectTop(options.top,topCandidates,modules,diagnostics);

  const snapshots:SourceFileSnapshot[]=files.map(file=>({
    path:file.path,language:file.language,hash:hashText(file.content),size:file.content.length,
    content:options.embedSources===false?undefined:file.content,library:file.library
  }));
  const projectName=options.projectName?.trim()||deriveProjectName(files,selectedTop);
  let project:ProjectModel={
    schemaVersion:2,name:projectName,top:selectedTop?.id??modules[0]?.id??'',modules,packages,
    revision:0,settings:{outputDirectory:'generated',defaultLanguage:selectedTop?.language??'systemverilog',autoSave:true,preserveGeneratedRegions:true},
    importInfo:{importedAt:new Date().toISOString(),importerVersion:IMPORTER_VERSION,roots:options.roots,includeDirs:options.includeDirs??[],defines:options.defines??{},files:snapshots,topCandidates,selectedTop:selectedTop?.name,embeddedSources:options.embedSources!==false}
  };
  if(options.currentProject) project=reconcileImportedProject(options.currentProject,project);
  diagnostics.push(...importSemanticDiagnostics(project));

  const statistics:ImportStatistics={
    files:files.length,
    vhdlFiles:files.filter(f=>f.language==='vhdl').length,
    verilogFiles:files.filter(f=>f.language==='verilog').length,
    systemVerilogFiles:files.filter(f=>f.language==='systemverilog').length,
    modules:project.modules.length,
    blackboxes:project.modules.filter(m=>m.kind==='blackbox').length,
    instances:project.modules.reduce((sum,m)=>sum+m.instances.length,0),
    nets:project.modules.reduce((sum,m)=>sum+m.nets.length,0),
    packages:packages.length
  };
  return {project,diagnostics,topCandidates,unresolvedModules:resolved.unresolved.sort(),statistics};
}

export function reconcileImportedProject(current:ProjectModel, fresh:ProjectModel):ProjectModel {
  const oldByKey=new Map(current.modules.map(module=>[unitKey(module.library,module.name),module]));
  const moduleIdMap=new Map<string,string>();
  for(const module of fresh.modules){
    const old=oldByKey.get(unitKey(module.library,module.name));
    if(!old) continue;
    moduleIdMap.set(module.id,old.id); module.id=old.id;
    const portIdMap=new Map<string,string>();
    const oldPorts=new Map(old.ports.map(port=>[port.name.toLowerCase(),port]));
    for(const port of module.ports){const previous=oldPorts.get(port.name.toLowerCase());if(previous){portIdMap.set(port.id,previous.id);port.id=previous.id;port.side=previous.side??port.side;port.description=previous.description??port.description;}}
    const instanceIdMap=new Map<string,string>();
    const instancePortIdMap=new Map<string,string>();
    const oldInstances=new Map(old.instances.map(instance=>[`${instance.name.toLowerCase()}@${instance.module.toLowerCase()}`,instance]));
    for(const instance of module.instances){
      const previous=oldInstances.get(`${instance.name.toLowerCase()}@${instance.module.toLowerCase()}`);
      if(!previous) continue;
      instanceIdMap.set(instance.id,previous.id); instance.id=previous.id; instance.position=previous.position;
      const previousPorts=new Map(previous.ports.map(port=>[port.name.toLowerCase(),port]));
      for(const port of instance.ports){const oldPort=previousPorts.get(port.name.toLowerCase());if(oldPort){instancePortIdMap.set(`${previous.id}:${port.id}`,oldPort.id);port.id=oldPort.id;}}
    }
    const oldNets=new Map(old.nets.map(net=>[net.name.toLowerCase(),net]));
    const fixEndpoint=(endpoint:NetEndpoint):NetEndpoint=>{
      if(!endpoint.instanceId) return {...endpoint,portId:portIdMap.get(endpoint.portId)??endpoint.portId};
      const mappedInstance=instanceIdMap.get(endpoint.instanceId)??endpoint.instanceId;
      return {instanceId:mappedInstance,portId:instancePortIdMap.get(`${mappedInstance}:${endpoint.portId}`)??endpoint.portId};
    };
    for(const net of module.nets){const previous=oldNets.get(net.name.toLowerCase());if(previous){net.id=previous.id;net.waypoints=previous.waypoints;}net.from=fixEndpoint(net.from);net.to=net.to.map(fixEndpoint);}

    // Re-import updates source-owned structure while retaining user-owned edits.
    module.description=old.description??module.description;
    const portNames=new Set(module.ports.map(port=>port.name.toLowerCase()));
    for(const port of old.ports){if(!port.anchor&&!portNames.has(port.name.toLowerCase())){module.ports.push(port);portNames.add(port.name.toLowerCase());}}
    const instanceKeys=new Set(module.instances.map(instance=>`${instance.name.toLowerCase()}@${instance.module.toLowerCase()}`));
    for(const instance of old.instances){const key=`${instance.name.toLowerCase()}@${instance.module.toLowerCase()}`;if(!instance.anchor&&!instanceKeys.has(key)){module.instances.push(instance);instanceKeys.add(key);}}
    const netNames=new Set(module.nets.map(net=>net.name.toLowerCase()));
    for(const net of old.nets){if(!net.anchor&&!netNames.has(net.name.toLowerCase())){module.nets.push(net);netNames.add(net.name.toLowerCase());}}
    const oldSourceBlocks=new Map((old.textBlocks??[]).filter(block=>block.sourceAnchor).map(block=>[`${block.name.toLowerCase()}:${block.placement}`,block]));
    for(const block of module.textBlocks??[]){const previous=oldSourceBlocks.get(`${block.name.toLowerCase()}:${block.placement}`);if(previous&&(previous.userModified||(previous.sourceOriginalHash&&hashText(previous.content)!==previous.sourceOriginalHash))){block.content=previous.content;block.userModified=true;}}
    const blockKeys=new Set((module.textBlocks??[]).map(block=>`${block.name.toLowerCase()}:${block.placement}`));
    for(const block of old.textBlocks??[]){const key=`${block.name.toLowerCase()}:${block.placement}`;if(!block.sourceAnchor&&!block.generated&&!blockKeys.has(key)){module.textBlocks=[...(module.textBlocks??[]),block];blockKeys.add(key);}}
    module.fsms=old.fsms??module.fsms;
    module.truthTables=old.truthTables??module.truthTables;
  }
  const top=fresh.modules.find(module=>module.name.toLowerCase()===(fresh.importInfo?.selectedTop??'').toLowerCase())??fresh.modules.find(module=>module.id===fresh.top);
  fresh.top=top?.id??moduleIdMap.get(fresh.top)??fresh.top;
  fresh.revision=current.revision??0;
  fresh.toolchains=current.toolchains;
  fresh.settings={...fresh.settings,...current.settings};
  return fresh;
}

/** Lines of the preprocessor in a list, such as `ifdef around a port, are not part of an item. */
const withoutDirectives=(text:string)=>text.replace(/^[ \t]*`(ifdef|ifndef|elsif|else|endif|include|define|undef|default_nettype)\b.*$/gm,'');
function parseVerilogFile(file:HDLSourceFile&{language:HDL}) {
  const diagnostics:Diagnostic[]=[]; const units:RawUnit[]=[];
  const packages:Array<{name:string;language:HDL;source:string;file?:string;library?:string}>=[];
  const masked=maskSource(file.content,'verilog'); const code=maskSource(file.content,'verilog',true);
  for(const packageMatch of masked.matchAll(/\bpackage\s+([A-Za-z_$][\w$]*)\s*;/g)){
    const end=findKeyword(masked,'endpackage',packageMatch.index!+packageMatch[0].length);
    if(end>=0) packages.push({name:packageMatch[1],language:file.language,source:file.content.slice(packageMatch.index!,end+'endpackage'.length),file:file.path,library:file.library});
  }
  const moduleRx=/\bmodule\s+(?:automatic\s+|static\s+)?([A-Za-z_$][\w$]*)/g;
  for(let match=moduleRx.exec(masked);match;match=moduleRx.exec(masked)){
    const start=match.index; const name=match[1]; const endKeyword=findKeyword(masked,'endmodule',moduleRx.lastIndex);
    if(endKeyword<0){diagnostics.push(diagAt('error','SV_ENDMODULE',`Module ${name} has no matching endmodule.`,file.path,file.content,start));break;}
    const headerEnd=findTopLevelSemicolon(masked,moduleRx.lastIndex,endKeyword);
    if(headerEnd<0){diagnostics.push(diagAt('error','SV_HEADER',`Cannot locate the end of the module header for ${name}.`,file.path,file.content,start));moduleRx.lastIndex=endKeyword+9;continue;}
    let cursor=moduleRx.lastIndex; cursor=skipWs(masked,cursor); let parameterText=''; let portText='';
    if(masked[cursor]==='#'){cursor=skipWs(masked,cursor+1);if(masked[cursor]==='('){const close=findBalanced(masked,cursor);parameterText=code.slice(cursor+1,close);cursor=skipWs(masked,close+1);}}
    if(masked[cursor]==='('){const close=findBalanced(masked,cursor);portText=code.slice(cursor+1,close);}
    const bodyStart=headerEnd+1; const bodyEnd=endKeyword; const body=file.content.slice(bodyStart,bodyEnd); const bodyMasked=masked.slice(bodyStart,bodyEnd); const bodyCode=code.slice(bodyStart,bodyEnd);
    const generics=parseSvParameters(withoutDirectives(parameterText),file.path,start);
    const ports=parseSvPorts(withoutDirectives(portText),bodyCode,file.path,start);
    const signalParse=parseSvSignals(bodyCode,bodyMasked); const signals=signalParse.signals;
    const rawInstances=parseSvInstances(bodyCode,bodyMasked,file.path,bodyStart,diagnostics);
    const removalSpans=[...signalParse.portSpans,...rawInstances.map(instance=>({start:instance.anchor.start-bodyStart,end:instance.anchor.end-bodyStart}))];
    const behavior=removeSpans(body,removalSpans).trim();
    const language:fileof<HDL>=file.language==='verilog'?'verilog':'systemverilog';
    const module:ModuleModel={
      schemaVersion:2,id:createId(),name,language,kind:'block',library:file.library??'work',generics,ports,instances:[],nets:[],fsms:[],truthTables:[],
      textBlocks:behavior?[{id:createId(),name:'imported_behavior',language,content:behavior,placement:'architecture',sourceAnchor:makeAnchor(file.path,bodyStart,bodyEnd,file.content),sourceOriginalHash:hashText(behavior)}]:[],
      sourceFiles:[file.path],anchor:makeAnchor(file.path,start,endKeyword+9,file.content),
      source:{file:file.path,language,unitName:name,unitKind:'module',ownership:'snapshot',originalHash:hashText(file.content.slice(start,endKeyword+9)),declaration:makeAnchor(file.path,start,headerEnd+1,file.content),body:makeAnchor(file.path,bodyStart,bodyEnd,file.content),library:file.library??'work',parser:'openhdl-structural'}
    };
    units.push({module,rawInstances,signals,diagnostics:[]}); moduleRx.lastIndex=endKeyword+9;
  }
  if(!units.length&&!/\b(package|interface)\b/.test(masked)) diagnostics.push({severity:'warning',code:'SV_NO_MODULE',message:`No Verilog/SystemVerilog module was found in ${file.path}.`,file:file.path});
  return {units,packages,diagnostics};
}

type fileof<T>=T;

function parseSvParameters(text:string,file:string,base:number):Generic[]{
  const out:Generic[]=[];
  for(const chunk of splitTopLevel(text,',')){
    const clean=chunk.trim().replace(/^parameter\s+/i,'').replace(/^localparam\s+/i,''); if(!clean) continue;
    const eq=findTopLevelChar(clean,'='); const left=(eq>=0?clean.slice(0,eq):clean).trim(); const value=eq>=0?clean.slice(eq+1).trim():undefined;
    const nameMatch=/([A-Za-z_$][\w$]*)\s*$/.exec(left); if(!nameMatch) continue;
    const name=nameMatch[1]; const type=left.slice(0,nameMatch.index).trim()||'parameter';
    out.push({id:createId(),name,type,defaultValue:value,anchor:makeAnchor(file,base,base+text.length,text)});
  }
  return out;
}

function parseSvPorts(header:string,body:string,file:string,base:number):Port[]{
  const out:Port[]=[]; let current:{direction:Direction;type:string;width?:string}|undefined;
  const chunks=splitTopLevel(header,','); const ansi=chunks.some(chunk=>/^\s*(input|output|inout)\b/i.test(chunk));
  if(ansi){
    for(const chunk0 of chunks){
      let chunk=stripAttributes(chunk0).trim(); if(!chunk) continue;
      const dirMatch=/^(input|output|inout)\b/i.exec(chunk);
      if(dirMatch){const direction=toDirection(dirMatch[1]);chunk=chunk.slice(dirMatch[0].length).trim();const parsed=parseSvNameAndType(chunk);current={direction,type:parsed.type,width:parsed.width};if(parsed.name)out.push({id:createId(),name:parsed.name,direction,type:parsed.type,width:parsed.width,anchor:makeAnchor(file,base,base+header.length,header)});continue;}
      const parsed=parseSvNameAndType(chunk,current);
      if(parsed.name&&current)out.push({id:createId(),name:parsed.name,direction:current.direction,type:parsed.type||current.type,width:parsed.width??current.width,anchor:makeAnchor(file,base,base+header.length,header)});
    }
  } else {
    const ordered=chunks.map(chunk=>chunk.trim()).filter(Boolean);
    const declared=new Map<string,Port>();
    for(const match of body.matchAll(/\b(input|output|inout)\b([\s\S]*?);/gi)){
      const direction=toDirection(match[1]); const declaration=match[2]; let inherited:{direction:Direction;type:string;width?:string}|undefined;
      for(const chunk of splitTopLevel(declaration,',')){const parsed=parseSvNameAndType(stripAttributes(chunk).trim(),inherited);if(!parsed.name)continue;inherited={direction,type:parsed.type,width:parsed.width};declared.set(parsed.name.toLowerCase(),{id:createId(),name:parsed.name,direction,type:parsed.type,width:parsed.width,anchor:makeAnchor(file,base+match.index!,base+match.index!+match[0].length,body)});}
    }
    for(const name of ordered){const simple=/[A-Za-z_$][\w$]*/.exec(name)?.[0];if(!simple)continue;out.push(declared.get(simple.toLowerCase())??{id:createId(),name:simple,direction:'inout',type:'logic'});}
  }
  return uniqueBy(out,port=>port.name.toLowerCase());
}

function parseSvNameAndType(text:string,inherited?:{type:string;width?:string}) {
  const noDefault=text.slice(0,Math.max(0,findTopLevelChar(text,'='))||text.length).trim().replace(/\[[^\]]+\]\s*$/,'').trim();
  const nameMatch=/([A-Za-z_$][\w$]*)\s*$/.exec(noDefault); if(!nameMatch)return {name:'',type:inherited?.type??'logic',width:inherited?.width};
  const name=nameMatch[1]; let prefix=noDefault.slice(0,nameMatch.index).trim();
  const ranges=[...prefix.matchAll(/\[([^\]]+)\]/g)]; const width=ranges.length?rangeToWidth(ranges[ranges.length-1][1]):inherited?.width;
  prefix=prefix.replace(/\[[^\]]+\]/g,' ').replace(/\b(wire|reg|var)\b/g,' ').replace(/\s+/g,' ').trim();
  const type=prefix||inherited?.type||'logic'; return {name,type,width};
}

function parseSvSignals(body:string,masked:string){
  const signals=new Map<string,{type:string;width?:string}>(); const spans:Array<{start:number;end:number}>=[]; const portSpans:Array<{start:number;end:number}>=[];
  const rx=/\b(wire|logic|reg|tri|wand|wor|bit|integer|time)\b([\s\S]*?);/g;
  for(let match=rx.exec(masked);match;match=rx.exec(masked)){
    const original=body.slice(match.index,match.index+match[0].length); const type=match[1]; const rest=original.slice(original.toLowerCase().indexOf(type)+type.length,-1);
    const ranges=[...rest.matchAll(/\[([^\]]+)\]/g)]; const width=ranges.length?rangeToWidth(ranges[0][1]):undefined;
    const namesText=rest.replace(/\[[^\]]+\]/g,' ').replace(/\b(signed|unsigned)\b/g,' ');
    for(const chunk of splitTopLevel(namesText,',')){const name=/([A-Za-z_$][\w$]*)/.exec(chunk.trim())?.[1];if(name)signals.set(name.toLowerCase(),{type,width});}
    spans.push({start:match.index,end:match.index+match[0].length});
  }
  for(const match of masked.matchAll(/\b(input|output|inout)\b[\s\S]*?;/g))portSpans.push({start:match.index!,end:match.index!+match[0].length});
  return {signals,spans,portSpans};
}

function parseSvInstances(body:string,masked:string,file:string,bodyOffset:number,diagnostics:Diagnostic[]):RawInstance[]{
  const out:RawInstance[]=[]; const token=/\b([A-Za-z_$][\w$]*)\b/g; const occupied:Array<{start:number;end:number}>=[];
  for(let match=token.exec(masked);match;match=token.exec(masked)){
    if(occupied.some(span=>match.index>=span.start&&match.index<span.end)) continue;
    const moduleName=match[1]; if(SV_KEYWORDS.has(moduleName.toLowerCase()))continue;
    let cursor=skipWs(masked,token.lastIndex); let parameterText='';
    if(masked[cursor]==='#'){cursor=skipWs(masked,cursor+1);if(masked[cursor]!=='(')continue;const close=findBalanced(masked,cursor);if(close<0)continue;parameterText=body.slice(cursor+1,close);cursor=skipWs(masked,close+1);}
    const nameMatch=/^([A-Za-z_$][\w$]*)/.exec(masked.slice(cursor)); if(!nameMatch)continue; const instanceName=nameMatch[1];
    cursor=skipWs(masked,cursor+nameMatch[0].length); while(masked[cursor]==='['){const close=findBalanced(masked,cursor,'[',']');if(close<0)break;cursor=skipWs(masked,close+1);}
    if(masked[cursor]!=='(')continue; const close=findBalanced(masked,cursor); if(close<0)continue; const after=skipWs(masked,close+1); if(masked[after]!==';')continue;
    const before=masked.slice(Math.max(0,match.index-30),match.index); if(/\b(typedef|function|task|class|return|new)\s*$/.test(before))continue;
    const connectionText=body.slice(cursor+1,close); const parameters=parseAssociations(parameterText); const connections=parseSvConnections(connectionText);
    const start=match.index,end=after+1; occupied.push({start,end});
    if(connections.some(connection=>connection.formal==='*'))diagnostics.push(diagAt('warning','SV_WILDCARD_PORTS',`Instance ${instanceName} uses .*; explicit connections are required for complete diagram import.`,file,body,start));
    out.push({name:instanceName,module:moduleName,parameters,connections,anchor:makeAnchor(file,bodyOffset+start,bodyOffset+end,body)}); token.lastIndex=end;
  }
  return out;
}

function parseSvConnections(text:string):RawConnection[]{
  const out:RawConnection[]=[]; const trimmed=text.trim(); if(!trimmed)return out;
  let cursor=0,index=0;
  while(cursor<text.length){cursor=skipWsAndComma(text,cursor);if(cursor>=text.length)break;
    if(text[cursor]==='.'&&text[cursor+1]==='*'){out.push({formal:'*',actual:'*',index:index++});cursor+=2;continue;}
    if(text[cursor]==='.'){
      const name=/^\.([A-Za-z_$][\w$]*)/.exec(text.slice(cursor));if(!name)break;cursor=skipWs(text,cursor+name[0].length);
      if(text[cursor]==='('){const close=findBalanced(maskSource(text,'verilog'),cursor);if(close<0)break;out.push({formal:name[1],actual:text.slice(cursor+1,close).trim(),index:index++});cursor=close+1;}else out.push({formal:name[1],actual:name[1],index:index++});
    } else {const next=findTopLevelDelimiter(text,cursor,',');out.push({actual:text.slice(cursor,next<0?text.length:next).trim(),index:index++});cursor=next<0?text.length:next+1;}
  }
  return out;
}

function parseVhdlFile(file:HDLSourceFile&{language:HDL}){
  const diagnostics:Diagnostic[]=[]; const units:RawUnit[]=[];
  const packages:Array<{name:string;language:HDL;source:string;file?:string;library?:string}>=[];
  const masked=maskSource(file.content,'vhdl'); const code=maskSource(file.content,'vhdl',true);
  for(const match of masked.matchAll(/\bpackage\s+(?!body\b)([A-Za-z_]\w*)\s+is\b/gi)){
    const endRx=new RegExp(`\\bend\\s+(?:package\\s+)?${escapeRegExp(match[1])}?\\s*;`,'ig');endRx.lastIndex=match.index!+match[0].length;const end=endRx.exec(masked);if(end)packages.push({name:match[1],language:'vhdl',source:file.content.slice(match.index!,end.index+end[0].length),file:file.path,library:file.library??'work'});
  }
  const entityRx=/\bentity\s+([A-Za-z_]\w*)\s+is\b/gi;
  const entities:Array<{name:string;start:number;end:number;ports:Port[];generics:Generic[]}>=[];
  for(let match=entityRx.exec(masked);match;match=entityRx.exec(masked)){
    const end=findVhdlUnitEnd(masked,'entity',match[1],entityRx.lastIndex);if(end<0){diagnostics.push(diagAt('error','VHDL_END_ENTITY',`Entity ${match[1]} has no matching end.`,file.path,file.content,match.index));continue;}
    const declaration=code.slice(entityRx.lastIndex,end); const genericText=extractVhdlClause(declaration,'generic'); const portText=extractVhdlClause(declaration,'port');
    entities.push({name:match[1],start:match.index,end,ports:parseVhdlPorts(portText?.text??'',file.path,(portText?.start??0)+entityRx.lastIndex),generics:parseVhdlGenerics(genericText?.text??'',file.path,(genericText?.start??0)+entityRx.lastIndex)});
    entityRx.lastIndex=end;
  }
  const architectures=parseVhdlArchitectures(file.content,masked,file.path,diagnostics);
  for(const entity of entities){
    const architecture=architectures.find(item=>item.entity.toLowerCase()===entity.name.toLowerCase());
    const bodyStart=architecture?.concurrentStart??entity.end; const bodyEnd=architecture?.end??entity.end;
    const module:ModuleModel={
      schemaVersion:2,id:createId(),name:entity.name,language:'vhdl',kind:'block',library:file.library??'work',generics:entity.generics,ports:entity.ports,instances:[],nets:[],fsms:[],truthTables:[],
      declarations:architecture?.declarations?[architecture.declarations.trim()].filter(Boolean):[],
      textBlocks:architecture?.behavior.trim()?[{id:createId(),name:'imported_concurrent',language:'vhdl',content:architecture.behavior.trim(),placement:'concurrent',sourceAnchor:makeAnchor(file.path,bodyStart,bodyEnd,file.content),sourceOriginalHash:hashText(architecture.behavior.trim())}]:[],
      sourceFiles:[file.path],anchor:makeAnchor(file.path,entity.start,architecture?.end??entity.end,file.content),
      source:{file:file.path,language:'vhdl',unitName:entity.name,unitKind:'entity',ownership:'snapshot',originalHash:hashText(file.content.slice(entity.start,architecture?.end??entity.end)),declaration:makeAnchor(file.path,entity.start,entity.end,file.content),body:architecture?makeAnchor(file.path,architecture.start,architecture.end,file.content):undefined,architecture:architecture?.name,library:file.library??'work',parser:'openhdl-structural'}
    };
    units.push({module,rawInstances:architecture?.instances??[],signals:architecture?.signals??new Map(),diagnostics:[]});
  }
  if(!entities.length&&!packages.length)diagnostics.push({severity:'warning',code:'VHDL_NO_ENTITY',message:`No VHDL entity was found in ${file.path}.`,file:file.path});
  return {units,packages,diagnostics};
}

function parseVhdlArchitectures(source:string,masked:string,file:string,diagnostics:Diagnostic[]){
  const out:Array<{name:string;entity:string;start:number;end:number;declarations:string;behavior:string;concurrentStart:number;instances:RawInstance[];signals:Map<string,{type:string;width?:string}>}>=[];
  const rx=/\barchitecture\s+([A-Za-z_]\w*)\s+of\s+([A-Za-z_]\w*)\s+is\b/gi;
  for(let match=rx.exec(masked);match;match=rx.exec(masked)){
    const endRange=findVhdlUnitEndRange(masked,'architecture',match[1],rx.lastIndex);if(!endRange){diagnostics.push(diagAt('error','VHDL_END_ARCH',`Architecture ${match[1]} has no matching end.`,file,source,match.index));continue;}
    const begin=findVhdlTopBegin(masked,rx.lastIndex,endRange.start);if(begin<0){diagnostics.push(diagAt('warning','VHDL_BEGIN',`Architecture ${match[1]} has no top-level begin.`,file,source,match.index));continue;}
    const rawDeclarations=source.slice(rx.lastIndex,begin); const signalParse=parseVhdlSignals(maskSource(rawDeclarations,'vhdl',true)); const declarations=rawDeclarations; const concurrentStart=begin+'begin'.length; const concurrent=source.slice(concurrentStart,endRange.start);
    const instances=parseVhdlInstances(maskSource(concurrent,'vhdl',true),maskSource(concurrent,'vhdl'),file,concurrentStart,diagnostics);
    const behavior=removeSpans(concurrent,instances.map(instance=>({start:instance.anchor.start-concurrentStart,end:instance.anchor.end-concurrentStart})));
    out.push({name:match[1],entity:match[2],start:match.index,end:endRange.end,declarations,behavior,concurrentStart,instances,signals:signalParse.signals});rx.lastIndex=endRange.end;
  }
  return out;
}

function parseVhdlPorts(text:string,file:string,base:number):Port[]{
  const out:Port[]=[];
  for(const declaration of splitTopLevel(text,';')){
    const match=/^\s*([^:]+)\s*:\s*(inout|in|out|buffer|linkage)\s+([\s\S]+)$/i.exec(declaration);if(!match)continue;
    const direction=match[2].toLowerCase()==='in'?'input':match[2].toLowerCase()==='out'||match[2].toLowerCase()==='buffer'?'output':'inout';
    const type=match[3].replace(/\s*:=\s*[\s\S]*$/,'').trim(); const width=vhdlWidth(type);
    for(const name of match[1].split(',').map(value=>value.trim()).filter(Boolean))out.push({id:createId(),name,direction,type,width,anchor:makeAnchor(file,base,base+text.length,text)});
  }
  return out;
}

function parseVhdlGenerics(text:string,file:string,base:number):Generic[]{
  const out:Generic[]=[];
  for(const declaration of splitTopLevel(text,';')){
    const match=/^\s*([^:]+)\s*:\s*([\s\S]+)$/i.exec(declaration);if(!match)continue;const defaultMatch=/^([\s\S]*?)(?:\s*:=\s*([\s\S]+))?$/.exec(match[2].trim());
    for(const name of match[1].split(',').map(value=>value.trim()).filter(Boolean))out.push({id:createId(),name,type:defaultMatch?.[1].trim()||'integer',defaultValue:defaultMatch?.[2]?.trim(),anchor:makeAnchor(file,base,base+text.length,text)});
  }
  return out;
}

function parseVhdlSignals(declarations:string){
  const signals=new Map<string,{type:string;width?:string}>(); const spans:Array<{start:number;end:number}>=[];
  for(const match of declarations.matchAll(/\bsignal\s+([^:;]+)\s*:\s*([^;]+);/gi)){const type=match[2].replace(/\s*:=\s*[\s\S]*$/,'').trim();for(const name of match[1].split(',').map(value=>value.trim()))signals.set(name.toLowerCase(),{type,width:vhdlWidth(type)});spans.push({start:match.index!,end:match.index!+match[0].length});}
  for(const match of declarations.matchAll(/\bcomponent\s+[A-Za-z_]\w*[\s\S]*?\bend\s+component(?:\s+[A-Za-z_]\w*)?\s*;/gi))spans.push({start:match.index!,end:match.index!+match[0].length});
  return {signals,spans};
}

function parseVhdlInstances(concurrent:string,masked:string,file:string,offset:number,diagnostics:Diagnostic[]):RawInstance[]{
  const out:RawInstance[]=[]; const labelRx=/\b([A-Za-z_]\w*)\s*:\s*/g;
  for(let match=labelRx.exec(masked);match;match=labelRx.exec(masked)){
    const start=match.index; let cursor=labelRx.lastIndex; let library:string|undefined; let module=''; let architecture:string|undefined;
    const entity=/^entity\s+(?:(\w+)\.)?([A-Za-z_]\w*)(?:\s*\(\s*([A-Za-z_]\w*)\s*\))?/i.exec(masked.slice(cursor));
    if(entity){library=entity[1];module=entity[2];architecture=entity[3];cursor+=entity[0].length;}
    else {const component=/^(?:component\s+)?([A-Za-z_]\w*)/i.exec(masked.slice(cursor));if(!component)continue;module=component[1];if(['process','block','for','if','case','generate'].includes(module.toLowerCase()))continue;cursor+=component[0].length;}
    cursor=skipWs(masked,cursor); let parameters:Record<string,string>={}; let connections:RawConnection[]=[];
    const generic=/^generic\s+map\s*/i.exec(masked.slice(cursor));if(generic){cursor=skipWs(masked,cursor+generic[0].length);if(masked[cursor]==='('){const close=findBalanced(masked,cursor);parameters=parseAssociations(concurrent.slice(cursor+1,close));cursor=skipWs(masked,close+1);}}
    const port=/^port\s+map\s*/i.exec(masked.slice(cursor));if(!port)continue;cursor=skipWs(masked,cursor+port[0].length);if(masked[cursor]!=='(')continue;const close=findBalanced(masked,cursor);if(close<0)continue;connections=parseVhdlAssociations(concurrent.slice(cursor+1,close));const end=skipWs(masked,close+1);if(masked[end]!==';')continue;
    out.push({name:match[1],module,library,architecture,parameters,connections,anchor:makeAnchor(file,offset+start,offset+end+1,concurrent)});labelRx.lastIndex=end+1;
  }
  return out;
}

function parseVhdlAssociations(text:string):RawConnection[]{return splitTopLevel(text,',').map((chunk,index)=>{const arrow=findTopLevelString(chunk,'=>');return arrow>=0?{formal:chunk.slice(0,arrow).trim(),actual:chunk.slice(arrow+2).trim(),index}:{actual:chunk.trim(),index}}).filter(item=>item.actual);}
function parseAssociations(text:string):Record<string,string>{const out:Record<string,string>={};for(const chunk of splitTopLevel(text,',')){const named=/^\.([A-Za-z_$][\w$]*)\s*\(([\s\S]*)\)$/.exec(chunk.trim());if(named)out[named[1]]=named[2].trim();else{const arrow=findTopLevelString(chunk,'=>');if(arrow>=0)out[chunk.slice(0,arrow).trim()]=chunk.slice(arrow+2).trim();}}return out;}

function resolveHierarchy(units:RawUnit[],diagnostics:Diagnostic[],createBlackboxes:boolean){
  const modules=units.map(unit=>unit.module); const rawById=new Map(units.map(unit=>[unit.module.id,unit]));
  const byKey=new Map<string,ModuleModel>(); for(const module of modules)byKey.set(unitKey(module.library,module.name),module);
  const unresolved=new Set<string>();
  for(const unit of units){
    for(const raw of unit.rawInstances){
      let target=findTarget(byKey,raw.library,raw.module,unit.module.language);
      if(!target&&createBlackboxes){
        const inferredPorts=raw.connections.filter(connection=>connection.formal&&connection.formal!=='*').map(connection=>({id:createId(),name:connection.formal!,direction:'inout' as Direction,type:unit.module.language==='vhdl'?'std_logic':'logic'}));
        target={schemaVersion:2,id:createId(),name:raw.module,library:raw.library??'work',language:unit.module.language,kind:'blackbox',external:true,ports:uniqueBy(inferredPorts,port=>port.name.toLowerCase()),instances:[],nets:[],generics:[],fsms:[],truthTables:[],textBlocks:[],sourceFiles:[],source:{file:'<unresolved>',language:unit.module.language,unitName:raw.module,unitKind:'blackbox',ownership:'generated',originalHash:'',library:raw.library??'work',parser:'openhdl-structural'}};
        modules.push(target);byKey.set(unitKey(target.library,target.name),target);unresolved.add(raw.module);
        diagnostics.push({severity:'warning',code:'IMPORT_BLACKBOX',message:`Created an editable black-box definition for unresolved unit ${raw.module}.`,moduleId:unit.module.id,file:raw.anchor.file,line:raw.anchor.line});
      }
      const portDefinitions=target?.ports??raw.connections.map(connection=>({id:createId(),name:connection.formal??`port_${connection.index}`,direction:'inout' as Direction,type:'logic'}));
      const connections:Record<string,string>={};
      for(const connection of raw.connections){const formal=connection.formal&&connection.formal!=='*'?connection.formal:portDefinitions[connection.index]?.name;if(formal)connections[formal]=connection.actual;}
      const ports=portDefinitions.map(port=>({...port,id:createId(),anchor:undefined}));
      unit.module.instances.push({id:createId(),name:raw.name,module:target?.name??raw.module,library:target?.library??raw.library,position:{x:0,y:0},ports,parameters:raw.parameters,connections,anchor:raw.anchor});
    }
    buildNets(unit.module,unit.signals,diagnostics);
    autoLayout(unit.module);
  }
  return {modules,unresolved:[...unresolved]};
}

function buildNets(module:ModuleModel,signals:Map<string,{type:string;width?:string}>,diagnostics:Diagnostic[]){
  interface EndpointInfo {endpoint:NetEndpoint;direction:Direction;actual:string;port:Port;sourceKind:'top'|'instance'}
  const groups=new Map<string,EndpointInfo[]>();
  const add=(key:string,info:EndpointInfo)=>{const list=groups.get(key)??[];list.push(info);groups.set(key,list);};
  for(const port of module.ports)add(port.name.toLowerCase(),{endpoint:{portId:port.id},direction:port.direction,actual:port.name,port,sourceKind:'top'});
  for(const instance of module.instances)for(const port of instance.ports){const actual=instance.connections?.[port.name];const signal=actual&&simpleSignal(actual);if(!signal)continue;add(signal.toLowerCase(),{endpoint:{instanceId:instance.id,portId:port.id},direction:port.direction,actual,port,sourceKind:'instance'});}
  const nets:Net[]=[];
  for(const [key,endpoints] of groups){
    const connected=endpoints.filter(endpoint=>endpoint.sourceKind==='instance'||endpoints.length>1);if(connected.length<2)continue;
    const sources=connected.filter(endpoint=>endpoint.sourceKind==='top'?endpoint.direction==='input'||endpoint.direction==='inout':endpoint.direction==='output'||endpoint.direction==='inout');
    const sinks=connected.filter(endpoint=>endpoint.sourceKind==='top'?endpoint.direction==='output'||endpoint.direction==='inout':endpoint.direction==='input'||endpoint.direction==='inout');
    const source=sources[0]??connected[0]; const targets=sinks.filter(endpoint=>endpoint!==source); if(!targets.length)targets.push(...connected.filter(endpoint=>endpoint!==source));
    if(sources.length>1)diagnostics.push({severity:'warning',code:'IMPORT_MULTIPLE_DRIVERS',message:`Signal ${source.actual} in ${module.name} has ${sources.length} potential drivers. The first driver was selected for the diagram.`,moduleId:module.id,file:module.source?.file});
    const signal=signals.get(key); const portWidth=connected.find(endpoint=>endpoint.port.width)?.port.width;
    nets.push({id:createId(),name:source.actual,type:signal?.type,width:signal?.width??portWidth,from:source.endpoint,to:uniqueEndpoints(targets.map(target=>target.endpoint)),anchor:module.source?.body??module.anchor});
  }
  module.nets=nets;
}

function autoLayout(module:ModuleModel){
  const dependency=new Map<string,Set<string>>();const indegree=new Map(module.instances.map(instance=>[instance.id,0]));
  for(const instance of module.instances)dependency.set(instance.id,new Set());
  for(const net of module.nets){if(!net.from.instanceId)continue;for(const target of net.to){if(!target.instanceId||target.instanceId===net.from.instanceId)continue;const edges=dependency.get(net.from.instanceId)!;if(!edges.has(target.instanceId)){edges.add(target.instanceId);indegree.set(target.instanceId,(indegree.get(target.instanceId)??0)+1);}}}
  const levels=new Map<string,number>();let queue=module.instances.filter(instance=>(indegree.get(instance.id)??0)===0).map(instance=>instance.id);if(!queue.length)queue=module.instances.map(instance=>instance.id);
  while(queue.length){const id=queue.shift()!;const level=levels.get(id)??0;for(const next of dependency.get(id)??[]){levels.set(next,Math.max(levels.get(next)??0,level+1));indegree.set(next,(indegree.get(next)??1)-1);if(indegree.get(next)===0)queue.push(next);}}
  const rows=new Map<number,number>();for(const instance of module.instances){const level=levels.get(instance.id)??0;const row=rows.get(level)??0;instance.position={x:390+level*340,y:86+row*220};rows.set(level,row+1);}
}

function importSemanticDiagnostics(project:ProjectModel):Diagnostic[]{
  const diagnostics:Diagnostic[]=[];
  for(const module of project.modules){
    for(const instance of module.instances){
      for(const port of instance.ports){const actual=instance.connections?.[port.name];if(!actual)diagnostics.push({severity:'info',code:'IMPORT_OPEN_PORT',message:`${module.name}.${instance.name}.${port.name} is open or was not found in the source association.`,moduleId:module.id,objectId:instance.id,file:instance.anchor?.file,line:instance.anchor?.line});else if(!simpleSignal(actual)&&!isConstant(actual))diagnostics.push({severity:'info',code:'IMPORT_EXPRESSION_PORT',message:`Connection ${instance.name}.${port.name} uses expression "${truncate(actual,80)}"; it is preserved in HDL but not represented as a routed net.`,moduleId:module.id,objectId:instance.id,file:instance.anchor?.file,line:instance.anchor?.line});}
    }
    if(module.source&&module.textBlocks?.some(block=>block.content.trim()))diagnostics.push({severity:'info',code:'IMPORT_PRESERVED_BEHAVIOR',message:`Behavioral code in ${module.name} is preserved as an editable HDL block. Structural instances and simple nets are editable graphically.`,moduleId:module.id,file:module.source.file});
    for(const block of module.textBlocks??[])if(block.sourceAnchor&&block.userModified)diagnostics.push({severity:'warning',code:'IMPORT_LOCAL_OVERRIDE',message:`Local edits to ${module.name}.${block.name} were retained over the re-imported source block. Review and merge source changes before export.`,moduleId:module.id,objectId:block.id,file:block.sourceAnchor.file,line:block.sourceAnchor.line});
  }
  return diagnostics;
}

function selectTop(requested:string|undefined,candidates:string[],modules:ModuleModel[],diagnostics:Diagnostic[]){
  if(requested){const match=modules.find(module=>module.name.toLowerCase()===requested.toLowerCase()||module.id===requested);if(match)return match;diagnostics.push({severity:'warning',code:'IMPORT_TOP_NOT_FOUND',message:`Requested top unit ${requested} was not found; OpenHDL selected a top candidate automatically.`});}
  if(candidates.length>1)diagnostics.push({severity:'info',code:'IMPORT_MULTIPLE_TOPS',message:`Multiple top-level candidates were found: ${candidates.join(', ')}. ${candidates[0]} was selected.`});
  return modules.find(module=>module.name===candidates[0])??modules[0];
}
function sortTopCandidates(candidates:string[],modules:ModuleModel[]){const score=(name:string)=>{const module=modules.find(item=>item.name===name);return (/^top$/i.test(name)?10000:/(_top|top_)|soc/i.test(name)?5000:0)+(module?.instances.length??0)*10;};return [...candidates].sort((a,b)=>score(b)-score(a)||a.localeCompare(b));}
function findTarget(byKey:Map<string,ModuleModel>,library:string|undefined,name:string,parentLanguage:HDL){return byKey.get(unitKey(library,name))??byKey.get(unitKey('work',name))??[...byKey.values()].find(module=>(parentLanguage==='vhdl'?module.name.toLowerCase()===name.toLowerCase():module.name===name));}
function unitKey(library:string|undefined,name:string){return `${(library??'work').toLowerCase()}:${name.toLowerCase()}`;}
function deriveProjectName(files:Array<{path:string}>,top?:ModuleModel){if(top?.name)return top.name.replace(/_top$/i,'')||top.name;const first=files[0]?.path.split('/')[0];return first&&first!==files[0]?.path?first:'imported-hdl';}

function extractVhdlClause(text:string,keyword:string){const masked=maskSource(text,'vhdl');const match=new RegExp(`\\b${keyword}\\s*\\(`,'i').exec(masked);if(!match)return undefined;const open=match.index+match[0].lastIndexOf('(');const close=findBalanced(masked,open);return close<0?undefined:{text:text.slice(open+1,close),start:open+1,end:close};}
function findVhdlUnitEndRange(masked:string,kind:string,name:string,from:number){const patterns=[new RegExp(`\\bend\\s+${kind}\\s+${escapeRegExp(name)}\\s*;`,'ig'),new RegExp(`\\bend\\s+${escapeRegExp(name)}\\s*;`,'ig'),new RegExp(`\\bend\\s+${kind}\\s*;`,'ig'),/\bend\s*;/ig];let best:RegExpExecArray|undefined;for(const rx of patterns){rx.lastIndex=from;const match=rx.exec(masked);if(match&&(!best||match.index<best.index))best=match;}return best?{start:best.index,end:best.index+best[0].length}:undefined;}
function findVhdlUnitEnd(masked:string,kind:string,name:string,from:number){return findVhdlUnitEndRange(masked,kind,name,from)?.end??-1;}
function findVhdlTopBegin(masked:string,from:number,to:number){const rx=/\bbegin\b/gi;rx.lastIndex=from;const match=rx.exec(masked.slice(0,to));return match?.index??-1;}
function vhdlWidth(type:string){const match=/\(([^()]+?)\s+(downto|to)\s+([^()]+?)\)/i.exec(type);if(!match)return undefined;const left=match[1].trim(),right=match[3].trim();if(/^\d+$/.test(left)&&/^\d+$/.test(right))return String(Math.abs(Number(left)-Number(right))+1);if(match[2].toLowerCase()==='downto'&&right==='0'&&/^-?\s*1\s*\+/.test(left))return left;const m=/^(.+)\s*-\s*1$/.exec(left);if(match[2].toLowerCase()==='downto'&&right==='0'&&m)return m[1].trim();return `abs((${left})-(${right}))+1`;}
function rangeToWidth(range:string){const parts=/^([\s\S]+?):([\s\S]+)$/.exec(range.trim());if(!parts)return range.trim();const msb=parts[1].trim(),lsb=parts[2].trim();if(/^\d+$/.test(msb)&&/^\d+$/.test(lsb))return String(Math.abs(Number(msb)-Number(lsb))+1);const m=/^(.+)\s*-\s*1$/.exec(msb);if(lsb==='0'&&m)return m[1].trim();return `((${msb})-(${lsb})+1)`;}
function simpleSignal(expression:string){const value=expression.trim();const match=/^(?:\\([^\s]+)\s*|([A-Za-z_$][\w$]*))(?:\s*(?:\[[^\]]+\]|\([^()]+\)))?$/.exec(value);return match?.[1]??match?.[2];}
function isConstant(value:string){return /^\s*(?:\d+'[sS]?[bBoOdDhH][0-9a-fA-F_xXzZ?]+|'[01xXzZ]|\d+|open|null)\s*$/.test(value);}
function toDirection(value:string):Direction{return value.toLowerCase()==='input'?'input':value.toLowerCase()==='output'?'output':value.toLowerCase()==='in'?'input':value.toLowerCase()==='out'?'output':'inout';}

/** The source with comments, and unless told otherwise strings, replaced by spaces; every other character keeps its place. */
function maskSource(source:string,language:'verilog'|'vhdl',keepStrings=false){
  const chars=[...source];let state:'code'|'line'|'block'|'string'='code';let quote='';
  for(let i=0;i<chars.length;i++){
    const c=chars[i],n=chars[i+1];
    if(state==='line'){if(c==='\n')state='code';else chars[i]=' ';continue;}
    if(state==='block'){if(c==='*'&&n==='/'){chars[i]=chars[i+1]=' ';i++;state='code';}else if(c!=='\n')chars[i]=' ';continue;}
    if(state==='string'&&keepStrings){if(c==='\\'&&language==='verilog')i++;else if(c===quote)state='code';continue;}
    if(state==='string'){if(c==='\\'&&language==='verilog'){chars[i]=' ';if(n!=='\n')chars[i+1]=' ';i++;continue;}if(c===quote){chars[i]=' ';state='code';}else if(c!=='\n')chars[i]=' ';continue;}
    if(language==='vhdl'&&c==='-'&&n==='-'){chars[i]=chars[i+1]=' ';i++;state='line';continue;}
    if(language==='verilog'&&c==='/'&&n==='/'){chars[i]=chars[i+1]=' ';i++;state='line';continue;}
    if(language==='verilog'&&c==='/'&&n==='*'){chars[i]=chars[i+1]=' ';i++;state='block';continue;}
    if(c==='"'){quote=c;if(!keepStrings)chars[i]=' ';state='string';continue;}
  }
  return chars.join('');
}
function findBalanced(text:string,start:number,open='(',close=')'){let depth=0;for(let i=start;i<text.length;i++){if(text[i]===open)depth++;else if(text[i]===close){depth--;if(depth===0)return i;}}return -1;}
function findTopLevelSemicolon(text:string,start:number,end=text.length){let round=0,square=0,curly=0;for(let i=start;i<end;i++){const c=text[i];if(c==='(')round++;else if(c===')')round--;else if(c==='[')square++;else if(c===']')square--;else if(c==='{')curly++;else if(c==='}')curly--;else if(c===';'&&!round&&!square&&!curly)return i;}return -1;}
function findTopLevelDelimiter(text:string,start:number,delimiter:string){let round=0,square=0,curly=0;for(let i=start;i<text.length;i++){const c=text[i];if(c==='(')round++;else if(c===')')round--;else if(c==='[')square++;else if(c===']')square--;else if(c==='{')curly++;else if(c==='}')curly--;else if(c===delimiter&&!round&&!square&&!curly)return i;}return -1;}
function splitTopLevel(text:string,delimiter:string){const out:string[]=[];let start=0;while(start<=text.length){const next=findTopLevelDelimiter(text,start,delimiter);if(next<0){out.push(text.slice(start));break;}out.push(text.slice(start,next));start=next+delimiter.length;}return out;}
function findTopLevelChar(text:string,char:string){return findTopLevelDelimiter(text,0,char);}
function findTopLevelString(text:string,needle:string){let round=0,square=0,curly=0;for(let i=0;i<=text.length-needle.length;i++){const c=text[i];if(c==='(')round++;else if(c===')')round--;else if(c==='[')square++;else if(c===']')square--;else if(c==='{')curly++;else if(c==='}')curly--;if(!round&&!square&&!curly&&text.slice(i,i+needle.length)===needle)return i;}return -1;}
function skipWs(text:string,index:number){while(index<text.length&&/\s/.test(text[index]))index++;return index;}
function skipWsAndComma(text:string,index:number){while(index<text.length&&(/[\s,]/.test(text[index])))index++;return index;}
function findKeyword(text:string,keyword:string,start:number){const rx=new RegExp(`\\b${keyword}\\b`,'g');rx.lastIndex=start;return rx.exec(text)?.index??-1;}
function stripAttributes(text:string){return text.replace(/\(\*[\s\S]*?\*\)/g,' ');}
function removeSpans(text:string,spans:Array<{start:number;end:number}>){const chars=[...text];for(const span of spans)for(let i=Math.max(0,span.start);i<Math.min(chars.length,span.end);i++)if(chars[i]!=='\n')chars[i]=' ';return chars.join('').replace(/^[ \t]+$/gm,'').replace(/\n{3,}/g,'\n\n');}
function uniqueBy<T>(values:T[],key:(value:T)=>string){const seen=new Set<string>();return values.filter(value=>{const k=key(value);if(seen.has(k))return false;seen.add(k);return true;});}
function uniqueEndpoints(values:NetEndpoint[]){return uniqueBy(values,value=>`${value.instanceId??'$top'}:${value.portId}`);}
function normalizePath(value:string){return value.replace(/\\/g,'/').replace(/^\.\//,'');}
function makeAnchor(file:string,start:number,end:number,source:string):SourceAnchor{const before=source.slice(0,Math.max(0,start));const line=before.split('\n').length;const column=start-(before.lastIndexOf('\n')+1)+1;return {file,start,end,line,column};}
function diagAt(severity:Diagnostic['severity'],code:string,message:string,file:string,source:string,index:number):Diagnostic{const anchor=makeAnchor(file,index,index,source);return {severity,code,message,file,line:anchor.line,column:anchor.column};}
function hashText(value:string){let hash=0x811c9dc5;for(let i=0;i<value.length;i++){hash^=value.charCodeAt(i);hash=Math.imul(hash,0x01000193);}return (hash>>>0).toString(16).padStart(8,'0');}
function escapeRegExp(value:string){return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function truncate(value:string,max:number){return value.length<=max?value:`${value.slice(0,max-3)}...`;}
