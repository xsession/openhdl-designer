// Simulation and synthesis flows: generate the project into a work directory, run the tools, collect the results.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { generateProject, generateTestbench, simulationDefaults, testbenchName, generatePcf, generateLpf, generateXdc } from '@openhdl/hdl';
import { getTopModule, type ProjectModel, synthesisTop } from '@openhdl/model';
import { suiteEnvironment } from './ossCadSuite.js';

export interface StageResult { stage: string; command: string; ok: boolean; exitCode: number | null; output: string; durationMs: number; skipped?: string }

export function run(stage: string, command: string, args: string[], cwd: string, timeoutMs: number, keep = 200_000): Promise<StageResult> {
  return new Promise(resolve => {
    const started = Date.now();
    let output = '';
    const done = (ok: boolean, exitCode: number | null) => resolve({ stage, command: [command, ...args].join(' '), ok, exitCode, output: output.slice(-keep), durationMs: Date.now() - started });
    let child;
    try { child = spawn(command, args, { cwd, env: suiteEnvironment(process.env), shell: false }); }
    catch (e) { output = String(e); return done(false, -1); }
    const timer = setTimeout(() => { output += `\nStopped after ${timeoutMs} ms`; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('error', e => { clearTimeout(timer); output += e.message; done(false, -1); });
    child.on('close', code => { clearTimeout(timer); done(code === 0, code); });
  });
}

export async function writeTree(dir: string, files: Record<string, string>) {
  await fs.rm(dir, { recursive: true, force: true });
  for (const [name, text] of Object.entries(files)) {
    const target = path.join(dir, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, text);
  }
}
export const workName = (project: ProjectModel) => project.name.replace(/[^A-Za-z0-9_.-]/g, '_') || 'project';
export const hdlSources = (files: Record<string, string>) => Object.keys(files).filter(f => /\.(sv|v)$/.test(f));

export interface LintMessage { severity: 'error' | 'warning'; code: string; message: string; file?: string; line?: number }
export interface LintResult { ok: boolean; messages: LintMessage[]; notes: string[]; stages: StageResult[] }

/** Messages of Verilator (`%Warning-WIDTH: a.sv:3:5: text`) and GHDL (`a.vhd:3:5:warning: text`). */
export function lintMessages(output: string): LintMessage[] {
  const out: LintMessage[] = [];
  for (const line of output.split(/\r?\n/)) {
    const v = line.match(/^%(Error|Warning)(?:-([A-Z0-9_]+))?: (?:([^\s:]+):(\d+):(?:\d+:)? )?(.+)$/);
    if (v && !/^Exiting due to|^\S+: Command failed/.test(v[5])) {
      out.push({ severity: v[1] === 'Error' ? 'error' : 'warning', code: v[2] ?? 'SYNTAX', message: v[5].trim(), file: v[3], line: v[4] ? Number(v[4]) : undefined });
      continue;
    }
    const g = line.match(/^([^\s:]+\.vhdl?):(\d+):\d+:\s*(?:(warning|error):)?\s*(.+)$/i);
    if (g) out.push({ severity: g[3]?.toLowerCase() === 'warning' ? 'warning' : 'error', code: 'GHDL', message: g[4].trim(), file: g[1], line: Number(g[2]) });
  }
  return out;
}

/** Checks the generated sources without running them: Verilator for Verilog, GHDL's syntax check for VHDL. */
export async function lint(project: ProjectModel, workRoot: string, timeoutMs = 60_000): Promise<LintResult> {
  const dir = path.join(workRoot, workName(project), 'lint');
  const files = generateProject(project);
  await writeTree(dir, files);
  const verilog = hdlSources(files), vhdl = Object.keys(files).filter(f => /\.vhdl?$/i.test(f));
  const top = getTopModule(project);
  const mixed = verilog.length > 0 && vhdl.length > 0;
  const jobs: Array<Promise<StageResult>> = [];
  // files are named after the project's units, and the generator leaves unused outputs open by name; a mixed design has units Verilator cannot see
  if (verilog.length) jobs.push(run('verilog', 'verilator', ['--lint-only', '--timing', '-Wall', '-Wno-fatal', '-Wno-DECLFILENAME', '-Wno-PINCONNECTEMPTY', ...(mixed ? ['--bbox-unsup', '-Wno-MODMISSING'] : top ? ['--top-module', top.name] : []), ...verilog], dir, timeoutMs));
  if (vhdl.length) jobs.push(run('vhdl', 'ghdl', ['-s', '--std=08', ...vhdl], dir, timeoutMs));
  const stages = await Promise.all(jobs);
  const messages = stages.flatMap(stage => lintMessages(stage.output));
  const notes: string[] = [];
  for (const stage of stages) if (!stage.ok && !lintMessages(stage.output).some(m => m.severity === 'error')) notes.push(`${stage.command.split(' ')[0]} did not run: ${stage.output.trim().split('\n')[0] || `exit code ${stage.exitCode}`}`);
  if (vhdl.length) notes.push('VHDL is checked for syntax only.');
  return { ok: !notes.some(n => /did not run/.test(n)) && !messages.some(m => m.severity === 'error'), messages, notes, stages };
}

export interface SimulationResult { ok: boolean; stages: StageResult[]; vcd?: string; vcdTruncated?: boolean; directory: string; testbench: string }

export async function simulate(project: ProjectModel, workRoot: string, timeoutMs = 120_000): Promise<SimulationResult> {
  const top = getTopModule(project);
  if (!top) throw new Error('The project has no top module');
  const setup = simulationDefaults(project);
  const dir = path.join(workRoot, workName(project), 'sim');
  const files = generateProject(project);
  const testbench = generateTestbench(project);
  await writeTree(dir, { ...files, 'tb/testbench.sv': testbench });
  const stages: StageResult[] = [];
  const result = (ok: boolean, extra: Partial<SimulationResult> = {}): SimulationResult => ({ ok, stages, directory: dir, testbench, ...extra });
  if (project.modules.some(m => m.language === 'vhdl' && !m.external))
    return result(false, { stages: [{ stage: 'compile', command: '', ok: false, exitCode: null, output: 'The generated testbench is SystemVerilog; designs with VHDL units cannot be simulated here yet.', durationMs: 0 }] });
  const sources = ['tb/testbench.sv', ...hdlSources(files)];
  const tb = testbenchName(top);
  if (setup.simulator === 'verilator') {
    stages.push(await run('compile', 'verilator', ['--binary', '--timing', '--trace', '-Wno-fatal', '--top-module', tb, '-Mdir', 'obj_dir', '-o', 'sim', ...sources], dir, timeoutMs));
    if (!stages[0].ok) return result(false);
    stages.push(await run('simulate', path.join(dir, 'obj_dir', 'sim'), [], dir, timeoutMs));
  } else {
    stages.push(await run('compile', 'iverilog', ['-g2012', '-Wall', '-Wno-timescale', '-s', tb, '-o', 'sim.vvp', ...sources], dir, timeoutMs));
    if (!stages[0].ok) return result(false);
    stages.push(await run('simulate', 'vvp', ['-n', 'sim.vvp'], dir, timeoutMs));
  }
  if (!stages[1].ok) return result(false);
  try {
    const limit = 48 * 1024 * 1024;
    const handle = await fs.open(path.join(dir, 'wave.vcd'));
    const size = (await handle.stat()).size;
    const buffer = Buffer.alloc(Math.min(size, limit));
    await handle.read(buffer, 0, buffer.length, 0);
    await handle.close();
    return result(true, { vcd: buffer.toString('utf8'), vcdTruncated: size > limit });
  } catch { return result(false); }
}

interface FamilyFlow { synth: string[]; pnr?: (project: ProjectModel) => { tool: string; args: string[]; constraint?: [string, string]; pack?: Array<{ tool: string; args: string[]; makes: string }>; seconds?: number } | string | undefined }
const ecp5Size = (part: string) => { const m = part.toLowerCase().match(/lfe5(um5g|um|u)-(\d+)f/); return m ? `--${m[1] === 'u' ? '' : m[1] + '-'}${m[2]}k` : undefined; };

/** Artix-7 and Spartan-7: nextpnr-xilinx and the Project X-Ray tools of the openXC7 package. A string says what is missing. */
export function series7(project: ProjectModel): ReturnType<NonNullable<FamilyFlow['pnr']>> {
  const device = project.constraints?.device, home = process.env.OPENXC7;
  if (!device?.part || !device.package) return undefined;
  if (!home) return 'Artix-7 and Spartan-7 images need the openXC7 package: set OPENXC7 to its folder.';
  const [, die, grade] = device.part.toLowerCase().match(/^(xc7[as]\d+t?)(-\d\w*)?$/) ?? [];
  if (!die) return `${device.part} is not an Artix-7 or Spartan-7 part name such as xc7a100t.`;
  const name = `${die}${device.package.toLowerCase()}${(grade ?? (device.speed ? `-${device.speed}` : '-2')).toUpperCase()}`, family = die.startsWith('xc7a') ? 'artix7' : 'spartan7';
  const root = (process.env.XRAY_DB ?? '').split(path.delimiter).filter(Boolean).map(r => path.join(r, family)).find(r => existsSync(path.join(r, name, 'part.yaml')));
  if (!root) return `${name} was not found: set XRAY_DB to a Project X-Ray database that has it.`;
  const open = (project.constraints?.pins ?? []).filter(p => !p.location).map(p => p.port);
  if (open.length) return `Every pin needs a pad for this family; without one: ${open.slice(0, 6).join(', ')}.`;
  const settled = { ...project, constraints: { ...project.constraints!, pins: project.constraints!.pins.map(p => ({ ...p, ioStandard: p.ioStandard || 'LVCMOS33' })) } };
  const bin = (tool: string) => path.join(home, 'bin', tool);
  return {
    tool: bin('nextpnr-xilinx'), seconds: 1200, constraint: ['pins.xdc', generateXdc(settled)],
    args: ['--device', name, '--json', 'synth.json', '-o', 'xdc=pins.xdc', '-o', 'fasm=design.fasm', '--report', 'pnr.json', '--write', 'routed.json', '--timing-allow-fail'],
    pack: [{ tool: bin('fasm2frames'), args: ['--db-root', root, '--part', name, 'design.fasm', 'design.frames'], makes: 'design.frames' },
      { tool: bin('xc7frames2bit'), args: ['--part_file', path.join(root, name, 'part.yaml'), '--part_name', name, '--frm_file', 'design.frames', '--output_file', 'design.bit'], makes: 'design.bit' }],
  };
}

export function familyFlow(family: string): FamilyFlow {
  const f = family.toLowerCase();
  if (/ice40/.test(f)) return {
    synth: ['synth_ice40', '-top'],
    pnr: p => { const d = p.constraints?.device; return d?.part && d.package ? { tool: 'nextpnr-ice40', args: [`--${d.part.toLowerCase()}`, '--package', d.package.toLowerCase(), '--json', 'synth.json', '--pcf', 'pins.pcf', '--pcf-allow-unconstrained', '--asc', 'design.asc', '--report', 'pnr.json', '--write', 'routed.json'], constraint: ['pins.pcf', generatePcf(p)], pack: [{ tool: 'icepack', args: ['design.asc', 'design.bin'], makes: 'design.bin' }] } : undefined; },
  };
  if (/ecp5/.test(f)) return {
    synth: ['synth_ecp5', '-top'],
    pnr: p => { const d = p.constraints?.device; const size = d && ecp5Size(d.part); return d && size && d.package ? { tool: 'nextpnr-ecp5', args: [size, '--package', d.package.toUpperCase(), '--json', 'synth.json', '--lpf', 'pins.lpf', '--lpf-allow-unconstrained', '--textcfg', 'design.config', '--report', 'pnr.json', '--write', 'routed.json'], constraint: ['pins.lpf', generateLpf(p)], pack: [{ tool: 'ecppack', args: ['design.config', 'design.bit'], makes: 'design.bit' }] } : undefined; },
  };
  if (/cyclone ?v|arria|stratix|agilex/.test(f)) return { synth: ['synth_intel_alm', '-family', 'cyclonev', '-top'] };
  if (/cyclone ?(iv|10)|max ?10/.test(f)) return { synth: ['synth_intel', '-family', /max/.test(f) ? 'max10' : /10/.test(f) ? 'cyclone10lp' : 'cycloneiv', '-top'] };
  if (/spartan-?6|xc6/.test(f)) return { synth: ['synth_xilinx', '-family', 'xc6s', '-top'] };
  if (/artix|spartan-?7|xc7[as]/.test(f)) return { synth: ['synth_xilinx', '-family', 'xc7', '-flatten', '-top'], pnr: series7 };
  if (/kintex|virtex|zynq|xc7|xilinx/.test(f)) return { synth: ['synth_xilinx', '-family', 'xc7', '-top'] };
  if (/gowin|gw\d/.test(f)) return { synth: ['synth_gowin', '-top'] };
  if (/machxo2/.test(f)) return { synth: ['synth_lattice', '-family', 'xo2', '-top'] };
  return { synth: ['synth', '-top'] };
}

export interface SynthesisResult {
  ok: boolean; stages: StageResult[]; directory: string; family: string;
  cells?: Record<string, number>; wires?: number; cellCount?: number;
  utilization?: Record<string, { used: number; available: number }>;
  fmax?: Record<string, { achieved: number; constraint?: number }>;
  netlist?: unknown;               // the elaborated design as yosys JSON, for the netlist viewer
  bitstream?: string;
}

const jsonIn = (text: string) => { const a = text.indexOf('{'), b = text.lastIndexOf('}'); return a >= 0 && b > a ? JSON.parse(text.slice(a, b + 1)) : undefined; };

export async function synthesize(project: ProjectModel, workRoot: string, options: { placeAndRoute?: boolean; timeoutMs?: number } = {}): Promise<SynthesisResult> {
  const design = getTopModule(project);
  if (!design) throw new Error('The project has no top module');
  const top = { name: synthesisTop(project) };           // the probe wrapper when the debug probe is on
  const timeout = options.timeoutMs ?? 300_000;
  const family = project.constraints?.device?.family ?? 'generic';
  const flow = familyFlow(family);
  const dir = path.join(workRoot, workName(project), 'synth');
  const files = generateProject(project);
  await writeTree(dir, files);
  const stages: StageResult[] = [];
  const result: SynthesisResult = { ok: false, stages, directory: dir, family };
  if (project.modules.some(m => m.language === 'vhdl' && !m.external)) {
    stages.push({ stage: 'elaborate', command: '', ok: false, exitCode: null, output: 'VHDL units need the GHDL plugin for Yosys, which this flow does not drive yet.', durationMs: 0 });
    return result;
  }
  const read = hdlSources(files).map(f => `read_verilog -sv ${f}`).join('; ');
  stages.push(await run('elaborate', 'yosys', ['-q', '-p', `${read}; hierarchy -check -top ${top.name}; proc; opt_clean; write_json rtl.json`], dir, timeout));
  if (!stages[0].ok) return result;
  try { result.netlist = JSON.parse(await fs.readFile(path.join(dir, 'rtl.json'), 'utf8')); } catch { /* the viewer simply has nothing to show */ }
  stages.push(await run('synthesize', 'yosys', ['-q', '-l', 'synth.log', '-p', `${read}; ${flow.synth.join(' ')} ${top.name} -json synth.json; write_verilog -noattr netlist.v; tee -q -o stat.json stat -json`], dir, timeout));
  if (!stages[1].ok) return result;
  try {
    const stat = jsonIn(await fs.readFile(path.join(dir, 'stat.json'), 'utf8'));
    const counted = stat?.design ?? stat?.modules?.[`\\${top.name}`] ?? stat;
    result.cells = Object.fromEntries(Object.entries<any>(counted?.num_cells_by_type ?? {}).map(([k, v]) => [k.replace(/^\\/, ''), Number(v)]));
    result.cellCount = Number(counted?.num_cells ?? 0); result.wires = Number(counted?.num_wires ?? 0);
  } catch { /* no statistics */ }
  const pnr = options.placeAndRoute === false ? undefined : flow.pnr?.(project);
  if (!pnr || typeof pnr === 'string') { stages.push({ stage: 'place and route', command: '', ok: true, exitCode: null, output: '', durationMs: 0, skipped: typeof pnr === 'string' ? pnr : flow.pnr ? 'Choose a device part and package to place and route.' : `No open place and route tool is driven for ${family}; use the exported constraints in the vendor tool.` }); result.ok = true; return result; }
  if (pnr.constraint) await fs.writeFile(path.join(dir, pnr.constraint[0]), pnr.constraint[1]);
  const clocks = project.constraints?.clocks ?? [];
  const frequency = clocks.length ? ['--freq', (1000 / Math.min(...clocks.map(c => c.periodNs))).toFixed(3)] : [];
  stages.push(await run('place and route', pnr.tool, [...pnr.args, ...frequency], dir, Math.max(timeout, (pnr.seconds ?? 0) * 1000)));
  try {
    const report = JSON.parse(await fs.readFile(path.join(dir, 'pnr.json'), 'utf8'));
    result.utilization = Object.fromEntries(Object.entries<any>(report.utilization ?? {}).filter(([, v]) => v.used > 0).map(([k, v]) => [k, { used: v.used, available: v.available }]));
    result.fmax = Object.fromEntries(Object.entries<any>(report.fmax ?? {}).map(([k, v]) => [k.replace(/\$.*$/, ''), { achieved: v.achieved, constraint: v.constraint }]));
  } catch { /* no report */ }
  if (!stages[2].ok) return result;
  for (const { tool, args, makes } of pnr.pack ?? []) {
    stages.push(await run('assemble', tool, args, dir, timeout));
    if (!stages.at(-1)!.ok) return result;
    result.bitstream = path.join(dir, makes);
  }
  result.ok = true;
  return result;
}
