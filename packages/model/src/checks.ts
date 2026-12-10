import { physicalPorts, probeEnabled, probeLayout, PROBE_RX, PROBE_TX } from './debug.js';
// Integrity checks for the component data: bus interfaces, memory maps, interconnections, pins.
import type { Diagnostic, Direction, ModuleModel, ProjectModel } from './index.js';
import { parseNumber, vlnvKey, type BusDefinition, type BusInterface, type InterfaceMode, type InterfaceRef, type LogicalDirection, type MemoryMap } from './component.js';
import { standardBuses } from './stdBuses.js';

export const allBuses = (project?: ProjectModel): BusDefinition[] => {
  const own = project?.busDefinitions ?? [];
  const seen = new Set(own.map(b => vlnvKey(b.vlnv)));
  return [...own, ...standardBuses.filter(b => !seen.has(vlnvKey(b.vlnv)))];
};
export const findBus = (project: ProjectModel | undefined, key: string) => allBuses(project).find(b => vlnvKey(b.vlnv) === key);

/** The physical direction a port must have to carry a logical signal on an interface of this mode. */
export function physicalDirection(mode: InterfaceMode, logical: LogicalDirection): Direction | undefined {
  if (logical === 'inout') return 'inout';
  if (mode === 'monitor') return 'input';
  if (mode === 'system') return undefined;
  const asMaster = mode === 'master' || mode === 'mirroredSlave';
  return (logical === 'out') === asMaster ? 'output' : 'input';
}

/** Can two interfaces be joined? `hierarchical`: one of them belongs to the design itself. */
export function modesCompatible(a: InterfaceMode, b: InterfaceMode, hierarchical: boolean): boolean {
  if (a === 'monitor' || b === 'monitor') return true;
  if (hierarchical) return a === b;
  const pair = [a, b].sort().join('+');
  return ['master+slave', 'master+mirroredMaster', 'mirroredSlave+slave', 'mirroredMaster+mirroredSlave', 'system+system'].includes(pair);
}

export interface ResolvedInterface { owner: ModuleModel; iface: BusInterface; instanceName?: string }
export function resolveInterface(project: ProjectModel, design: ModuleModel, ref: InterfaceRef): ResolvedInterface | undefined {
  if (!ref.instanceId) {
    const iface = (design.busInterfaces ?? []).find(i => i.name === ref.busInterface || i.id === ref.busInterface);
    return iface ? { owner: design, iface } : undefined;
  }
  const instance = design.instances.find(i => i.id === ref.instanceId || i.name === ref.instanceId);
  const owner = instance && project.modules.find(m => m.name === instance.module || m.id === instance.module);
  const iface = owner && (owner.busInterfaces ?? []).find(i => i.name === ref.busInterface || i.id === ref.busInterface);
  return owner && iface ? { owner, iface, instanceName: instance!.name } : undefined;
}

const overlaps = (items: Array<{ name: string; start: number; end: number }>) => {
  const sorted = [...items].sort((x, y) => x.start - y.start);
  const out: Array<[string, string]> = [];
  for (let i = 1; i < sorted.length; i++) if (sorted[i].start <= sorted[i - 1].end) out.push([sorted[i - 1].name, sorted[i].name]);
  return out;
};

export function checkMemoryMap(map: MemoryMap, moduleId?: string): Diagnostic[] {
  const d: Diagnostic[] = [];
  const unit = map.addressUnitBits ?? 8;
  const blocks = map.addressBlocks.map(b => ({ name: b.name, start: parseNumber(b.baseAddress), end: parseNumber(b.baseAddress) + Math.max(1, parseNumber(b.range, 1)) - 1 }));
  for (const [x, y] of overlaps(blocks)) d.push({ severity: 'error', code: 'MAP_BLOCK_OVERLAP', message: `Memory map ${map.name}: address blocks ${x} and ${y} overlap`, moduleId, objectId: map.id });
  for (const block of map.addressBlocks) {
    const range = parseNumber(block.range, 0);
    const registers = block.registers.map(r => {
      const start = parseNumber(r.offset);
      const bytes = Math.ceil(r.size / unit) * Math.max(1, r.dim ?? 1);
      return { name: r.name, start, end: start + bytes - 1 };
    });
    for (const [x, y] of overlaps(registers)) d.push({ severity: 'error', code: 'MAP_REGISTER_OVERLAP', message: `Block ${block.name}: registers ${x} and ${y} overlap`, moduleId, objectId: block.id });
    for (const r of registers) if (range && r.end >= range) d.push({ severity: 'error', code: 'MAP_REGISTER_RANGE', message: `Block ${block.name}: register ${r.name} ends beyond the block range`, moduleId, objectId: block.id });
    const names = new Set<string>();
    for (const register of block.registers) {
      if (names.has(register.name)) d.push({ severity: 'error', code: 'MAP_DUPLICATE_REGISTER', message: `Block ${block.name}: duplicate register ${register.name}`, moduleId, objectId: register.id });
      names.add(register.name);
      if (register.size > block.width) d.push({ severity: 'warning', code: 'MAP_REGISTER_WIDE', message: `Register ${register.name} is wider (${register.size}) than its block (${block.width})`, moduleId, objectId: register.id });
      const fields = register.fields.map(f => ({ name: f.name, start: f.bitOffset, end: f.bitOffset + f.bitWidth - 1 }));
      for (const [x, y] of overlaps(fields)) d.push({ severity: 'error', code: 'MAP_FIELD_OVERLAP', message: `Register ${register.name}: fields ${x} and ${y} overlap`, moduleId, objectId: register.id });
      for (const f of fields) if (f.end >= register.size) d.push({ severity: 'error', code: 'MAP_FIELD_RANGE', message: `Register ${register.name}: field ${f.name} does not fit in ${register.size} bits`, moduleId, objectId: register.id });
    }
  }
  return d;
}

export function checkComponent(project: ProjectModel, m: ModuleModel): Diagnostic[] {
  const d: Diagnostic[] = [];
  const names = new Set<string>();
  for (const iface of m.busInterfaces ?? []) {
    if (names.has(iface.name)) d.push({ severity: 'error', code: 'BUSIF_DUPLICATE', message: `${m.name}: duplicate bus interface ${iface.name}`, moduleId: m.id, objectId: iface.id });
    names.add(iface.name);
    const bus = findBus(project, iface.busType);
    if (!bus) { d.push({ severity: 'error', code: 'BUSIF_UNKNOWN_BUS', message: `${m.name}.${iface.name}: unknown bus definition ${iface.busType}`, moduleId: m.id, objectId: iface.id }); continue; }
    for (const map of iface.portMaps) {
      const logical = bus.logicalPorts.find(l => l.name === map.logical);
      const physical = m.ports.find(port => port.name === map.physical);
      if (!logical) d.push({ severity: 'error', code: 'BUSIF_UNKNOWN_LOGICAL', message: `${m.name}.${iface.name}: ${bus.vlnv.name} has no signal ${map.logical}`, moduleId: m.id, objectId: iface.id });
      if (!physical) d.push({ severity: 'error', code: 'BUSIF_UNKNOWN_PORT', message: `${m.name}.${iface.name}: ${map.logical} is mapped to the missing port ${map.physical}`, moduleId: m.id, objectId: iface.id });
      if (logical && physical) {
        const wanted = physicalDirection(iface.mode, logical.direction);
        if (wanted && wanted !== physical.direction) d.push({ severity: 'warning', code: 'BUSIF_DIRECTION', message: `${m.name}.${iface.name}: ${map.logical} on a ${iface.mode} should be an ${wanted}, port ${physical.name} is an ${physical.direction}`, moduleId: m.id, objectId: iface.id });
        const width = parseNumber(physical.width, 1);
        if (logical.width && !map.physicalRange && /^\d+$/.test(physical.width ?? '1') && width !== logical.width) d.push({ severity: 'warning', code: 'BUSIF_WIDTH', message: `${m.name}.${iface.name}: ${map.logical} is ${logical.width} bits, port ${physical.name} is ${width}`, moduleId: m.id, objectId: iface.id });
      }
    }
    for (const logical of bus.logicalPorts) if (logical.required && !iface.portMaps.some(map => map.logical === logical.name)) d.push({ severity: 'warning', code: 'BUSIF_REQUIRED', message: `${m.name}.${iface.name}: required signal ${logical.name} is not mapped`, moduleId: m.id, objectId: iface.id });
    if (iface.memoryMapRef && !(m.memoryMaps ?? []).some(map => map.name === iface.memoryMapRef)) d.push({ severity: 'error', code: 'BUSIF_MEMORY_MAP', message: `${m.name}.${iface.name}: memory map ${iface.memoryMapRef} does not exist`, moduleId: m.id, objectId: iface.id });
    if (iface.addressSpaceRef && !(m.addressSpaces ?? []).some(space => space.name === iface.addressSpaceRef)) d.push({ severity: 'error', code: 'BUSIF_ADDRESS_SPACE', message: `${m.name}.${iface.name}: address space ${iface.addressSpaceRef} does not exist`, moduleId: m.id, objectId: iface.id });
  }
  for (const map of m.memoryMaps ?? []) d.push(...checkMemoryMap(map, m.id));
  return d;
}

export function checkDesign(project: ProjectModel, m: ModuleModel): Diagnostic[] {
  const d: Diagnostic[] = [];
  const used = new Map<string, number>();
  for (const c of m.interconnections ?? []) {
    const a = resolveInterface(project, m, c.a), b = resolveInterface(project, m, c.b);
    if (!a || !b) { d.push({ severity: 'error', code: 'CONNECTION_DANGLING', message: `${m.name}: interconnection ${c.name} refers to a missing interface`, moduleId: m.id, objectId: c.id }); continue; }
    if (a.iface.busType !== b.iface.busType) d.push({ severity: 'error', code: 'CONNECTION_BUS_TYPE', message: `${m.name}: ${c.name} joins ${a.iface.busType} with ${b.iface.busType}`, moduleId: m.id, objectId: c.id });
    const hierarchical = !c.a.instanceId || !c.b.instanceId;
    if (!modesCompatible(a.iface.mode, b.iface.mode, hierarchical)) d.push({ severity: 'error', code: 'CONNECTION_MODE', message: `${m.name}: ${c.name} joins a ${a.iface.mode} with a ${b.iface.mode}${hierarchical ? ' across the hierarchy' : ''}`, moduleId: m.id, objectId: c.id });
    for (const [ref, r] of [[c.a, a], [c.b, b]] as const) {
      const key = `${ref.instanceId ?? ''}/${r.iface.name}`;
      used.set(key, (used.get(key) ?? 0) + 1);
      if (used.get(key) === 2 && findBus(project, r.iface.busType)?.addressable) d.push({ severity: 'warning', code: 'CONNECTION_FANOUT', message: `${m.name}: interface ${r.instanceName ?? m.name}.${r.iface.name} has more than one connection; an addressable bus needs an interconnect component in between`, moduleId: m.id, objectId: c.id });
    }
  }
  return d;
}

export function checkConstraints(project: ProjectModel): Diagnostic[] {
  const d: Diagnostic[] = [];
  const top = project.modules.find(m => m.id === project.top || m.name === project.top) ?? project.modules[0];
  const pins = project.constraints?.pins ?? [];
  const locations = new Map<string, string>();
  for (const pin of pins) {
    const base = pin.port.replace(/\[\d+\]$/, '');
    if (top && !physicalPorts(project).some(port => port.name === base)) d.push({ severity: 'warning', code: 'PIN_UNKNOWN_PORT', message: `Pin assignment for ${pin.port}: ${top.name} has no such port`, moduleId: top.id });
    if (!pin.location) continue;
    const other = locations.get(pin.location.toUpperCase());
    if (other) d.push({ severity: 'error', code: 'PIN_DUPLICATE_LOCATION', message: `Pin ${pin.location} is assigned to both ${other} and ${pin.port}`, moduleId: top?.id });
    locations.set(pin.location.toUpperCase(), pin.port);
  }
  for (const clock of project.constraints?.clocks ?? []) {
    if (top && !top.ports.some(port => port.name === clock.port)) d.push({ severity: 'warning', code: 'CLOCK_UNKNOWN_PORT', message: `Clock ${clock.name}: ${top.name} has no port ${clock.port}`, moduleId: top.id });
    if (!(clock.periodNs > 0)) d.push({ severity: 'error', code: 'CLOCK_PERIOD', message: `Clock ${clock.name} needs a positive period` });
  }
  if (probeEnabled(project)) {
    const layout = probeLayout(project);
    if (!layout.clock) d.push({ severity: 'error', code: 'PROBE_CLOCK', message: 'The debug probe needs a clock: add a clock constraint for a port of the top unit', moduleId: top?.id });
    for (const name of [PROBE_RX, PROBE_TX]) if (project.constraints?.device && !pins.some(pin => pin.port === name && pin.location)) d.push({ severity: 'warning', code: 'PROBE_PIN', message: `The debug probe line ${name} has no pin location`, moduleId: top?.id });
  }
  return d;
}

export function checkIntegrity(project: ProjectModel): Diagnostic[] {
  return [...project.modules.flatMap(m => [...checkComponent(project, m), ...checkDesign(project, m)]), ...checkConstraints(project)];
}
