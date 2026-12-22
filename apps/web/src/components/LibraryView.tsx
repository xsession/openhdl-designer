// The library: components by vendor, library, name and version; bus definitions; the design hierarchy.
import { useMemo, useState, type MouseEvent, type ReactElement } from "react";
import { allBuses, createId, getTopModule, vlnvKey, type BusDefinition, type LogicalPort, type ModuleModel, type ProjectModel, type Vlnv } from "@openhdl/model";
import { exportLibrary, importDocuments, vlnvOf } from "@openhdl/ipxact";
import { download, pickFiles } from "../lib/files";
import { Cell, Empty, Icon, Pick, RowDelete, ToolButton } from "./ui";

const kindIcon = (m: ModuleModel) => (m.instances.length ? "design" : m.kind === "fsm" ? "fsm" : m.kind === "truth-table" ? "memory" : "component");

/** The navigator in the left dock: the instance hierarchy and the library tree. Components can be dragged into a design. */
export function LibraryTree({ project, selectedId, onSelect, mode, onMenu }: { project: ProjectModel; selectedId?: string; onSelect: (id: string) => void; mode: "Hierarchy" | "Library"; onMenu: (event: MouseEvent, module: ModuleModel) => void }) {
  const [filter, setFilter] = useState("");
  const match = (m: ModuleModel) => m.name.toLowerCase().includes(filter.trim().toLowerCase());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const fold = (path: string) => setFolded((f) => { const next = new Set(f); if (!next.delete(path)) next.add(path); return next; });
  const item = (m: ModuleModel, depth: number, label?: string, key?: string, open?: boolean) => (
    <li key={key ?? m.id} className={m.id === selectedId ? "selected" : ""} style={{ paddingLeft: 8 + depth * 14 }} draggable
      onDragStart={(e) => { e.dataTransfer.setData("application/openhdl-module", m.name); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => onSelect(m.id)} onContextMenu={(e) => onMenu(e, m)} title={`${label ?? m.name}\nDrag into a design to instantiate`}>
      {mode === "Hierarchy" && (open === undefined ? <span className="tree-fold" /> : <button className="tree-fold" aria-label={`${open ? "Fold" : "Unfold"} ${label ?? m.name}`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); fold(key!); }}>{open ? "▾" : "▸"}</button>)}
      <Icon name={kindIcon(m)} size={14} /><span className="tree-label">{label ?? m.name}</span>
      <small>{m.id === project.top ? "top" : m.instances.length ? "design" : m.kind}</small>
    </li>
  );
  const hierarchy = useMemo(() => {
    const rows: ReactElement[] = [];
    const wanted = filter.trim().toLowerCase();
    const childrenOf = (m: ModuleModel, seen: Set<string>) => (seen.has(m.id) ? [] : m.instances.filter((i) => project.modules.some((x) => x.name === i.module)));
    const found = new Map<string, boolean>();                                 // per component: is the wanted name in it or below it
    const holds = (m: ModuleModel, label: string | undefined, seen: Set<string>): boolean => {
      if (!wanted || (label ?? m.name).toLowerCase().includes(wanted)) return true;
      if (found.has(m.id)) return found.get(m.id)!;
      const below = childrenOf(m, seen).some((i) => holds(project.modules.find((x) => x.name === i.module)!, `${i.name} : ${i.module}`, new Set([...seen, m.id])));
      found.set(m.id, below);
      return below;
    };
    const walk = (m: ModuleModel, depth: number, label: string | undefined, path: string, seen: Set<string>) => {
      if (!holds(m, label, seen)) return;
      const open = childrenOf(m, seen).length ? !!wanted || !folded.has(path) : undefined;
      rows.push(item(m, depth, label, path, open));
      if (!open) return;
      for (const i of m.instances) { const child = project.modules.find((x) => x.name === i.module); if (child) walk(child, depth + 1, `${i.name} : ${child.name}`, `${path}/${i.id}`, new Set([...seen, m.id])); }
    };
    const top = getTopModule(project);
    if (top) walk(top, 0, undefined, top.id, new Set());
    const instantiated = new Set(project.modules.flatMap((m) => m.instances.map((i) => i.module)));
    const loose = project.modules.filter((m) => m.id !== top?.id && !instantiated.has(m.name));
    if (loose.length) { rows.push(<li key="loose" className="tree-group">Not instantiated</li>); for (const m of loose) walk(m, 0, undefined, `loose-${m.id}`, new Set()); }
    return rows;
  }, [project, selectedId, onMenu, filter, folded]);   // eslint-disable-line react-hooks/exhaustive-deps
  const foldable = useMemo(() => { const out = new Set<string>(); const walk = (m: ModuleModel, path: string, seen: Set<string>) => { if (seen.has(m.id) || !m.instances.length) return; if (seen.size) out.add(path); for (const i of m.instances) { const c = project.modules.find((x) => x.name === i.module); if (c) walk(c, `${path}/${i.id}`, new Set([...seen, m.id])); } }; const top = getTopModule(project); if (top) walk(top, top.id, new Set()); return out; }, [project]);
  const groups = useMemo(() => {
    const out = new Map<string, Map<string, ModuleModel[]>>();
    for (const m of project.modules.filter(match)) {
      const v = vlnvOf(project, m);
      if (!out.has(v.vendor)) out.set(v.vendor, new Map());
      const libraries = out.get(v.vendor)!;
      if (!libraries.has(v.library)) libraries.set(v.library, []);
      libraries.get(v.library)!.push(m);
    }
    return out;
  }, [project, filter]);
  const search = <input type="search" placeholder="Filter components" aria-label="Filter components" value={filter} onChange={(e) => setFilter(e.target.value)} />;
  if (mode === "Hierarchy") return (
    <>
      <div className="tree-filter">{search}{foldable.size > 0 && <ToolButton icon="fold" label={folded.size ? "Unfold everything" : "Fold to the top level"} onClick={() => setFolded(folded.size ? new Set() : foldable)} />}</div>
      {hierarchy.length ? <ul className="tree">{hierarchy}</ul> : <p className="muted tree-none">No component has “{filter}” in its name.</p>}
    </>
  );
  return (
    <>
      <div className="tree-filter">{search}</div>
      <ul className="tree">
        {[...groups.entries()].flatMap(([vendor, libraries]) => [
          <li key={vendor} className="tree-group"><Icon name="library" size={14} /> {vendor}</li>,
          ...[...libraries.entries()].flatMap(([library, modules]) => [
            <li key={`${vendor}/${library}`} className="tree-group" style={{ paddingLeft: 22 }}>{library}</li>,
            ...modules.map((m) => item(m, 2, `${m.name}  ${vlnvOf(project, m).version}`)),
          ]),
        ])}
        <li className="tree-group"><Icon name="bus" size={14} /> Bus definitions</li>
        {allBuses(project).map((b) => <li key={vlnvKey(b.vlnv)} className="tree-bus" style={{ paddingLeft: 22 }}><span className="tree-label">{b.vlnv.name} {b.vlnv.version}</span><small>{b.builtin ? "built in" : b.vlnv.vendor}</small></li>)}
      </ul>
    </>
  );
}

type Props = { project: ProjectModel; setProject: (next: ProjectModel | ((p: ProjectModel) => ProjectModel)) => void; onSelect: (id: string) => void; onStatus: (text: string) => void; onLog: (text: string) => void };

export function LibraryView({ project, setProject, onSelect, onStatus, onLog }: Props) {
  const buses = allBuses(project);
  const [busKey, setBusKey] = useState(vlnvKey(buses[0].vlnv));
  const bus = buses.find((b) => vlnvKey(b.vlnv) === busKey) ?? buses[0];
  const usage = (key: string) => project.modules.reduce((n, m) => n + (m.busInterfaces ?? []).filter((i) => i.busType === key).length, 0);
  const setBus = (next: BusDefinition) => { setProject((p) => ({ ...p, busDefinitions: (p.busDefinitions ?? []).map((b) => (vlnvKey(b.vlnv) === busKey ? next : b)) })); setBusKey(vlnvKey(next.vlnv)); };
  const setPort = (i: number, patch: Partial<LogicalPort>) => setBus({ ...bus, logicalPorts: bus.logicalPorts.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const importIpxact = async () => {
    const files = await pickFiles(".xml");
    if (!files.length) return;
    const result = importDocuments(project, files);
    setProject(result.project);
    onStatus(`IP-XACT import: ${result.added.length} documents`);
    onLog([`IP-XACT import of ${files.length} files`, ...result.added.map((a) => `  added ${a}`), ...result.messages.map((m) => `  note: ${m}`)].join("\n"));
  };
  const exportIpxact = () => {
    const files = exportLibrary(project);
    for (const [name, xml] of Object.entries(files)) download(name.split("/").pop()!, xml, "application/xml");
    onStatus(`Exported ${Object.keys(files).length} IP-XACT documents`);
  };
  const addBus = () => {
    const vlnv: Vlnv = { vendor: "user", library: project.name, name: `bus${(project.busDefinitions ?? []).length}`, version: "1.0" };
    setProject((p) => ({ ...p, busDefinitions: [...(p.busDefinitions ?? []), { vlnv, description: "", directConnection: true, addressable: false, logicalPorts: [{ name: "DATA", direction: "out" }] }] }));
    setBusKey(vlnvKey(vlnv));
  };
  const addComponent = () => {
    const id = createId();
    let name = "component"; for (let n = 1; project.modules.some((m) => m.name === name); n++) name = `component_${n}`;
    setProject((p) => ({ ...p, modules: [...p.modules, { schemaVersion: 2, id, name, language: p.settings?.defaultLanguage ?? "systemverilog", kind: "text", ports: [], instances: [], nets: [], generics: [], fsms: [], truthTables: [], textBlocks: [], vlnv: { vendor: "user", library: p.name, name, version: "1.0" } }] }));
    onSelect(id);
  };
  return (
    <div className="page">
      <header className="section-heading">
        <div><h2>Library</h2><p>Every component and bus definition of the project, identified by vendor, library, name and version. IP-XACT 1685-2014 documents go in and out here.</p></div>
        <div className="heading-actions">
          <ToolButton icon="plus" text label="New component" onClick={addComponent} />
          <ToolButton icon="import" text label="Import IP-XACT" onClick={importIpxact} />
          <ToolButton icon="export" text label="Export IP-XACT" onClick={exportIpxact} />
        </div>
      </header>
      <table className="grid selectable">
        <thead><tr><th>Vendor</th><th>Library</th><th>Name</th><th>Version</th><th>Kind</th><th>Ports</th><th>Bus interfaces</th><th>Registers</th><th>Instantiated in</th><th /></tr></thead>
        <tbody>{project.modules.map((m) => {
          const v = vlnvOf(project, m);
          const users = project.modules.filter((x) => x.instances.some((i) => i.module === m.name)).map((x) => x.name);
          return (
            <tr key={m.id} onDoubleClick={() => onSelect(m.id)} onClick={() => onSelect(m.id)}>
              <td>{v.vendor}</td><td>{v.library}</td><td className="mono"><Icon name={kindIcon(m)} size={14} /> {m.name}{m.id === project.top && <span className="badge">top</span>}</td><td>{v.version}</td>
              <td>{m.instances.length ? "hierarchical design" : m.kind}</td><td>{m.ports.length}</td>
              <td>{(m.busInterfaces ?? []).map((b) => <span key={b.id} className="chip"><span className={`mode-dot mode-${b.mode}`} />{b.name}</span>)}</td>
              <td>{(m.memoryMaps ?? []).reduce((n, map) => n + map.addressBlocks.reduce((k, b) => k + b.registers.length, 0), 0) || ""}</td>
              <td className="muted">{users.join(", ")}</td>
              <td>{m.id !== project.top && <RowDelete onClick={() => users.length ? onStatus(`${m.name} is used in ${users.join(", ")}`) : setProject((p) => ({ ...p, modules: p.modules.filter((x) => x.id !== m.id) }))} />}</td>
            </tr>
          );
        })}</tbody>
      </table>

      <header className="section-heading">
        <div><h2>Bus definitions</h2><p>The logical signals of a bus, as a master sees them. Built in definitions cannot be changed; add your own for other buses.</p></div>
        <ToolButton icon="plus" text label="New bus definition" onClick={addBus} />
      </header>
      <div className="master-detail">
        <table className="grid selectable">
          <thead><tr><th>Bus</th><th>Version</th><th>Vendor</th><th>Signals</th><th>Addressable</th><th>Used</th></tr></thead>
          <tbody>{buses.map((b) => (
            <tr key={vlnvKey(b.vlnv)} className={vlnvKey(b.vlnv) === vlnvKey(bus.vlnv) ? "selected" : ""} onClick={() => setBusKey(vlnvKey(b.vlnv))}>
              <td className="mono">{b.vlnv.name}</td><td>{b.vlnv.version}</td><td>{b.vlnv.vendor}{b.builtin && <span className="badge">built in</span>}</td><td>{b.logicalPorts.length}</td><td>{b.addressable ? "yes" : ""}</td><td>{usage(vlnvKey(b.vlnv)) || ""}</td>
            </tr>
          ))}</tbody>
        </table>
        <div className="detail">
          <div className="detail-title"><strong>{bus.vlnv.name} {bus.vlnv.version}</strong><span className="muted">{bus.description}</span>
            {!bus.builtin && <ToolButton icon="plus" text label="Signal" onClick={() => setBus({ ...bus, logicalPorts: [...bus.logicalPorts, { name: `SIG${bus.logicalPorts.length}`, direction: "out" }] })} />}
          </div>
          {!bus.builtin && (
            <div className="form-row">
              <label>Name<Cell mono value={bus.vlnv.name} onChange={(v) => setBus({ ...bus, vlnv: { ...bus.vlnv, name: v } })} /></label>
              <label>Version<Cell value={bus.vlnv.version} onChange={(v) => setBus({ ...bus, vlnv: { ...bus.vlnv, version: v } })} /></label>
              <label className="grow">Description<Cell value={bus.description} onChange={(v) => setBus({ ...bus, description: v })} /></label>
              <label>Addressable<Pick value={bus.addressable ? "yes" : "no"} options={["no", "yes"]} onChange={(v) => setBus({ ...bus, addressable: v === "yes" })} /></label>
            </div>
          )}
          {bus.logicalPorts.length === 0 ? <Empty>No signals.</Empty> : (
            <table className="grid">
              <thead><tr><th>Signal</th><th>On master</th><th>On slave</th><th>Width</th><th>Qualifier</th><th>Required</th>{!bus.builtin && <th />}</tr></thead>
              <tbody>{bus.logicalPorts.map((p, i) => bus.builtin ? (
                <tr key={p.name}><td className="mono">{p.name}</td><td>{p.direction}</td><td>{p.direction === "out" ? "in" : p.direction === "in" ? "out" : "inout"}</td><td>{p.width ?? "any"}</td><td className="muted">{p.qualifier ?? ""}</td><td>{p.required ? "yes" : ""}</td></tr>
              ) : (
                <tr key={i}>
                  <td><Cell mono value={p.name} onChange={(v) => setPort(i, { name: v })} /></td>
                  <td><Pick value={p.direction} options={["out", "in", "inout"]} onChange={(v) => setPort(i, { direction: v })} /></td>
                  <td>{p.direction === "out" ? "in" : p.direction === "in" ? "out" : "inout"}</td>
                  <td><Cell type="number" width={70} value={p.width} placeholder="any" onChange={(v) => setPort(i, { width: Number(v) || undefined })} /></td>
                  <td><Pick value={p.qualifier} allowEmpty="none" options={["address", "data", "clock", "reset"]} onChange={(v) => setPort(i, { qualifier: v || undefined })} /></td>
                  <td><Pick value={p.required ? "yes" : "no"} options={["no", "yes"]} onChange={(v) => setPort(i, { required: v === "yes" })} /></td>
                  <td><RowDelete onClick={() => setBus({ ...bus, logicalPorts: bus.logicalPorts.filter((_, k) => k !== i) })} /></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
