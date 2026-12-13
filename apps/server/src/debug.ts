// Debug sessions: one design, two targets. The emulator runs the built image (decoded back to a model) or the RTL
// as a co-process that takes commands; the hardware target programs the device with openFPGALoader and talks to the
// probe core over a serial line. Both give the same state: pins with values, and pins that can be forced.
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream, type ReadStream, type WriteStream } from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { generateProject, PROBE_ACK, PROBE_ID, PROBE_SNAPSHOT } from '@openhdl/hdl';
import { clockPorts, getTopModule, physicalPorts, pinBits, portWidth, probeEnabled, probeLayout, PROBE_RX, synthesisTop, type DebugTarget, type ProjectModel } from '@openhdl/model';
import { run, synthesize, writeTree, workName, hdlSources, type StageResult } from './flows.js';
import { suiteEnvironment, suiteRoot } from './ossCadSuite.js';

export interface DebugPin { name: string; direction: 'input' | 'output' | 'inout'; value: string; clock?: boolean; forceable?: boolean; forced?: boolean }
export interface DebugState {
  id: string; target: DebugTarget; model?: 'image' | 'netlist' | 'rtl'; alive: boolean;
  timeNs?: number;                // emulator: simulated time
  pins: DebugPin[]; notes: string[]; stages: StageResult[]; bitstream?: string; waves: boolean;
}
interface Session { id: string; target: DebugTarget; touched: number; state(): DebugState; advance(ns: number): Promise<void>; refresh(): Promise<void>; force(pin: string, value: string): Promise<void>; wave(): Promise<{ vcd: string; truncated: boolean } | undefined>; close(): Promise<void> }

const sessions = new Map<string, Session>();
const STDIN = "32'h8000_0000", STDOUT = "32'h8000_0001";
const ident = (name: string) => (/^[A-Za-z_][A-Za-z0-9_$]*$/.test(name) ? name : `\\${name} `);

// --- emulator -----------------------------------------------------------------------------------------------------

interface Model { kind: 'image' | 'netlist' | 'rtl'; module: string; sources: string[]; pins: Array<{ name: string; direction: DebugPin['direction'] }>; connect(wireOf: (pin: string) => string): string; notes: string[]; includes?: string[] }

/** The built iCE40 image as Verilog: `iceunpack` and `icebox_vlog`, the pads named by the project's pin list. */
async function ice40Image(project: ProjectModel, synthDir: string, dir: string, stages: StageResult[]): Promise<Model | string> {
  const device = project.constraints?.device;
  await fs.writeFile(path.join(dir, 'pads.pcf'), (project.constraints?.pins ?? []).filter(p => p.location).map(p => `set_io ${p.port} ${p.location}`).join('\n') + '\n');
  stages.push(await run('unpack image', 'iceunpack', [path.join(synthDir, 'design.bin'), 'image.asc'], dir, 60_000));
  if (!stages.at(-1)!.ok) return 'iceunpack could not read the image';
  const decode = await run('decode image', 'icebox_vlog', ['-n', 'ohdl_image', ...(device?.package ? ['-d', device.package.toLowerCase()] : []), '-p', 'pads.pcf', 'image.asc'], dir, 120_000, 256 * 1024 * 1024);
  const decoded = decode.output;
  stages.push({ ...decode, output: decode.ok ? `${decoded.split('\n').length} lines of Verilog` : decode.output.slice(-2000) });
  if (!decode.ok) return 'icebox_vlog could not decode the image';
  const hard = [...new Set(decoded.match(/\b(SB_PLL40\w*|SB_MAC16|SB_WARMBOOT|SB_SPRAM256KA|SB_HFOSC|SB_LFOSC|SB_I2C|SB_SPI|SB_RGBA_DRV|SB_LEDDA_IP)\b/g) ?? [])];
  if (hard.length) return `the image uses ${hard.join(', ')}, which the image model has no model for`;
  // pads the pin planner gives no location were placed by nextpnr: its routed netlist says where
  const placed = new Map<string, string>();
  try {
    const routed = JSON.parse(await fs.readFile(path.join(synthDir, 'routed.json'), 'utf8'));
    for (const module of Object.values<any>(routed.modules ?? {})) for (const [name, cell] of Object.entries<any>(module.cells ?? {})) {
      const bel = String(cell.attributes?.NEXTPNR_BEL ?? '').match(/^X(\d+)\/Y(\d+)\/io(\d)$/);
      if (cell.type === 'SB_IO' && bel) placed.set(`io_${bel[1]}_${bel[2]}_${bel[3]}`, name.replace(/\$sb_io$/, ''));
    }
  } catch { /* an older build without the routed netlist */ }
  const order = new Map(pinBits(project).map((b, i) => [b.name, i]));
  const rename = (text: string) => text.replace(/\bio_\d+_\d+_\d\b/g, site => { const name = placed.get(site); return name ? ident(name) : site; });
  const verilog = rename(decoded);
  const header = verilog.match(/^module ohdl_image \((.*?)\);$/m);
  if (!header) return 'icebox_vlog produced no module';
  const pins = [...header[1].matchAll(/(input|output|inout) (?:\\(\S+) |(\w+))/g)].map(m => ({ name: m[2] ?? m[3], direction: m[1] as DebugPin['direction'] }))
    .sort((x, y) => (order.get(x.name) ?? 1e9) - (order.get(y.name) ?? 1e9));
  // icebox_vlog declares a registered pad in the header and again as a reg: move the directions into the body
  const names = pins.map(p => ident(p.name));
  const classic = verilog.replace(header[0], `module ohdl_image (${names.join(', ')});\n${pins.map((p, i) => `${p.direction} ${names[i]};`).join('\n')}`);
  await fs.writeFile(path.join(dir, 'image.v'), classic);
  const sources = ['image.v'];
  const notes = ['Model: the place-and-routed image, decoded with Project IceStorm. It is the same file that goes to the device. The wave window shows its pads.'];
  if (/^SB_RAM40_4K\w* /m.test(verilog)) {
    const datdir = await run('cells', 'yosys-config', ['--datdir'], dir, 20_000);
    const library = path.join(datdir.output.trim(), 'ice40', 'cells_sim.v');
    try { await fs.writeFile(path.join(dir, 'cells_sim.v'), (await fs.readFile(library, 'utf8')).replace(/^`timescale.*$/m, '')); sources.push('cells_sim.v'); }
    catch { return 'the image uses block RAM, and the Yosys iCE40 simulation library was not found'; }
  }
  const unnamed = pins.filter(p => /^(io_\d+_\d+_\d+|pin_\w+)$/.test(p.name)).length;
  if (unnamed) notes.push(`${unnamed} pads could not be matched to a port, so they carry the names of their I/O sites.`);
  return { kind: 'image', module: 'ohdl_image', sources, pins, notes, connect: wireOf => pins.map(p => `.${ident(p.name)}(${wireOf(p.name)})`).join(', ') };
}

/** The built ECP5 image, through the Trellis reader of the fpga_emulator checkout ($FPGA_EMULATOR_HOME). */
async function ecp5Image(project: ProjectModel, synthDir: string, dir: string, stages: StageResult[]): Promise<Model | string> {
  const home = process.env.FPGA_EMULATOR_HOME;
  const device = project.constraints?.device;
  if (!home) return 'ECP5 images need the fpga_emulator checkout: set FPGA_EMULATOR_HOME to its FPGA-Emulation-Pilot folder';
  // every pad needs its site: the pin planner's, and for pads it leaves open where nextpnr put them
  const located = new Map((project.constraints?.pins ?? []).filter(p => p.location).map(p => [p.port, p.location!]));
  try {
    const routed = JSON.parse(await fs.readFile(path.join(synthDir, 'routed.json'), 'utf8'));
    const root = suiteRoot();
    const io = JSON.parse(await fs.readFile(path.join(root ?? '', 'share', 'trellis', 'database', 'ECP5', (device?.part ?? '').toUpperCase(), 'iodb.json'), 'utf8'));
    const sites = new Map(Object.entries<any>(io.packages?.[(device?.package ?? '').toUpperCase()] ?? {}).map(([pin, at]) => [`X${at.col}/Y${at.row}/PIO${at.pio}`, pin]));
    for (const module of Object.values<any>(routed.modules ?? {})) for (const [name, cell] of Object.entries<any>(module.cells ?? {})) {
      const port = name.replace(/\$tr_io$/, ''), pin = sites.get(String(cell.attributes?.NEXTPNR_BEL ?? ''));
      if (cell.type === 'TRELLIS_IO' && pin && !located.has(port)) located.set(port, pin);
    }
  } catch { /* an older build, or no Trellis database: only the planned pins are known */ }
  if (!located.size) return 'no pad of the design has a known pin';
  await fs.writeFile(path.join(dir, 'pads.lpf'), [...located].map(([port, pin]) => `LOCATE COMP "${port}" SITE "${pin}";`).join('\n') + '\n');
  const code = 'import sys, pathlib; sys.path.insert(0, sys.argv[1]); from lattice import trellis; '
    + 'out = pathlib.Path(sys.argv[4]); s, _, r = trellis.build(pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3]), out, sys.argv[5]); print(s[0])';
  const decode = await run('decode image', process.env.OPENHDL_PYTHON ?? 'python3', ['-c', code, home, path.join(synthDir, 'design.bit'), path.join(dir, 'pads.lpf'), dir, (device?.package ?? '').toUpperCase()], dir, 300_000);
  stages.push(decode);
  if (!decode.ok) return 'the Trellis reader could not decode the image';
  const file = decode.output.trim().split('\n').at(-1)!;
  const verilog = await fs.readFile(file, 'utf8');
  const header = verilog.match(/^module (\w+)\s*\(([\s\S]*?)\);/m);
  if (!header) return 'the Trellis reader produced no module';
  const pins = [...verilog.matchAll(/^\s*(input|output|inout)\s+(?:wire\s+|reg\s+)?(?:\\(\S+) |(\w+))\s*[;,)]/gm)].map(m => ({ name: m[2] ?? m[3], direction: m[1] as DebugPin['direction'] }));
  if (!pins.length) return 'the decoded ECP5 module has no ports';
  return { kind: 'image', module: header[1], sources: [path.basename(file)], pins, notes: ['Model: the place-and-routed image, decoded on the Trellis database by fpga_emulator.'], connect: wireOf => pins.map(p => `.${ident(p.name)}(${wireOf(p.name)})`).join(', ') };
}

/** The built Artix-7 or Spartan-7 image, through the Project X-Ray reader of the fpga_emulator checkout ($FPGA_EMULATOR_HOME). */
async function series7Image(synthDir: string, dir: string, stages: StageResult[]): Promise<Model | string> {
  const home = process.env.FPGA_EMULATOR_HOME;
  if (!home) return 'Artix-7 and Spartan-7 images need the fpga_emulator checkout: set FPGA_EMULATOR_HOME to its FPGA-Emulation-Pilot folder';
  const name = stages.map(s => s.command.match(/--part_name (\S+)/)?.[1]).find(Boolean) ?? '';
  const code = 'import sys, json, pathlib; sys.path.insert(0, sys.argv[1]); from xilinx import xray; '
    + 's, _, r = xray.build(pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3]), pathlib.Path(sys.argv[4]), sys.argv[5]); '
    + 'print(json.dumps(dict(sources=[str(f) for f in s], notes=r["notes"], unnamed=r["unnamed_bits"])))';
  const decode = await run('decode image', process.env.OPENHDL_PYTHON ?? 'python3', ['-c', code, home, path.join(synthDir, 'design.bit'), path.join(synthDir, 'pins.xdc'), dir, name], dir, 300_000);
  stages.push(decode);
  if (!decode.ok) return `the Project X-Ray reader could not decode the image: ${decode.output.trim().split('\n').at(-1)}`;
  const report = JSON.parse(decode.output.trim().split('\n').at(-1)!) as { sources: string[]; notes: string[]; unnamed: number };
  const verilog = await fs.readFile(report.sources[0], 'utf8');
  const header = verilog.match(/^module (\w+)\s*\(/m);
  const pins = [...verilog.matchAll(/^(input|output|inout) (?:\\(\S+) |(\w+));$/gm)].map(m => ({ name: m[2] ?? m[3], direction: m[1] as DebugPin['direction'] }));
  if (!header || !pins.length) return 'the decoded module has no ports';
  const notes = ['Model: the place-and-routed image, decoded on the Project X-Ray database by fpga_emulator. It is the same file that goes to the device.', ...report.notes];
  if (report.unnamed) notes.push(`${report.unnamed} set bits of the image have no name in the database.`);
  return { kind: 'image', module: header[1], sources: report.sources, pins, notes, connect: wireOf => pins.map(p => `.${ident(p.name)}(${wireOf(p.name)})`).join(', ') };
}

/** Yosys's simulation models of a family's cells, by the folder of its data directory. */
const cellLibrary = (family: string) => {
  const f = family.toLowerCase();
  if (/ice40/.test(f)) return ['ice40/cells_sim.v'];
  if (/ecp5/.test(f)) return ['ecp5/cells_sim.v'];
  if (/spartan|artix|kintex|virtex|zynq|xc[67]|xilinx/.test(f)) return ['xilinx/cells_sim.v'];
  if (/gowin|gw\d/.test(f)) return ['gowin/cells_sim.v'];
  return undefined;
};

/** The synthesised netlist on the family's cell models: the logic the device is built from, before placement. */
async function netlistModel(project: ProjectModel, synthDir: string, dir: string, family: string, stages: StageResult[]): Promise<Model | string> {
  const library = cellLibrary(family);
  if (!library) return `no cell models are known for ${family || 'this family'}`;
  const module = synthesisTop(project), ports = physicalPorts(project);    // with the probe on: its wrapper and serial lines
  let netlist: string;
  try { netlist = await fs.readFile(path.join(synthDir, 'netlist.v'), 'utf8'); } catch { return 'the build wrote no netlist'; }
  if (!new RegExp(`^module ${module}\\b`, 'm').test(netlist)) return `the netlist has no module ${module}`;
  await fs.writeFile(path.join(dir, 'netlist.v'), netlist);
  const datdir = await run('cells', 'yosys-config', ['--datdir'], dir, 20_000);
  const sources = ['netlist.v'];
  for (const file of library) {
    const from = path.join(datdir.output.trim(), file);
    try {
      const text = (await fs.readFile(from, 'utf8')).replace(/^`timescale.*$/gm, '');
      const local = file.replace('/', '_');
      await fs.writeFile(path.join(dir, local), text);
      sources.push(local);
    } catch { return `the Yosys cell models are missing (${file})`; }
  }
  const cells = [...netlist.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s+(?:#\s*\(|\\?\S+\s*\()/gm)].reduce((count, m) => count.set(m[1], (count.get(m[1]) ?? 0) + 1), new Map<string, number>());
  const summary = [...cells].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => `${n} ${name}`).join(', ');
  stages.push({ stage: 'netlist model', command: '', ok: true, exitCode: 0, output: `Cells: ${summary}`, durationMs: 0 });
  const pins = ports.flatMap(p => { const w = portWidth(p); return w > 1 ? Array.from({ length: w }, (_, i) => ({ name: `${p.name}[${i}]`, direction: p.direction })) : [{ name: p.name, direction: p.direction }]; });
  return {
    kind: 'netlist', module, sources, pins,
    includes: [...new Set(library.map(file => path.join(datdir.output.trim(), path.dirname(file))))],    // the libraries include files next to them
    notes: [`Model: the synthesised netlist on the ${family} cell models (${summary}). It is the logic the device is built from; placement, routing and pad delays are not modelled.`.replace(family, project.constraints?.device?.family ?? family)],
    connect: wireOf => ports.map(p => { const w = portWidth(p); return `.${p.name}(${w > 1 ? `{${Array.from({ length: w }, (_, i) => wireOf(`${p.name}[${w - 1 - i}]`)).join(', ')}}` : wireOf(p.name)})`; }).join(', '),
  };
}

/** The generated HDL as the model: every signal is visible, timing and placement are not those of the device. */
async function rtlModel(project: ProjectModel, dir: string): Promise<Model> {
  const top = getTopModule(project)!;
  const files = generateProject(project);
  await writeTree(dir, files);
  const bits = pinBits(project);
  return {
    kind: 'rtl', module: top.name, sources: hdlSources(files).filter(f => !f.startsWith('tb/') && !f.startsWith('debug/')),
    pins: bits.map(b => ({ name: b.name, direction: b.direction })), notes: ['Model: the generated HDL. Every signal is in the wave window; placement and timing are not modelled.'],
    connect: wireOf => top.ports.map(p => { const w = portWidth(p); return `.${p.name}(${w > 1 ? `{${Array.from({ length: w }, (_, i) => wireOf(`${p.name}[${w - 1 - i}]`)).join(', ')}}` : wireOf(p.name)})`; }).join(', '),
  };
}

function emulatorBench(project: ProjectModel, model: Model) {
  const clocks = new Map(clockPorts(project).map(c => [c.port, c.periodNs]));
  const pulls = new Map((project.constraints?.pins ?? []).map(p => [p.port, p.pull]));
  const inputs = model.pins.filter(p => p.direction === 'input' && !clocks.has(p.name));
  const outputs = model.pins.filter(p => p.direction !== 'input');
  const clockPins = model.pins.filter(p => p.direction === 'input' && clocks.has(p.name));
  const idle = (name: string) => (name === PROBE_RX || pulls.get(name) === 'up' ? '1' : '0');
  const wireOf = (name: string) => {
    const c = clockPins.findIndex(p => p.name === name); if (c >= 0) return `clock_${c}`;
    const i = inputs.findIndex(p => p.name === name); if (i >= 0) return `in_bits[${i}]`;
    return `out_bits[${outputs.findIndex(p => p.name === name)}]`;
  };
  const ni = Math.max(1, inputs.length), no = Math.max(1, outputs.length);
  const source = `// Command bench of a debug session. Generated by OpenHDL Designer.
\`timescale 1ns/1ps
module ohdl_debug_tb;
  reg [${ni - 1}:0] in_bits;
  wire [${no - 1}:0] out_bits;
${clockPins.map((p, i) => `  reg clock_${i} = 1'b0;\n  always #(${(clocks.get(p.name)! / 2).toFixed(3)}) clock_${i} = ~clock_${i};`).join('\n')}
${model.kind !== 'rtl' ? model.pins.map(p => `  wire ${ident(p.name)} = ${wireOf(p.name)};`).join('\n') + '\n' : ''}  ${model.module} dut (${model.connect(wireOf)});
  integer code, a, b;
  reg [63:0] cmd;
  initial begin
    in_bits = ${ni}'b${[...inputs].reverse().map(p => idle(p.name)).join('') || '0'};
    $dumpfile("debug.vcd");
    $dumpvars(${model.kind !== 'rtl' ? 1 : 0}, ohdl_debug_tb);
    $display("@ready");
    $fflush(${STDOUT});
    forever begin
      code = $fscanf(${STDIN}, "%s", cmd);
      if (code != 1) $finish;
      if (cmd == "run") begin code = $fscanf(${STDIN}, "%d", a); #(a); end
      else if (cmd == "set") begin code = $fscanf(${STDIN}, "%d %d", a, b); in_bits[a] = b[0]; #0.001; end
      else if (cmd == "dump") $dumpflush;
      else if (cmd == "quit") $finish;
      $display("@ %0d %b %b", $time, in_bits, out_bits);
      $fflush(${STDOUT});
    end
  end
endmodule
`;
  return { source, inputs, outputs, clockPins, idle };
}

async function startEmulator(project: ProjectModel, workRoot: string): Promise<Session> {
  const top = getTopModule(project);
  if (!top) throw new Error('The project has no top module');
  const id = randomUUID();
  const dir = path.join(workRoot, workName(project), 'debug');
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const stages: StageResult[] = [], notes: string[] = [];
  const family = (project.constraints?.device?.family ?? '').toLowerCase();
  let model: Model | undefined, bitstream: string | undefined;
  const wanted = project.debug?.emulatorModel ?? 'image';
  if (wanted !== 'rtl') {
    const built = await synthesize(project, workRoot);
    stages.push(...built.stages);
    bitstream = built.bitstream;
    if (wanted === 'image') {
      let why = !built.ok ? 'the build failed' : !built.bitstream ? 'the build made no image for this device' : '';
      if (!why) {
        const decoded = /ice40/.test(family) ? await ice40Image(project, built.directory, dir, stages) : /ecp5/.test(family) ? await ecp5Image(project, built.directory, dir, stages) : /artix|spartan-?7/.test(family) ? await series7Image(built.directory, dir, stages) : `no image reader is driven for ${family || 'this family'}`;
        if (typeof decoded === 'string') why = decoded; else model = decoded;
      }
      if (!model) notes.push(`The image model is not available (${why}); running the synthesised netlist instead.`);
    }
    if (!model) {
      // the probe wrapper is the synthesis top; the netlist model runs the design itself, so it needs a build without it
      const synthesised = built.stages.find(s => s.stage === 'synthesize')?.ok ? await netlistModel(project, built.directory, dir, family, stages) : 'synthesis failed';
      if (typeof synthesised === 'string') notes.push(`The netlist model is not available (${synthesised}); running the generated HDL instead.`); else model = synthesised;
    }
  }
  model ??= await rtlModel(project, dir);
  notes.push(...model.notes);
  const bench = emulatorBench(project, model);
  if (!bench.clockPins.length) notes.push('No clock is known: add a clock constraint in Pins, or drive the clock pin by hand.');
  await fs.writeFile(path.join(dir, 'debug_tb.v'), bench.source);
  stages.push(await run('compile model', 'iverilog', ['-g2012', '-Wno-timescale', ...(model.includes ?? []).flatMap(dir => ['-I', dir]), '-s', 'ohdl_debug_tb', '-o', 'debug.vvp', 'debug_tb.v', ...model.sources], dir, 120_000));
  if (!stages.at(-1)!.ok) { const failed: DebugState = { id, target: 'emulator', model: model.kind, alive: false, pins: [], notes, stages, bitstream, waves: false }; return deadSession(failed); }

  const child: ChildProcessWithoutNullStreams = spawn('vvp', ['-n', 'debug.vvp'], { cwd: dir, env: suiteEnvironment(process.env), shell: false });
  let buffer = '', alive = true, timeNs = 0, inBits = '', outBits = '', log = '';
  const waiting: Array<(line: string | undefined) => void> = [];
  child.stdout.on('data', d => {
    buffer += d;
    for (let i; (i = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
      if (line.startsWith('@')) waiting.shift()?.(line); else log = (log + line + '\n').slice(-4000);
    }
  });
  child.stderr.on('data', d => { log = (log + d).slice(-4000); });
  child.on('close', () => { alive = false; for (const w of waiting.splice(0)) w(undefined); });
  child.on('error', () => { alive = false; });
  let chain: Promise<unknown> = Promise.resolve();
  const command = (text: string | undefined): Promise<void> => {
    const next = chain.then(() => new Promise<void>(resolve => {
      if (!alive) return resolve();
      const timer = setTimeout(() => { child.kill('SIGKILL'); }, 120_000);
      waiting.push(line => {
        clearTimeout(timer);
        const m = line?.match(/^@ (\d+) (\S+) (\S+)/);
        if (m) { timeNs = Number(m[1]); inBits = m[2]; outBits = m[3]; }
        resolve();
      });
      if (text !== undefined) child.stdin.write(text + '\n');
    }));
    chain = next.catch(() => undefined);
    return next;
  };
  await command(undefined);                                   // @ready
  const forced = new Set<string>();
  const inputIndex = new Map(bench.inputs.map((p, i) => [p.name, i]));
  // the generated HDL has no power-on state: give it the reset of the simulation setup
  const sim = project.simulation;
  if (model.kind !== 'image' && sim?.reset && inputIndex.has(sim.reset)) {
    const active = (sim.resetActive ?? 'low') === 'high' ? 1 : 0;
    await command(`set ${inputIndex.get(sim.reset)} ${active}`);
    await command(`run ${Math.max(1, Math.round(sim.resetNs ?? 20))}`);
    await command(`set ${inputIndex.get(sim.reset)} ${1 - active}`);
    notes.push(`Reset ${sim.reset} was held for ${Math.round(sim.resetNs ?? 20)} ns at the start.`);
  } else await command('run 0');
  const bit = (bits: string, index: number) => bits[bits.length - 1 - index] ?? 'x';
  const kind = model.kind;
  return {
    id, target: 'emulator', touched: Date.now(),
    state: () => ({
      id, target: 'emulator', model: kind, alive, timeNs, notes: alive || !log ? notes : [...notes, log.trim()], stages, bitstream, waves: true,
      pins: [
        ...bench.clockPins.map(p => ({ name: p.name, direction: 'input' as const, value: 'clock', clock: true })),
        ...bench.inputs.map((p, i) => ({ name: p.name, direction: 'input' as const, value: bit(inBits, i), forceable: true, forced: forced.has(p.name) })),
        ...bench.outputs.map((p, i) => ({ name: p.name, direction: p.direction, value: bit(outBits, i) })),
      ],
    }),
    advance: ns => command(`run ${Math.max(0, Math.min(Math.round(ns), 1_000_000_000))}`),
    refresh: () => command('run 0'),
    force: async (pin, value) => {
      const index = inputIndex.get(pin);
      if (index === undefined) throw new Error(`${pin} is not an input that can be driven`);
      const released = value === 'release';
      if (released) forced.delete(pin); else forced.add(pin);
      await command(`set ${index} ${released ? bench.idle(pin) : value === '1' ? 1 : 0}`);
    },
    wave: async () => {
      await command('dump');
      const file = path.join(dir, 'debug.vcd');
      try {
        const limit = 24 * 1024 * 1024, size = (await fs.stat(file)).size;
        const handle = await fs.open(file, 'r');
        try { const data = Buffer.alloc(Math.min(size, limit)); await handle.read(data, 0, data.length, 0); return { vcd: data.toString('utf8'), truncated: size > limit }; }
        finally { await handle.close(); }
      } catch { return undefined; }
    },
    close: async () => { if (alive) { child.stdin.write('quit\n'); setTimeout(() => child.kill('SIGKILL'), 1500).unref(); } },
  };
}

function deadSession(state: DebugState): Session {
  return { id: state.id, target: state.target, touched: Date.now(), state: () => state, advance: async () => undefined, refresh: async () => undefined, force: async () => { throw new Error('The session did not start'); }, wave: async () => undefined, close: async () => undefined };
}

// --- hardware -----------------------------------------------------------------------------------------------------

export interface HardwareTargets { loader: boolean; cables: Array<{ name: string; description: string }>; serialPorts: string[]; scan: string; emulator: { iverilog: boolean; images: string[] } }

/** What is plugged in: the USB probes openFPGALoader sees and the serial devices. Reads only. */
export async function listTargets(): Promise<HardwareTargets> {
  const cwd = process.cwd();
  const [scan, sim] = await Promise.all([run('scan', 'openFPGALoader', ['--scan-usb'], cwd, 20_000), run('iverilog', 'iverilog', ['-V'], cwd, 20_000)]);
  const cables: HardwareTargets['cables'] = [];
  for (const line of scan.output.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(0x[0-9a-f]{4}:0x[0-9a-f]{4})\s+(\S+)\s+(.*)$/i);
    if (m && m[4] !== 'unknown') cables.push({ name: m[4], description: `${m[5].trim().replace(/\s+/g, ' ')} (${m[3]})` });
  }
  let serialPorts: string[] = [];
  try { serialPorts = (await fs.readdir('/dev')).filter(n => /^(ttyUSB|ttyACM)\d+$/.test(n)).sort().map(n => `/dev/${n}`); } catch { /* not a system with /dev */ }
  return { loader: scan.exitCode !== -1, cables, serialPorts, scan: scan.output.slice(-3000), emulator: { iverilog: sim.ok, images: ['iCE40', ...(process.env.FPGA_EMULATOR_HOME ? ['ECP5', ...(process.env.XRAY_DB && process.env.OPENXC7 ? ['Artix-7', 'Spartan-7'] : [])] : [])] } };
}

/** The serial line of the probe: configured with stty, then read and written as a file. */
class ProbeLink {
  private input?: ReadStream; private output?: WriteStream; private received: number[] = []; private wake?: () => void;
  async open(device: string, baud: number) {
    if (!/^\/dev\/[\w./-]+$/.test(device)) throw new Error(`${device} is not a serial device path`);
    const set = await run('serial', 'stty', ['-F', device, String(baud), 'raw', '-echo', '-echoe', '-echok', 'cs8', '-cstopb', '-parenb', '-crtscts', 'clocal'], process.cwd(), 10_000);
    if (!set.ok) throw new Error(`Could not set up ${device}: ${set.output.trim() || 'stty failed'}`);
    this.input = createReadStream(device); this.output = createWriteStream(device);
    this.input.on('data', d => { for (const b of d as Buffer) this.received.push(b); this.wake?.(); });
    const opened = (s: NodeJS.EventEmitter) => new Promise<void>((resolve, reject) => { s.once('open', () => resolve()); s.once('error', reject); });
    await Promise.all([opened(this.input), opened(this.output)]);
    this.input.on('error', () => undefined); this.output.on('error', () => undefined);
  }
  async exchange(send: number[], expect: number, timeoutMs = 800): Promise<number[]> {
    this.received = [];
    this.output!.write(Buffer.from(send));
    const deadline = Date.now() + timeoutMs;
    while (this.received.length < expect) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('The probe did not answer');
      await new Promise<void>(resolve => { const t = setTimeout(resolve, left); this.wake = () => { clearTimeout(t); resolve(); }; });
    }
    return this.received.slice(0, expect);
  }
  close() { this.input?.destroy(); this.output?.destroy(); }
}

export function loaderArguments(project: ProjectModel, bitstream: string): string[] {
  const hw = project.debug?.hardware ?? {};
  return [...(hw.board ? ['-b', hw.board] : hw.cable ? ['-c', hw.cable] : []), ...(hw.flash ? ['-f'] : []), bitstream];
}

async function startHardware(project: ProjectModel, workRoot: string): Promise<Session> {
  const id = randomUUID();
  const stages: StageResult[] = [], notes: string[] = [];
  const hw = project.debug?.hardware ?? {};
  const bits = pinBits(project);
  const layout = probeLayout(project);
  const probing = probeEnabled(project) && !!layout.clock;
  let values = new Map<string, string>(), alive = false;
  const forced = new Set<string>();
  const link = new ProbeLink();
  const state = (): DebugState => ({
    id, target: 'hardware', alive, notes, stages, bitstream, waves: false,
    pins: bits.map(b => ({ name: b.name, direction: b.direction, clock: b.clock, value: b.clock ? 'clock' : values.get(b.name) ?? '?', forceable: probing && alive && layout.forceable.some(f => f.name === b.name), forced: forced.has(b.name) })),
  });
  let bitstream: string | undefined;
  const dead = () => deadSession(state());
  if (!hw.board && !hw.cable) { notes.push('Choose a cable or a board for openFPGALoader.'); return dead(); }
  const built = await synthesize(project, workRoot);
  stages.push(...built.stages);
  bitstream = built.bitstream;
  if (!built.ok || !built.bitstream) { notes.push(built.ok ? 'The build made no image for this device, so there is nothing to load.' : 'The build failed.'); return dead(); }
  stages.push(await run(hw.flash ? 'write flash' : 'load device', 'openFPGALoader', loaderArguments(project, built.bitstream), built.directory, 240_000));
  if (!stages.at(-1)!.ok) { notes.push('openFPGALoader could not program the device.'); return dead(); }
  alive = true;
  notes.push(hw.flash ? 'The image is in the configuration flash.' : 'The image is in the device (SRAM): it is gone after a power cycle.');
  if (!probeEnabled(project)) notes.push('The probe is off: the device runs, but its pins cannot be read from here. Switch the probe on to watch and force pins.');
  else if (!layout.clock) notes.push('The probe needs a clock constraint.');
  else if (!hw.serialPort) notes.push('Choose the serial port of the probe to watch and force pins.');
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = chain.then(work); chain = next.catch(() => undefined); return next; };
  let linked = false;
  if (probing && hw.serialPort) {
    try {
      await link.open(hw.serialPort, layout.baud);
      const hello = await link.exchange(['I'.charCodeAt(0)], 4, 1500);
      const observed = hello[1] | (hello[2] << 8);
      if (hello[0] !== PROBE_ID || observed !== layout.observed.length || hello[3] !== layout.forceable.length) notes.push(`The probe answered with another layout (${observed} observed, ${hello[3]} forceable): is this image in the device?`);
      else { linked = true; notes.push(`Probe on ${hw.serialPort} at ${layout.baud} baud: ${layout.observed.length} pins observed, ${layout.forceable.length} can be forced.`); }
    } catch (e) { notes.push(`Probe: ${(e as Error).message}. Check the serial port, the pins of ${PROBE_RX} and dbg_tx, and the baud rate.`); }
  }
  const refresh = () => serial(async () => {
    if (!linked) return;
    try {
      const data = await link.exchange(['R'.charCodeAt(0)], 1 + layout.snapshotBytes);
      if (data[0] !== PROBE_SNAPSHOT) throw new Error('unexpected answer');
      values = new Map(layout.observed.map((b, i) => [b.name, String((data[1 + (i >> 3)] >> (i & 7)) & 1)]));
    } catch (e) { linked = false; notes.push(`Probe lost: ${(e as Error).message}`); }
  });
  await refresh();
  return {
    id, target: 'hardware', touched: Date.now(), state,
    advance: async () => { await refresh(); }, refresh: async () => { await refresh(); },
    force: (pin, value) => serial(async () => {
      const index = layout.forceable.findIndex(b => b.name === pin);
      if (!linked || index < 0) throw new Error(linked ? `${pin} is not an input the probe can force` : 'The probe is not connected');
      const answer = await link.exchange(['S'.charCodeAt(0), index, value === 'release' ? 2 : value === '1' ? 1 : 0], 1);
      if (answer[0] !== PROBE_ACK) throw new Error('The probe did not accept the value');
      if (value === 'release') forced.delete(pin); else forced.add(pin);
    }).then(refresh),
    wave: async () => undefined,
    close: async () => { link.close(); alive = false; },
  };
}

// --- sessions -----------------------------------------------------------------------------------------------------

export async function startDebug(project: ProjectModel, workRoot: string, target: DebugTarget): Promise<DebugState> {
  for (const s of [...sessions.values()]) { await s.close(); sessions.delete(s.id); }     // one device, one session
  const session = target === 'hardware' ? await startHardware(project, workRoot) : await startEmulator(project, workRoot);
  if (session.state().alive) sessions.set(session.id, session);
  return session.state();
}
const find = (id: string) => { const s = sessions.get(id); if (!s) throw new Error('No such debug session: start one again'); s.touched = Date.now(); return s; };
export async function stepDebug(id: string, ns: number): Promise<DebugState> { const s = find(id); if (ns > 0) await s.advance(ns); else await s.refresh(); return s.state(); }
export async function forceDebug(id: string, pin: string, value: string): Promise<DebugState> { const s = find(id); await s.force(pin, value); return s.state(); }
/** One SPI frame from a master played on the design's pins: returns what came back on MISO. */
export async function spiDebug(id: string, frame: { sclk: string; mosi: string; miso: string; cs?: string; mode?: number; bits?: number; word: number; halfNs?: number }): Promise<{ received: number; state: DebugState }> {
  const s = find(id);
  const bits = Math.max(1, Math.min(32, Math.round(frame.bits ?? 16))), mode = (frame.mode ?? 0) & 3;
  const half = Math.max(1, Math.min(1_000_000, Math.round(frame.halfNs ?? 500)));
  const idle = mode & 2 ? '1' : '0', active = mode & 2 ? '0' : '1';
  const wait = () => (s.target === 'emulator' ? s.advance(half) : s.refresh());
  const sample = () => { const pin = s.state().pins.find(p => p.name === frame.miso); if (!pin) throw new Error(`${frame.miso} is not a pin of the design`); return pin.value === '1' ? 1 : 0; };
  let received = 0;
  await s.force(frame.sclk, idle);
  if (frame.cs) { await s.force(frame.cs, '0'); await wait(); }
  for (let bit = bits - 1; bit >= 0; bit--) {
    const level = (frame.word >>> bit) & 1 ? '1' : '0';
    if (mode & 1) {
      await s.force(frame.sclk, active); await s.force(frame.mosi, level); await wait();
      received = (received << 1 | sample()) >>> 0;                       // sampled at the trailing edge
      await s.force(frame.sclk, idle); await wait();
    } else {
      await s.force(frame.mosi, level); await wait();
      received = (received << 1 | sample()) >>> 0;                       // sampled at the leading edge
      await s.force(frame.sclk, active); await wait(); await s.force(frame.sclk, idle);
    }
  }
  if (frame.cs) { await wait(); await s.force(frame.cs, '1'); await wait(); }
  return { received, state: s.state() };
}
export async function waveDebug(id: string) { return (await find(id).wave()) ?? { vcd: '', truncated: false }; }
export async function stopDebug(id: string): Promise<{ ok: boolean }> { const s = sessions.get(id); if (s) { await s.close(); sessions.delete(id); } return { ok: !!s }; }
export async function stopAllDebug() { for (const s of sessions.values()) await s.close(); sessions.clear(); }
setInterval(() => { for (const s of [...sessions.values()]) if (Date.now() - s.touched > 15 * 60_000) { void s.close(); sessions.delete(s.id); } }, 60_000).unref();
