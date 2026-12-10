// IP-XACT (IEEE 1685-2014) import and export: components, designs, bus and abstraction definitions.
// The reader also takes 1685-2009 ("spirit") and 1685-2022 documents; only the parts the model has are kept.
import {
  createId, emptyModule, findBus, parseNumber, parseVlnv, resolveInterface, vlnvKey, allBuses,
  type Access, type AddressBlock, type BusDefinition, type BusInterface, type Field, type InterfaceMode, type Interconnection,
  type LogicalPort, type MemoryMap, type ModuleModel, type Port, type ProjectModel, type Register, type Vlnv, type Instance,
} from '@openhdl/model';
import { at, child, children, el, parseXml, text, writeXml, type XmlItem, type XmlNode } from './xml.js';
export * from './xml.js';

const NS = 'http://www.accellera.org/XMLSchema/IPXACT/1685-2014';
const header = (root: string, items: XmlItem[]) => `<?xml version="1.0" encoding="UTF-8"?>\n` + writeXml([root, {
  'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance', 'xmlns:ipxact': NS,
  'xsi:schemaLocation': `${NS} http://www.accellera.org/XMLSchema/IPXACT/1685-2014/index.xsd`,
}, items]);
const vlnvItems = (v: Vlnv): XmlItem[] => [el('vendor', v.vendor), el('library', v.library), el('name', v.name), el('version', v.version)];
const vlnvAttrs = (v: Vlnv) => ({ vendor: v.vendor, library: v.library, name: v.name, version: v.version });
const abstractionOf = (v: Vlnv): Vlnv => ({ ...v, name: `${v.name}.absDef` });
const designOf = (v: Vlnv): Vlnv => ({ ...v, name: `${v.name}.design` });

/** The identity of a module; modules without one get the project name as library. */
export function vlnvOf(project: ProjectModel | undefined, m: ModuleModel): Vlnv {
  return m.vlnv ?? { vendor: 'user', library: m.library ?? project?.name ?? 'work', name: m.name, version: '1.0' };
}
export const ipxactFileName = (v: Vlnv, kind = '') => `${v.vendor}/${v.library}/${v.name}/${v.version}/${v.name}${kind}.${v.version}.xml`;

const modeElement = (i: BusInterface): XmlItem => {
  if (i.mode === 'slave') return el('slave', i.memoryMapRef ? [el('memoryMapRef', [], { memoryMapRef: i.memoryMapRef })] : []);
  if (i.mode === 'master') return el('master', i.addressSpaceRef ? [el('addressSpaceRef', [], { addressSpaceRef: i.addressSpaceRef })] : []);
  if (i.mode === 'system') return el('system', [el('group', 'default')]);
  return el(i.mode, []);
};

export function exportComponent(project: ProjectModel, m: ModuleModel): string {
  const v = vlnvOf(project, m);
  const range = (p: Port): XmlItem => {
    if (!p.width || p.width.trim() === '1') return null;
    const w = p.width.trim();
    return el('vectors', [el('vector', [el('left', /^\d+$/.test(w) ? String(Number(w) - 1) : `${w}-1`), el('right', '0')])]);
  };
  const field = (f: Field): XmlItem => el('field', [
    el('name', f.name), el('description', f.description), el('bitOffset', String(f.bitOffset)),
    f.reset ? el('resets', [el('reset', [el('value', f.reset)])]) : null,
    el('bitWidth', String(f.bitWidth)), f.volatile ? el('volatile', 'true') : null, el('access', f.access),
    f.enumeratedValues?.length ? el('enumeratedValues', f.enumeratedValues.map(e => el('enumeratedValue', [el('name', e.name), el('description', e.description), el('value', e.value)]))) : null,
    el('modifiedWriteValue', f.modifiedWrite), el('readAction', f.readAction),
  ]);
  const register = (r: Register): XmlItem => el('register', [
    el('name', r.name), el('description', r.description), r.dim && r.dim > 1 ? el('dim', String(r.dim)) : null,
    el('addressOffset', r.offset), el('size', String(r.size)), r.volatile ? el('volatile', 'true') : null, el('access', r.access),
    ...(r.fields.length ? r.fields : [{ id: r.id, name: 'value', bitOffset: 0, bitWidth: r.size, reset: r.reset } as Field]).map(field),
  ]);
  const block = (b: AddressBlock): XmlItem => el('addressBlock', [
    el('name', b.name), el('description', b.description), el('baseAddress', b.baseAddress), el('range', b.range), el('width', String(b.width)),
    el('usage', b.usage), el('access', b.access), ...b.registers.map(register),
  ]);
  const isDesign = m.instances.length > 0;
  const language = m.language === 'vhdl' ? 'vhdl' : m.language === 'verilog' ? 'verilogSource' : 'systemVerilogSource';
  return header('component', [
    ...vlnvItems(v),
    (m.busInterfaces ?? []).length ? el('busInterfaces', (m.busInterfaces ?? []).map(i => {
      const bus = parseVlnv(i.busType);
      return el('busInterface', [
        el('name', i.name), el('description', i.description), el('busType', [], vlnvAttrs(bus)),
        el('abstractionTypes', [el('abstractionType', [
          el('abstractionRef', [], vlnvAttrs(abstractionOf(bus))),
          i.portMaps.length ? el('portMaps', i.portMaps.map(pm => el('portMap', [el('logicalPort', [el('name', pm.logical)]), el('physicalPort', [el('name', pm.physical)])]))) : null,
        ])]),
        modeElement(i),
      ]);
    })) : null,
    (m.addressSpaces ?? []).length ? el('addressSpaces', (m.addressSpaces ?? []).map(s => el('addressSpace', [el('name', s.name), el('description', s.description), el('range', s.range), el('width', String(s.width)), el('addressUnitBits', String(s.addressUnitBits ?? 8))]))) : null,
    (m.memoryMaps ?? []).length ? el('memoryMaps', (m.memoryMaps ?? []).map(map => el('memoryMap', [el('name', map.name), el('description', map.description), ...map.addressBlocks.map(block), el('addressUnitBits', String(map.addressUnitBits ?? 8))]))) : null,
    el('model', [
      el('views', [
        el('view', [el('name', 'rtl'), el('componentInstantiationRef', 'rtl_implementation')]),
        isDesign ? el('view', [el('name', 'hierarchical'), el('designInstantiationRef', 'design_instantiation')]) : null,
      ]),
      el('instantiations', [
        el('componentInstantiation', [el('name', 'rtl_implementation'), el('language', m.language === 'vhdl' ? 'VHDL' : m.language === 'verilog' ? 'Verilog' : 'SystemVerilog'), el('moduleName', m.name),
          (m.generics ?? []).length ? el('moduleParameters', (m.generics ?? []).map(g => el('moduleParameter', [el('name', g.name), el('description', g.description), el('value', g.defaultValue ?? '0')], { dataType: g.type || 'int' }))) : null,
          el('fileSetRef', [el('localName', 'rtl_files')])]),
        isDesign ? el('designInstantiation', [el('name', 'design_instantiation'), el('designRef', [], vlnvAttrs(designOf(v)))]) : null,
      ]),
      m.ports.length ? el('ports', m.ports.map(p => el('port', [el('name', p.name), el('description', p.description), el('wire', [
        el('direction', p.direction === 'input' ? 'in' : p.direction === 'output' ? 'out' : 'inout'), range(p),
        el('wireTypeDefs', [el('wireTypeDef', [el('typeName', p.type || 'logic')])]),
        p.defaultValue ? el('drivers', [el('driver', [el('defaultValue', p.defaultValue)])]) : null,
      ])]))) : null,
    ]),
    el('fileSets', [
      el('fileSet', [el('name', 'rtl_files'), el('file', [el('name', `${m.name}.${m.language === 'vhdl' ? 'vhd' : m.language === 'verilog' ? 'v' : 'sv'}`), el('fileType', language)])]),
      ...(m.fileSets ?? []).map(fs => el('fileSet', [el('name', fs.name), el('description', fs.description), ...fs.files.map(f => el('file', [el('name', f.path), el('fileType', f.fileType), el('description', f.description)]))])),
    ]),
    el('description', m.description),
    (m.generics ?? []).length ? el('parameters', (m.generics ?? []).map(g => el('parameter', [el('name', g.name), el('description', g.description), el('value', g.defaultValue ?? '0')], { parameterId: g.id, resolve: 'user' }))) : null,
  ]);
}

export function exportDesign(project: ProjectModel, m: ModuleModel): string {
  const v = vlnvOf(project, m);
  const moduleOf = (i: Instance) => project.modules.find(x => x.name === i.module || x.id === i.module);
  const instanceName = (id?: string) => m.instances.find(i => i.id === id || i.name === id)?.name ?? '';
  const iface = (c: Interconnection, side: 'a' | 'b'): XmlItem => {
    const ref = c[side];
    const name = resolveInterface(project, m, ref)?.iface.name ?? ref.busInterface;
    return ref.instanceId ? el('activeInterface', [], { componentRef: instanceName(ref.instanceId), busRef: name }) : el('hierInterface', [], { busRef: name });
  };
  const portName = (instanceId: string | undefined, portId: string) => {
    if (!instanceId) return m.ports.find(p => p.id === portId || p.name === portId)?.name ?? portId;
    return m.instances.find(i => i.id === instanceId)?.ports.find(p => p.id === portId || p.name === portId)?.name ?? portId;
  };
  return header('design', [
    ...vlnvItems(designOf(v)),
    el('componentInstances', m.instances.map(i => {
      const definition = moduleOf(i);
      return el('componentInstance', [
        el('instanceName', i.name),
        el('componentRef', Object.keys(i.parameters ?? {}).length ? [el('configurableElementValues', Object.entries(i.parameters ?? {}).map(([k, value]) => el('configurableElementValue', value, { referenceId: definition?.generics?.find(g => g.name === k)?.id ?? k })))] : [],
          vlnvAttrs(definition ? vlnvOf(project, definition) : { vendor: 'user', library: project.name, name: i.module, version: '1.0' })),
      ]);
    })),
    (m.interconnections ?? []).length ? el('interconnections', (m.interconnections ?? []).map(c => {
      const first: 'a' | 'b' = c.a.instanceId ? 'a' : 'b';        // the schema wants an activeInterface first
      return el('interconnection', [el('name', c.name), el('description', c.description), iface(c, first), iface(c, first === 'a' ? 'b' : 'a')]);
    })) : null,
    m.nets.length ? el('adHocConnections', m.nets.map(n => el('adHocConnection', [
      el('name', n.name), el('description', n.description),
      el('portReferences', [n.from, ...n.to].map(e => e.instanceId
        ? el('internalPortReference', [], { componentRef: instanceName(e.instanceId), portRef: portName(e.instanceId, e.portId) })
        : el('externalPortReference', [], { portRef: portName(undefined, e.portId) }))),
    ]))) : null,
  ]);
}

export function exportBusDefinition(bus: BusDefinition): string {
  return header('busDefinition', [...vlnvItems(bus.vlnv), el('directConnection', String(bus.directConnection ?? true)), el('isAddressable', String(bus.addressable ?? false)), el('description', bus.description)]);
}
export function exportAbstractionDefinition(bus: BusDefinition): string {
  const flip = (d: LogicalPort['direction']) => (d === 'out' ? 'in' : d === 'in' ? 'out' : 'inout');
  const side = (name: string, p: LogicalPort, direction: string): XmlItem => el(name, [el('presence', p.required ? 'required' : 'optional'), p.width ? el('width', String(p.width)) : null, el('direction', direction)]);
  return header('abstractionDefinition', [
    ...vlnvItems(abstractionOf(bus.vlnv)), el('busType', [], vlnvAttrs(bus.vlnv)),
    el('ports', bus.logicalPorts.map(p => el('port', [el('logicalName', p.name), el('description', p.description), el('wire', [
      p.qualifier ? el('qualifier', [el(p.qualifier === 'address' ? 'isAddress' : p.qualifier === 'data' ? 'isData' : p.qualifier === 'clock' ? 'isClock' : 'isReset', 'true')]) : null,
      side('onMaster', p, p.direction), side('onSlave', p, flip(p.direction)),
    ])]))),
    el('description', bus.description),
  ]);
}

/** Every IP-XACT document of a project, by file path (vendor/library/name/version/...). */
export function exportLibrary(project: ProjectModel): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of project.modules) {
    const v = vlnvOf(project, m);
    out[ipxactFileName(v)] = exportComponent(project, m);
    if (m.instances.length) out[ipxactFileName(v, '.design')] = exportDesign(project, m);
  }
  const usedBuses = new Set(project.modules.flatMap(m => (m.busInterfaces ?? []).map(i => i.busType)));
  for (const bus of allBuses(project)) {
    if (bus.builtin && !usedBuses.has(vlnvKey(bus.vlnv))) continue;
    out[ipxactFileName(bus.vlnv)] = exportBusDefinition(bus);
    out[ipxactFileName(bus.vlnv, '.absDef')] = exportAbstractionDefinition(bus);
  }
  return out;
}

// ---- import

const vlnvFromChildren = (n: XmlNode): Vlnv => ({ vendor: text(n, 'vendor') ?? '', library: text(n, 'library') ?? '', name: text(n, 'name') ?? '', version: text(n, 'version') ?? '' });
const vlnvFromAttrs = (n?: XmlNode): Vlnv => ({ vendor: n?.attributes.vendor ?? '', library: n?.attributes.library ?? '', name: n?.attributes.name ?? '', version: n?.attributes.version ?? '' });
const access = (s?: string) => s as Access | undefined;
const number = (s: string | undefined, fallback: number) => (s === undefined ? fallback : parseNumber(s, fallback));

export type IpxactDocument =
  | { kind: 'component'; module: ModuleModel; designRef?: Vlnv }
  | { kind: 'busDefinition'; bus: BusDefinition }
  | { kind: 'abstractionDefinition'; busType: Vlnv; logicalPorts: LogicalPort[] }
  | { kind: 'design'; vlnv: Vlnv; root: XmlNode }
  | { kind: 'other'; name: string };

export function readDocument(xml: string): IpxactDocument {
  const root = parseXml(xml);
  if (root.name === 'component') return importComponentNode(root);
  if (root.name === 'busDefinition') return { kind: 'busDefinition', bus: { vlnv: vlnvFromChildren(root), description: text(root, 'description'), directConnection: text(root, 'directConnection') !== 'false', addressable: text(root, 'isAddressable') === 'true', logicalPorts: [] } };
  if (root.name === 'abstractionDefinition') {
    const logicalPorts = children(child(root, 'ports'), 'port').map((p): LogicalPort => {
      const wire = child(p, 'wire');
      const master = child(wire, 'onMaster') ?? child(wire, 'onInitiator');
      const q = child(wire, 'qualifier');
      const width = text(master, 'width');
      return {
        name: text(p, 'logicalName') ?? '', description: text(p, 'description'),
        direction: (text(master, 'direction') as LogicalPort['direction']) ?? 'out', width: width && /^\d+$/.test(width) ? Number(width) : undefined,
        required: text(master, 'presence') === 'required' || undefined,
        qualifier: text(q, 'isAddress') === 'true' ? 'address' : text(q, 'isData') === 'true' ? 'data' : text(q, 'isClock') === 'true' ? 'clock' : text(q, 'isReset') === 'true' ? 'reset' : undefined,
      };
    });
    return { kind: 'abstractionDefinition', busType: vlnvFromAttrs(child(root, 'busType')), logicalPorts };
  }
  if (root.name === 'design') return { kind: 'design', vlnv: vlnvFromChildren(root), root };
  return { kind: 'other', name: root.name };
}

function importComponentNode(root: XmlNode): { kind: 'component'; module: ModuleModel; designRef?: Vlnv } {
  const vlnv = vlnvFromChildren(root);
  const m = emptyModule(vlnv.name.replace(/[^A-Za-z0-9_]/g, '_') || 'component');
  m.vlnv = vlnv; m.library = vlnv.library; m.description = text(root, 'description');
  const model = child(root, 'model');
  const language = (text(at(model, 'instantiations', 'componentInstantiation'), 'language') ?? text(at(model, 'views', 'view'), 'language') ?? '').toLowerCase();
  m.language = language.startsWith('vhdl') ? 'vhdl' : language === 'verilog' ? 'verilog' : 'systemverilog';
  m.ports = children(child(model, 'ports'), 'port').map((p): Port => {
    const wire = child(p, 'wire');
    const vector = at(wire, 'vectors', 'vector') ?? child(wire, 'vector');
    const left = text(vector, 'left'), right = text(vector, 'right');
    let width: string | undefined;
    if (left !== undefined) width = /^\d+$/.test(left) && /^\d+$/.test(right ?? '0') ? String(Math.abs(Number(left) - Number(right ?? 0)) + 1) : `${left.replace(/\s*-\s*1$/, '')}`;
    const direction = text(wire, 'direction');
    const typeName = text(at(wire, 'wireTypeDefs', 'wireTypeDef'), 'typeName');
    return { id: createId(), name: text(p, 'name') ?? '', description: text(p, 'description'), direction: direction === 'out' ? 'output' : direction === 'inout' ? 'inout' : 'input', type: typeName && !/std_logic|wire|reg/.test(typeName) ? typeName : 'logic', width: width === '1' ? undefined : width };
  });
  const parameters = [...children(child(root, 'parameters'), 'parameter'), ...children(at(model, 'instantiations', 'componentInstantiation', 'moduleParameters'), 'moduleParameter'), ...children(child(model, 'modelParameters'), 'modelParameter')];
  const seen = new Set<string>();
  m.generics = parameters.filter(p => { const n = text(p, 'name') ?? ''; if (seen.has(n)) return false; seen.add(n); return true; })
    .map(p => ({ id: p.attributes.parameterId ?? createId(), name: text(p, 'name') ?? '', type: p.attributes.dataType ?? 'int', defaultValue: text(p, 'value'), description: text(p, 'description') }));
  m.busInterfaces = children(child(root, 'busInterfaces'), 'busInterface').map((b): BusInterface => {
    const modes: Array<[string, InterfaceMode]> = [['master', 'master'], ['slave', 'slave'], ['mirroredMaster', 'mirroredMaster'], ['mirroredSlave', 'mirroredSlave'], ['system', 'system'], ['mirroredSystem', 'system'], ['monitor', 'monitor'],
      ['initiator', 'master'], ['target', 'slave'], ['mirroredInitiator', 'mirroredMaster'], ['mirroredTarget', 'mirroredSlave']];
    const found = modes.find(([name]) => child(b, name));
    const modeNode = found && child(b, found[0]);
    const maps = at(b, 'abstractionTypes', 'abstractionType', 'portMaps') ?? child(b, 'portMaps');
    return {
      id: createId(), name: text(b, 'name') ?? '', description: text(b, 'description'), busType: vlnvKey(vlnvFromAttrs(child(b, 'busType'))), mode: found?.[1] ?? 'master',
      portMaps: children(maps, 'portMap').map(pm => ({ logical: text(child(pm, 'logicalPort'), 'name') ?? '', physical: text(child(pm, 'physicalPort'), 'name') ?? '' })),
      memoryMapRef: child(modeNode, 'memoryMapRef')?.attributes.memoryMapRef, addressSpaceRef: child(modeNode, 'addressSpaceRef')?.attributes.addressSpaceRef,
    };
  });
  m.addressSpaces = children(child(root, 'addressSpaces'), 'addressSpace').map(s => ({ id: createId(), name: text(s, 'name') ?? '', description: text(s, 'description'), range: text(s, 'range') ?? '0', width: number(text(s, 'width'), 32), addressUnitBits: number(text(s, 'addressUnitBits'), 8) }));
  m.memoryMaps = children(child(root, 'memoryMaps'), 'memoryMap').map((map): MemoryMap => ({
    id: createId(), name: text(map, 'name') ?? '', description: text(map, 'description'), addressUnitBits: number(text(map, 'addressUnitBits'), 8),
    addressBlocks: children(map, 'addressBlock').map((b): AddressBlock => ({
      id: createId(), name: text(b, 'name') ?? '', description: text(b, 'description'), baseAddress: text(b, 'baseAddress') ?? '0', range: text(b, 'range') ?? '0', width: number(text(b, 'width'), 32),
      usage: text(b, 'usage') as AddressBlock['usage'], access: access(text(b, 'access')),
      registers: children(b, 'register').map((r): Register => ({
        id: createId(), name: text(r, 'name') ?? '', description: text(r, 'description'), offset: text(r, 'addressOffset') ?? '0', size: number(text(r, 'size'), 32), access: access(text(r, 'access')),
        dim: text(r, 'dim') ? number(text(r, 'dim'), 1) : undefined, reset: text(child(r, 'reset'), 'value'), volatile: text(r, 'volatile') === 'true' || undefined,
        fields: children(r, 'field').map((f): Field => ({
          id: createId(), name: text(f, 'name') ?? '', description: text(f, 'description'), bitOffset: number(text(f, 'bitOffset'), 0), bitWidth: number(text(f, 'bitWidth'), 1), access: access(text(f, 'access')),
          reset: text(at(f, 'resets', 'reset'), 'value') ?? text(child(f, 'reset'), 'value'), modifiedWrite: text(f, 'modifiedWriteValue') as Field['modifiedWrite'], readAction: text(f, 'readAction') as Field['readAction'],
          volatile: text(f, 'volatile') === 'true' || undefined,
          enumeratedValues: children(child(f, 'enumeratedValues'), 'enumeratedValue').map(e => ({ name: text(e, 'name') ?? '', value: text(e, 'value') ?? '0', description: text(e, 'description') })),
        })),
      })),
    })),
  }));
  m.fileSets = children(child(root, 'fileSets'), 'fileSet').map(fs => ({ id: createId(), name: text(fs, 'name') ?? '', description: text(fs, 'description'), files: children(fs, 'file').map(f => ({ path: text(f, 'name') ?? '', fileType: text(f, 'fileType') ?? 'unknown', description: text(f, 'description') })) }));
  const designRef = at(model, 'instantiations', 'designInstantiation', 'designRef') ?? at(model, 'views', 'view', 'hierarchyRef');
  return { kind: 'component', module: m, designRef: designRef ? vlnvFromAttrs(designRef) : undefined };
}

export interface ImportResult { project: ProjectModel; added: string[]; messages: string[] }

/** Adds IP-XACT documents to a project: components, bus definitions with their abstractions, and designs. */
export function importDocuments(project: ProjectModel, files: Array<{ path: string; content: string }>): ImportResult {
  const next: ProjectModel = { ...project, modules: [...project.modules], busDefinitions: [...(project.busDefinitions ?? [])] };
  const added: string[] = [], messages: string[] = [];
  const docs: Array<{ path: string; doc: IpxactDocument }> = [];
  for (const f of files) {
    try { docs.push({ path: f.path, doc: readDocument(f.content) }); } catch (e) { messages.push(`${f.path}: ${(e as Error).message}`); }
  }
  for (const { doc } of docs) if (doc.kind === 'busDefinition' && !findBus(next, vlnvKey(doc.bus.vlnv))) { next.busDefinitions!.push(doc.bus); added.push(`bus ${vlnvKey(doc.bus.vlnv)}`); }
  for (const { path, doc } of docs) if (doc.kind === 'abstractionDefinition') {
    const bus = next.busDefinitions!.find(b => vlnvKey(b.vlnv) === vlnvKey(doc.busType));
    if (bus) { if (!bus.logicalPorts.length) bus.logicalPorts = doc.logicalPorts; }
    else if (!findBus(next, vlnvKey(doc.busType))) messages.push(`${path}: bus definition ${vlnvKey(doc.busType)} is not in the import`);
  }
  const designs = new Map<string, XmlNode>();
  for (const { doc } of docs) if (doc.kind === 'design') designs.set(vlnvKey(doc.vlnv), doc.root);
  const pending: Array<{ module: ModuleModel; designRef?: Vlnv }> = [];
  for (const { path, doc } of docs) {
    if (doc.kind === 'other') messages.push(`${path}: ${doc.name} documents are not imported`);
    if (doc.kind !== 'component') continue;
    const existing = next.modules.findIndex(x => x.name === doc.module.name);
    if (existing >= 0) { next.modules[existing] = { ...doc.module, id: next.modules[existing].id, position: next.modules[existing].position }; messages.push(`${doc.module.name}: replaced the existing unit`); }
    else next.modules.push(doc.module);
    added.push(`component ${vlnvKey(doc.module.vlnv!)}`);
    pending.push({ module: next.modules[existing >= 0 ? existing : next.modules.length - 1], designRef: doc.designRef });
  }
  for (const { module, designRef } of pending) {
    const root = designRef && designs.get(vlnvKey(designRef));
    if (designRef && !root) { messages.push(`${module.name}: design ${vlnvKey(designRef)} is not in the import`); continue; }
    if (root) { applyDesign(next, module, root); added.push(`design ${vlnvKey(designRef!)}`); }
  }
  return { project: next, added, messages };
}

function applyDesign(project: ProjectModel, m: ModuleModel, root: XmlNode) {
  const byName = new Map<string, Instance>();
  m.instances = children(child(root, 'componentInstances'), 'componentInstance').map((ci, index) => {
    const ref = vlnvFromAttrs(child(ci, 'componentRef'));
    const definition = project.modules.find(x => x.vlnv && vlnvKey(x.vlnv) === vlnvKey(ref)) ?? project.modules.find(x => x.name === ref.name);
    const instance: Instance = {
      id: createId(), name: text(ci, 'instanceName') ?? `u${index}`, module: definition?.name ?? ref.name,
      position: { x: 320 + (index % 3) * 300, y: 80 + Math.floor(index / 3) * 240 }, ports: (definition?.ports ?? []).map(p => ({ ...p, id: createId() })), connections: {}, parameters: {},
    };
    byName.set(instance.name, instance);
    return instance;
  });
  m.interconnections = children(child(root, 'interconnections'), 'interconnection').map((c): Interconnection => {
    const ends = c.children.filter(x => x.name === 'activeInterface' || x.name === 'hierInterface').map(x => ({ instanceId: x.name === 'activeInterface' ? byName.get(x.attributes.componentRef)?.id ?? x.attributes.componentRef : undefined, busInterface: x.attributes.busRef }));
    return { id: createId(), name: text(c, 'name') ?? '', description: text(c, 'description'), a: ends[0] ?? { busInterface: '' }, b: ends[1] ?? { busInterface: '' } };
  });
  m.nets = [];
  for (const c of children(child(root, 'adHocConnections'), 'adHocConnection')) {
    const refs = children(child(c, 'portReferences'), 'internalPortReference').map(r => {
      const instance = byName.get(r.attributes.componentRef);
      const port = instance?.ports.find(p => p.name === r.attributes.portRef);
      return instance && port ? { instanceId: instance.id, portId: port.id, output: port.direction === 'output' } : undefined;
    }).filter(Boolean) as Array<{ instanceId: string; portId: string; output: boolean }>;
    const external = children(child(c, 'portReferences'), 'externalPortReference').map(r => m.ports.find(p => p.name === r.attributes.portRef)).filter(Boolean) as Port[];
    const ends = [...external.map(p => ({ end: { portId: p.id }, drives: p.direction === 'input' })), ...refs.map(r => ({ end: { instanceId: r.instanceId, portId: r.portId }, drives: r.output }))];
    if (ends.length < 2) continue;
    const source = ends.find(e => e.drives) ?? ends[0];
    m.nets.push({ id: createId(), name: text(c, 'name') ?? `net${m.nets.length}`, from: source.end, to: ends.filter(e => e !== source).map(e => e.end) });
  }
}
