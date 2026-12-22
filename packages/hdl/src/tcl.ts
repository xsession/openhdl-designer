// Runs the plain part of a Tcl script: variables, lists, file names, foreach and if bodies. It is enough for the project scripts
// that FPGA tools write; commands it does not know go to the caller with their words.
export interface TclHost {
  /** A command that is not part of the language here. What it returns is the value of [command]. */
  command(words: string[]): string | void;
  /** The folder of the script. */
  folder: string;
}

const matching = (s: string, i: number, open: string, close: string) => {
  for (let depth = 0, k = i; k < s.length; k++) {
    if (s[k] === '\\') { k++; continue; }
    if (s[k] === open) depth++; else if (s[k] === close && --depth === 0) return k;
  }
  return s.length;
};

/** The commands of a script, each with its words as written. */
export function tclCommands(script: string): string[][] {
  const s = script.replace(/\\\r?\n\s*/g, ' '), out: string[][] = [];
  let words: string[] = [], i = 0;
  const end = () => { if (words.length) out.push(words); words = []; };
  while (i < s.length) {
    const c = s[i];
    if (c === '\n' || c === ';' || c === '\r') { end(); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '#' && !words.length) { while (i < s.length && s[i] !== '\n') i++; continue; }
    const from = i;
    if (c === '{') i = matching(s, i, '{', '}') + 1;
    else if (c === '"') { i++; while (i < s.length && s[i] !== '"') i = s[i] === '\\' ? i + 2 : s[i] === '[' ? matching(s, i, '[', ']') + 1 : i + 1; i++; }
    else while (i < s.length && !/[\s;]/.test(s[i])) i = s[i] === '\\' ? i + 2 : s[i] === '[' ? matching(s, i, '[', ']') + 1 : s[i] === '{' ? matching(s, i, '{', '}') + 1 : i + 1;
    words.push(s.slice(from, i));
  }
  end();
  return out;
}

/** The items of a Tcl list. */
export function tclList(text: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i])) { i++; continue; }
    if (text[i] === '{') { const e = matching(text, i, '{', '}'); out.push(text.slice(i + 1, e)); i = e + 1; continue; }
    if (text[i] === '"') { const e = text.indexOf('"', i + 1); out.push(text.slice(i + 1, e < 0 ? undefined : e)); i = e < 0 ? text.length : e + 1; continue; }
    const from = i;
    while (i < text.length && !/\s/.test(text[i])) i++;
    out.push(text.slice(from, i));
  }
  return out;
}
const item = (s: string) => /[\s{}"]/.test(s) || !s ? `{${s}}` : s;

export function runTcl(script: string, host: TclHost, vars = new Map<string, string>(), depth = 0): string {
  if (depth > 20) return '';
  const substitute = (text: string): string => {
    let out = '';
    for (let i = 0; i < text.length;) {
      let m: RegExpMatchArray | null;
      if (text[i] === '\\' && i + 1 < text.length) { out += text[i + 1] === 'n' ? '\n' : text[i + 1]; i += 2; }
      else if (text[i] === '[') { const e = matching(text, i, '[', ']'); out += runTcl(text.slice(i + 1, e), host, vars, depth + 1); i = e + 1; }
      else if (text[i] === '$' && (m = text.slice(i).match(/^\$(?:\{([^}]+)\}|((?:::)?\w+(?:::\w+)*(?:\([^)]*\))?))/))) { const name = m[1] ?? m[2]; out += vars.get(name) ?? (name === '::quartus(qip_path)' ? host.folder : ''); i += m[0].length; }
      else out += text[i++];
    }
    return out;
  };
  let value = '';
  for (const raw of tclCommands(script)) {
    const words = raw.map(w => w[0] === '{' && w.endsWith('}') ? w.slice(1, -1) : substitute(w[0] === '"' ? w.slice(1, -1) : w));
    const [name, ...a] = words;
    switch (name) {
      case 'set': if (a.length > 1) vars.set(a[0], a[1]); value = vars.get(a[0]) ?? ''; break;
      case 'list': value = a.map(item).join(' '); break;
      case 'lappend': value = [vars.get(a[0]) ?? '', ...a.slice(1).map(item)].filter(Boolean).join(' '); vars.set(a[0], value); break;
      case 'concat': value = a.join(' '); break;
      case 'file':
        if (a[0] === 'join') value = a.slice(1).reduce((x, y) => /^([a-z]:)?[\\/]/i.test(y) ? y : x ? `${x}/${y}` : y, '');
        else if (a[0] === 'normalize') value = a[1] ?? '';
        else if (a[0] === 'dirname') value = (a[1] ?? '').includes('/') ? a[1].replace(/\/[^/]*$/, '') : '.';
        else if (a[0] === 'tail') value = (a[1] ?? '').replace(/^.*\//, '');
        else value = '';
        break;
      case 'info': value = a[0] === 'script' ? `${host.folder ? `${host.folder}/` : ''}script.tcl` : ''; break;
      case 'if': if (a[1] !== undefined) runTcl(a[1] === 'then' ? a[2] ?? '' : a[1], host, vars, depth + 1); value = ''; break;   // both ways of a test are not needed: the scripts test for what is missing
      case 'foreach': for (const v of tclList(a[1] ?? '').slice(0, 5000)) { vars.set(a[0], v); runTcl(a[2] ?? '', host, vars, depth + 1); } value = ''; break;
      case 'proc': case 'puts': case 'expr': case 'string': case 'return': case 'exit': case 'package': case 'cd': case 'catch': value = ''; break;
      default: value = host.command(words) ?? '';
    }
  }
  return value;
}
