// Clock crossings of a design, read from its structure: which registers take a value from another clock, and what
// protects them. Works on the flattened netlist of Yosys with simple logic split into one-bit gates.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getTopModule, synthesisTop, type ProjectModel } from '@openhdl/model';
import { generateProject } from '@openhdl/hdl';
import { hdlSources, run, workName, writeTree, type StageResult } from './flows.js';

type Bit = number | string;
interface Cell { type: string; attributes?: Record<string, string>; parameters?: Record<string, string>; port_directions?: Record<string, string>; connections: Record<string, Bit[]> }
export interface NetModule { ports: Record<string, { direction: string; bits: Bit[] }>; cells: Record<string, Cell>; netnames: Record<string, { hide_name?: number; bits: Bit[] }> }

export type CrossingStatus = 'two registers' | 'reset synchroniser' | 'bus' | 'held' | 'memory' | 'related' | 'one register' | 'logic' | 'control' | 'reset';
export type Level = 'ok' | 'check' | 'problem';
export interface ClockInfo { name: string; source: 'input' | 'register' | 'logic' | 'cell' | 'unknown'; madeFrom: string[]; registers: number }
export interface Crossing { launch: string; capture: string; from: string[]; to: string; bits: number; status: CrossingStatus; level: Level; text: string; file?: string; line?: number }
export interface InputUse { input: string; capture: string; registers: number; synchronised: boolean; reset: boolean }
export interface CrossingReport { clocks: ClockInfo[]; crossings: Crossing[]; inputs: InputUse[]; notes: string[] }

const TEXT: Record<CrossingStatus, string> = {
  'two registers': 'Two registers in a row, nothing between them.',
  'reset synchroniser': 'The reset is taken at once and released through registers of this clock.',
  'bus': 'Each bit has its own two registers, so the bits can arrive a clock apart. Right only if one bit changes at a time (Gray code).',
  'held': 'Taken under an enable of this clock. Right if the sender keeps the value still until then.',
  'memory': 'Read from a memory that the other clock writes. Right if the pointers around it are synchronised.',
  'related': 'The clocks have a common source: the timing tool can check this path if it knows how they are related.',
  'one register': 'One register only: an undecided value can reach the logic behind it. Add a second register.',
  'logic': 'Logic in front of the first register: a glitch can be stored. Register the value in its own clock first.',
  'control': 'Used as enable or reset of a register without a synchroniser: registers can see it a clock apart.',
  'reset': 'Asynchronous reset from another clock: its release is not timed to this one. Release it through two registers.',
};
const RANK: Record<Level, number> = { problem: 0, check: 1, ok: 2 };
const LEVEL: Record<CrossingStatus, Level> = { 'two registers': 'ok', 'reset synchroniser': 'ok', bus: 'check', held: 'check', memory: 'check', related: 'check', 'one register': 'problem', logic: 'problem', control: 'problem', reset: 'problem' };

interface Register { index: number; clock: Bit; d: Bit; q: Bit; enable: Bit[]; async: Bit[]; src?: string }

const FLOP = /^\$_(DFF|DFFE|DFFSR|DFFSRE|SDFF|SDFFE|SDFFCE|ALDFF|ALDFFE)_/;
const wire = (bit: Bit | undefined): bit is number => typeof bit === 'number';

export function analyseCrossings(net: NetModule, clockNames: Record<string, string> = {}): CrossingReport {
  const notes: string[] = [];
  const names = new Map<Bit, string>();
  for (const [name, { bits, hide_name }] of Object.entries(net.netnames)) {
    if (hide_name) continue;
    bits.forEach((bit, i) => {
      const text = bits.length > 1 ? `${name}[${i}]` : name, had = names.get(bit);
      const weight = (s: string) => (s.split('.').length - 1) * 1000 + s.length;           // the name nearest to the top of the design
      if (wire(bit) && (had === undefined || weight(text) < weight(had))) names.set(bit, text);
    });
  }
  const inputs = new Map<Bit, string>();
  for (const [name, port] of Object.entries(net.ports)) if (port.direction !== 'output') for (const bit of port.bits) if (wire(bit)) inputs.set(bit, name);

  const registers: Register[] = [], byQ = new Map<Bit, Register>();
  const driver = new Map<Bit, { cell: Cell; name: string; inputs: Bit[] }>();              // combinational cells, and cells without contents
  const loads = new Map<Bit, Array<{ register?: Register; pin: string; cell?: Cell }>>();
  const memories: Array<{ name: string; clocks: Bit[]; data: Bit[] }> = [], memoryOf = new Map<Bit, number>();
  const boxes = new Set<string>();
  const load = (bit: Bit, use: { register?: Register; pin: string; cell?: Cell }) => { if (!wire(bit)) return; const list = loads.get(bit); if (list) list.push(use); else loads.set(bit, [use]); };

  for (const [name, cell] of Object.entries(net.cells)) {
    const pins = cell.connections;
    if (cell.type === '$scopeinfo') continue;
    if (FLOP.test(cell.type)) {
      const sync = /^\$_SDFF/.test(cell.type);
      const register: Register = { index: registers.length, clock: pins.C[0], d: pins.D[0], q: pins.Q[0], src: cell.attributes?.src,
        enable: [...(pins.E ?? []), ...(sync ? pins.R ?? [] : [])], async: sync ? [] : [...(pins.R ?? []), ...(pins.S ?? []), ...(pins.L ?? [])] };
      registers.push(register);
      byQ.set(register.q, register);
      load(register.d, { register, pin: 'D' });
      for (const bit of [...register.enable, ...register.async]) load(bit, { register, pin: 'E' });
      continue;
    }
    if (cell.type === '$mem_v2' || cell.type === '$mem') {
      const clocks = pins.WR_CLK ?? [];
      const timed = /1/.test(cell.parameters?.RD_CLK_ENABLE ?? '');
      if (!timed) { memories.push({ name, clocks: clocks.filter(wire), data: pins.RD_DATA ?? [] }); for (const bit of pins.RD_DATA ?? []) if (wire(bit)) memoryOf.set(bit, memories.length - 1); }
      // the address reaches the data without a clock
      if (!timed) for (const bit of pins.RD_DATA ?? []) if (wire(bit)) driver.set(bit, { cell, name, inputs: pins.RD_ADDR ?? [] });
      for (const [pin, bits] of Object.entries(pins)) if (pin !== 'RD_DATA') for (const bit of bits) load(bit, { pin, cell });
      continue;
    }
    const box = !cell.type.startsWith('$');
    if (box) boxes.add(cell.type);
    const inside = (pin: string) => cell.port_directions?.[pin] !== 'output';
    const from = Object.entries(pins).filter(([pin]) => inside(pin)).flatMap(([, bits]) => bits).filter(wire);
    for (const [pin, bits] of Object.entries(pins)) for (const bit of bits) {
      if (inside(pin)) load(bit, { pin, cell });
      else if (wire(bit)) driver.set(bit, { cell, name, inputs: from });
    }
  }
  for (const [name, port] of Object.entries(net.ports)) if (port.direction !== 'input') for (const bit of port.bits) load(bit, { pin: name });
  if (boxes.size) notes.push(`Paths are not followed through cells without contents: ${[...boxes].sort().slice(0, 8).join(', ')}${boxes.size > 8 ? ' …' : ''}.`);

  /** Through buffers and inverters back to where a net starts. */
  const root = (bit: Bit): Bit => {
    for (let guard = 0; guard < 1000; guard++) { const d = driver.get(bit); if (!d || !['$_NOT_', '$_BUF_'].includes(d.cell.type) || !wire(d.inputs[0])) break; bit = d.inputs[0]; }
    return bit;
  };
  const isBox = (bit: Bit) => { const d = driver.get(bit); return !!d && !d.cell.type.startsWith('$'); };
  /** Everything the combinational logic in front of a net starts from. */
  const cone = (start: Bit[]): Set<Bit> => {
    const ends = new Set<Bit>(), seen = new Set<Bit>(), stack = start.filter(wire) as Bit[];
    while (stack.length) {
      const bit = stack.pop()!;
      if (seen.has(bit)) continue;
      seen.add(bit);
      const d = driver.get(bit);
      if (memoryOf.has(bit)) ends.add(bit);
      if (byQ.has(bit) || !d || isBox(bit)) { ends.add(bit); continue; }
      for (const next of d.inputs) if (wire(next)) stack.push(next);
    }
    return ends;
  };

  // clocks and what they are made from
  const clockOf = registers.map(r => root(r.clock));
  const clocks = [...new Set([...clockOf, ...memories.flatMap(m => m.clocks.map(root))])].filter(wire) as Bit[];
  const isClock = new Set(clocks);
  const clockName = (bit: Bit) => { const name = names.get(bit) ?? `net ${bit}`; return clockNames[name] ?? name; };
  const parents = new Map<Bit, Bit[]>();
  for (const bit of clocks) {
    const register = byQ.get(bit), d = driver.get(bit);
    const from = register ? [clockOf[register.index]] : d ? isBox(bit) ? d.inputs.map(root) : [...cone(d.inputs)].flatMap(b => { const r = byQ.get(b); return r ? [clockOf[r.index]] : [root(b)]; }) : [];
    parents.set(bit, [...new Set(from.filter(b => b !== bit && (isClock.has(b) || isBox(bit))))]);
  }
  const origins = (bit: Bit, seen = new Set<Bit>()): Set<Bit | string> => {
    if (seen.has(bit)) return new Set();
    seen.add(bit);
    const from = parents.get(bit) ?? [], d = driver.get(bit), out = new Set<Bit | string>(from.length ? [] : [bit]);
    if (isBox(bit)) out.add(`cell ${d!.name}`);                                             // two outputs of one PLL
    for (const p of from) for (const o of origins(p, seen)) out.add(o);
    return out;
  };
  const roots = new Map(clocks.map(bit => [bit, origins(bit)]));
  const related = (a: Bit, b: Bit) => [...(roots.get(a) ?? [])].some(o => roots.get(b)?.has(o));

  // which clocks reach a net: spread forward once per clock, then look closer only where a foreign one arrives
  const reach = new Map<Bit, Set<Bit>>();
  const spread = (clock: Bit, starts: Bit[]) => {
    const stack = [...starts];
    while (stack.length) {
      const bit = stack.pop()!;
      if (!wire(bit)) continue;
      const here = reach.get(bit) ?? reach.set(bit, new Set()).get(bit)!;
      if (here.has(clock)) continue;
      here.add(clock);
      for (const use of loads.get(bit) ?? []) {
        if (!use.cell || !use.cell.type.startsWith('$')) continue;
        if (use.cell.type.startsWith('$mem')) { if (use.pin === 'RD_ADDR') stack.push(...(use.cell.connections.RD_DATA ?? [])); continue; }
        for (const [pin, bits] of Object.entries(use.cell.connections)) if (use.cell.port_directions?.[pin] === 'output') stack.push(...bits);
      }
    }
  };
  for (const clock of clocks) spread(clock, [...registers.filter(r => clockOf[r.index] === clock).map(r => r.q), ...memories.filter(m => m.clocks.some(c => root(c) === clock)).flatMap(m => m.data)]);
  const INPUT = 'input';
  spread(INPUT, [...inputs.keys()].filter(bit => !isClock.has(bit)));

  const follower = (register: Register): boolean => {                                          // only a second register of this clock reads it
    let bit = register.q, uses = loads.get(bit) ?? [];
    while (uses.length === 1 && uses[0].cell && ['$_NOT_', '$_BUF_'].includes(uses[0].cell.type)) { bit = uses[0].cell.connections.Y[0]; uses = loads.get(bit) ?? []; }
    return uses.length === 1 && uses[0].pin === 'D' && !!uses[0].register && clockOf[uses[0].register.index] === clockOf[register.index];
  };
  const resetChain = (register: Register): boolean => {                                        // a constant shifted in: the usual reset synchroniser
    let r: Register | undefined = register;
    for (let depth = 0; r && depth < 8; depth++) {
      const d = root(r.d);
      if (!wire(d)) return true;
      const before = byQ.get(d);
      if (!before || before === r || clockOf[before.index] !== clockOf[r.index] || before.async.map(root).join() !== r.async.map(root).join()) return false;
      r = before;
    }
    return false;
  };
  const base = (bit: Bit) => (names.get(bit) ?? 'unnamed').replace(/\[\d+\]$/, '');

  const rows = new Map<string, Crossing & { firsts: Set<Bit> }>();
  const uses = new Map<string, InputUse>();
  const readers = new Map<string, { launch: Bit; capture: Bit; to: Set<string> }>();
  for (const register of registers) {
    const own = clockOf[register.index];
    if (!wire(own)) continue;
    const foreign = (bits: Bit[]) => bits.some(bit => [...(reach.get(bit) ?? [])].some(c => c !== own));
    if (!foreign([register.d, ...register.enable, ...register.async])) continue;
    const place = /^([^|]+?):(\d+)/.exec(register.src ?? '');
    const at = place ? { file: place[1], line: Number(place[2]) } : {};
    const arrivals = (bits: Bit[]) => {
      const found = new Map<Bit, Bit[]>();
      let memory: Bit[] = [];
      for (const bit of cone(bits)) {
        if (memoryOf.has(bit)) { const other = memories[memoryOf.get(bit)!].clocks.map(root).filter(c => c !== own); if (other.length) memory = other; continue; }
        const from = byQ.get(bit), clock = from ? clockOf[from.index] : inputs.has(bit) && !isClock.has(bit) ? INPUT : undefined;
        if (clock !== undefined && clock !== own) found.set(clock, [...(found.get(clock) ?? []), bit]);
      }
      return { found, memory };
    };
    const add = (launch: Bit, bits: string[], status: CrossingStatus) => {
      const level = LEVEL[status], near = level === 'problem' && related(launch, own);
      const shown: CrossingStatus = near ? 'related' : status;
      const to = base(register.q), from = [...new Set(bits)].sort(), key = [launch, own, shown, to].join('|');
      const row = rows.get(key) ?? { launch: clockName(launch), capture: clockName(own), from: [], to, bits: 0, status: shown, level: LEVEL[shown], text: TEXT[shown], ...at, firsts: new Set<Bit>() };
      row.from = [...new Set([...row.from, ...from])];
      if (!row.firsts.has(register.q)) { row.firsts.add(register.q); row.bits++; }
      rows.set(key, row);
    };
    const input = (bits: Bit[], synchronised: boolean, reset: boolean) => {
      for (const port of new Set(bits.map(bit => inputs.get(bit)!))) {
        const key = [port, own, reset].join('|'), use = uses.get(key) ?? { input: port, capture: clockName(own), registers: 0, synchronised: true, reset };
        use.registers++; use.synchronised &&= synchronised;
        uses.set(key, use);
      }
    };
    const start = root(register.d), direct = byQ.get(start) ? byQ.get(start)! : undefined;
    const data = arrivals([register.d]);
    const held = register.enable.some(wire) && !foreign(register.enable);
    for (const [clock, bits] of data.found) {
      if (clock === INPUT) { input(bits, bits.length === 1 && start === bits[0] && follower(register), false); continue; }
      const alone = !!direct && bits.length === 1 && start === bits[0];
      const status: CrossingStatus = alone && follower(register) ? 'two registers' : held ? 'held' : alone ? 'one register' : 'logic';
      add(clock, bits.map(base), status);
      if (status === 'two registers') { const key = `${start}|${own}`, seen = readers.get(key) ?? { launch: start, capture: own, to: new Set<string>() }; seen.to.add(names.get(register.q) ?? 'unnamed'); readers.set(key, seen); }
    }
    for (const clock of new Set(data.memory)) add(clock, [...cone([register.d])].filter(b => memoryOf.has(b)).map(b => memories[memoryOf.get(b)!].name), 'memory');
    const control = arrivals(register.enable), async = arrivals(register.async);
    for (const [clock, bits] of control.found) if (clock === INPUT) input(bits, false, false); else add(clock, bits.map(base), 'control');
    for (const [clock, bits] of async.found) if (clock === INPUT) input(bits, resetChain(register), true); else add(clock, bits.map(base), resetChain(register) ? 'reset synchroniser' : 'reset');
  }
  for (const row of rows.values()) if (row.status === 'two registers' && row.bits > 1) Object.assign(row, { status: 'bus', level: LEVEL.bus, text: TEXT.bus });
  for (const { launch, capture, to } of readers.values()) if (to.size > 1) notes.push(`${names.get(launch)} is synchronised ${to.size} times into ${clockName(capture)} (${[...to].sort().join(', ')}): the copies can differ for a clock. Synchronise it once and share the result.`);

  const clockList = clocks.map((bit): ClockInfo => ({ name: clockName(bit), madeFrom: (parents.get(bit) ?? []).filter(b => isClock.has(b) || inputs.has(b)).map(clockName), registers: clockOf.filter(c => c === bit).length,
    source: inputs.has(bit) ? 'input' : byQ.has(bit) ? 'register' : isBox(bit) ? 'cell' : driver.has(bit) ? 'logic' : 'unknown' })).sort((a, b) => b.registers - a.registers);
  for (const clock of clockList) if (clock.source === 'register' || clock.source === 'logic') notes.push(`The clock ${clock.name} is made by ${clock.source === 'register' ? 'a register' : 'logic'}: an enable on ${clock.madeFrom[0] ?? 'the original clock'} avoids the crossing altogether.`);
  return {
    clocks: clockList, notes,
    crossings: [...rows.values()].map(({ firsts: _firsts, ...row }) => row).sort((a, b) => RANK[a.level] - RANK[b.level] || a.launch.localeCompare(b.launch) || a.to.localeCompare(b.to)),
    inputs: [...uses.values()].sort((a, b) => Number(a.synchronised) - Number(b.synchronised) || a.input.localeCompare(b.input)),
  };
}

// models of the vendors' cells, so that PLLs and buffers have pin directions; a project's own unit of the same name wins
const CELLS: Array<[RegExp, string[]]> = [[/ice40/i, ['+/ice40/cells_sim.v']], [/ecp5/i, ['+/ecp5/cells_sim.v', '+/ecp5/cells_bb.v']], [/gowin/i, ['+/gowin/cells_sim.v', '+/gowin/cells_xtra_gw1n.v']],
  [/artix|spartan|kintex|virtex|zynq|xilinx|xc[67a]/i, ['+/xilinx/cells_sim.v', '+/xilinx/cells_xtra.v']]];

export async function clockCrossings(project: ProjectModel, workRoot: string, timeoutMs = 120_000): Promise<Partial<CrossingReport> & { ok: boolean; stage?: StageResult; error?: string }> {
  if (!getTopModule(project)) return { ok: false, error: 'The project has no top module.' };
  if (project.modules.some(m => m.language === 'vhdl' && !m.external)) return { ok: false, error: 'VHDL units need the GHDL plugin for Yosys, which this check does not drive yet.' };
  const dir = path.join(workRoot, workName(project), 'crossings'), files = generateProject(project), top = synthesisTop(project);
  await writeTree(dir, files);
  const family = project.constraints?.device?.family ?? '';
  const cells = CELLS.find(([pattern]) => pattern.test(family))?.[1] ?? [];
  const script = (libs: string[]) => [...hdlSources(files).map(f => `read_verilog -sv ${f}`), ...libs.map(f => `read_verilog -lib -nooverwrite ${f}`), `hierarchy -purge_lib -top ${top}`,
    'proc', 'flatten', 'opt_expr', 'opt_dff', 'opt_clean', 'memory_collect', 'simplemap', 'opt_clean', 'write_json crossings.json'].join('; ');
  let stage = await run('clock crossings', 'yosys', ['-q', '-p', script(cells)], dir, timeoutMs);
  if (!stage.ok && cells.length && /cells_\w+\.v/.test(stage.output)) stage = await run('clock crossings', 'yosys', ['-q', '-p', script([])], dir, timeoutMs);
  if (!stage.ok) return { ok: false, stage, error: stage.output.trim().split('\n').find(l => /error/i.test(l)) ?? 'Yosys did not run.' };
  const net = JSON.parse(await fs.readFile(path.join(dir, 'crossings.json'), 'utf8')) as { modules: Record<string, NetModule> };
  const module = net.modules[top];
  if (!module) return { ok: false, stage, error: `The netlist has no unit ${top}.` };
  return { ok: true, stage, ...analyseCrossings(module, Object.fromEntries((project.constraints?.clocks ?? []).map(k => [k.port, k.name]))) };
}
