import Fastify from 'fastify';
import cors from '@fastify/cors';
import staticPlugin from '@fastify/static';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {analyzeProject, generate, generateProject, importHDLProject, importVendorProject, exportVendorProject, parseModule, type HDLSourceFile, type ImportOptions} from '@openhdl/hdl';
import {migrateProject, type ProjectModel} from '@openhdl/model';
import {detectSuite,suiteEnvironment,OSS_TOOLS} from './ossCadSuite.js';
import {lint,simulate,synthesize} from './flows.js';
import {clockCrossings} from './crossings.js';
import {listTargets,startDebug,stepDebug,forceDebug,spiDebug,waveDebug,stopDebug,stopAllDebug} from './debug.js';
import {pinConfigurator} from './pinConfigurator.js';
import {exportLibrary,importDocuments} from '@openhdl/ipxact';

const app=Fastify({logger:process.env.OPENHDL_LOG!=='0',bodyLimit:Number(process.env.OPENHDL_BODY_LIMIT??100*1024*1024)});
await app.register(cors,{origin:true});
const root=path.resolve(process.env.OPENHDL_DATA??'data');
const webRoot=path.resolve(process.env.OPENHDL_WEB??'apps/web/dist');
await fs.mkdir(root,{recursive:true});
const safe=(p:string)=>{const r=path.resolve(root,p||'.');if(r!==root&&!r.startsWith(root+path.sep))throw new Error('unsafe path');return r};
const jsonFile=(p:string)=>p.endsWith('.ohdl.json')?p:`${p}.ohdl.json`;
const importRoots=[root,...(process.env.OPENHDL_IMPORT_ROOTS??'').split(path.delimiter).map(value=>value.trim()).filter(Boolean).map(value=>path.resolve(value))];

app.get('/api/health',async()=>({ok:true,mode:'offline',version:'0.8.0',dataRoot:root,toolchain:(await detectSuite()).provider}));
app.get('/api/toolchains/oss-cad-suite',async()=>detectSuite());
app.post('/api/hdl/generate',async(req)=>{const b=req.body as any;return{source:generate(b.module,b.project?migrateProject(b.project):undefined)}});
app.post('/api/hdl/generate-project',async(req)=>({files:generateProject(migrateProject((req.body as any).project))}));
app.post('/api/hdl/parse',async(req)=>parseModule(String((req.body as any).source??''),String((req.body as any).file??'memory.sv')));
app.post('/api/hdl/import-project',async(req)=>{const b=req.body as any;return importHDLProject(normalizeVirtualFiles(b.files),normalizeImportOptions(b.options,b.currentProject));});
app.post('/api/hdl/reimport-project',async(req)=>{const b=req.body as any;return importHDLProject(normalizeVirtualFiles(b.files),normalizeImportOptions(b.options,b.project));});
app.post('/api/hdl/import-directory',async(req)=>{const b=req.body as any;const directory=safeImport(String(b.path??'.'));const files=await scanHDLDirectory(directory,b.options?.exclude??[]);return importHDLProject(files,normalizeImportOptions({...b.options,roots:[directory]},b.currentProject));});
app.post('/api/vendor/import',async(req,reply)=>{const b=req.body as any;try{return importVendorProject(normalizeVirtualFiles(b.files),b.path?String(b.path):undefined)}catch(e){return reply.code(400).send({error:(e as Error).message})}});
app.post('/api/vendor/export',async(req,reply)=>{const b=req.body as any;try{return exportVendorProject(migrateProject(b.project),b.tool,b.device)}catch(e){return reply.code(400).send({error:(e as Error).message})}});
app.get('/api/hdl/import-capabilities',async()=>({languages:['vhdl','verilog','systemverilog'],extensions:['.vhd','.vhdl','.v','.vh','.sv','.svh'],embeddedParser:'openhdl-structural',externalValidation:(await detectSuite()).tools.filter(tool=>tool.available&&['ghdl','surelog','slang','verilator','iverilog','yosys'].includes(tool.name)).map(tool=>({name:tool.name,path:tool.path,version:tool.version}))}));
app.post('/api/analyze',async(req)=>({diagnostics:analyzeProject(migrateProject((req.body as any).project))}));
app.post('/api/project/save',async(req)=>{const b=req.body as any;const project=migrateProject(b.project);project.revision=(project.revision??0)+1;const target=safe(jsonFile(b.path??`${project.name}/project`));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,JSON.stringify(project,null,2));return{ok:true,path:path.relative(root,target),revision:project.revision}});
app.get('/api/project/*',async(req)=>migrateProject(JSON.parse(await fs.readFile(safe((req.params as any)['*']),'utf8'))));
app.get('/api/projects',async()=>({projects:await discover(root)}));
app.delete('/api/project/*',async(req)=>{await fs.rm(safe((req.params as any)['*']),{recursive:true,force:true});return{ok:true}});
app.post('/api/export',async(req)=>{const b=req.body as any;const project=migrateProject(b.project);const dir=safe(b.directory??`${project.name}/generated`);await fs.mkdir(dir,{recursive:true});const files:Record<string,string>={...generateProject(project)};if(b.ipxact!==false)for(const [name,xml] of Object.entries(exportLibrary(project)))files[`ipxact/${name}`]=xml;for(const [name,source] of Object.entries(files)){const target=safe(path.join(path.relative(root,dir),name));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,source)}return{ok:true,directory:path.relative(root,dir),files:Object.keys(files)}});
const workRoot=path.join(root,'.work');
app.post('/api/lint',async(req)=>lint(migrateProject((req.body as any).project),workRoot));
app.post('/api/crossings',async(req)=>clockCrossings(migrateProject((req.body as any).project),workRoot));
app.post('/api/sim/run',async(req)=>{const b=req.body as any;return simulate(migrateProject(b.project),workRoot,Number(b.timeoutMs??120000))});
app.post('/api/synth/run',async(req)=>{const b=req.body as any;return synthesize(migrateProject(b.project),workRoot,{placeAndRoute:b.placeAndRoute!==false,timeoutMs:Number(b.timeoutMs??300000)})});
app.get('/api/debug/targets',async()=>listTargets());
app.post('/api/debug/start',async(req)=>{const b=req.body as any;const project=migrateProject(b.project);return startDebug(project,workRoot,b.target==='hardware'?'hardware':'emulator')});
app.post('/api/debug/step',async(req,reply)=>{const b=req.body as any;try{return await stepDebug(String(b.id),Number(b.ns??0))}catch(e){return reply.code(409).send({error:(e as Error).message})}});
app.post('/api/debug/force',async(req,reply)=>{const b=req.body as any;try{return await forceDebug(String(b.id),String(b.pin),String(b.value))}catch(e){return reply.code(409).send({error:(e as Error).message})}});
app.post('/api/debug/spi',async(req,reply)=>{const b=req.body as any;try{return await spiDebug(String(b.id),{sclk:String(b.sclk),mosi:String(b.mosi),miso:String(b.miso),cs:b.cs?String(b.cs):undefined,mode:Number(b.mode??0),bits:Number(b.bits??16),word:Number(b.word??0)>>>0,halfNs:Number(b.halfNs??500)})}catch(e){return reply.code(409).send({error:(e as Error).message})}});
app.post('/api/debug/wave',async(req,reply)=>{try{return await waveDebug(String((req.body as any).id))}catch(e){return reply.code(409).send({error:(e as Error).message})}});
app.post('/api/debug/stop',async(req)=>stopDebug(String((req.body as any).id)));
const pins=await pinConfigurator();
app.get('/api/pin-configurator',async()=>({available:!!pins.web,looked:pins.looked}));
if(pins.web)await app.register(staticPlugin,{root:pins.web,prefix:'/api/pin-configurator/',decorateReply:false});
app.post('/api/ipxact/export',async(req)=>({files:exportLibrary(migrateProject((req.body as any).project))}));
app.post('/api/ipxact/import',async(req)=>{const b=req.body as any;return importDocuments(migrateProject(b.project),normalizeVirtualFiles(b.files).map(f=>({path:f.path,content:f.content})))});
app.post('/api/tool/run',async(req,reply)=>{const b=req.body as any;const project=migrateProject(b.project);const cfg=project.toolchains?.[b.name];if(!cfg)return reply.code(404).send({error:`Unknown toolchain ${b.name}`});if(!allowed(cfg.command))return reply.code(403).send({error:`Command is not allowed: ${cfg.command}`});return await runTool(cfg.command,cfg.args??[],safe(cfg.cwd??'.'),cfg.env??{},Number(b.timeoutMs??120000))});

if(await exists(webRoot)){await app.register(staticPlugin,{root:webRoot,prefix:'/'});app.setNotFoundHandler((req,reply)=>req.url.startsWith('/api/')?reply.code(404).send({error:'not found'}):reply.sendFile('index.html'))}
await app.listen({host:process.env.OPENHDL_HOST??'0.0.0.0',port:Number(process.env.OPENHDL_PORT??process.env.PORT??4310)});


function normalizeVirtualFiles(value:any):HDLSourceFile[]{
 if(!Array.isArray(value))throw new Error('files must be an array');
 if(value.length>10000)throw new Error('The import contains more than 10,000 files. Split the project or raise the server-side limit intentionally.');
 let bytes=0;
 return value.map((file:any)=>{const content=String(file.content??'');bytes+=Buffer.byteLength(content);if(bytes>100*1024*1024)throw new Error('The import exceeds the 100 MiB virtual-file limit.');return{path:String(file.path??file.name??'memory.sv'),content,language:file.language,library:file.library}});
}
function normalizeImportOptions(value:any,currentProject?:ProjectModel):ImportOptions{return{projectName:value?.projectName,top:value?.top,includeDirs:Array.isArray(value?.includeDirs)?value.includeDirs.map(String):[],defines:value?.defines&&typeof value.defines==='object'?value.defines:{},roots:Array.isArray(value?.roots)?value.roots.map(String):undefined,embedSources:value?.embedSources!==false,preserveOriginal:value?.preserveOriginal!==false,createBlackboxes:value?.createBlackboxes!==false,currentProject:currentProject?migrateProject(currentProject):undefined}}
function safeImport(requested:string){const resolved=path.resolve(requested);if(!importRoots.some(base=>resolved===base||resolved.startsWith(base+path.sep)))throw new Error(`Import path is outside OPENHDL_IMPORT_ROOTS: ${resolved}`);return resolved}
async function scanHDLDirectory(directory:string,extraExclude:string[]):Promise<HDLSourceFile[]>{
 const out:HDLSourceFile[]=[];const ignored=new Set(['.git','.svn','.hg','node_modules','.pnpm-store','.cache','.venv','__pycache__','dist']);const exclude=extraExclude.map(pattern=>new RegExp(pattern));let bytes=0;
 const visit=async(dir:string)=>{for(const entry of await fs.readdir(dir,{withFileTypes:true})){if(entry.isDirectory()&&ignored.has(entry.name))continue;const absolute=path.join(dir,entry.name);const relative=path.relative(directory,absolute).replaceAll(path.sep,'/');if(exclude.some(rx=>rx.test(relative)))continue;if(entry.isDirectory()){await visit(absolute);continue;}if(!/\.(vhd|vhdl|v|vh|sv|svh)$/i.test(entry.name))continue;const content=await fs.readFile(absolute,'utf8');bytes+=Buffer.byteLength(content);if(bytes>100*1024*1024)throw new Error('HDL source import exceeded 100 MiB.');out.push({path:relative,content});if(out.length>10000)throw new Error('HDL source import exceeded 10,000 files.');}};await visit(directory);return out;
}

async function exists(p:string){try{await fs.access(p);return true}catch{return false}}
async function discover(dir:string,prefix=''):Promise<Array<{path:string;name:string;modified:string}>>{const out:Array<{path:string;name:string;modified:string}>=[];for(const e of await fs.readdir(dir,{withFileTypes:true})){const rel=path.join(prefix,e.name);if(e.isDirectory()){if(e.name==='.work')continue;out.push(...await discover(path.join(dir,e.name),rel))}else if(e.name.endsWith('.ohdl.json')){const stat=await fs.stat(path.join(dir,e.name));out.push({path:rel,name:e.name.replace('.ohdl.json',''),modified:stat.mtime.toISOString()})}}return out.sort((a,b)=>b.modified.localeCompare(a.modified))}
function allowed(command:string){const defaults=[...OSS_TOOLS,'nvc','nextpnr-xilinx'];const allow=(process.env.OPENHDL_ALLOWED_TOOLS??defaults.join(',')).split(',').map(x=>x.trim());return allow.includes(path.basename(command).replace(/\.exe$/i,''))}
function runTool(command:string,args:string[],cwd:string,env:Record<string,string>,timeout:number){return new Promise(resolve=>{const started=Date.now();const child=spawn(command,args,{cwd,env:{...suiteEnvironment(process.env),...env},shell:false});let stdout='',stderr='';const timer=setTimeout(()=>child.kill('SIGKILL'),timeout);child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);child.on('error',e=>{clearTimeout(timer);resolve({ok:false,exitCode:-1,stdout,stderr:stderr+e.message,durationMs:Date.now()-started})});child.on('close',code=>{clearTimeout(timer);resolve({ok:code===0,exitCode:code,stdout,stderr,durationMs:Date.now()-started})})})}

for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void stopAllDebug().finally(()=>process.exit(0))});
