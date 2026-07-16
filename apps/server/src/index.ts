import Fastify from 'fastify';
import cors from '@fastify/cors';
import staticPlugin from '@fastify/static';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {analyzeProject, generate, generateProject, parseModule} from '@openhdl/hdl';
import {migrateProject, type ProjectModel} from '@openhdl/model';
import {detectSuite,suiteEnvironment,OSS_TOOLS} from './ossCadSuite.js';

const app=Fastify({logger:true,bodyLimit:20*1024*1024});
await app.register(cors,{origin:true});
const root=path.resolve(process.env.OPENHDL_DATA??'data');
const webRoot=path.resolve(process.env.OPENHDL_WEB??'apps/web/dist');
await fs.mkdir(root,{recursive:true});
const safe=(p:string)=>{const r=path.resolve(root,p||'.');if(r!==root&&!r.startsWith(root+path.sep))throw new Error('unsafe path');return r};
const jsonFile=(p:string)=>p.endsWith('.ohdl.json')?p:`${p}.ohdl.json`;

app.get('/api/health',async()=>({ok:true,mode:'offline',version:'0.3.0',dataRoot:root,toolchain:(await detectSuite()).provider}));
app.get('/api/toolchains/oss-cad-suite',async()=>detectSuite());
app.post('/api/hdl/generate',async(req)=>({source:generate((req.body as any).module)}));
app.post('/api/hdl/generate-project',async(req)=>({files:generateProject(migrateProject((req.body as any).project))}));
app.post('/api/hdl/parse',async(req)=>parseModule(String((req.body as any).source??''),String((req.body as any).file??'memory.sv')));
app.post('/api/analyze',async(req)=>({diagnostics:analyzeProject(migrateProject((req.body as any).project))}));
app.post('/api/project/save',async(req)=>{const b=req.body as any;const project=migrateProject(b.project);project.revision=(project.revision??0)+1;const target=safe(jsonFile(b.path??`${project.name}/project`));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,JSON.stringify(project,null,2));return{ok:true,path:path.relative(root,target),revision:project.revision}});
app.get('/api/project/*',async(req)=>migrateProject(JSON.parse(await fs.readFile(safe((req.params as any)['*']),'utf8'))));
app.get('/api/projects',async()=>({projects:await discover(root)}));
app.delete('/api/project/*',async(req)=>{await fs.rm(safe((req.params as any)['*']),{recursive:true,force:true});return{ok:true}});
app.post('/api/export',async(req)=>{const b=req.body as any;const project=migrateProject(b.project);const dir=safe(b.directory??`${project.name}/generated`);await fs.mkdir(dir,{recursive:true});const files=generateProject(project);for(const [name,source] of Object.entries(files))await fs.writeFile(path.join(dir,name),source);return{ok:true,directory:path.relative(root,dir),files:Object.keys(files)}});
app.post('/api/tool/run',async(req,reply)=>{const b=req.body as any;const project=migrateProject(b.project);const cfg=project.toolchains?.[b.name];if(!cfg)return reply.code(404).send({error:`Unknown toolchain ${b.name}`});if(!allowed(cfg.command))return reply.code(403).send({error:`Command is not allowed: ${cfg.command}`});return await runTool(cfg.command,cfg.args??[],safe(cfg.cwd??'.'),cfg.env??{},Number(b.timeoutMs??120000))});

if(await exists(webRoot)){await app.register(staticPlugin,{root:webRoot,prefix:'/'});app.setNotFoundHandler((req,reply)=>req.url.startsWith('/api/')?reply.code(404).send({error:'not found'}):reply.sendFile('index.html'))}
await app.listen({host:'0.0.0.0',port:Number(process.env.PORT??4310)});

async function exists(p:string){try{await fs.access(p);return true}catch{return false}}
async function discover(dir:string,prefix=''):Promise<Array<{path:string;name:string;modified:string}>>{const out:Array<{path:string;name:string;modified:string}>=[];for(const e of await fs.readdir(dir,{withFileTypes:true})){const rel=path.join(prefix,e.name);if(e.isDirectory())out.push(...await discover(path.join(dir,e.name),rel));else if(e.name.endsWith('.ohdl.json')){const stat=await fs.stat(path.join(dir,e.name));out.push({path:rel,name:e.name.replace('.ohdl.json',''),modified:stat.mtime.toISOString()})}}return out.sort((a,b)=>b.modified.localeCompare(a.modified))}
function allowed(command:string){const defaults=[...OSS_TOOLS,'nvc','nextpnr-xilinx'];const allow=(process.env.OPENHDL_ALLOWED_TOOLS??defaults.join(',')).split(',').map(x=>x.trim());return allow.includes(path.basename(command).replace(/\.exe$/i,''))}
function runTool(command:string,args:string[],cwd:string,env:Record<string,string>,timeout:number){return new Promise(resolve=>{const started=Date.now();const child=spawn(command,args,{cwd,env:{...suiteEnvironment(process.env),...env},shell:false});let stdout='',stderr='';const timer=setTimeout(()=>child.kill('SIGKILL'),timeout);child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);child.on('error',e=>{clearTimeout(timer);resolve({ok:false,exitCode:-1,stdout,stderr:stderr+e.message,durationMs:Date.now()-started})});child.on('close',code=>{clearTimeout(timer);resolve({ok:code===0,exitCode:code,stdout,stderr,durationMs:Date.now()-started})})})}
