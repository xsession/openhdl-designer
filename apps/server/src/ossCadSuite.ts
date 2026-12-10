import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';

export const OSS_TOOLS = [
  'yosys','yosys-slang','ghdl','iverilog','vvp','verilator','sby','eqy','mcy',
  'nextpnr-ice40','nextpnr-ecp5','nextpnr-gowin','nextpnr-nexus','nextpnr-machxo2',
  'icepack','ecppack','gowin_pack','openFPGALoader','openocd','dfu-util',
  'gtkwave','surfer','slang-driver','python3','tabbypy3'
] as const;

export interface ToolInfo {name:string;available:boolean;path?:string;version?:string;error?:string}
export interface SuiteInfo {provider:'oss-cad-suite'|'system';root?:string;bin?:string;environment?:string;tools:ToolInfo[]}

export function suiteRoot():string|undefined {
  const explicit=process.env.OSS_CAD_SUITE_ROOT?.trim();
  if(explicit) return path.resolve(explicit);
  const candidates=['/opt/oss-cad-suite',path.resolve('tools/oss-cad-suite'),path.resolve('.tools/oss-cad-suite')];
  return candidates.find(p=>requireExists(p));
}
function requireExists(p:string){try{return existsSync(p)}catch{return false}}
export function suiteEnvironment(base:NodeJS.ProcessEnv=process.env):NodeJS.ProcessEnv {
  const root=suiteRoot(); if(!root)return {...base};
  const bin=path.join(root,'bin');
  const python=path.join(root,'py3bin');
  return {...base,OSS_CAD_SUITE_ROOT:root,PATH:[bin,python,base.PATH].filter(Boolean).join(path.delimiter)};   // no LD_LIBRARY_PATH: the suite's launchers find their own libraries, and the system shell they run in must not load them
}
let detected:{at:number;info:Promise<SuiteInfo>}|undefined;
/** The tools found; asked again at most once a minute, since every tool is run for its version. */
export function detectSuite():Promise<SuiteInfo>{
  if(!detected||Date.now()-detected.at>60_000)detected={at:Date.now(),info:probeSuite()};
  return detected.info;
}
async function probeSuite():Promise<SuiteInfo>{
  const root=suiteRoot(); const env=suiteEnvironment();
  const tools=await Promise.all(OSS_TOOLS.map(name=>inspect(name,env)));
  return {provider:root?'oss-cad-suite':'system',root,bin:root?path.join(root,'bin'):undefined,environment:root?path.join(root,process.platform==='win32'?'environment.bat':'environment'):undefined,tools};
}
async function inspect(name:string,env:NodeJS.ProcessEnv):Promise<ToolInfo>{
  const exe=process.platform==='win32'&&!name.endsWith('.exe')?`${name}.exe`:name;
  const found=await which(exe,env.PATH??''); if(!found)return{name,available:false};
  for(const args of [['--version'],['-V'],['-v']]){const r=await capture(found,args,env,2500);if(r.code===0||r.output)return{name,available:true,path:found,version:r.output.split(/\r?\n/)[0]?.slice(0,240)}}
  return{name,available:true,path:found};
}
async function which(name:string,search:string){
  for(const dir of search.split(path.delimiter)){
    if(!dir)continue;
    const candidate=path.join(dir,name);
    try{
      const stat=await fs.stat(candidate);
      if(stat.isFile())return candidate;
    }catch{}
  }
}
function capture(command:string,args:string[],env:NodeJS.ProcessEnv,timeout:number):Promise<{code:number;output:string}>{
  return new Promise(resolve=>{
    let child;
    let out='';
    try{child=spawn(command,args,{env,shell:false});}
    catch{return resolve({code:-1,output:out});}
    const timer=setTimeout(()=>child.kill('SIGKILL'),timeout);
    child.stdout.on('data',d=>out+=d);
    child.stderr.on('data',d=>out+=d);
    child.on('error',()=>{clearTimeout(timer);resolve({code:-1,output:out})});
    child.on('close',c=>{clearTimeout(timer);resolve({code:c??-1,output:out.trim()})});
  });
}
