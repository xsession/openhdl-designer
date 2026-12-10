// Value change dump (VCD) reading and the value helpers a wave window needs.

export interface WaveSignal {
  id: string;            // the VCD identifier code; signals that share it share their change lists
  name: string;          // name with the declared range, e.g. q[7:0]
  path: string;          // scope path and name joined with '.'
  scope: string[];
  width: number;
  kind: string;          // wire, reg, real, parameter...
  times: number[];       // change times in timescale units, ascending
  values: string[];      // the value from that time on: bits ('0','1','x','z'), most significant first; reals as text
}
export interface WaveScope { name: string; kind: string; path: string; scopes: WaveScope[]; signals: WaveSignal[] }
export interface WaveData {
  timescale: { value: number; unit: string };
  unitSeconds: number;
  endTime: number;
  signals: WaveSignal[];
  root: WaveScope;
  date?: string;
  version?: string;
}

const units: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };

export function parseVcd(source: string): WaveData {
  const root: WaveScope = { name: '', kind: 'root', path: '', scopes: [], signals: [] };
  const data: WaveData = { timescale: { value: 1, unit: 'ns' }, unitSeconds: 1e-9, endTime: 0, signals: [], root };
  const byId = new Map<string, { times: number[]; values: string[]; width: number }>();
  const stack: WaveScope[] = [root];
  const tokens = source.split(/\s+/);
  let i = 0, time = 0;
  const until = () => { const out: string[] = []; while (i < tokens.length && tokens[i] !== '$end') out.push(tokens[i++]); i++; return out; };
  const change = (id: string, value: string) => {
    const s = byId.get(id);
    if (!s) return;
    if (value.length < s.width && s.width > 1) value = (value[0] === 'x' || value[0] === 'z' ? value[0] : '0').repeat(s.width - value.length) + value;
    const n = s.times.length;
    if (n && s.times[n - 1] === time) s.values[n - 1] = value;
    else if (!n || s.values[n - 1] !== value) { s.times.push(time); s.values.push(value); }
  };
  while (i < tokens.length) {
    const t = tokens[i++];
    if (!t) continue;
    if (t === '$scope') {
      const [kind = 'module', name = ''] = until();
      const parent = stack[stack.length - 1];
      const scope: WaveScope = { name, kind, path: parent.path ? `${parent.path}.${name}` : name, scopes: [], signals: [] };
      parent.scopes.push(scope); stack.push(scope);
    } else if (t === '$upscope') { until(); if (stack.length > 1) stack.pop(); }
    else if (t === '$var') {
      const [kind, width, id, ...rest] = until();
      const scope = stack[stack.length - 1];
      const name = rest.join('').replace(/^\\/, '');      // an escaped identifier keeps its name without the backslash
      const w = Math.max(1, Number(width) || 1);
      if (!byId.has(id)) byId.set(id, { times: [], values: [], width: w });
      const shared = byId.get(id)!;
      const signal: WaveSignal = { id, name, path: scope.path ? `${scope.path}.${name}` : name, scope: scope.path ? scope.path.split('.') : [], width: w, kind, times: shared.times, values: shared.values };
      scope.signals.push(signal); data.signals.push(signal);
    } else if (t === '$timescale') {
      const m = until().join('').match(/^(\d+)\s*([munpf]?s)$/);
      if (m) { data.timescale = { value: Number(m[1]), unit: m[2] }; data.unitSeconds = Number(m[1]) * units[m[2]]; }
    } else if (t === '$date') data.date = until().join(' ');
    else if (t === '$version') data.version = until().join(' ');
    else if (t === '$comment' || t === '$enddefinitions') until();
    else if (t === '$dumpvars' || t === '$dumpall' || t === '$dumpon' || t === '$dumpoff' || t === '$end') continue;
    else if (t[0] === '#') { time = Number(t.slice(1)); if (time > data.endTime) data.endTime = time; }
    else if (t[0] === 'b' || t[0] === 'B') change(tokens[i++], t.slice(1).toLowerCase());
    else if (t[0] === 'r' || t[0] === 'R') change(tokens[i++], t.slice(1));
    else if ('01xXzZuUwWlLhH-'.includes(t[0])) change(t.slice(1), t[0].toLowerCase());
  }
  return data;
}

/** The index of the change in force at `time`, or -1 before the first one. */
export function changeIndex(signal: WaveSignal, time: number): number {
  let lo = 0, hi = signal.times.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (signal.times[mid] <= time) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}
export const valueAt = (signal: WaveSignal, time: number): string | undefined => { const i = changeIndex(signal, time); return i < 0 ? undefined : signal.values[i]; };

/** The nearest change of the signal after (direction 1) or before (-1) `time`; undefined when there is none. */
export function nextEdge(signal: WaveSignal, time: number, direction: 1 | -1): number | undefined {
  const i = changeIndex(signal, time);
  if (direction > 0) return signal.times[i + 1];
  if (i < 0) return undefined;
  return signal.times[i] < time ? signal.times[i] : signal.times[i - 1];
}

export type Radix = 'bin' | 'hex' | 'dec' | 'signed' | 'oct' | 'ascii';
export const radixes: Radix[] = ['hex', 'bin', 'dec', 'signed', 'oct', 'ascii'];

export function formatValue(bits: string | undefined, radix: Radix = 'hex', kind = 'wire'): string {
  if (bits === undefined) return '';
  if (kind === 'real') return bits;
  if (bits.length === 1) return bits;
  if (radix === 'bin') return bits;
  if (/[xz]/.test(bits)) {
    if (radix !== 'hex' && radix !== 'oct') return /^x+$/.test(bits) ? 'x' : /^z+$/.test(bits) ? 'z' : bits;
    const size = radix === 'hex' ? 4 : 3;
    const padded = bits.padStart(Math.ceil(bits.length / size) * size, '0');
    let out = '';
    for (let i = 0; i < padded.length; i += size) {
      const chunk = padded.slice(i, i + size);
      out += /z/.test(chunk) && !/[01x]/.test(chunk) ? 'z' : /[xz]/.test(chunk) ? 'x' : parseInt(chunk, 2).toString(radix === 'hex' ? 16 : 8);
    }
    return out;
  }
  const value = BigInt('0b' + bits);
  if (radix === 'hex') return value.toString(16).toUpperCase().padStart(Math.ceil(bits.length / 4), '0');
  if (radix === 'oct') return value.toString(8);
  if (radix === 'signed') return (bits[0] === '1' ? value - (1n << BigInt(bits.length)) : value).toString();
  if (radix === 'ascii') {
    let out = '';
    for (let i = bits.length % 8 || 8, start = 0; start < bits.length; start = i, i += 8) { const code = parseInt(bits.slice(start, i), 2); out += code >= 32 && code < 127 ? String.fromCharCode(code) : '.'; }
    return out;
  }
  return value.toString();
}

/** A time in timescale units as text with a fitting unit, e.g. 12.5 ns. */
export function formatTime(time: number, data: Pick<WaveData, 'unitSeconds'>): string {
  const seconds = time * data.unitSeconds;
  if (seconds === 0) return '0';
  const scale: Array<[number, string]> = [[1, 's'], [1e-3, 'ms'], [1e-6, 'us'], [1e-9, 'ns'], [1e-12, 'ps'], [1e-15, 'fs']];
  const [factor, unit] = scale.find(([f]) => Math.abs(seconds) >= f) ?? scale[scale.length - 1];
  return `${Number((seconds / factor).toPrecision(6))} ${unit}`;
}
