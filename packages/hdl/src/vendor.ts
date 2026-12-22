// Projects of the FPGA makers' tools: Vivado, ISE, Quartus Prime, Diamond and Radiant. Reads their project files and scripts into
// a project here, and writes a folder that the tool opens.
import { getTopModule, parseXml, type Constraints, type DeviceRef, type Diagnostic, type HDL, type ProjectModel, type SourceFileSnapshot, type XmlNode } from '@openhdl/model';
import { detectHDLLanguage, importHDLProject, type HDLSourceFile, type ImportStatistics } from './importer.js';
import { generateLpf, generatePdc, generateQsf, generateSdc, generateUcf, generateXdc, parsePinFile, type ConstraintFormat } from './constraints.js';
import { generate, generateProject, hdlFileName } from './index.js';
import { partCode, readPart, toolOfFamily, vendorTools, type VendorTool } from './device.js';
import { runTcl, tclList } from './tcl.js';

export interface VendorFile { path: string; content: string }
interface VendorSource { path: string; library?: string; language?: HDL; simulation?: boolean }
export interface VendorProject {
  tool: VendorTool; file: string; name: string; top?: string; device?: DeviceRef;
  sources: VendorSource[]; constraints: string[]; includeDirs: string[]; defines: Record<string, string>;
  left: string[];      // files of the project that cannot be read here: IP, block designs, schematics
  missing: string[];   // files the project names that were not given
  settings: string[];  // further Quartus assignments, kept as written
}

const HDL_FILE = /\.(v|vh|sv|svh|vhd|vhdl)$/i, CONSTRAINT_FILE = /\.(xdc|ucf|sdc|lpf|pdc|ldc|qsf)$/i;
const PROJECT_FILE = /\.(xpr|xise|qsf|ldf|rdf|tcl)$/i;
const OUTPUT_FOLDER = /(^|\/)([^/]+\.(runs|cache|gen|sim|hw|ip_user_files|tmp)|db|incremental_db|output_files|simulation\/(modelsim|questa)|qdb|_xmsgs|xst|_ngo|iseconfig|\.git|\.Xil|node_modules)\//i;

/** Whether a file of a folder is of use for reading a vendor project. */
export const vendorFileNeeded = (path: string) => (HDL_FILE.test(path) || CONSTRAINT_FILE.test(path) || PROJECT_FILE.test(path) || /\.(qip|qpf)$/i.test(path)) && !OUTPUT_FOLDER.test(path);

/** The project files among the given ones, the tools' own files before scripts. */
export function findVendorProjects(files: VendorFile[]): Array<{ path: string; tool: VendorTool }> {
  const out: Array<{ path: string; tool: VendorTool }> = [];
  for (const f of files) { const tool = PROJECT_FILE.test(f.path) ? toolOf(f) : undefined; if (tool) out.push({ path: f.path, tool }); }
  const rank = (p: string) => (/\.tcl$/i.test(p) ? 1000 : 0) + p.split('/').length;
  return out.sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
}
function toolOf(f: VendorFile): VendorTool | undefined {
  const text = f.content;
  switch (f.path.slice(f.path.lastIndexOf('.')).toLowerCase()) {
    case '.xpr': return /<Project\b/.test(text) ? 'vivado' : undefined;
    case '.xise': return /<project\b/.test(text) ? 'ise' : undefined;
    case '.ldf': return /<BaliProject\b/.test(text) ? 'diamond' : undefined;
    case '.rdf': return /<RadiantProject\b/.test(text) ? 'radiant' : undefined;
    case '.qsf': return /set_global_assignment/i.test(text) ? 'quartus' : undefined;
    case '.tcl':
      if (/^\s*(create_project|synth_design|read_verilog|read_vhdl)\b/m.test(text)) return 'vivado';
      if (/^\s*project\s+new\b/m.test(text)) return 'ise';
      if (/^\s*prj_project\s+new\b/m.test(text)) return 'diamond';
      if (/^\s*prj_create\b/m.test(text)) return 'radiant';
      if (/\bproject_new\b/.test(text) && /set_global_assignment/.test(text)) return 'quartus';
  }
  return undefined;
}

/** Joins and tidies a path: forward slashes, no `.` and `..` steps. */
function resolve(base: string, path: string): string {
  path = path.replace(/\\/g, '/').trim();
  const full = /^([a-z]:)?\//i.test(path) || !base ? path : `${base}/${path}`, out: string[] = [];
  for (const part of full.split('/')) { if (part === '..' && out.length && out[out.length - 1] !== '..') out.pop(); else if (part && part !== '.') out.push(part); }
  return (full.startsWith('/') ? '/' : '') + out.join('/');
}
const folderOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');

/** Finds files by the names a project uses for them, also when it was made on another computer or a system that ignores case. */
class Folder {
  private exact = new Map<string, string>(); private lower = new Map<string, string>(); private tails = new Map<string, string[]>();
  constructor(readonly files: Map<string, string>) {
    for (const path of files.keys()) {
      this.exact.set(path, path); this.lower.set(path.toLowerCase(), path);
      const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase(); this.tails.set(name, [...this.tails.get(name) ?? [], path]);
    }
  }
  find(path: string): string | undefined {
    const low = path.toLowerCase(), hit = this.exact.get(path) ?? this.lower.get(low);
    if (hit) return hit;
    // The longest common end wins, when only one file has it.
    const parts = low.replace(/^([a-z]:)?\//, '').split('/').filter(p => p !== '..');
    let found = this.tails.get(parts[parts.length - 1]) ?? [];
    for (let n = 2; found.length > 1 && n <= parts.length; n++) { const end = '/' + parts.slice(-n).join('/'), next = found.filter(p => `/${p}`.toLowerCase().endsWith(end)); if (!next.length) break; found = next; }
    return found.length === 1 ? found[0] : undefined;
  }
  under(path: string): string[] { const start = path ? `${path.toLowerCase()}/` : ''; return [...this.files.keys()].filter(f => f.toLowerCase().startsWith(start)); }
}

const nodes = (node: XmlNode | undefined, name: string): XmlNode[] => !node ? [] : node.children.flatMap(c => [...(c.name === name ? [c] : []), ...nodes(c, name)]);
const words = (text: string) => text.split(/[;\s|]+/).map(s => s.replace(/^["{]|["}]$/g, '')).filter(Boolean);
const plainLibrary = (name?: string) => name && !/^(work|xil_defaultlib)$/i.test(name) ? name : undefined;

/** Reads the project file `path`; `files` holds the texts of the folder it is in, by path. */
export function readVendorProject(path: string, files: VendorFile[]): VendorProject {
  const map = new Map(files.map(f => [resolve('', f.path), f.content])), folder = new Folder(map);
  path = resolve('', path);
  const text = map.get(path);
  if (text === undefined) throw new Error(`${path} is not among the files`);
  const tool = toolOf({ path, content: text });
  if (!tool) throw new Error(`${path} is not a project of Vivado, ISE, Quartus, Diamond or Radiant`);
  const base = folderOf(path);
  const p: VendorProject = { tool, file: path, name: baseName(path), sources: [], constraints: [], includeDirs: [], defines: {}, left: [], missing: [], settings: [] };
  const define = (text: string) => { const m = text.trim().match(/^([A-Za-z_]\w*)(?:\s*=\s*(.*))?$/); if (m) p.defines[m[1]] = (m[2] ?? '1').replace(/^"|"$/g, ''); };
  const include = (list: string[], from = base) => { for (const d of list) if (d) p.includeDirs.push(resolve(from, d)); };
  const add = (name: string, extra: Partial<VendorSource> & { from?: string } = {}) => {
    const wanted = resolve(extra.from ?? base, name), found = folder.find(wanted);
    if (!found) {
      if (HDL_FILE.test(wanted) || CONSTRAINT_FILE.test(wanted)) p.missing.push(wanted);
      else if (/\.[a-z0-9]+$/i.test(wanted)) p.left.push(wanted);
      else for (const f of folder.under(wanted)) if (HDL_FILE.test(f)) add(f, { ...extra, from: '' });
      return;
    }
    if (CONSTRAINT_FILE.test(found)) { if (!p.constraints.includes(found)) p.constraints.push(found); }
    else if (HDL_FILE.test(found)) {
      const known = p.sources.find(s => s.path === found), library = plainLibrary(extra.library);
      if (known) { if (!extra.simulation) known.simulation = undefined; if (library) known.library = library; if (extra.language) known.language = extra.language; }
      else p.sources.push({ path: found, ...(library ? { library } : {}), ...(extra.language ? { language: extra.language } : {}), ...(extra.simulation ? { simulation: true } : {}) });
    } else p.left.push(found);
  };

  if (tool === 'quartus' && /\.qsf$/i.test(path)) p.constraints.push(path);
  if (/\.(tcl|qsf)$/i.test(path)) readScript(p, text, base, map, folder, { add, define, include });
  else {
    const root = parseXml(text);
    if (tool === 'vivado') readXpr(p, root, base, { add, define, include });
    else if (tool === 'ise') readXise(p, root, { add, define, include });
    else readLattice(p, root, { add, define, include });
  }
  for (const key of ['left', 'missing', 'includeDirs'] as const) p[key] = [...new Set(p[key])];
  return p;
}
interface Into { add(name: string, extra?: Partial<VendorSource> & { from?: string }): void; define(text: string): void; include(list: string[], from?: string): void }

function readXpr(p: VendorProject, root: XmlNode, base: string, to: Into) {
  const folders: Record<string, string> = { $PPRDIR: base || '.', $PSRCDIR: resolve(base, `${p.name}.srcs`), $PGENDIR: resolve(base, `${p.name}.gen`), $PRUNDIR: resolve(base, `${p.name}.runs`), $PIPUSERFILESDIR: resolve(base, `${p.name}.ip_user_files`) };
  const real = (s: string) => s.replace(/^\$P\w+/, m => folders[m] ?? m), option = (node: XmlNode | undefined, name: string) => nodes(node, 'Option').filter(o => o.attributes.Name === name).map(o => o.attributes.Val ?? '');
  const part = option(root.children.find(c => c.name === 'Configuration'), 'Part')[0];
  if (part) p.device = readPart(part);
  for (const set of nodes(root, 'FileSet')) {
    const type = set.attributes.Type ?? '', simulation = /^SimulationSrcs$/i.test(type);
    if (/^Utils$/i.test(type)) continue;
    for (const file of nodes(set, 'File')) {
      const attr = (name: string) => nodes(file, 'Attr').filter(a => a.attributes.Name === name).map(a => a.attributes.Val);
      const used = attr('UsedIn'), kind = nodes(file, 'FileInfo')[0]?.attributes.SFType ?? '';
      if (attr('AutoDisabled')[0] === '1' && !simulation && attr('UserDisabled')[0] === '1' || attr('UserDisabled')[0] === '1') continue;
      const path = real(file.attributes.Path ?? '');
      if (/\.(wcfg|dcp|coe|mem|mif)$/i.test(path)) { p.left.push(resolve('', path)); continue; }
      to.add(path, { from: '', library: attr('Library')[0], simulation: simulation || used.length > 0 && !used.includes('synthesis') && !used.includes('implementation'), language: /^SVerilog$/i.test(kind) ? 'systemverilog' : undefined });
    }
    if (type === 'DesignSrcs') {
      p.top = option(set, 'TopModule')[0] || p.top;
      for (const d of [...option(set, 'VerilogDir'), ...option(set, 'IncludeDir')]) to.include([real(d)], '');
      for (const d of option(set, 'VerilogDefine')) for (const one of words(d)) to.define(one);
    }
  }
}

function readXise(p: VendorProject, root: XmlNode, to: Into) {
  const property = (name: string) => nodes(root, 'property').find(x => x.attributes.name === name)?.attributes.value ?? '';
  const device = property('Device');
  if (device) p.device = { family: readPart(device)?.family ?? property('Device Family'), part: device.toLowerCase(), package: property('Package').toUpperCase(), speed: property('Speed Grade').replace(/^-/, '') };
  p.top = property('Implementation Top').split('|')[1] || undefined;
  to.include(property('Verilog Include Directories').split('|').map(s => s.replace(/"/g, '')));
  for (const d of words(property('Verilog Macros'))) to.define(d);
  for (const file of nodes(root, 'file')) {
    const uses = nodes(file, 'association').map(a => a.attributes.name);
    to.add(file.attributes.name ?? '', { library: nodes(file, 'library')[0]?.attributes.name, simulation: uses.length > 0 && !uses.includes('Implementation') });
  }
}

function readLattice(p: VendorProject, root: XmlNode, to: Into) {
  const { device, title, default_implementation: active } = root.attributes;
  if (device) p.device = readPart(device);
  if (title) p.name = title;
  const all = nodes(root, 'Implementation'), impl = all.find(i => i.attributes.title === active) ?? all[0], options = impl?.children.find(c => c.name === 'Options')?.attributes ?? {};
  p.top = options.def_top || options.top || nodes(impl, 'Source').map(s => nodes(s, 'Options')[0]?.attributes.top_module).find(Boolean);
  to.include((options['include path'] ?? options.include_path ?? '').split(/[;|]/));
  for (const d of (options.VERILOG_DIRECTIVES ?? '').split(';')) to.define(d);
  const sources = nodes(impl, 'Source');
  for (const s of sources) {
    const o = nodes(s, 'Options')[0]?.attributes ?? {};
    if (/^true$/i.test(s.attributes.excluded ?? '') || /Strategy|Programming|Reveal|Analyzer/i.test(s.attributes.type ?? '')) continue;
    to.add(s.attributes.name ?? '', { library: o.lib, simulation: /^SimOnly$/i.test(s.attributes.syn_sim ?? '') });
  }
}

function readScript(p: VendorProject, text: string, base: string, map: Map<string, string>, folder: Folder, to: Into, depth = 0) {
  const flags = new Set(['-norecurse', '-force', '-quiet', '-verbose', '-sv', '-scan_for_includes', '-vhdl2008', '-in_memory', '-copy_to', '-forceOne', '-exclude']);
  /** The options and plain words of a command. */
  const split = (list: string[]) => {
    const options: Record<string, string> = {}, plain: string[] = [];
    for (let i = 0; i < list.length; i++) if (/^-[a-z]/i.test(list[i])) { if (flags.has(list[i]) || i + 1 >= list.length) options[list[i]] = ''; else options[list[i]] = list[++i]; } else plain.push(list[i]);
    return { options, plain };
  };
  const files = (plain: string[]) => plain.flatMap(tclList), set = (name: string, value: string, target = '') => {
    switch (name.toLowerCase()) {
      case 'part': p.device = readPart(value) ?? p.device; break;
      case 'top': if (!/^sim/i.test(target)) p.top = value || p.top; break;
      case 'include_dirs': to.include(tclList(value)); break;
      case 'verilog_define': tclList(value).forEach(to.define); break;
      case 'library': for (const f of tclList(target)) to.add(f, { library: value }); break;
      case 'file_type': if (/systemverilog/i.test(value)) for (const f of tclList(target)) to.add(f, { language: 'systemverilog' }); break;
    }
  };
  const command = (w: string[]): string | void => {
    const { options, plain } = split(w.slice(1));
    switch (w[0]) {
      // Quartus
      case 'set_global_assignment': {
        const name = (options['-name'] ?? '').toUpperCase(), value = plain[0] ?? '', library = options['-library'];
        if (name === 'DEVICE') p.device = { ...(readPart(value) ?? { part: value, package: '' }), family: p.device?.family || readPart(value)?.family || '' };
        else if (name === 'FAMILY') p.device = { part: '', package: '', ...p.device, family: value };
        else if (name === 'TOP_LEVEL_ENTITY') p.top = value.split('|').pop();
        else if (name === 'SEARCH_PATH') to.include(value.split(';'));
        else if (name === 'VERILOG_MACRO') to.define(value);
        else if (name === 'QIP_FILE') {
          const qip = folder.find(resolve(base, value));
          if (qip && depth < 8) readScript(p, map.get(qip)!, folderOf(qip), map, folder, to, depth + 1); else p.missing.push(resolve(base, value));
        }
        else if (/^(VERILOG|SYSTEMVERILOG|VHDL|SOURCE|SDC|VERILOG_INCLUDE|VERILOG_TEST_BENCH|VHDL_TEST_BENCH|SYNTHESIS_ONLY_QIP|QSYS|IP|BDF|MIF|HEX|TEXT|SIGNALTAP|VQM|EDIF|AHDL|MISC|CDF)_FILE$/.test(name)) {
          if (/^(SIGNALTAP|MISC|TEXT|CDF)/.test(name)) { if (!depth) p.left.push(resolve(base, value)); }
          else to.add(value, { from: base, library, language: name === 'SYSTEMVERILOG_FILE' ? 'systemverilog' : undefined, simulation: /TEST_BENCH/.test(name) || undefined });
        }
        break;
      }
      case 'project_new': p.name = plain[0] || p.name; break;
      case 'source': { const f = folder.find(resolve(base, plain[0] ?? '')); if (f && depth < 8) { if (p.tool === 'quartus') p.constraints.push(f); readScript(p, map.get(f)!, folderOf(f), map, folder, to, depth + 1); } break; }
      // Vivado
      case 'create_project': if (plain[0]) p.name = plain[0]; if (options['-part']) set('part', options['-part']); break;
      case 'synth_design': if (options['-top']) p.top = options['-top']; if (options['-part']) set('part', options['-part']); if (options['-include_dirs']) set('include_dirs', options['-include_dirs']); if (options['-verilog_define']) to.define(options['-verilog_define']); break;
      case 'read_verilog': for (const f of files(plain)) to.add(f, { from: base, language: '-sv' in options ? 'systemverilog' : undefined }); break;
      case 'read_vhdl': for (const f of files(plain)) to.add(f, { from: base, library: options['-library'] }); break;
      case 'read_xdc': case 'read_ip': case 'read_bd': for (const f of files(plain)) to.add(f, { from: base }); break;
      case 'add_files': case 'import_files': for (const f of files(plain)) to.add(f, { from: base, simulation: /^sim/i.test(options['-fileset'] ?? '') }); return plain.join(' ');
      case 'get_filesets': case 'get_files': case 'get_property': case 'current_fileset': case 'get_ports': return plain[plain.length - 1] ?? '';
      case 'set_property':
        if (options['-name'] !== undefined) set(options['-name'], options['-value'] ?? '', options['-objects'] ?? plain[0] ?? '');
        else if (options['-dict']) { const d = tclList(options['-dict']); for (let i = 0; i + 1 < d.length; i += 2) set(d[i], d[i + 1], plain[0]); }
        else set(plain[0] ?? '', plain[1] ?? '', plain[2] ?? '');
        break;
      // ISE
      case 'project':
        if (w[1] === 'new') p.name = baseName(w[2] ?? p.name);
        else if (w[1] === 'set') {
          const key = (w[2] ?? '').toLowerCase(), value = w[3] ?? '', d = p.device ?? { family: '', part: '', package: '' };
          if (key === 'device') p.device = { ...d, part: value.toLowerCase(), family: readPart(value)?.family ?? d.family };
          else if (key === 'package') p.device = { ...d, package: value.toUpperCase() };
          else if (key === 'speed') p.device = { ...d, speed: value.replace(/^-/, '') };
          else if (key === 'family' && !d.family) p.device = { ...d, family: value };
          else if (key === 'top') p.top = w[4] || value;
          else if (key === 'verilog include directories') to.include(value.split('|'));
          else if (key === 'verilog macros') words(value).forEach(to.define);
        }
        break;
      case 'xfile': if (w[1] === 'add') to.add(w[2] ?? '', { from: base, library: options['-lib_vhdl'], simulation: /simulation/i.test(options['-view'] ?? '') }); break;
      // Diamond and Radiant
      case 'prj_project': if (w[1] !== 'new') break; // falls through
      case 'prj_create': if (options['-name']) p.name = options['-name']; if (options['-dev']) set('part', options['-dev']); if (options['-lpf']) to.add(options['-lpf'], { from: base }); break;
      case 'prj_impl': case 'prj_set_impl_opt': {
        const rest = plain.filter(x => x !== 'option'), key = rest[0], value = rest[1] ?? '';
        if (key === 'top') p.top = value; else if (key === 'include path') to.include(value.split(/[;\s]+/)); else if (key === 'VERILOG_DIRECTIVES') value.split(';').forEach(to.define);
        break;
      }
      case 'prj_src': if (w[1] === 'add') for (const f of plain.slice(1)) to.add(f, { from: base, library: options['-work'], simulation: '-simulate_only' in options }); break;
      case 'prj_add_source': for (const f of plain) to.add(f, { from: base, library: options['-work'], simulation: '-simulate_only' in options }); break;
    }
  };
  flags.add('-simulate_only');
  runTcl(text, { command, folder: base });
}

export interface VendorImport { project: ProjectModel; vendor: VendorProject; statistics: ImportStatistics; notes: string[]; diagnostics: Diagnostic[] }

const formatOf = (path: string) => { const e = path.slice(path.lastIndexOf('.') + 1).toLowerCase(); return (e === 'ldc' ? 'sdc' : e === 'tcl' ? 'qsf' : e) as ConstraintFormat; };
// Assignments of a .qsf that this project holds itself or that Quartus writes anew.
const OWN_ASSIGNMENT = /^set_global_assignment\s+.*-name\s+(FAMILY|DEVICE|TOP_LEVEL_ENTITY|SEARCH_PATH|VERILOG_MACRO|ORIGINAL_QUARTUS_VERSION|LAST_QUARTUS_VERSION|PROJECT_CREATION_TIME_DATE|PROJECT_OUTPUT_DIRECTORY|\w+_FILE)\b/i;

/** Reads a vendor project with its sources and constraints into a project. */
export function importVendorProject(files: VendorFile[], path?: string): VendorImport {
  const chosen = path ?? findVendorProjects(files)[0]?.path;
  if (!chosen) throw new Error('No project of Vivado (.xpr), ISE (.xise), Quartus (.qsf), Diamond (.ldf) or Radiant (.rdf) among the files');
  const vendor = readVendorProject(chosen, files), map = new Map(files.map(f => [resolve('', f.path), f.content])), notes: string[] = [];
  // Headers that sources include but the project does not list.
  const listed = new Set(vendor.sources.map(s => s.path)), queue = [...listed], folder = new Folder(map);
  for (let i = 0; i < queue.length; i++) for (const m of (map.get(queue[i]) ?? '').matchAll(/^\s*`include\s+"([^"]+)"/gm)) {
    const at = [folderOf(queue[i]), ...vendor.includeDirs, folderOf(vendor.file)].map(d => resolve(d, m[1])).find(f => map.has(f)) ?? folder.find(resolve('', m[1]));
    if (at) { if (!listed.has(at)) { listed.add(at); queue.push(at); vendor.sources.push({ path: at }); } }
    else if (!vendor.missing.includes(m[1])) vendor.missing.push(m[1]);
  }
  // Headers first: they hold what the others use.
  const sources: HDLSourceFile[] = vendor.sources.map(s => ({ path: s.path, content: map.get(s.path)!, library: s.library, language: s.language ?? detectHDLLanguage(s.path) }));
  const made = importHDLProject(sources, { projectName: vendor.name, top: vendor.top, includeDirs: vendor.includeDirs, defines: vendor.defines, embedSources: true });
  const project = made.project, simulation = new Set(vendor.sources.filter(s => s.simulation).map(s => s.path));
  for (const f of project.importInfo?.files ?? []) if (simulation.has(f.path)) f.simulation = true;

  const constraints: Constraints = { pins: [], clocks: [], ...(vendor.device ? { device: vendor.device } : {}) };
  for (const file of vendor.constraints) {
    const format = formatOf(file), read = parsePinFile(map.get(file)!, format);
    for (const pin of read.pins) { const old = constraints.pins.find(x => x.port === pin.port); if (old) Object.assign(old, pin); else constraints.pins.push(pin); }
    constraints.clocks = [...constraints.clocks.filter(k => !read.clocks.some(n => n.name === k.name)), ...read.clocks];
    for (const o of read.other ?? []) {
      const lines = o.lines.filter(l => format !== 'qsf' || /^set_/.test(l) && !OWN_ASSIGNMENT.test(l));
      if (lines.length) (constraints.other ??= []).push({ format, file, lines });
    }
  }
  project.constraints = constraints;
  project.vendor = { tool: vendor.tool, file: vendor.file, left: vendor.left };

  const found = getTopModule(project), some = (list: string[]) => list.slice(0, 8).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
  if (vendor.top && found?.name.toLowerCase() !== vendor.top.toLowerCase()) notes.push(`The top ${vendor.top} is not among the sources; ${found?.name ?? 'nothing'} was taken instead.`);
  if (vendor.missing.length) notes.push(`${vendor.missing.length} files that the project names were not found: ${some(vendor.missing)}. Choose the folder that holds them too.`);
  if (vendor.left.length) notes.push(`${vendor.left.length} files cannot be read here (IP cores, block designs, schematics, memory contents): ${some(vendor.left)}.`);
  const kept = (constraints.other ?? []).reduce((n, o) => n + o.lines.length, 0);
  if (kept) notes.push(`${kept} constraint lines have no field here. They are kept and written back for ${vendorTools[vendor.tool]}.`);
  const boxes = project.modules.filter(m => m.external).map(m => m.name);
  if (boxes.length) notes.push(`${boxes.length} modules have no source in the project (primitives or IP): ${some(boxes)}.`);
  if (!vendor.device) notes.push('The project names no device.');
  return { project, vendor, statistics: made.statistics, notes, diagnostics: made.diagnostics };
}

export interface VendorExport { files: Record<string, string>; notes: string[]; open: string }
interface OutFile { path: string; content: string; language: HDL; library?: string; simulation?: boolean }
const q = (s: string) => /[\s"{}$[\];]/.test(s) ? `{${s}}` : s;

/** The sources of a project: an imported file as it was while nothing in it was changed here, the others written anew. */
function projectSources(project: ProjectModel, notes: string[]): { sources: OutFile[]; includeDirs: string[] } {
  const snapshots = (project.importInfo?.files ?? []).filter((f): f is SourceFileSnapshot & { content: string } => f.content !== undefined);
  const paths = snapshots.map(f => resolve('', f.path)), sources: OutFile[] = [], done = new Set<string>(), rewritten: string[] = [];
  // The folders that all files share are left out.
  let root = paths.length ? folderOf(paths[0]) : '';
  while (root && !paths.every(p => p.startsWith(`${root}/`))) root = folderOf(root);
  const local = (path: string) => { const p = resolve('', path); return `src/${(root && p.startsWith(`${root}/`) ? p.slice(root.length + 1) : p).replace(/(^|\/)\.\.(?=\/)/g, '$1up').replace(/^([a-z]:)?\//i, '')}`; };
  const key = (m: { name: string; library?: string }) => `${plainLibrary(m.library) ?? ''}:${m.name}`.toLowerCase();
  if (snapshots.length) {
    const fresh = importHDLProject(snapshots.map(f => ({ path: f.path, content: f.content, language: f.language, library: f.library })), { embedSources: false }).project;
    const mine = new Map(project.modules.filter(m => !m.external).map(m => [key(m), m]));
    for (const f of snapshots) {
      const units = fresh.modules.filter(m => !m.external && m.source?.file === f.path);
      const same = units.every(u => { const m = mine.get(key(u)); return m && generate(m, project) === generate(u, fresh); });
      const extra = { language: f.language, library: plainLibrary(f.library), ...(f.simulation ? { simulation: true } : {}) };
      units.forEach(u => done.add(key(u)));
      if (same) { sources.push({ path: local(f.path), content: f.content, ...extra }); continue; }
      rewritten.push(f.path);
      const packages = (project.packages ?? []).filter(p => p.file === f.path);
      if (packages.length) sources.push({ path: local(f.path).replace(/(\.\w+)$/, '_packages$1'), content: packages.map(p => p.source).join('\n\n') + '\n', ...extra });
      for (const u of units) { const m = mine.get(key(u)); if (m) sources.push({ path: `${folderOf(local(f.path))}/${hdlFileName(m)}`, content: generate(m, project), ...extra, language: m.language }); }
    }
  }
  for (const m of project.modules) if (!m.external && !done.has(key(m))) sources.push({ path: `src/${hdlFileName(m)}`, content: generate(m, project), language: m.language, library: plainLibrary(m.library) });
  for (const [name, content] of Object.entries(generateProject(project))) if (/^(regs|debug)\/.*\.sv$/.test(name)) sources.push({ path: `src/${name}`, content, language: 'systemverilog' });
  if (rewritten.length) notes.push(`Written anew because of changes made here: ${rewritten.join(', ')}. The other files are as they were imported.`);
  // Files that would land on the same name.
  const used = new Set<string>();
  for (const s of sources) { const wanted = s.path; for (let n = 2; used.has(s.path.toLowerCase()); n++) s.path = wanted.replace(/(\.\w+)$/, `_${n}$1`); used.add(s.path.toLowerCase()); }
  const headers = sources.filter(s => /\.(vh|svh)$/i.test(s.path) || isHeader(s)).map(s => folderOf(s.path));
  const includeDirs = [...new Set([...headers, ...(project.importInfo?.includeDirs ?? []).map(local).filter(d => sources.some(s => s.path.startsWith(`${d}/`)))])];
  return { sources, includeDirs };
}
/** A Verilog file with only macros in it. */
const isHeader = (s: OutFile) => s.language !== 'vhdl' && !/\b(module|package|interface|program|class)\b/.test(s.content.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''));

/** Writes a project for a vendor's tool. `device` replaces the project's own; pin places then stay out, because they belong to the old part. */
export function exportVendorProject(project: ProjectModel, tool: VendorTool, device?: DeviceRef): VendorExport {
  const notes: string[] = [], own = project.constraints?.device, dev = device?.part ? device : own, name = (project.name || 'design').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, 'p$1');
  if (!dev?.part) throw new Error(`Choose the device: ${vendorTools[tool]} needs its order code.`);
  const fits = toolOfFamily(dev.family);
  if (fits && fits !== tool && !(tool === 'ise' && /(artix|kintex|virtex|spartan|zynq)-?7/i.test(dev.family))) throw new Error(`${partCode(dev)} is a ${dev.family}, which ${vendorTools[fits]} builds, not ${vendorTools[tool]}. Give a part for ${vendorTools[tool]}.`);
  const top = getTopModule(project);
  if (!top || top.external) throw new Error('The project has no top module with a source.');
  const moved = !!own?.part && (own.part.toLowerCase() !== dev.part.toLowerCase() || (own.package ?? '').toLowerCase() !== (dev.package ?? '').toLowerCase());
  const constraints: Constraints = { clocks: [], ...project.constraints, device: dev, pins: moved ? [] : project.constraints?.pins ?? [] };
  const p: ProjectModel = { ...project, name, constraints }, part = partCode(dev);
  if (moved && project.constraints?.pins.some(x => x.location)) notes.push(`The pin places belong to ${partCode(own!)} and were left out: give the pins of ${part} their places.`);
  const formats: Record<VendorTool, string[]> = { vivado: ['xdc', 'sdc'], ise: ['ucf'], quartus: ['qsf', 'sdc'], diamond: ['lpf', 'sdc'], radiant: ['pdc', 'sdc'] };
  // Timing between clocks and ports is written alike by all tools that read SDC.
  const portable = (l: string) => /^(set_clock_groups|set_false_path|set_multicycle_path|set_max_delay|set_min_delay|set_input_delay|set_output_delay|set_clock_uncertainty)\b/.test(l) && !/get_(cells|nets|pins|registers|keepers)/.test(l);
  if (tool !== 'ise') constraints.other = (constraints.other ?? []).flatMap(o => {
    if (!/^(xdc|sdc|pdc)$/.test(o.format) || o.format === 'sdc' || formats[tool].includes(o.format) && !moved) return [o];
    const timing = o.lines.filter(portable), rest = o.lines.filter(l => !portable(l));
    return [...(timing.length ? [{ ...o, format: 'sdc', lines: timing }] : []), ...(rest.length ? [{ ...o, lines: rest }] : [])];
  });
  const lost = (constraints.other ?? []).filter(o => !formats[tool].includes(o.format) || moved && o.format !== 'sdc');
  constraints.other = (constraints.other ?? []).filter(o => !lost.includes(o));
  if (lost.length) notes.push(`${lost.reduce((n, o) => n + o.lines.length, 0)} constraint lines written for ${[...new Set(lost.map(o => o.format.toUpperCase()))].join(', ')} were left out: they have no counterpart here.`);
  if ((project.vendor?.left ?? []).length) notes.push(`Not part of the export, add them in the tool: ${project.vendor!.left.join(', ')}.`);
  const boxes = project.modules.filter(m => m.external && project.modules.some(x => x.instances.some(i => i.module === m.name || i.module === m.id))).map(m => m.name);
  if (boxes.length) notes.push(`Without a source: ${boxes.join(', ')}. ${project.vendor && project.vendor.tool !== tool ? `Replace them by what ${vendorTools[tool]} has.` : 'The tool must know them as primitives or IP.'}`);

  const { sources, includeDirs } = projectSources(project, notes), files: Record<string, string> = {};
  for (const s of sources) files[s.path] = s.content;
  const headers = sources.filter(isHeader);
  // Macro files that carry a source file's name were compiled first in the original; only Vivado has a kind of its own for them.
  const compiled = [...(tool === 'vivado' ? [] : headers.filter(s => !/\.(vh|svh)$/i.test(s.path))), ...sources.filter(s => !isHeader(s))];

  const defines = Object.entries(project.importInfo?.defines ?? {}).map(([k, v]) => `${k}=${v}`), sv = compiled.filter(s => s.language === 'systemverilog');
  const here = 'cd [file dirname [file normalize [info script]]]', hasClocks = constraints.clocks.length > 0 || (constraints.other ?? []).some(o => o.format === 'sdc');
  let open = '';

  if (tool === 'quartus') {
    const assign = (n: string, v: string, extra = '') => `set_global_assignment -name ${n} ${/^[\w./+-]+$/.test(v) ? v : `"${v}"`}${extra}`;
    const kind = (s: OutFile) => s.language === 'vhdl' ? 'VHDL_FILE' : s.language === 'verilog' ? 'VERILOG_FILE' : 'SYSTEMVERILOG_FILE';
    const lines = [`# ${name} for Quartus Prime. Written by OpenHDL Designer.`, assign('FAMILY', dev.family), assign('DEVICE', part), assign('TOP_LEVEL_ENTITY', top.name), assign('PROJECT_OUTPUT_DIRECTORY', 'output_files'),
      ...includeDirs.map(d => assign('SEARCH_PATH', d)), ...defines.map(d => assign('VERILOG_MACRO', d)),
      ...compiled.filter(s => !s.simulation).map(s => assign(kind(s), s.path, s.library ? ` -library ${s.library}` : ''))];
    if (hasClocks) { files[`${name}.sdc`] = generateSdc(p) + ['derive_pll_clocks', 'derive_clock_uncertainty'].filter(c => !(constraints.other ?? []).some(o => o.lines.some(l => l.startsWith(c)))).map(c => `${c}\n`).join(''); lines.push(assign('SDC_FILE', `${name}.sdc`)); }
    // Pin assignments as the constraint generator writes them, without the project lines above.
    lines.push(...generateQsf(p).split('\n').slice(1).filter(l => l && !OWN_ASSIGNMENT.test(l)));
    files[`${name}.qsf`] = lines.join('\n') + '\n';
    files[`${name}.qpf`] = `# Written by OpenHDL Designer.\nPROJECT_REVISION = "${name}"\n`;
    if (compiled.some(s => s.simulation)) notes.push('Test benches are in the folder; Quartus does not list them.');
    open = `Open ${name}.qpf in Quartus Prime, or run: quartus_sh --flow compile ${name}`;
  } else if (tool === 'vivado') {
    files[`${name}.xdc`] = generateXdc(p);
    if ((constraints.other ?? []).some(o => o.format === 'sdc')) files[`${name}.sdc`] = (constraints.other ?? []).filter(o => o.format === 'sdc').flatMap(o => o.lines).join('\n') + '\n';
    const design = [...compiled.filter(s => !s.simulation), ...headers], sim = compiled.filter(s => s.simulation);
    const list = (set: string, l: OutFile[]) => l.length ? [`add_files -norecurse -fileset ${set} [list \\`, ...l.map(s => `  ${q(s.path)} \\`), ']'] : [];
    files[`create_${name}.tcl`] = [`# Makes the Vivado project ${name}. Written by OpenHDL Designer.`, `# Run: vivado -mode batch -source create_${name}.tcl`, here, `create_project ${name} vivado -part ${part} -force`,
      ...list('sources_1', design), ...list('sim_1', sim),
      ...headers.map(s => `set_property file_type {Verilog Header} [get_files ${q(s.path)}]`),
      ...sv.filter(s => !/\.svh?$/i.test(s.path)).map(s => `set_property file_type SystemVerilog [get_files ${q(s.path)}]`),
      ...compiled.filter(s => s.library).map(s => `set_property library ${s.library} [get_files ${q(s.path)}]`),
      ...(includeDirs.length ? [`set_property include_dirs [list ${includeDirs.map(d => `[file normalize ${q(d)}]`).join(' ')}] [get_filesets sources_1]`] : []),
      ...(defines.length ? [`set_property verilog_define {${defines.join(' ')}} [get_filesets sources_1]`] : []),
      `add_files -norecurse -fileset constrs_1 ${name}.xdc`, ...(files[`${name}.sdc`] ? [`add_files -norecurse -fileset constrs_1 ${name}.sdc`] : []),
      `set_property top ${top.name} [get_filesets sources_1]`, 'update_compile_order -fileset sources_1', ''].join('\n');
    open = `In Vivado: Tools > Run Tcl Script > create_${name}.tcl. The project is made in the folder vivado.`;
  } else if (tool === 'ise') {
    const parts = { family: dev.family.replace(/-7000/, '').replace(/[- ]/g, '').replace(/^(Artix|Kintex|Virtex|Spartan|Zynq)(\d)$/, '$1$2'), device: dev.part.toLowerCase(), package: (dev.package ?? '').toLowerCase(), speed: `-${dev.speed || '2'}` };
    files[`${name}.ucf`] = generateUcf(p);
    if (sv.length) notes.push(`ISE does not read SystemVerilog: ${sv.map(s => s.path).join(', ')}. Convert them to Verilog first, for example with sv2v.`);
    files[`create_${name}.tcl`] = [`# Makes the ISE project ${name}. Written by OpenHDL Designer.`, `# Run: xtclsh create_${name}.tcl`, here, `project new ${name}.xise`,
      `project set family ${q(parts.family)}`, `project set device ${parts.device}`, `project set package ${parts.package}`, `project set speed ${parts.speed}`,
      ...(includeDirs.length ? [`project set "Verilog Include Directories" "${includeDirs.join('|')}" -process "Synthesize - XST"`] : []),
      ...(defines.length ? [`project set "Verilog Macros" "${defines.join('|')}" -process "Synthesize - XST"`] : []),
      ...[...new Set(compiled.map(s => s.library).filter(Boolean))].map(l => `lib_vhdl new ${l}`),
      ...compiled.map(s => `xfile add ${q(s.path)}${s.library ? ` -lib_vhdl ${s.library}` : ''}${s.simulation ? ' -view Simulation' : ''}`),
      `xfile add ${name}.ucf`, top.language === 'vhdl' ? `project set top ${top.source?.architecture ?? 'rtl'} ${top.name}` : `project set top ${top.name}`, 'project close', ''].join('\n');
    open = `Run "xtclsh create_${name}.tcl" in the ISE command prompt, then open ${name}.xise.`;
  } else {
    const constraint = tool === 'diamond' ? `${name}.lpf` : `${name}.pdc`, sim = (s: OutFile) => s.simulation ? ' -simulate_only' : '';
    files[constraint] = tool === 'diamond' ? generateLpf(p) : generatePdc(p);
    const sdc = (constraints.other ?? []).filter(o => o.format === 'sdc').flatMap(o => o.lines);
    if (sdc.length) files[`${name}.sdc`] = sdc.join('\n') + '\n';
    if (tool === 'diamond') {
      files[`create_${name}.tcl`] = [`# Makes the Diamond project ${name}. Written by OpenHDL Designer.`, `# Run: diamondc create_${name}.tcl`, here,
        `prj_project new -name ${name} -impl impl1 -dev ${part} -lpf ${constraint}`,
        ...compiled.map(s => `prj_src add -format ${s.language === 'vhdl' ? 'VHDL' : 'Verilog'}${s.library ? ` -work ${s.library}` : ''}${sim(s)} ${q(s.path)}`), ...(sdc.length ? [`prj_src add -format SDC ${name}.sdc`] : []),
        `prj_impl option top ${top.name}`, ...(includeDirs.length ? [`prj_impl option {include path} {${includeDirs.join(' ')}}`] : []), ...(defines.length ? [`prj_impl option VERILOG_DIRECTIVES {${defines.join(';')}}`] : []), 'prj_project save', 'prj_project close', ''].join('\n');
      open = `Run "diamondc create_${name}.tcl", then open ${name}.ldf in Diamond.`;
    } else {
      files[`create_${name}.tcl`] = [`# Makes the Radiant project ${name}. Written by OpenHDL Designer.`, `# Run: radiantc create_${name}.tcl`, here,
        `prj_create -name ${name} -impl impl_1 -dev ${part}`, ...compiled.map(s => `prj_add_source ${q(s.path)} -work ${s.library ?? 'work'}${sim(s)}`), `prj_add_source ${constraint}`, ...(sdc.length ? [`prj_add_source ${name}.sdc`] : []),
        `prj_set_impl_opt top ${top.name}`, ...(includeDirs.length ? [`prj_set_impl_opt {include path} {${includeDirs.join(' ')}}`] : []), ...(defines.length ? [`prj_set_impl_opt VERILOG_DIRECTIVES {${defines.join(';')}}`] : []), 'prj_save', 'prj_close', ''].join('\n');
      open = `Run "radiantc create_${name}.tcl", then open ${name}.rdf in Radiant.`;
    }
  }
  files['README.txt'] = [`${project.name} for ${vendorTools[tool]}`, `Device: ${part}`, `Top: ${top.name}`, '', open, ...(notes.length ? ['', 'To know:', ...notes.map(n => `- ${n}`)] : []), ''].join('\n');
  return { files, notes, open };
}
