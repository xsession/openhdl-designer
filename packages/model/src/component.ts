// IP-XACT class component data: identity, bus interfaces, memory maps, design interconnections,
// plus the device constraints and simulation setup a project carries.

export interface Vlnv { vendor: string; library: string; name: string; version: string }
export const vlnvKey = (v: Vlnv) => `${v.vendor}:${v.library}:${v.name}:${v.version}`;
export const parseVlnv = (key: string): Vlnv => {
  const [vendor = '', library = '', name = '', version = ''] = key.split(':');
  return { vendor, library, name, version };
};

export type InterfaceMode = 'master' | 'slave' | 'mirroredMaster' | 'mirroredSlave' | 'system' | 'monitor';
export type LogicalDirection = 'out' | 'in' | 'inout';
export type Qualifier = 'address' | 'data' | 'clock' | 'reset';

/** One logical signal of a bus. The direction is the one seen by a master. */
export interface LogicalPort {
  name: string;
  direction: LogicalDirection;
  width?: number;                 // undefined: any width
  qualifier?: Qualifier;
  required?: boolean;
  description?: string;
}

/** A bus definition together with its RTL abstraction (the two IP-XACT documents are kept as one object). */
export interface BusDefinition {
  vlnv: Vlnv;
  description?: string;
  directConnection?: boolean;
  addressable?: boolean;
  logicalPorts: LogicalPort[];
  builtin?: boolean;
}

export interface PortMap { logical: string; physical: string; logicalRange?: string; physicalRange?: string }
export interface BusInterface {
  id: string;
  name: string;
  busType: string;                // vlnvKey of the bus definition
  mode: InterfaceMode;
  portMaps: PortMap[];
  memoryMapRef?: string;          // slave: the memory map reached through this interface
  addressSpaceRef?: string;       // master: the address space it addresses
  description?: string;
}

export type Access = 'read-write' | 'read-only' | 'write-only' | 'read-writeOnce' | 'writeOnce';
export type ModifiedWrite = 'oneToClear' | 'oneToSet' | 'oneToToggle' | 'zeroToClear' | 'zeroToSet' | 'clear' | 'set';
export interface Field {
  id: string; name: string; bitOffset: number; bitWidth: number; access?: Access; reset?: string;
  modifiedWrite?: ModifiedWrite; readAction?: 'clear' | 'set'; volatile?: boolean; description?: string;
  enumeratedValues?: Array<{ name: string; value: string; description?: string }>;
}
export interface Register {
  id: string; name: string; offset: string; size: number; access?: Access; reset?: string; dim?: number;
  volatile?: boolean; description?: string; fields: Field[];
}
export interface AddressBlock {
  id: string; name: string; baseAddress: string; range: string; width: number;
  usage?: 'register' | 'memory' | 'reserved'; access?: Access; description?: string; registers: Register[];
}
export interface MemoryMap { id: string; name: string; addressUnitBits?: number; description?: string; addressBlocks: AddressBlock[] }
export interface AddressSpace { id: string; name: string; range: string; width: number; addressUnitBits?: number; description?: string }

export interface InterfaceRef { instanceId?: string; busInterface: string }   // no instance: the design's own interface
export interface Interconnection { id: string; name: string; a: InterfaceRef; b: InterfaceRef; description?: string }

export interface FileRef { path: string; fileType: string; description?: string }
export interface FileSet { id: string; name: string; files: FileRef[]; description?: string }
export interface DesignColumn { id: string; name: string; kind: 'io' | 'buses' | 'components' | 'memory'; width: number }

export interface PinAssignment {
  port: string;                   // top port, with [n] for one bit of a vector
  location?: string;
  ioStandard?: string;
  pull?: 'none' | 'up' | 'down' | 'keeper';
  drive?: string;                 // mA
  slew?: 'slow' | 'fast';
  comment?: string;
}
export interface ClockConstraint { name: string; port: string; periodNs: number; dutyPercent?: number }
export interface DeviceRef { family: string; part: string; package: string; speed?: string; grade?: string }   // grade: temperature or option letters of the order code
export interface Constraints {
  device?: DeviceRef; pins: PinAssignment[]; clocks: ClockConstraint[];
  other?: Array<{ format: string; file?: string; lines: string[] }>;   // constraints kept as they were written; go back only into the same format
}
/** Where a project came from when it was read from a vendor's tool. */
export interface VendorOrigin { tool: string; file: string; left: string[] }

export interface Stimulus { timeNs: number; signal: string; value: string }
export interface SimulationSetup {
  simulator?: 'iverilog' | 'verilator' | 'ghdl';
  top?: string;
  clock?: string; periodNs?: number;
  reset?: string; resetActive?: 'high' | 'low'; resetNs?: number;
  runNs?: number;
  stimulus?: Stimulus[];
  waveSignals?: string[];         // signals shown in the wave window, in order
}

/** Parses a number written the IP-XACT or Verilog way: 16, 0x10, 'h10, 8'h10, 0b101. */
export function parseNumber(text: string | number | undefined, fallback = 0): number {
  if (typeof text === 'number') return text;
  if (text === undefined) return fallback;
  const t = text.trim().replace(/_/g, '').toLowerCase();
  if (!t) return fallback;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(?:\d+)?'s?([hdbo])([0-9a-fxz?]+)$/))) {
    const radix = { h: 16, d: 10, b: 2, o: 8 }[m[1] as 'h' | 'd' | 'b' | 'o'];
    const value = parseInt(m[2].replace(/[xz?]/g, '0'), radix);
    return Number.isNaN(value) ? fallback : value;
  }
  if (/^0x[0-9a-f]+$/.test(t)) return parseInt(t.slice(2), 16);
  if (/^0b[01]+$/.test(t)) return parseInt(t.slice(2), 2);
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  return fallback;
}
export const hex = (value: number, digits = 0) => '0x' + Math.max(0, value).toString(16).toUpperCase().padStart(digits, '0');
