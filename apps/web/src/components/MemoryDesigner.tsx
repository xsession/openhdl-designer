// The memory designer: what each master reaches through its bus connections, and the register maps behind it.
import { useMemo, useState } from "react";
import { hex, parseNumber, resolveInterface, type MemoryMap, type ModuleModel, type ProjectModel } from "@openhdl/model";
import { flattenRegisters } from "@openhdl/hdl";
import { BitFieldBar } from "./ComponentEditor";
import { Empty } from "./ui";

interface Reach { master: string; space?: { name: string; range: number }; targets: Array<{ instance: string; component: ModuleModel; iface: string; map?: MemoryMap; via?: string }> }

/** Follows the interconnections from every master interface, through at most one bridge or interconnect component. */
function reaches(project: ProjectModel, design: ModuleModel): Reach[] {
  const out: Reach[] = [];
  const connections = design.interconnections ?? [];
  const other = (instanceId: string, iface: string) => connections.flatMap((c) => {
    const here = (e: typeof c.a) => e.instanceId === instanceId && e.busInterface === iface;
    return here(c.a) ? [c.b] : here(c.b) ? [c.a] : [];
  });
  for (const instance of design.instances) {
    const component = project.modules.find((m) => m.name === instance.module);
    for (const master of (component?.busInterfaces ?? []).filter((b) => b.mode === "master" && (b.addressSpaceRef || other(instance.id, b.name).length))) {
      const space = component!.addressSpaces?.find((s) => s.name === master.addressSpaceRef);
      const reach: Reach = { master: `${instance.name}.${master.name}`, space: space && { name: space.name, range: parseNumber(space.range) }, targets: [] };
      const visit = (ref: { instanceId?: string; busInterface: string }, via?: string) => {
        const resolved = resolveInterface(project, design, ref);
        if (!resolved || !ref.instanceId) return;
        if (resolved.iface.mode === "slave") reach.targets.push({ instance: resolved.instanceName!, component: resolved.owner, iface: resolved.iface.name, map: resolved.owner.memoryMaps?.find((m) => m.name === resolved.iface.memoryMapRef), via });
        else if (resolved.iface.mode === "mirroredMaster" && !via) for (const next of resolved.owner.busInterfaces ?? []) if (next.mode === "mirroredSlave" || next.mode === "master") for (const far of other(ref.instanceId, next.name)) visit(far, resolved.instanceName);
      };
      for (const far of other(instance.id, master.name)) visit(far);
      if (reach.targets.length || reach.space) out.push(reach);
    }
  }
  return out;
}

export function MemoryDesigner({ project, module }: { project: ProjectModel; module: ModuleModel }) {
  const list = useMemo(() => reaches(project, module), [project, module]);
  const own = module.memoryMaps ?? [];
  const [chosen, setChosen] = useState<string>();
  const maps: Array<{ key: string; title: string; map: MemoryMap }> = [
    ...own.map((map) => ({ key: `own/${map.id}`, title: `${module.name}.${map.name}`, map })),
    ...list.flatMap((r) => r.targets.filter((t) => t.map).map((t) => ({ key: `${r.master}/${t.instance}/${t.map!.id}`, title: `${t.instance}.${t.map!.name}`, map: t.map! }))),
  ];
  const active = maps.find((m) => m.key === chosen) ?? maps[0];
  if (!maps.length && !list.length) return <div className="page"><Empty>No memory maps here. Give a component a memory map and a slave bus interface that refers to it, then connect it to a master in a design.</Empty></div>;
  return (
    <div className="page memory-designer">
      <header className="section-heading"><div><h2>Memory designer</h2><p>Address spaces of the masters in {module.name} and the memory maps they reach through the bus connections.</p></div></header>
      <div className="reach-list">
        {list.map((r) => (
          <div className="reach" key={r.master}>
            <div className="reach-master"><strong>{r.master}</strong><span>{r.space ? `address space ${r.space.name}: ${hex(0)} to ${hex(Math.max(0, r.space.range - 1))}` : "no address space"}</span></div>
            <div className="reach-arrow" />
            <div className="reach-targets">
              {r.targets.length === 0 && <span className="warn-text">not connected to any slave</span>}
              {r.targets.map((t) => {
                const blocks = t.map?.addressBlocks ?? [];
                const end = blocks.reduce((top, b) => Math.max(top, parseNumber(b.baseAddress) + parseNumber(b.range)), 0);
                const over = r.space && end > r.space.range;
                const key = t.map ? `${r.master}/${t.instance}/${t.map.id}` : "";
                return (
                  <button key={`${t.instance}.${t.iface}`} className={`reach-target${active?.key === key ? " selected" : ""}${over ? " over" : ""}`} onClick={() => key && setChosen(key)}>
                    <strong>{t.instance}.{t.iface}</strong>
                    <span>{t.map ? `${t.map.name}: ${blocks.map((b) => `${b.name} ${hex(parseNumber(b.baseAddress))}+${hex(parseNumber(b.range))}`).join(", ")}` : "no memory map"}</span>
                    {t.via && <small>through {t.via}</small>}
                    {over && <small className="bad-text">ends beyond the address space</small>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {active && (
        <>
          <div className="detail-title"><strong>Register map {active.title}</strong>
            {maps.length > 1 && <select className="cell auto" value={active.key} onChange={(e) => setChosen(e.target.value)}>{maps.map((m) => <option key={m.key} value={m.key}>{m.title}</option>)}</select>}
            <span className="legend"><i className="access-readwrite" /> read-write <i className="access-readonly" /> read-only <i className="access-writeonly" /> write-only <i className="reserved" /> reserved</span>
          </div>
          <table className="grid register-map">
            <thead><tr><th>Address</th><th>Register</th><th>Reset</th><th className="bitfield-col">Bits {(active.map.addressBlocks[0]?.width ?? 32) - 1}…0</th><th>Description</th></tr></thead>
            <tbody>{flattenRegisters(active.map).map((r) => (
              <tr key={`${r.name}@${r.address}`}>
                <td className="mono">{hex(r.address, 4)}</td><td className="mono">{r.name}</td><td className="mono">{hex(r.reset, Math.ceil(r.size / 4))}</td>
                <td className="bitfield-col"><BitFieldBar register={{ ...r.register, fields: r.fields }} /></td><td className="muted">{r.register.description}</td>
              </tr>
            ))}</tbody>
          </table>
        </>
      )}
    </div>
  );
}
