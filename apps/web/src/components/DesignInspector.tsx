// Properties of what is selected in the design diagram.
import { findBus, resolveInterface, type ModuleModel, type ProjectModel } from "@openhdl/model";
import { expandInterconnections } from "@openhdl/hdl";
import type { DesignSelection } from "./DesignCanvas";
import { Cell, Empty, ToolButton } from "./ui";

type Props = { project: ProjectModel; module: ModuleModel; update: (module: ModuleModel) => void; selection: DesignSelection; onOpenModule: (name: string) => void };

export function DesignInspector({ project, module, update, selection, onOpenModule }: Props) {
  const connections = module.interconnections ?? [];
  if (selection?.kind === "instance") {
    const instance = module.instances.find((i) => i.id === selection.id);
    const definition = instance && project.modules.find((m) => m.name === instance.module);
    if (!instance) return <Empty>Nothing selected.</Empty>;
    const set = (patch: Partial<typeof instance>) => update({ ...module, instances: module.instances.map((i) => (i.id === instance.id ? { ...i, ...patch } : i)) });
    const stale = definition && (definition.ports.length !== instance.ports.length || definition.ports.some((p) => !instance.ports.some((q) => q.name === p.name && q.direction === p.direction && q.width === p.width)));
    return (
      <div className="inspector">
        <h3>Instance</h3>
        <label>Name<Cell mono value={instance.name} onChange={(v) => set({ name: v })} /></label>
        <label>Component<div className="inline"><input className="cell mono" readOnly value={instance.module} />{definition && <ToolButton label="Open" text onClick={() => onOpenModule(definition.name)} />}</div></label>
        {stale && <div className="note warn">The ports differ from the component.<ToolButton text label="Update ports" onClick={() => set({ ports: definition!.ports.map((p) => ({ ...p, id: instance.ports.find((q) => q.name === p.name)?.id ?? `${instance.id}-${p.name}` })) })} /></div>}
        <h4>Parameters</h4>
        {(definition?.generics ?? []).length === 0 && <p className="muted">The component has no parameters.</p>}
        {(definition?.generics ?? []).map((g) => (
          <label key={g.id}>{g.name}
            <Cell mono value={instance.parameters?.[g.name]} placeholder={g.defaultValue ?? ""} onChange={(v) => { const next = { ...(instance.parameters ?? {}) }; if (v) next[g.name] = v; else delete next[g.name]; set({ parameters: next }); }} />
          </label>
        ))}
        <h4>Bus interfaces</h4>
        <table className="grid compact"><tbody>
          {(definition?.busInterfaces ?? []).map((b) => {
            const linked = connections.filter((c) => [c.a, c.b].some((e) => e.instanceId === instance.id && e.busInterface === b.name));
            return <tr key={b.id}><td><span className={`mode-dot mode-${b.mode}`} /> {b.name}</td><td className="muted">{b.busType.split(":")[2]}</td><td className={linked.length ? "" : "warn-text"}>{linked.length ? linked.map((c) => c.name).join(", ") : "open"}</td></tr>;
          })}
        </tbody></table>
      </div>
    );
  }
  if (selection?.kind === "interconnection") {
    const c = connections.find((x) => x.id === selection.id);
    if (!c) return <Empty>Nothing selected.</Empty>;
    const a = resolveInterface(project, module, c.a), b = resolveInterface(project, module, c.b);
    const bus = a && findBus(project, a.iface.busType);
    const nets = expandInterconnections(project, module).nets.filter((n) => n.id.startsWith(`${c.id}:`));
    return (
      <div className="inspector">
        <h3>Interconnection</h3>
        <label>Name<Cell mono value={c.name} onChange={(v) => update({ ...module, interconnections: connections.map((x) => (x.id === c.id ? { ...x, name: v } : x)) })} /></label>
        <p className="muted">{bus ? `${bus.vlnv.name} ${bus.vlnv.version}: ${bus.description ?? ""}` : "unknown bus"}</p>
        <table className="grid compact">
          <thead><tr><th>Signal</th><th>{a?.instanceName ?? "design"}.{a?.iface.name}</th><th>{b?.instanceName ?? "design"}.{b?.iface.name}</th></tr></thead>
          <tbody>{(bus?.logicalPorts ?? []).map((l) => {
            const pa = a?.iface.portMaps.find((m) => m.logical === l.name)?.physical, pb = b?.iface.portMaps.find((m) => m.logical === l.name)?.physical;
            if (!pa && !pb) return null;
            return <tr key={l.name} className={pa && pb ? "" : "row-warn"}><td className="mono">{l.name}</td><td className="mono">{pa ?? "-"}</td><td className="mono">{pb ?? "-"}</td></tr>;
          })}</tbody>
        </table>
        <h4>Generated nets</h4>
        <p className="mono small">{nets.map((n) => `${n.name}${n.width ? `[${n.width}]` : ""}`).join(", ") || "joined straight to the design's ports"}</p>
      </div>
    );
  }
  if (selection?.kind === "net") {
    const net = module.nets.find((n) => n.id === selection.id);
    if (!net) return <Empty>Nothing selected.</Empty>;
    const set = (patch: Partial<typeof net>) => update({ ...module, nets: module.nets.map((n) => (n.id === net.id ? { ...n, ...patch } : n)) });
    const label = (e: { instanceId?: string; portId: string }) => {
      const instance = e.instanceId ? module.instances.find((i) => i.id === e.instanceId) : undefined;
      const port = (instance ? instance.ports : module.ports).find((p) => p.id === e.portId || p.name === e.portId);
      return `${instance?.name ?? "design"}.${port?.name ?? e.portId}`;
    };
    return (
      <div className="inspector">
        <h3>Net</h3>
        <label>Name<Cell mono value={net.name} onChange={(v) => set({ name: v })} /></label>
        <label>Width<Cell mono value={net.width} placeholder="1" onChange={(v) => set({ width: v || undefined })} /></label>
        <label>Description<Cell value={net.description} onChange={(v) => set({ description: v })} /></label>
        <h4>Driver</h4><p className="mono small">{label(net.from)}</p>
        <h4>Sinks</h4>{net.to.map((t, i) => <p key={i} className="mono small">{label(t)}</p>)}
      </div>
    );
  }
  const open = module.instances.flatMap((i) => (project.modules.find((m) => m.name === i.module)?.busInterfaces ?? [])
    .filter((b) => !connections.some((c) => [c.a, c.b].some((e) => e.instanceId === i.id && e.busInterface === b.name))).map((b) => `${i.name}.${b.name}`));
  return (
    <div className="inspector">
      <h3>Design {module.name}</h3>
      <table className="grid compact"><tbody>
        <tr><td>Instances</td><td>{module.instances.length}</td></tr>
        <tr><td>Interconnections</td><td>{connections.length}</td></tr>
        <tr><td>Ad hoc nets</td><td>{module.nets.length}</td></tr>
        <tr><td>Own bus interfaces</td><td>{module.busInterfaces?.length ?? 0}</td></tr>
      </tbody></table>
      <h4>Open bus interfaces</h4>
      {open.length ? open.map((o) => <p key={o} className="mono small warn-text">{o}</p>) : <p className="muted">Every bus interface is connected.</p>}
      <p className="muted hint">Select an instance, a connection or a net to edit it. Double-click an instance to open its component. Delete removes the selection.</p>
    </div>
  );
}
