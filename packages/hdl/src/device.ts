// Order codes of FPGAs and the family, part, package and speed they stand for.
import type { DeviceRef } from '@openhdl/model';

export type VendorTool = 'vivado' | 'ise' | 'quartus' | 'diamond' | 'radiant';
export const vendorTools: Record<VendorTool, string> = {
  vivado: 'Xilinx Vivado', ise: 'Xilinx ISE', quartus: 'Intel Quartus Prime', diamond: 'Lattice Diamond', radiant: 'Lattice Radiant',
};

const XILINX: Array<[RegExp, string]> = [
  [/^xc7a/, 'Artix-7'], [/^xc7k/, 'Kintex-7'], [/^xc7vx?h?/, 'Virtex-7'], [/^xc7s/, 'Spartan-7'], [/^xc7z/, 'Zynq-7000'],
  [/^xcku\d+p/, 'Kintex UltraScale+'], [/^xcku/, 'Kintex UltraScale'], [/^xcvu\d+p/, 'Virtex UltraScale+'], [/^xcvu/, 'Virtex UltraScale'], [/^xcau/, 'Artix UltraScale+'], [/^xczu/, 'Zynq UltraScale+'], [/^xcv[cmpeh]/, 'Versal'],
  [/^x[ca]6s/, 'Spartan-6'], [/^xc6v/, 'Virtex-6'], [/^xc5v/, 'Virtex-5'], [/^xc4v/, 'Virtex-4'], [/^xc3sd/, 'Spartan-3A DSP'], [/^xc3s\d+e/, 'Spartan-3E'], [/^xc3s\d+an/, 'Spartan-3AN'], [/^xc3s\d+a/, 'Spartan-3A'], [/^xc3s/, 'Spartan-3'],
];
const INTEL: Array<[RegExp, string]> = [
  [/^10AX|^10AS|^10AT/, 'Arria 10'], [/^10CL/, 'Cyclone 10 LP'], [/^10CX/, 'Cyclone 10 GX'], [/^10M/, 'MAX 10'], [/^1S|^10S/, 'Stratix 10'], [/^AG/, 'Agilex'], [/^5CE|^5CG|^5CS/, 'Cyclone V'], [/^5AG[XTS]|^5AS/, 'Arria V'], [/^5SG|^5SE/, 'Stratix V'],
  [/^EP4CE/, 'Cyclone IV E'], [/^EP4CGX/, 'Cyclone IV GX'], [/^EP4S/, 'Stratix IV'], [/^EP3C/, 'Cyclone III'], [/^EP2C/, 'Cyclone II'], [/^5M/, 'MAX V'], [/^EPM\d+[GZ]?/, 'MAX II'],
];
const LATTICE: Array<[RegExp, string]> = [
  [/^LFE5/, 'ECP5'], [/^LCMXO3/, 'MachXO3'], [/^LCMXO2/, 'MachXO2'], [/^LFMXO5/, 'MachXO5-NX'], [/^LFE3/, 'ECP3'], [/^LIFCL/, 'CrossLink-NX'], [/^LFD2NX/, 'Certus-NX'], [/^LFCPNX/, 'CertusPro-NX'], [/^LAV-AT/, 'Avant'], [/^ICE40/, 'iCE40'],
];
// The device databases name packages in full, the order codes by a letter or two.
const PACKAGES: Array<[string, string]> = [['BG', 'CABGA'], ['MG', 'CSFBGA'], ['TG', 'TQFP'], ['SG', 'QFN'], ['UWG', 'WLCSP'], ['FTG', 'FTBGA'], ['FG', 'FPBGA']];
const lookup = (table: Array<[RegExp, string]>, code: string) => table.find(([rx]) => rx.test(code))?.[1];

/** Reads an order code such as xc7a35tcpg236-1, 10AX115S2F45I1SG or LFE5U-85F-6BG381C. */
export function readPart(code: string): DeviceRef | undefined {
  const text = code.trim(), low = text.toLowerCase(), up = text.toUpperCase();
  let m: RegExpMatchArray | null;
  if (/^x[ca]/.test(low)) {
    const family = lookup(XILINX, low) ?? 'Xilinx';
    if ((m = low.match(/^(x[ca][a-z0-9]*\d(?:\w*(?=-[a-z])|ti|t|an|[aels])?)-?([cfhprstv][a-z]{1,3}\d{2,4})-(.+)$/))) return { family, part: m[1], package: m[2].toUpperCase(), speed: m[3].toUpperCase() };
    return { family, part: low, package: '' };
  }
  if (lookup(INTEL, up)) return { family: lookup(INTEL, up)!, part: up, package: '' };
  const family = lookup(LATTICE, up);
  if (!family) return undefined;
  if (family === 'iCE40') {
    if ((m = up.match(/^ICE40([A-Z0-9]+)-([A-Z]+)(\d+)([A-Z]*)$/))) return { family, part: m[1].toLowerCase(), package: (m[2] + m[3]).toLowerCase(), ...(m[4] ? { grade: m[4] } : {}) };
  } else if ((m = up.match(/^(.+)-(\d)([A-Z]+?)(\d+)([A-Z]*)$/))) {
    return { family, part: m[1], package: (PACKAGES.find(p => p[0] === m![3])?.[1] ?? m[3]) + m[4], speed: m[2], ...(m[5] ? { grade: m[5] } : {}) };
  }
  return { family, part: up, package: '' };
}

/** The order code of a device, or as much of it as is known. */
export function partCode(d: DeviceRef): string {
  const part = d.part.trim(), pkg = (d.package ?? '').trim();
  if (/^x[ca]/i.test(part)) {
    const [name, speed] = [part.toLowerCase().replace(/-\d\w*$/, ''), (d.speed || part.match(/-(\d\w*)$/)?.[1] || '1')];
    if (!pkg) return name;
    return /^xc(ku|vu|au|zu|v[cmpeh])/.test(name) ? `${name}-${pkg.toLowerCase()}-${speed.toLowerCase()}` : `${name}${pkg.toLowerCase()}-${speed.toUpperCase()}`;
  }
  if (/^ice40/i.test(d.family)) return `iCE40${part.replace(/^ice40/i, '').toUpperCase()}${pkg ? `-${pkg.toUpperCase()}` : ''}${d.grade ?? ''}`;
  if (toolOfFamily(d.family) === 'diamond' || toolOfFamily(d.family) === 'radiant') {
    if (!pkg) return part.toUpperCase();
    const found = PACKAGES.find(p => pkg.toUpperCase().startsWith(p[1]));
    return `${part.toUpperCase()}-${d.speed || '6'}${found ? found[0] + pkg.slice(found[1].length) : pkg.toUpperCase()}${d.grade ?? 'C'}`;
  }
  return part.toUpperCase();
}

/** The tool that builds for a family. */
export function toolOfFamily(family = ''): VendorTool | undefined {
  const f = family.toLowerCase();
  if (/spartan-?[36]|virtex-?[456]|xc[36]/.test(f)) return 'ise';
  if (/artix|kintex|virtex|spartan-?7|zynq|versal|ultrascale|xc7|xilinx/.test(f)) return 'vivado';
  if (/cyclone|arria|stratix|agilex|^max ?(10|ii|v)/.test(f)) return 'quartus';
  if (/ice40|-nx|avant|crosslink|certus/.test(f)) return 'radiant';
  if (/ecp|machxo|lattice/.test(f)) return 'diamond';
  return undefined;
}
