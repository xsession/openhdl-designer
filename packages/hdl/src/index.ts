import type {Diagnostic, HDL, ModuleModel, NetEndpoint, Port, ProjectModel, StateMachine, TruthTable} from '@openhdl/model';
import {createId, validateProject} from '@openhdl/model';

const svRange=(p:{width?:string})=>p.width?`[${normalizeWidth(p.width)}-1:0] `:'';
const normalizeWidth=(w:string)=>/^\d+$/.test(w.trim())?w.trim():`(${w.trim()})`;
const safe=(s:string)=>s.replace(/[^A-Za-z0-9_]/g,'_');
const endpointKey=(e:NetEndpoint)=>`${e.instanceId??'$top'}:${e.portId}`;

function connectionMap(m:ModuleModel){const map=new Map<string,string>(); for(const n of m.nets){map.set(endpointKey(n.from),n.name);for(const t of n.to)map.set(endpointKey(t),n.name)} return map}
function svPortType(p:Port){const base=p.type?.trim()||'logic';return `${base} ${svRange(p)}`.replace(/\s+/g,' ').trim()}

export function generateSystemVerilog(m:ModuleModel):string {
 const params=(m.generics??[]).length?` #(
${(m.generics??[]).map(g=>`  parameter ${g.type||'int'} ${g.name}${g.defaultValue!==undefined?` = ${g.defaultValue}`:''}`).join(',\n')}
)`:'';
 const ports=m.ports.map(p=>`  ${p.direction} ${svPortType(p)}${p.name}`).join(',\n');
 const netDecls=m.nets.filter(n=>!m.ports.some(p=>p.name===n.name)).map(n=>`  logic ${n.width?`[${normalizeWidth(n.width)}-1:0] `:''}${n.name};`).join('\n');
 const map=connectionMap(m);
 const instances=m.instances.map(i=>{const pm=i.parameters&&Object.keys(i.parameters).length?` #(${Object.entries(i.parameters).map(([k,v])=>`.${k}(${v})`).join(', ')})`:'';const ps=i.ports.map(p=>`    .${p.name}(${map.get(endpointKey({instanceId:i.id,portId:p.id}))??map.get(endpointKey({instanceId:i.id,portId:p.name}))??''})`).join(',\n');return `  ${i.module}${pm} ${i.name} (\n${ps}\n  );`;}).join('\n\n');
 const fsms=(m.fsms??[]).map(generateSystemVerilogFsm).join('\n\n');
 const tables=(m.truthTables??[]).map(generateSystemVerilogTruthTable).join('\n\n');
 const blocks=(m.textBlocks??[]).filter(b=>b.language!=='vhdl').map(b=>indent(b.content,2)).join('\n');
 const decls=(m.declarations??[]).map(x=>`  ${x}`).join('\n');
 return `${m.language==='systemverilog'?'`default_nettype none\n':''}module ${m.name}${params} (\n${ports}\n);\n${[decls,netDecls,fsms,tables,instances,blocks].filter(Boolean).join('\n\n')}\nendmodule\n${m.language==='systemverilog'?'`default_nettype wire\n':''}`;
}

export function generateSystemVerilogFsm(f:StateMachine):string {
 const type=`${safe(f.name)}_state_t`, state=`${safe(f.name)}_state`, next=`${safe(f.name)}_next`;
 const states=f.states.map(s=>safe(s.name)).join(', ');
 const initial=safe(f.states.find(s=>s.initial)?.name??f.states[0]?.name??'IDLE');
 const resetCond=f.reset ? (f.resetActive==='low'?`!${f.reset}`:f.reset):'1\'b0';
 const sens=f.reset&&f.resetAsync?`posedge ${f.clock} or ${f.resetActive==='low'?'negedge':'posedge'} ${f.reset}`:`posedge ${f.clock}`;
 const cases=f.states.map(s=>{const transitions=f.transitions.filter(t=>t.from===s.id).sort((a,b)=>(a.priority??0)-(b.priority??0)); let body=`      ${safe(s.name)}: begin\n`;
   if(s.during) body+=`        ${s.during}\n`; transitions.forEach((t,i)=>{const target=safe(f.states.find(x=>x.id===t.to)?.name??initial);body+=`        ${i?'else ':''}if (${t.condition||"1'b1"}) begin ${next} = ${target};${t.action?` ${t.action}`:''} end\n`}); return body+'      end';}).join('\n');
 return `  typedef enum logic [${Math.max(0,Math.ceil(Math.log2(Math.max(2,f.states.length)))-1)}:0] { ${states} } ${type};\n  ${type} ${state}, ${next};\n\n  always_ff @(${sens}) begin\n    if (${resetCond}) ${state} <= ${initial};\n    else ${state} <= ${next};\n  end\n\n  always_comb begin\n    ${next} = ${state};\n    unique case (${state})\n${cases}\n      default: ${next} = ${initial};\n    endcase\n  end`;
}

function patternCondition(inputs:string[], row:TruthTable['rows'][number]){return inputs.map(i=>{const v=row.values[i];if(v==='-'||v==='x'||v===undefined)return null;return `${i} == ${v}`}).filter(Boolean).join(' && ')||"1'b1"}
export function generateSystemVerilogTruthTable(t:TruthTable):string {const defaults=t.outputs.map(o=>`    ${o} = ${t.defaultOutputs?.[o]??"'0"};`).join('\n'); const rows=t.rows.map((r,i)=>`    ${i?'else ':''}if (${patternCondition(t.inputs,r)}) begin ${t.outputs.map(o=>`${o} = ${r.values[o]??t.defaultOutputs?.[o]??"'0"};`).join(' ')} end`).join('\n');return `  always_comb begin : ${safe(t.name)}\n${defaults}\n${rows}\n  end`}

export function generateVhdl(m:ModuleModel):string {
 const dir=(d:string)=>d==='input'?'in':d==='output'?'out':'inout';
 const generics=(m.generics??[]).length?`  generic (\n${(m.generics??[]).map(g=>`    ${g.name} : ${g.type||'integer'}${g.defaultValue!==undefined?` := ${g.defaultValue}`:''}`).join(';\n')}\n  );\n`:'';
 const ports=m.ports.map(p=>`    ${p.name} : ${dir(p.direction)} ${vhdlType(p)}`).join(';\n');
 const map=connectionMap(m);
 const signals=m.nets.filter(n=>!m.ports.some(p=>p.name===n.name)).map(n=>`  signal ${n.name} : ${n.type|| (n.width?`std_logic_vector(${normalizeWidth(n.width)}-1 downto 0)`:'std_logic')};`).join('\n');
 const instances=m.instances.map(i=>`  ${i.name}: entity work.${i.module}${i.parameters&&Object.keys(i.parameters).length?`\n    generic map (${Object.entries(i.parameters).map(([k,v])=>`${k} => ${v}`).join(', ')})`:''}\n    port map (\n${i.ports.map(p=>`      ${p.name} => ${map.get(endpointKey({instanceId:i.id,portId:p.id}))??''}`).join(',\n')}\n    );`).join('\n\n');
 return `library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\n\nentity ${m.name} is\n${generics}  port (\n${ports}\n  );\nend entity;\n\narchitecture rtl of ${m.name} is\n${signals}\nbegin\n${instances}\n${(m.textBlocks??[]).filter(b=>b.language==='vhdl').map(b=>indent(b.content,2)).join('\n')}\nend architecture;\n`;
}
function vhdlType(p:Port){if(p.type&&p.type!=='logic')return p.type;return p.width?`std_logic_vector(${normalizeWidth(p.width)}-1 downto 0)`:'std_logic'}
const indent=(s:string,n:number)=>s.split('\n').map(x=>' '.repeat(n)+x).join('\n');
export function generate(m:ModuleModel):string { return m.language==='vhdl'?generateVhdl(m):generateSystemVerilog(m); }
export function generateProject(project:ProjectModel):Record<string,string>{const out:Record<string,string>={};for(const m of project.modules)out[`${m.name}.${m.language==='vhdl'?'vhd':m.language==='verilog'?'v':'sv'}`]=generate(m);return out}

export interface ParsedModule {module:ModuleModel; diagnostics:Diagnostic[]}
export function parseModule(source:string, file='memory.sv'):ParsedModule {
 const lang:HDL=/\bentity\s+/i.test(source)?'vhdl':/\bmodule\s+/i.test(source)?'systemverilog':'systemverilog';
 return lang==='vhdl'?parseVhdl(source,file):parseVerilog(source,file);
}
function parseVerilog(source:string,file:string):ParsedModule{
 const diagnostics:Diagnostic[]=[]; const mm=/\bmodule\s+([A-Za-z_]\w*)\s*(?:#\s*\([\s\S]*?\))?\s*\(([\s\S]*?)\)\s*;/m.exec(source); if(!mm) return {module:{schemaVersion:2,id:createId(),name:'unknown',language:'systemverilog',kind:'text',ports:[],instances:[],nets:[],sourceFiles:[file]},diagnostics:[{severity:'error',code:'PARSE_MODULE',message:'No Verilog/SystemVerilog module declaration found',file}]};
 const ports:Port[]=[]; const portText=mm[2]; const rx=/(input|output|inout)\s+(?:(?:wire|reg|logic|signed|unsigned)\s+)*?(?:\[([^\]]+)\]\s*)?([A-Za-z_]\w*)/g; for(const x of portText.matchAll(rx)){const width=x[2]?rangeToWidth(x[2]):undefined;ports.push({id:createId(),name:x[3],direction:x[1] as any,type:'logic',width})}
 const module:ModuleModel={schemaVersion:2,id:createId(),name:mm[1],language:'systemverilog',kind:'text',ports,instances:[],nets:[],sourceFiles:[file],textBlocks:[{id:createId(),name:'imported',language:'systemverilog',content:source,placement:'architecture'}]}; return {module,diagnostics};
}
function parseVhdl(source:string,file:string):ParsedModule{
 const em=/\bentity\s+([A-Za-z_]\w*)\s+is([\s\S]*?)end(?:\s+entity)?/i.exec(source); if(!em)return {module:{schemaVersion:2,id:createId(),name:'unknown',language:'vhdl',kind:'text',ports:[],instances:[],nets:[],sourceFiles:[file]},diagnostics:[{severity:'error',code:'PARSE_ENTITY',message:'No VHDL entity declaration found',file}]}; const ports:Port[]=[]; const pm=/\bport\s*\(([\s\S]*?)\)\s*;/i.exec(em[2]); if(pm)for(const decl of pm[1].split(';')){const x=/\s*([A-Za-z_]\w*)\s*:\s*(in|out|inout)\s+(.+)/i.exec(decl);if(x)ports.push({id:createId(),name:x[1],direction:x[2].toLowerCase()==='in'?'input':x[2].toLowerCase()==='out'?'output':'inout',type:x[3].trim()})} return {module:{schemaVersion:2,id:createId(),name:em[1],language:'vhdl',kind:'text',ports,instances:[],nets:[],sourceFiles:[file],textBlocks:[{id:createId(),name:'imported',language:'vhdl',content:source,placement:'architecture'}]},diagnostics:[]}
}
function rangeToWidth(r:string){const m=/(\d+)\s*:\s*(\d+)/.exec(r);return m?String(Math.abs(Number(m[1])-Number(m[2]))+1):r}
export function parseModuleHeaders(source:string):Array<{name:string;language:'vhdl'|'verilog'}>{const out:Array<{name:string;language:'vhdl'|'verilog'}>=[];for(const x of source.matchAll(/\bmodule\s+([A-Za-z_]\w*)/g))out.push({name:x[1],language:'verilog'});for(const x of source.matchAll(/\bentity\s+([A-Za-z_]\w*)\s+is/gi))out.push({name:x[1],language:'vhdl'});return out}

export function analyzeProject(project:ProjectModel):Diagnostic[]{const d=validateProject(project);for(const m of project.modules){for(const t of m.truthTables??[])d.push(...analyzeTruthTable(t,m.id));for(const n of m.nets)if(n.to.length===0)d.push({severity:'warning',code:'UNCONNECTED_NET',message:`Net ${n.name} has no sinks`,moduleId:m.id,objectId:n.id});}return d}
export function analyzeTruthTable(t:TruthTable,moduleId?:string):Diagnostic[]{const d:Diagnostic[]=[]; const seen=new Map<string,string>();for(const r of t.rows){const key=t.inputs.map(i=>r.values[i]??'-').join('|');if(seen.has(key))d.push({severity:'warning',code:'TABLE_OVERLAP',message:`Truth table ${t.name} contains duplicate/overlapping pattern ${key}`,moduleId,objectId:r.id});seen.set(key,r.id)}const binary=t.inputs.length<=16; if(binary){const covered=new Set<string>();for(let x=0;x<2**t.inputs.length;x++){const bits=x.toString(2).padStart(t.inputs.length,'0');if(t.rows.some(r=>t.inputs.every((i,j)=>['-', 'x',bits[j]].includes(String(r.values[i]??'-').toLowerCase()))))covered.add(bits)}if(covered.size<2**t.inputs.length)d.push({severity:'info',code:'TABLE_INCOMPLETE',message:`Truth table ${t.name} covers ${covered.size}/${2**t.inputs.length} binary input combinations`,moduleId,objectId:t.id})}return d}
