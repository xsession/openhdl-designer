import {importHDLProject} from './importer.js';
export * from './importer.js';
export * from './interconnect.js';
export * from './registers.js';
export * from './testbench.js';
export * from './constraints.js';
export * from './probe.js';
export * from './device.js';
export * from './vendor.js';
import { generateProbe } from './probe.js';
import { probeEnabled, probeTopName } from '@openhdl/model';
import {expandInterconnections} from './interconnect.js';
import {generateRegisterBank,generateCHeader,generateRegisterDoc} from './registers.js';
import {constraintFilesFor} from './constraints.js';
import {checkIntegrity} from '@openhdl/model';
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
 const ports=m.ports.map(p=>`  ${p.direction} ${svPortType(p)} ${p.name}`).join(',\n');
 const declaredText=[...(m.declarations??[]),...(m.textBlocks??[]).filter(b=>b.language!=='vhdl').map(b=>b.content)].join('\n').toLowerCase();
 const netDecls=m.nets.filter(n=>!m.ports.some(p=>p.name===n.name)&&!new RegExp(`\\b(?:wire|logic|reg|tri|bit|integer)\\s+(?:\\[[^;]+?\\]\\s*)?${safe(n.name).toLowerCase()}\\b`).test(declaredText)).map(n=>`  logic ${n.width?`[${normalizeWidth(n.width)}-1:0] `:''}${n.name};`).join('\n');
 const map=connectionMap(m);
 const instances=m.instances.map(i=>{const pm=i.parameters&&Object.keys(i.parameters).length?` #(${Object.entries(i.parameters).map(([k,v])=>`.${k}(${v})`).join(', ')})`:'';const ps=i.ports.map(p=>`    .${p.name}(${map.get(endpointKey({instanceId:i.id,portId:p.id}))??map.get(endpointKey({instanceId:i.id,portId:p.name}))??i.connections?.[p.name]??''})`).join(',\n');return `  ${i.module}${pm} ${i.name} (\n${ps}\n  );`;}).join('\n\n');
 const fsms=(m.fsms??[]).map(generateSystemVerilogFsm).join('\n\n');
 const tables=(m.truthTables??[]).map(generateSystemVerilogTruthTable).join('\n\n');
 const blocks=(m.textBlocks??[]).filter(b=>b.language!=='vhdl').map(b=>indent(b.content,2)).join('\n');
 const decls=(m.declarations??[]).map(x=>indent(x.trim(),2)).filter(Boolean).join('\n');
 return `${m.language==='systemverilog'?'`default_nettype none\n':''}module ${m.name}${params} (\n${ports}\n);\n${[decls,netDecls,fsms,tables,instances,blocks].filter(Boolean).join('\n\n')}\nendmodule\n${m.language==='systemverilog'?'`default_nettype wire\n':''}`;
}

export function generateSystemVerilogFsm(f:StateMachine):string {
 const type=`${safe(f.name)}_state_t`, state=`${safe(f.name)}_state`, next=`${safe(f.name)}_next`;
 const states=f.states.map(s=>safe(s.name)).join(', ');
 const initial=safe(f.states.find(s=>s.initial)?.name??f.states[0]?.name??'IDLE');
 const resetCond=f.reset ? (f.resetActive==='low'?`!${f.reset}`:f.reset):'1\'b0';
 const sens=f.reset&&f.resetAsync?`posedge ${f.clock} or ${f.resetActive==='low'?'negedge':'posedge'} ${f.reset}`:`posedge ${f.clock}`;
 // a transition does what its state says for leaving, its own action, then what its goal says for entering
 const say=(text?:string)=>{const t=text?.trim();return t?(/(;|\bend|\})$/.test(t)?t:`${t};`):'';};
 const cases=f.states.map(s=>{
   // one without a condition is what remains when no other is taken
   const out=f.transitions.filter(t=>t.from===s.id).sort((a,b)=>Number(!a.condition?.trim())-Number(!b.condition?.trim())||(a.priority??0)-(b.priority??0));
   let body=`      ${safe(s.name)}: begin\n`;
   if(s.during?.trim()) body+=`        ${say(s.during)}\n`;
   out.forEach((t,i)=>{const goal=f.states.find(x=>x.id===t.to);body+=`        ${i?'else ':''}if (${t.condition?.trim()||"1'b1"}) begin ${[`${next} = ${safe(goal?.name??initial)};`,say(s.exit),say(t.action),say(goal?.entry)].filter(Boolean).join(' ')} end\n`});
   return body+'      end';}).join('\n');
 // what the statements drive is 0 unless one of them says otherwise: no latches
 const driven=new Set([...f.states.flatMap(s=>[s.entry,s.during,s.exit]),...f.transitions.map(t=>t.action)].flatMap(text=>[...(text??'').replace(/\/\/.*|\/\*[\s\S]*?\*\//g,'').matchAll(/(?:^|[;)]|\bbegin\b|\belse\b)\s*([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)*=(?!=)/g)].map(m=>m[1])));
 const defaults=[...driven].map(name=>`    ${name} = '0;\n`).join('');
 return `  typedef enum logic [${Math.max(0,Math.ceil(Math.log2(Math.max(2,f.states.length)))-1)}:0] { ${states} } ${type};\n  ${type} ${state}, ${next};\n\n  always_ff @(${sens}) begin\n    if (${resetCond}) ${state} <= ${initial};\n    else ${state} <= ${next};\n  end\n\n  always_comb begin\n    ${next} = ${state};\n${defaults}    unique case (${state})\n${cases}\n      default: ${next} = ${initial};\n    endcase\n  end`;
}

function patternCondition(inputs:string[], row:TruthTable['rows'][number]){return inputs.map(i=>{const v=row.values[i];if(v==='-'||v==='x'||v===undefined)return null;return `${i} == ${v}`}).filter(Boolean).join(' && ')||"1'b1"}
export function generateSystemVerilogTruthTable(t:TruthTable):string {const defaults=t.outputs.map(o=>`    ${o} = ${t.defaultOutputs?.[o]??"'0"};`).join('\n'); const rows=t.rows.map((r,i)=>`    ${i?'else ':''}if (${patternCondition(t.inputs,r)}) begin ${t.outputs.map(o=>`${o} = ${r.values[o]??t.defaultOutputs?.[o]??"'0"};`).join(' ')} end`).join('\n');return `  always_comb begin : ${safe(t.name)}\n${defaults}\n${rows}\n  end`}

export function generateVhdl(m:ModuleModel):string {
 const dir=(d:string)=>d==='input'?'in':d==='output'?'out':'inout';
 const generics=(m.generics??[]).length?`  generic (\n${(m.generics??[]).map(g=>`    ${g.name} : ${g.type||'integer'}${g.defaultValue!==undefined?` := ${g.defaultValue}`:''}`).join(';\n')}\n  );\n`:'';
 const ports=m.ports.map(p=>`    ${p.name} : ${dir(p.direction)} ${vhdlType(p)}`).join(';\n');
 const map=connectionMap(m);
 const declarations=(m.declarations??[]).map(x=>indent(x.trim(),2)).filter(Boolean).join('\n');
 const declaredText=declarations.toLowerCase();
 const signals=m.nets.filter(n=>!m.ports.some(p=>p.name===n.name)&&!new RegExp(`\\bsignal\\s+[^;]*\\b${safe(n.name).toLowerCase()}\\b`).test(declaredText)).map(n=>`  signal ${n.name} : ${n.type|| (n.width?`std_logic_vector(${normalizeWidth(n.width)}-1 downto 0)`:'std_logic')};`).join('\n');
 const instances=m.instances.map(i=>`  ${i.name}: entity work.${i.module}${i.parameters&&Object.keys(i.parameters).length?`\n    generic map (${Object.entries(i.parameters).map(([k,v])=>`${k} => ${v}`).join(', ')})`:''}\n    port map (\n${i.ports.map(p=>`      ${p.name} => ${map.get(endpointKey({instanceId:i.id,portId:p.id}))??i.connections?.[p.name]??''}`).join(',\n')}\n    );`).join('\n\n');
 return `library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\n\nentity ${m.name} is\n${generics}  port (\n${ports}\n  );\nend entity;\n\narchitecture rtl of ${m.name} is\n${[declarations,signals].filter(Boolean).join('\n')}\nbegin\n${instances}\n${(m.textBlocks??[]).filter(b=>b.language==='vhdl').map(b=>indent(b.content,2)).join('\n')}\nend architecture;\n`;
}
function vhdlType(p:Port){if(p.type&&p.type!=='logic')return p.type;return p.width?`std_logic_vector(${normalizeWidth(p.width)}-1 downto 0)`:'std_logic'}
const indent=(s:string,n:number)=>s.split('\n').map(x=>' '.repeat(n)+x).join('\n');
export function generate(m:ModuleModel,project?:ProjectModel):string { const x=project?expandInterconnections(project,m):m; return x.language==='vhdl'?generateVhdl(x):generateSystemVerilog(x); }
export const hdlFileName=(m:ModuleModel)=>`${m.name}.${m.language==='vhdl'?'vhd':m.language==='verilog'?'v':'sv'}`;
/** Only the HDL of the design units. */
export function generateHdlFiles(project:ProjectModel):Record<string,string>{const out:Record<string,string>={};for(const m of project.modules)out[hdlFileName(m)]=generate(m,project);return out}
/** Everything a project produces: HDL, register banks, C headers, register pages and constraint files. */
export function generateProject(project:ProjectModel):Record<string,string>{
 const out=generateHdlFiles(project);
 for(const m of project.modules){
  if(!(m.memoryMaps??[]).length)continue;
  for(const map of m.memoryMaps??[]){if(map.addressBlocks.some(b=>b.registers.length))out[`regs/${m.name}_${map.name}_regs.sv`]=generateRegisterBank(map,{moduleName:`${m.name}_${map.name}_regs`,bus:registerBusOf(m,map.name)})}
  out[`include/${m.name}_regs.h`]=generateCHeader(m);out[`doc/${m.name}_registers.md`]=generateRegisterDoc(m);
 }
 for(const [name,text] of Object.entries(constraintFilesFor(project)))out[`constraints/${name}`]=text;
 if(probeEnabled(project)){const probe=generateProbe(project);if(probe)out[`debug/${probeTopName(project)}.sv`]=probe;}
 return out}
/** The bus front end of a register bank: the bus of the slave interface that points at the map. */
export function registerBusOf(m:ModuleModel,mapName:string){const type=(m.busInterfaces??[]).find(i=>i.memoryMapRef===mapName)?.busType??'';const name=type.split(':')[2];return (['apb4','axi4lite','wishbone','avalon_mm'] as const).find(b=>b===name)??'apb4'}

export interface ParsedModule {module:ModuleModel; diagnostics:Diagnostic[]}
export function parseModule(source:string, file='memory.sv'):ParsedModule {
 const result=importHDLProject([{path:file,content:source}],{projectName:'imported-unit',embedSources:true});
 const module=result.project.modules.find(item=>item.kind!=='blackbox')??result.project.modules[0]??{schemaVersion:2,id:createId(),name:'unknown',language:'systemverilog',kind:'text',ports:[],instances:[],nets:[]};
 return {module,diagnostics:result.diagnostics};
}

export function parseModuleHeaders(source:string):Array<{name:string;language:'vhdl'|'verilog'}>{
 const out:Array<{name:string;language:'vhdl'|'verilog'}>=[];
 for(const x of source.matchAll(/\bmodule\s+(?:automatic\s+|static\s+)?([A-Za-z_$][\w$]*)/g))out.push({name:x[1],language:'verilog'});
 for(const x of source.matchAll(/\bentity\s+([A-Za-z_]\w*)\s+is/gi))out.push({name:x[1],language:'vhdl'});
 return out;
}

export function analyzeProject(project:ProjectModel):Diagnostic[]{const d=[...validateProject(project),...checkIntegrity(project)];for(const m of project.modules){for(const t of m.truthTables??[])d.push(...analyzeTruthTable(t,m.id));for(const n of m.nets)if(n.to.length===0)d.push({severity:'warning',code:'UNCONNECTED_NET',message:`Net ${n.name} has no sinks`,moduleId:m.id,objectId:n.id});}return d}
export function analyzeTruthTable(t:TruthTable,moduleId?:string):Diagnostic[]{const d:Diagnostic[]=[]; const seen=new Map<string,string>();for(const r of t.rows){const key=t.inputs.map(i=>r.values[i]??'-').join('|');if(seen.has(key))d.push({severity:'warning',code:'TABLE_OVERLAP',message:`Truth table ${t.name} contains duplicate/overlapping pattern ${key}`,moduleId,objectId:r.id});seen.set(key,r.id)}const binary=t.inputs.length<=16; if(binary){const covered=new Set<string>();for(let x=0;x<2**t.inputs.length;x++){const bits=x.toString(2).padStart(t.inputs.length,'0');if(t.rows.some(r=>t.inputs.every((i,j)=>['-', 'x',bits[j]].includes(String(r.values[i]??'-').toLowerCase()))))covered.add(bits)}if(covered.size<2**t.inputs.length)d.push({severity:'info',code:'TABLE_INCOMPLETE',message:`Truth table ${t.name} covers ${covered.size}/${2**t.inputs.length} binary input combinations`,moduleId,objectId:t.id})}return d}
