// Debug targets: the same design runs on an emulator (the built image decoded to a model, or the RTL) or on the
// physical FPGA. A probe core, wrapped around the top unit, lets the host read and force pins of the real device.
import type { ModuleModel, Port, ProjectModel } from './index.js';
import { parseNumber } from './component.js';

export type DebugTarget = 'emulator' | 'hardware';
export interface DebugProbe { enabled: boolean; baud?: number }
export interface DebugHardware {
  cable?: string;                 // openFPGALoader cable name (-c)
  board?: string;                 // openFPGALoader board name (-b); wins over the cable
  flash?: boolean;                // write the configuration flash instead of loading the SRAM
  serialPort?: string;            // the probe's serial device, e.g. /dev/ttyUSB1
}
export interface DebugSetup {
  target?: DebugTarget;
  emulatorModel?: 'image' | 'netlist' | 'rtl'; // image: the place-and-routed bitstream, decoded; netlist: the synthesised cells; rtl: the generated HDL
  sliceNs?: number;               // simulated time per step of a running emulator
  hardware?: DebugHardware;
  probe?: DebugProbe;
  spi?: DebugSpi;
}
/** The SPI master of a debug session: it plays the microcontroller on the design's SPI pins. */
export interface DebugSpi {
  sclk?: string; mosi?: string; miso?: string; cs?: string;      // pin names; cs is active low and may be left out
  mode?: 0 | 1 | 2 | 3;
  bits?: number;                  // bits a frame, most significant first (default 16)
  halfNs?: number;                // emulator: half a clock period in ns (default 500)
}
/** The SPI pins of the top unit, guessed from their names. */
export function guessSpiPins(project: ProjectModel): Required<Pick<DebugSpi, 'sclk' | 'mosi' | 'miso' | 'cs'>> | undefined {
  const bits = pinBits(project);
  const find = (direction: Port['direction'], pattern: RegExp) => bits.find(b => b.direction === direction && !b.clock && pattern.test(b.name))?.name;
  const sclk = find('input', /(^|_)(sclk|sck|scl?k)(_|$)|spi_?clk/i), mosi = find('input', /mosi|(^|_)(sdi|si|din)(_|$)/i);
  const miso = find('output', /miso|(^|_)(sdo|so|dout)(_|$)/i), cs = find('input', /(^|_)(cs|csn|ss|ssn|ncs|nss|sel)(_|$)|chip_?sel/i);
  return sclk && mosi && miso ? { sclk, mosi, miso, cs: cs ?? '' } : undefined;
}

export const PROBE_RX = 'dbg_rx', PROBE_TX = 'dbg_tx';
export const PROBE_BAUD = 115200;
export interface PinBit { name: string; port: string; bit?: number; direction: Port['direction']; clock?: boolean }

const topOf = (project: ProjectModel): ModuleModel | undefined => project.modules.find(m => m.id === project.top || m.name === project.top) ?? project.modules[0];
export const portWidth = (port: Pick<Port, 'width'>) => Math.max(1, /^\d+$/.test(String(port.width ?? '').trim()) ? parseNumber(port.width, 1) : 1);

/** The clock ports of the top unit with their periods: the timing constraints, else the simulation setup. */
export function clockPorts(project: ProjectModel): Array<{ port: string; periodNs: number }> {
  const top = topOf(project);
  const known = new Set((top?.ports ?? []).filter(p => p.direction === 'input').map(p => p.name));
  const clocks = (project.constraints?.clocks ?? []).filter(c => known.has(c.port) && c.periodNs > 0).map(c => ({ port: c.port, periodNs: c.periodNs }));
  const sim = project.simulation;
  if (!clocks.length && sim?.clock && known.has(sim.clock)) clocks.push({ port: sim.clock, periodNs: sim.periodNs && sim.periodNs > 0 ? sim.periodNs : 10 });
  return clocks;
}

/** Every pin of the top unit, one entry per bit, in port order. */
export function pinBits(project: ProjectModel): PinBit[] {
  const clocks = new Set(clockPorts(project).map(c => c.port));
  return (topOf(project)?.ports ?? []).flatMap((p): PinBit[] => {
    const width = portWidth(p);
    return width > 1 ? Array.from({ length: width }, (_, bit) => ({ name: `${p.name}[${bit}]`, port: p.name, bit, direction: p.direction }))
      : [{ name: p.name, port: p.name, direction: p.direction, clock: clocks.has(p.name) || undefined }];
  });
}

/** The frequency of a period given in ns; a period rounded to picoseconds still gives the round frequency. */
export function clockHz(periodNs: number) { const raw = 1e9 / periodNs, round = Math.round(raw / 1000) * 1000; return Math.abs(round - raw) / raw < 1e-5 ? round : Math.round(raw); }

export const probeEnabled = (project: ProjectModel) => !!project.debug?.probe?.enabled;
export const probeTopName = (project: ProjectModel) => `${topOf(project)?.name ?? 'top'}_dbg`;
/** The module that goes to synthesis: the probe wrapper when the probe is on. */
export const synthesisTop = (project: ProjectModel) => (probeEnabled(project) && probeLayout(project).clock ? probeTopName(project) : topOf(project)?.name ?? 'top');

export interface ProbeLayout {
  clock?: { port: string; hz: number };
  baud: number;
  forceable: PinBit[];            // input bits the host can force, by index
  observed: PinBit[];             // bits of a snapshot, least significant first: forceable inputs, then outputs
  snapshotBytes: number;
}

/** What the probe core sees: the same layout is used by the generator and by the host side. */
export function probeLayout(project: ProjectModel): ProbeLayout {
  const clock = clockPorts(project)[0];
  const bits = pinBits(project);
  const forceable = bits.filter(b => b.direction === 'input' && !b.clock).slice(0, 255);
  const outputs = bits.filter(b => b.direction === 'output');
  const observed = [...forceable, ...outputs].slice(0, 2000);
  return { clock: clock && { port: clock.port, hz: clockHz(clock.periodNs) }, baud: project.debug?.probe?.baud || PROBE_BAUD, forceable, observed, snapshotBytes: Math.max(1, Math.ceil(observed.length / 8)) };
}

/** The ports that reach device pins: the top unit's, plus the probe's serial lines when the probe is on. */
export function physicalPorts(project: ProjectModel): Port[] {
  const ports = [...(topOf(project)?.ports ?? [])];
  if (probeEnabled(project)) ports.push(
    { id: 'probe-rx', name: PROBE_RX, direction: 'input', type: 'logic', description: 'Debug probe: serial data from the host' },
    { id: 'probe-tx', name: PROBE_TX, direction: 'output', type: 'logic', description: 'Debug probe: serial data to the host' });
  return ports;
}
