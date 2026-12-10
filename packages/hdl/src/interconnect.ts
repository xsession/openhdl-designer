// Bus interconnections become plain nets when HDL is generated: one net per logical signal both ends map.
import { createId, parseNumber, resolveInterface, type ModuleModel, type Net, type NetEndpoint, type Port, type ProjectModel } from '@openhdl/model';

const ident = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');

/** Returns the design with its interconnections turned into nets (the stored model is not changed). */
export function expandInterconnections(project: ProjectModel, design: ModuleModel): ModuleModel {
  const connections = design.interconnections ?? [];
  if (!connections.length) return design;
  const instances = design.instances.map(i => ({ ...i, ports: [...i.ports] }));
  const nets: Net[] = design.nets.map(n => ({ ...n, to: [...n.to] }));
  const driven = new Map<string, Net>();                         // driver endpoint -> its net
  const key = (e: NetEndpoint) => `${e.instanceId ?? '$top'}:${e.portId}`;
  for (const n of nets) driven.set(key(n.from), n);
  const taken = new Set([...nets.map(n => n.name), ...design.ports.map(p => p.name)]);

  const endpoint = (instanceId: string | undefined, owner: ModuleModel, portName: string): { end: NetEndpoint; port: Port; drives: boolean } | undefined => {
    const definition = owner.ports.find(p => p.name === portName);
    if (!definition) return undefined;
    if (!instanceId) return { end: { portId: definition.id }, port: definition, drives: definition.direction === 'input' };
    const instance = instances.find(i => i.id === instanceId || i.name === instanceId)!;
    let port = instance.ports.find(p => p.name === portName);
    if (!port) { port = { ...definition, id: createId() }; instance.ports.push(port); }
    return { end: { instanceId: instance.id, portId: port.id }, port, drives: port.direction === 'output' };
  };

  for (const c of connections) {
    const a = resolveInterface(project, design, c.a), b = resolveInterface(project, design, c.b);
    if (!a || !b) continue;
    for (const mapA of a.iface.portMaps) {
      const mapB = b.iface.portMaps.find(m => m.logical === mapA.logical);
      if (!mapB) continue;
      const ea = endpoint(c.a.instanceId, a.owner, mapA.physical), eb = endpoint(c.b.instanceId, b.owner, mapB.physical);
      if (!ea || !eb) continue;
      const [source, sink] = ea.drives || !eb.drives ? [ea, eb] : [eb, ea];
      const existing = driven.get(key(source.end));
      if (existing) { if (!existing.to.some(t => key(t) === key(sink.end))) existing.to.push(sink.end); continue; }
      const top = !source.end.instanceId ? source : !sink.end.instanceId ? sink : undefined;
      let name: string;
      if (top) name = top.port.name;                              // joined straight to the design's own port
      else {
        const owner = instances.find(i => i.id === source.end.instanceId)!;
        const iface = source === ea ? a.iface : b.iface;
        name = ident(`${owner.name}_${iface.name}_${mapA.logical}`).toLowerCase();
        for (let n = 2; taken.has(name); n++) name = ident(`${owner.name}_${iface.name}_${mapA.logical}_${n}`).toLowerCase();
        taken.add(name);
      }
      const width = source.port.width && parseNumber(source.port.width, 0) !== 1 ? source.port.width : undefined;
      const net: Net = { id: `${c.id}:${mapA.logical}`, name, width, from: source.end, to: [sink.end], description: `${c.name} ${mapA.logical}` };
      nets.push(net); driven.set(key(source.end), net);
    }
  }
  return { ...design, instances, nets };
}
