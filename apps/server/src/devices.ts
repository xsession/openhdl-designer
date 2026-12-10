// Device packages and their pins, read from the databases the installed tools carry (icestorm, Project Trellis),
// and a built-in table for Spartan-6, which has no open place and route tool to bring one.
import fs from 'node:fs/promises';
import path from 'node:path';
import { suiteRoot } from './ossCadSuite.js';
import { SPARTAN6_BONDS } from './spartan6Bonds.js';

export interface DevicePin { name: string; bank?: string; function?: string; kind: 'io' | 'clock' | 'config' }
export interface DevicePart { part: string; packages: string[] }
export interface DeviceFamily { family: string; source: string; parts: DevicePart[] }

const ICE40: Record<string, { db: string; suffix: string }> = {
  lp384: { db: '384', suffix: '' }, lp1k: { db: '1k', suffix: '' }, hx1k: { db: '1k', suffix: '' }, lp4k: { db: '8k', suffix: ':4k' }, hx4k: { db: '8k', suffix: ':4k' },
  lp8k: { db: '8k', suffix: '' }, hx8k: { db: '8k', suffix: '' }, up5k: { db: '5k', suffix: '' }, u4k: { db: 'u4k', suffix: '' },
};
const share = () => { const root = suiteRoot(); return root ? path.join(root, 'share') : undefined; };
const cache = new Map<string, Promise<string>>();
const read = (file: string) => { if (!cache.has(file)) cache.set(file, fs.readFile(file, 'utf8')); return cache.get(file)!; };

function sections(text: string, name: string): Array<{ argument: string; lines: string[] }> {
  const out: Array<{ argument: string; lines: string[] }> = [];
  let current: { argument: string; lines: string[] } | undefined;
  for (const line of text.split('\n')) {
    if (line.startsWith('.')) { current = undefined; const [head, ...rest] = line.trim().split(/\s+/); if (head === `.${name}`) { current = { argument: rest.join(' '), lines: [] }; out.push(current); } }
    else if (current && line.trim()) current.lines.push(line.trim());
  }
  return out;
}

let listed: Promise<DeviceFamily[]> | undefined;
export function listDevices(): Promise<DeviceFamily[]> { return listed ??= scanDevices(); }
async function scanDevices(): Promise<DeviceFamily[]> {
  const base = share();
  const families: DeviceFamily[] = [];
  const spartan6: DeviceFamily = { family: 'Spartan-6', source: 'Project Combine database (built in)', parts: Object.entries(SPARTAN6_BONDS).map(([part, packages]) => ({ part, packages: Object.keys(packages).map(p => p.toUpperCase()) })) };
  if (!base) return [spartan6];
  const ice: DevicePart[] = [];
  for (const [part, { db, suffix }] of Object.entries(ICE40)) {
    try {
      const packages = sections(await read(path.join(base, 'icebox', `chipdb-${db}.txt`)), 'pins').map(s => s.argument)
        .filter(p => (suffix ? p.endsWith(suffix) : !p.includes(':'))).map(p => p.replace(suffix, ''));
      if (packages.length) ice.push({ part, packages });
    } catch { /* this chip database is not installed */ }
  }
  if (ice.length) families.push({ family: 'iCE40', source: 'icestorm chip database', parts: ice });
  try {
    const devices = JSON.parse(await read(path.join(base, 'trellis', 'database', 'devices.json'))).families ?? {};
    for (const [family, info] of Object.entries<any>(devices)) {
      const parts = Object.entries<any>(info.devices ?? {}).map(([part, d]) => ({ part, packages: (d.packages ?? []).map((p: string) => p.toUpperCase()) }));
      if (parts.length) families.push({ family, source: 'Project Trellis database', parts });
    }
  } catch { /* Project Trellis is not installed */ }
  families.push(spartan6);
  return families;
}

export async function devicePins(family: string, part: string, pkg: string): Promise<DevicePin[]> {
  if (/spartan-?6/i.test(family)) {
    const pins = SPARTAN6_BONDS[part.toLowerCase()]?.[pkg.toLowerCase()];
    if (!pins) throw new Error(`${part} has no package ${pkg}`);
    const bank: Record<string, string> = { N: '0', E: '1', S: '2', W: '3' };
    const order = (name: string) => name.replace(/\d+/g, d => d.padStart(4, '0'));
    return Object.entries(pins).sort((a, b) => order(a[0]).localeCompare(order(b[0]))).map(([name, site]) => ({ name, bank: bank[site[4]], function: site, kind: 'io' }) as DevicePin);
  }
  const base = share();
  if (!base) throw new Error('No tool suite with device databases was found');
  if (family.toLowerCase() === 'ice40') {
    const entry = ICE40[part.toLowerCase()];
    if (!entry) throw new Error(`Unknown iCE40 part ${part}`);
    const text = await read(path.join(base, 'icebox', `chipdb-${entry.db}.txt`));
    const section = sections(text, 'pins').find(s => s.argument === pkg.toLowerCase() + entry.suffix);
    if (!section) throw new Error(`${part} has no package ${pkg}`);
    const globals = new Map<string, string>();
    for (const s of sections(text, 'gbufpin')) for (const line of s.lines) { const [x, y, z, g] = line.split(/\s+/); globals.set(`${x} ${y} ${z}`, g); }
    return section.lines.map(line => {
      const [name, x, y, z] = line.split(/\s+/);
      const global = globals.get(`${x} ${y} ${z}`);
      return { name, function: global !== undefined ? `GBIN${global}` : `IO_${x}_${y}_${z}`, kind: global !== undefined ? 'clock' : 'io' } as DevicePin;
    });
  }
  if (!/^[A-Za-z0-9_-]+$/.test(family) || !/^[A-Za-z0-9_-]+$/.test(part)) throw new Error('Bad device name');
  const io = JSON.parse(await read(path.join(base, 'trellis', 'database', family, part, 'iodb.json')));
  const pins = io.packages?.[pkg.toUpperCase()];
  if (!pins) throw new Error(`${part} has no package ${pkg}`);
  const meta: any[] = io.pio_metadata ?? [];
  return Object.entries<any>(pins).map(([name, at]) => {
    const m = meta.find(x => x.col === at.col && x.row === at.row && x.pio === at.pio);
    const fn: string | undefined = m?.function;
    return { name, bank: m?.bank !== undefined ? String(m.bank) : undefined, function: fn ?? `PIO_R${at.row}C${at.col}${at.pio}`, kind: fn && /PCLK|GR_PCLK|PLL/i.test(fn) ? 'clock' : 'io' } as DevicePin;
  });
}
