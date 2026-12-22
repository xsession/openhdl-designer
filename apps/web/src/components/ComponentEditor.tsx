// The component editor: identity, parameters, ports, bus interfaces with port maps, memory maps, address spaces.
import { useMemo, useState } from "react";
import {
  allBuses, checkComponent, createId, findBus, hex, parseNumber, physicalDirection, vlnvKey,
  type Access, type AddressBlock, type BusInterface, type Direction, type Field, type HDL, type InterfaceMode, type MemoryMap,
  type ModuleKind, type ModuleModel, type ProjectModel, type Register,
} from "@openhdl/model";
import { Cell, Empty, Icon, Pick, RowDelete, ToolButton } from "./ui";
import { usePane } from "../lib/panes";

type Props = { project: ProjectModel; module: ModuleModel; update: (module: ModuleModel) => void };
type Section = "General" | "Parameters" | "Ports" | "Bus interfaces" | "Memory maps" | "Address spaces" | "Implementation" | "File sets";
const modes: InterfaceMode[] = ["master", "slave", "mirroredMaster", "mirroredSlave", "system", "monitor"];
const accesses: Access[] = ["read-write", "read-only", "write-only", "read-writeOnce", "writeOnce"];
const replaceAt = <T,>(list: T[], index: number, item: T) => list.map((x, i) => (i === index ? item : x));
const removeAt = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);

export function ComponentEditor({ project, module, update }: Props) {
  const [section, setSection] = useState<Section>("General");
  const tree = usePane("component-sections", { edge: "left", title: "the sections", size: 210, min: 150, keep: 280 });
  const problems = useMemo(() => checkComponent(project, module), [project, module]);
  const sections: Array<[Section, number | undefined]> = [
    ["General", undefined], ["Parameters", module.generics?.length ?? 0], ["Ports", module.ports.length], ["Bus interfaces", module.busInterfaces?.length ?? 0],
    ["Memory maps", module.memoryMaps?.length ?? 0], ["Address spaces", module.addressSpaces?.length ?? 0], ["Implementation", module.textBlocks?.length ?? 0], ["File sets", module.fileSets?.length ?? 0],
  ];
  return (
    <div className="component-editor" style={{ gridTemplateColumns: `${tree.px}px auto minmax(0,1fr)` }}>
      {tree.open && <nav className="section-tree" aria-label="Component sections">
        <div className="section-tree-title"><Icon name="component" /> {module.name}</div>
        {sections.map(([name, count]) => (
          <button key={name} className={name === section ? "active" : ""} onClick={() => setSection(name)}>
            <span>{name}</span>{count !== undefined && <small>{count}</small>}
          </button>
        ))}
        <div className={`integrity ${problems.some((p) => p.severity === "error") ? "bad" : problems.length ? "warn" : "good"}`}>
          {problems.length ? `${problems.length} integrity ${problems.length === 1 ? "problem" : "problems"}` : "Integrity: valid"}
          {problems.slice(0, 6).map((p, i) => <small key={i}>{p.message.replace(`${module.name}.`, "").replace(`${module.name}: `, "")}</small>)}
        </div>
      </nav>}
      {tree.bar}
      <div className="section-body">
        {section === "General" && <General project={project} module={module} update={update} />}
        {section === "Parameters" && <Parameters module={module} update={update} />}
        {section === "Ports" && <Ports module={module} update={update} />}
        {section === "Bus interfaces" && <BusInterfaces project={project} module={module} update={update} />}
        {section === "Memory maps" && <MemoryMaps module={module} update={update} />}
        {section === "Address spaces" && <AddressSpaces module={module} update={update} />}
        {section === "Implementation" && <Implementation module={module} update={update} />}
        {section === "File sets" && <FileSets module={module} update={update} />}
      </div>
    </div>
  );
}

function Heading({ title, hint, onAdd, addLabel }: { title: string; hint?: string; onAdd?: () => void; addLabel?: string }) {
  return (
    <header className="section-heading">
      <div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>
      {onAdd && <ToolButton icon="plus" label={addLabel ?? "Add"} text onClick={onAdd} />}
    </header>
  );
}

function General({ project, module, update }: Props) {
  const vlnv = module.vlnv ?? { vendor: "user", library: module.library ?? project.name, name: module.name, version: "1.0" };
  const setVlnv = (key: keyof typeof vlnv, value: string) => update({ ...module, vlnv: { ...vlnv, [key]: value } });
  const used = project.modules.filter((m) => m.instances.some((i) => i.module === module.name)).map((m) => m.name);
  return (
    <>
      <Heading title="General" hint="The identity of the component in the library, and how it is implemented." />
      <div className="form-grid">
        <fieldset>
          <legend>VLNV</legend>
          <label>Vendor<Cell value={vlnv.vendor} onChange={(v) => setVlnv("vendor", v)} /></label>
          <label>Library<Cell value={vlnv.library} onChange={(v) => setVlnv("library", v)} /></label>
          <label>Name<Cell value={module.name} mono onChange={(v) => update({ ...module, name: v, vlnv: { ...vlnv, name: v } })} /></label>
          <label>Version<Cell value={vlnv.version} onChange={(v) => setVlnv("version", v)} /></label>
        </fieldset>
        <fieldset>
          <legend>Implementation</legend>
          <label>Language<Pick<HDL> value={module.language} options={["systemverilog", "verilog", "vhdl"]} onChange={(v) => update({ ...module, language: v })} /></label>
          <label>Kind<Pick<ModuleKind> value={module.kind} options={[{ value: "block", label: "Hierarchical design" }, { value: "fsm", label: "State machine" }, { value: "truth-table", label: "Truth table" }, { value: "text", label: "HDL text" }, { value: "blackbox", label: "Black box" }]} onChange={(v) => update({ ...module, kind: v })} /></label>
          <label>Author<Cell value={module.author} onChange={(v) => update({ ...module, author: v })} /></label>
          <label>Used in<input className="cell" readOnly value={used.join(", ") || "not instantiated"} /></label>
        </fieldset>
        <fieldset className="wide">
          <legend>Description</legend>
          <textarea rows={4} value={module.description ?? ""} onChange={(e) => update({ ...module, description: e.target.value })} />
        </fieldset>
      </div>
    </>
  );
}

function Parameters({ module, update }: Omit<Props, "project">) {
  const list = module.generics ?? [];
  return (
    <>
      <Heading title="Parameters" hint="Module parameters or generics; instances can override them." addLabel="Add parameter"
        onAdd={() => update({ ...module, generics: [...list, { id: createId(), name: `PARAM${list.length}`, type: "int", defaultValue: "0" }] })} />
      {list.length === 0 ? <Empty>No parameters.</Empty> : (
        <table className="grid">
          <thead><tr><th>Name</th><th>Type</th><th>Default</th><th>Description</th><th /></tr></thead>
          <tbody>{list.map((g, i) => (
            <tr key={g.id}>
              <td><Cell mono value={g.name} onChange={(v) => update({ ...module, generics: replaceAt(list, i, { ...g, name: v }) })} /></td>
              <td><Cell mono value={g.type} onChange={(v) => update({ ...module, generics: replaceAt(list, i, { ...g, type: v }) })} /></td>
              <td><Cell mono value={g.defaultValue} onChange={(v) => update({ ...module, generics: replaceAt(list, i, { ...g, defaultValue: v }) })} /></td>
              <td><Cell value={g.description} onChange={(v) => update({ ...module, generics: replaceAt(list, i, { ...g, description: v }) })} /></td>
              <td><RowDelete onClick={() => update({ ...module, generics: removeAt(list, i) })} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </>
  );
}

function Ports({ module, update }: Omit<Props, "project">) {
  const list = module.ports;
  const interfaceOf = (name: string) => (module.busInterfaces ?? []).filter((b) => b.portMaps.some((m) => m.physical === name)).map((b) => b.name).join(", ");
  return (
    <>
      <Heading title="Ports" hint="The physical ports of the module. Ports mapped into a bus interface move with that interface in designs." addLabel="Add port"
        onAdd={() => update({ ...module, ports: [...list, { id: createId(), name: `port${list.length}`, direction: "input", type: "logic" }] })} />
      {list.length === 0 ? <Empty>No ports.</Empty> : (
        <table className="grid">
          <thead><tr><th>Name</th><th>Direction</th><th>Width</th><th>Type</th><th>Default</th><th>Bus interface</th><th>Description</th><th /></tr></thead>
          <tbody>{list.map((p, i) => {
            const set = (patch: Partial<typeof p>) => update({ ...module, ports: replaceAt(list, i, { ...p, ...patch }) });
            const rename = (name: string) => update({ ...module, ports: replaceAt(list, i, { ...p, name }), busInterfaces: (module.busInterfaces ?? []).map((b) => ({ ...b, portMaps: b.portMaps.map((m) => (m.physical === p.name ? { ...m, physical: name } : m)) })) });
            return (
              <tr key={p.id}>
                <td><Cell mono value={p.name} onChange={rename} /></td>
                <td><Pick<Direction> value={p.direction} options={["input", "output", "inout"]} onChange={(v) => set({ direction: v })} /></td>
                <td><Cell mono width={90} value={p.width} placeholder="1" onChange={(v) => set({ width: v || undefined })} /></td>
                <td><Cell mono width={90} value={p.type} onChange={(v) => set({ type: v })} /></td>
                <td><Cell mono width={80} value={p.defaultValue} onChange={(v) => set({ defaultValue: v || undefined })} /></td>
                <td className="muted">{interfaceOf(p.name) || "ad hoc"}</td>
                <td><Cell value={p.description} onChange={(v) => set({ description: v })} /></td>
                <td><RowDelete onClick={() => update({ ...module, ports: removeAt(list, i) })} /></td>
              </tr>
            );
          })}</tbody>
        </table>
      )}
    </>
  );
}

function BusInterfaces({ project, module, update }: Props) {
  const list = module.busInterfaces ?? [];
  const [selected, setSelected] = useState(0);
  const buses = allBuses(project);
  const current: BusInterface | undefined = list[Math.min(selected, list.length - 1)];
  const index = current ? list.indexOf(current) : -1;
  const set = (patch: Partial<BusInterface>) => current && update({ ...module, busInterfaces: replaceAt(list, index, { ...current, ...patch }) });
  const bus = current && findBus(project, current.busType);
  /** Maps every logical signal to the port whose name ends with it, when the direction fits. */
  const autoMap = () => {
    if (!current || !bus) return;
    const maps = bus.logicalPorts.flatMap((l) => {
      const wanted = physicalDirection(current.mode, l.direction);
      const candidates = module.ports.filter((p) => !wanted || p.direction === wanted);
      const key = l.name.toLowerCase();
      const hit = candidates.find((p) => p.name.toLowerCase() === key) ?? candidates.find((p) => p.name.toLowerCase().endsWith(key) || p.name.toLowerCase().replace(/_[io]$/, "").endsWith(key))
        ?? candidates.find((p) => p.name.toLowerCase().includes(key.replace(/_/g, "")));
      return hit ? [{ logical: l.name, physical: hit.name }] : [];
    });
    set({ portMaps: maps });
  };
  return (
    <>
      <Heading title="Bus interfaces" hint="A bus interface groups ports under a bus definition, so designs connect whole buses with one line." addLabel="Add bus interface"
        onAdd={() => { update({ ...module, busInterfaces: [...list, { id: createId(), name: `bus${list.length}`, busType: vlnvKey(buses[0].vlnv), mode: "slave", portMaps: [] }] }); setSelected(list.length); }} />
      {list.length === 0 ? <Empty>No bus interfaces. Add one, choose its bus definition and map the signals to ports.</Empty> : (
        <div className="master-detail">
          <table className="grid selectable">
            <thead><tr><th>Name</th><th>Bus definition</th><th>Mode</th><th>Mapped</th><th /></tr></thead>
            <tbody>{list.map((b, i) => {
              const definition = findBus(project, b.busType);
              return (
                <tr key={b.id} className={i === index ? "selected" : ""} onClick={() => setSelected(i)}>
                  <td><span className={`mode-dot mode-${b.mode}`} /> <span className="mono">{b.name}</span></td>
                  <td>{definition ? `${definition.vlnv.name} ${definition.vlnv.version}` : <span className="bad-text">{b.busType}</span>}</td>
                  <td>{b.mode}</td>
                  <td>{b.portMaps.length}/{definition?.logicalPorts.length ?? "?"}</td>
                  <td><RowDelete onClick={() => update({ ...module, busInterfaces: removeAt(list, i) })} /></td>
                </tr>
              );
            })}</tbody>
          </table>
          {current && (
            <div className="detail">
              <div className="form-row">
                <label>Name<Cell mono value={current.name} onChange={(v) => set({ name: v })} /></label>
                <label>Bus definition<Pick value={current.busType} options={buses.map((b) => ({ value: vlnvKey(b.vlnv), label: `${b.vlnv.vendor}:${b.vlnv.library}:${b.vlnv.name}:${b.vlnv.version}` }))} onChange={(v) => set({ busType: v, portMaps: [] })} /></label>
                <label>Mode<Pick<InterfaceMode> value={current.mode} options={modes} onChange={(v) => set({ mode: v })} /></label>
                {current.mode === "slave" && <label>Memory map<Pick value={current.memoryMapRef} allowEmpty="none" options={(module.memoryMaps ?? []).map((m) => m.name)} onChange={(v) => set({ memoryMapRef: v || undefined })} /></label>}
                {current.mode === "master" && <label>Address space<Pick value={current.addressSpaceRef} allowEmpty="none" options={(module.addressSpaces ?? []).map((m) => m.name)} onChange={(v) => set({ addressSpaceRef: v || undefined })} /></label>}
              </div>
              <div className="detail-title">
                <strong>Port maps</strong><span className="muted">{bus?.description}</span>
                <ToolButton label="Auto map by name" text icon="check" onClick={autoMap} />
              </div>
              <table className="grid">
                <thead><tr><th>Logical signal</th><th>Qualifier</th><th>Direction here</th><th>Width</th><th>Physical port</th></tr></thead>
                <tbody>{(bus?.logicalPorts ?? []).map((l) => {
                  const map = current.portMaps.find((m) => m.logical === l.name);
                  const wanted = physicalDirection(current.mode, l.direction);
                  const port = module.ports.find((p) => p.name === map?.physical);
                  const mismatch = port && wanted && port.direction !== wanted;
                  const choose = (physical: string) => set({ portMaps: physical ? [...current.portMaps.filter((m) => m.logical !== l.name), { logical: l.name, physical }] : current.portMaps.filter((m) => m.logical !== l.name) });
                  return (
                    <tr key={l.name} className={!map && l.required ? "row-warn" : ""}>
                      <td className="mono">{l.name}{l.required && <span className="required" title="Required"> *</span>}</td>
                      <td className="muted">{l.qualifier ?? ""}</td>
                      <td>{wanted ?? "any"}</td>
                      <td>{l.width ?? "any"}</td>
                      <td className={mismatch ? "cell-bad" : ""}>
                        <Pick value={map?.physical} allowEmpty="not mapped" options={module.ports.map((p) => ({ value: p.name, label: `${p.name}${p.width ? ` [${p.width}]` : ""} (${p.direction})` }))} onChange={choose} />
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function BitFieldBar({ register, selected, onSelect }: { register: Register; selected?: string; onSelect?: (id: string) => void }) {
  const cells: Array<{ field?: Field; from: number; width: number }> = [];
  const fields = [...register.fields].sort((a, b) => b.bitOffset - a.bitOffset);
  let bit = register.size - 1;
  for (const f of fields) {
    const top = f.bitOffset + f.bitWidth - 1;
    if (top < bit) cells.push({ from: bit, width: bit - top });
    cells.push({ field: f, from: Math.min(top, bit), width: f.bitWidth });
    bit = f.bitOffset - 1;
  }
  if (bit >= 0) cells.push({ from: bit, width: bit + 1 });
  return (
    <div className="bitfield" role="img" aria-label={`Bit fields of ${register.name}`}>
      {cells.map((c, i) => (
        <button key={i} className={`bit-cell ${c.field ? `access-${(c.field.access ?? register.access ?? "read-write").replace(/[^a-z]/gi, "")}` : "reserved"}${c.field && c.field.id === selected ? " selected" : ""}`}
          style={{ flexGrow: c.width, flexBasis: 0 }} title={c.field ? `${c.field.name} [${c.from}:${c.from - c.width + 1}] ${c.field.access ?? register.access ?? "read-write"}` : "reserved"}
          onClick={() => c.field && onSelect?.(c.field.id)}>
          <span className="bit-range">{c.width > 1 ? `${c.from}:${c.from - c.width + 1}` : c.from}</span>
          <span className="bit-name">{c.field?.name ?? ""}</span>
        </button>
      ))}
    </div>
  );
}

function MemoryMaps({ module, update }: Omit<Props, "project">) {
  const maps = module.memoryMaps ?? [];
  const [mapIndex, setMapIndex] = useState(0);
  const [registerId, setRegisterId] = useState<string>();
  const map: MemoryMap | undefined = maps[Math.min(mapIndex, maps.length - 1)];
  const mi = map ? maps.indexOf(map) : -1;
  const setMap = (next: MemoryMap) => update({ ...module, memoryMaps: replaceAt(maps, mi, next) });
  const setBlock = (bi: number, next: AddressBlock) => map && setMap({ ...map, addressBlocks: replaceAt(map.addressBlocks, bi, next) });
  const addMap = () => { update({ ...module, memoryMaps: [...maps, { id: createId(), name: `map${maps.length}`, addressUnitBits: 8, addressBlocks: [{ id: createId(), name: "regs", baseAddress: "0x0", range: "0x100", width: 32, usage: "register", registers: [] }] }] }); setMapIndex(maps.length); };
  const nextOffset = (block: AddressBlock) => hex(block.registers.reduce((top, r) => Math.max(top, parseNumber(r.offset) + Math.ceil(r.size / 8) * Math.max(1, r.dim ?? 1)), 0));
  const nextBit = (r: Register) => r.fields.reduce((top, f) => Math.max(top, f.bitOffset + f.bitWidth), 0);
  let selected: { block: AddressBlock; bi: number; register: Register; ri: number } | undefined;
  map?.addressBlocks.forEach((block, bi) => block.registers.forEach((register, ri) => { if (register.id === registerId) selected = { block, bi, register, ri }; }));
  const setRegister = (next: Register) => selected && setBlock(selected.bi, { ...selected.block, registers: replaceAt(selected.block.registers, selected.ri, next) });

  return (
    <>
      <Heading title="Memory maps" hint="Address blocks, registers and bit fields. A register bank, a C header and a register page are generated from them." addLabel="Add memory map" onAdd={addMap} />
      {!map ? <Empty>No memory maps.</Empty> : (
        <>
          <div className="form-row">
            <label>Memory map<Pick value={String(mi)} options={maps.map((m, i) => ({ value: String(i), label: m.name }))} onChange={(v) => { setMapIndex(Number(v)); setRegisterId(undefined); }} /></label>
            <label>Name<Cell mono value={map.name} onChange={(v) => update({ ...module, memoryMaps: replaceAt(maps, mi, { ...map, name: v }), busInterfaces: (module.busInterfaces ?? []).map((b) => (b.memoryMapRef === map.name ? { ...b, memoryMapRef: v } : b)) })} /></label>
            <label>Address unit bits<Cell type="number" value={map.addressUnitBits ?? 8} onChange={(v) => setMap({ ...map, addressUnitBits: Number(v) || 8 })} /></label>
            <label className="grow">Description<Cell value={map.description} onChange={(v) => setMap({ ...map, description: v })} /></label>
            <ToolButton icon="plus" text label="Address block" onClick={() => setMap({ ...map, addressBlocks: [...map.addressBlocks, { id: createId(), name: `block${map.addressBlocks.length}`, baseAddress: hex(map.addressBlocks.reduce((t, b) => Math.max(t, parseNumber(b.baseAddress) + parseNumber(b.range)), 0)), range: "0x100", width: 32, usage: "register", registers: [] }] })} />
            <ToolButton icon="trash" label="Remove memory map" onClick={() => { update({ ...module, memoryMaps: removeAt(maps, mi) }); setMapIndex(0); }} />
          </div>
          {map.addressBlocks.map((block, bi) => (
            <div className="address-block" key={block.id}>
              <div className="form-row block-head">
                <strong>Address block</strong>
                <label>Name<Cell mono value={block.name} onChange={(v) => setBlock(bi, { ...block, name: v })} /></label>
                <label>Base<Cell mono width={90} value={block.baseAddress} onChange={(v) => setBlock(bi, { ...block, baseAddress: v })} /></label>
                <label>Range<Cell mono width={90} value={block.range} onChange={(v) => setBlock(bi, { ...block, range: v })} /></label>
                <label>Width<Cell type="number" width={70} value={block.width} onChange={(v) => setBlock(bi, { ...block, width: Number(v) || 32 })} /></label>
                <label>Usage<Pick value={block.usage ?? "register"} options={["register", "memory", "reserved"]} onChange={(v) => setBlock(bi, { ...block, usage: v })} /></label>
                <span className="grow" />
                <ToolButton icon="plus" text label="Register" onClick={() => { const id = createId(); setBlock(bi, { ...block, registers: [...block.registers, { id, name: `REG${block.registers.length}`, offset: nextOffset(block), size: block.width, fields: [] }] }); setRegisterId(id); }} />
                <ToolButton icon="trash" label="Remove address block" onClick={() => setMap({ ...map, addressBlocks: removeAt(map.addressBlocks, bi) })} />
              </div>
              <table className="grid selectable">
                <thead><tr><th>Offset</th><th>Register</th><th>Size</th><th>Dim</th><th>Access</th><th>Reset</th><th className="bitfield-col">Bit fields</th><th>Description</th><th /></tr></thead>
                <tbody>{block.registers.map((r, ri) => {
                  const set = (patch: Partial<Register>) => setBlock(bi, { ...block, registers: replaceAt(block.registers, ri, { ...r, ...patch }) });
                  return (
                    <tr key={r.id} className={r.id === registerId ? "selected" : ""} onClick={() => setRegisterId(r.id)}>
                      <td><Cell mono width={80} value={r.offset} onChange={(v) => set({ offset: v })} /></td>
                      <td><Cell mono value={r.name} onChange={(v) => set({ name: v })} /></td>
                      <td><Cell type="number" width={60} value={r.size} onChange={(v) => set({ size: Number(v) || 32 })} /></td>
                      <td><Cell type="number" width={56} value={r.dim ?? 1} onChange={(v) => set({ dim: Number(v) > 1 ? Number(v) : undefined })} /></td>
                      <td><Pick<Access> value={r.access} allowEmpty="by field" options={accesses} onChange={(v) => set({ access: v || undefined })} /></td>
                      <td><Cell mono width={90} value={r.reset} placeholder="by field" onChange={(v) => set({ reset: v || undefined })} /></td>
                      <td className="bitfield-col"><BitFieldBar register={r} /></td>
                      <td><Cell value={r.description} onChange={(v) => set({ description: v })} /></td>
                      <td><RowDelete onClick={() => setBlock(bi, { ...block, registers: removeAt(block.registers, ri) })} /></td>
                    </tr>
                  );
                })}</tbody>
              </table>
              {block.registers.length === 0 && <Empty>No registers in this block.</Empty>}
            </div>
          ))}
          {selected && (() => {
            const { register } = selected;
            return (
              <div className="detail">
                <div className="detail-title">
                  <strong>Fields of {register.name}</strong><span className="muted">{register.size} bits at {selected.block.name} + {register.offset}</span>
                  <ToolButton icon="plus" text label="Field" onClick={() => setRegister({ ...register, fields: [...register.fields, { id: createId(), name: `field${register.fields.length}`, bitOffset: Math.min(nextBit(register), register.size - 1), bitWidth: 1, access: "read-write", reset: "0" }] })} />
                </div>
                <BitFieldBar register={register} />
                <table className="grid">
                  <thead><tr><th>Field</th><th>Offset</th><th>Width</th><th>Access</th><th>On write</th><th>Reset</th><th>Description</th><th /></tr></thead>
                  <tbody>{register.fields.map((f, fi) => {
                    const set = (patch: Partial<Field>) => setRegister({ ...register, fields: replaceAt(register.fields, fi, { ...f, ...patch }) });
                    return (
                      <tr key={f.id}>
                        <td><Cell mono value={f.name} onChange={(v) => set({ name: v })} /></td>
                        <td><Cell type="number" width={64} value={f.bitOffset} onChange={(v) => set({ bitOffset: Math.max(0, Number(v) || 0) })} /></td>
                        <td><Cell type="number" width={64} value={f.bitWidth} onChange={(v) => set({ bitWidth: Math.max(1, Number(v) || 1) })} /></td>
                        <td><Pick<Access> value={f.access ?? "read-write"} options={accesses} onChange={(v) => set({ access: v })} /></td>
                        <td><Pick value={f.modifiedWrite} allowEmpty="store" options={["oneToClear", "oneToSet", "oneToToggle", "zeroToClear", "zeroToSet", "clear", "set"]} onChange={(v) => set({ modifiedWrite: v || undefined })} /></td>
                        <td><Cell mono width={90} value={f.reset} onChange={(v) => set({ reset: v || undefined })} /></td>
                        <td><Cell value={f.description} onChange={(v) => set({ description: v })} /></td>
                        <td><RowDelete onClick={() => setRegister({ ...register, fields: removeAt(register.fields, fi) })} /></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            );
          })()}
        </>
      )}
    </>
  );
}

function AddressSpaces({ module, update }: Omit<Props, "project">) {
  const list = module.addressSpaces ?? [];
  return (
    <>
      <Heading title="Address spaces" hint="What a master interface can address. The memory designer lays the connected slaves' maps into it." addLabel="Add address space"
        onAdd={() => update({ ...module, addressSpaces: [...list, { id: createId(), name: `space${list.length}`, range: "0x10000", width: 32, addressUnitBits: 8 }] })} />
      {list.length === 0 ? <Empty>No address spaces.</Empty> : (
        <table className="grid">
          <thead><tr><th>Name</th><th>Range</th><th>Width</th><th>Address unit bits</th><th>Used by</th><th>Description</th><th /></tr></thead>
          <tbody>{list.map((s, i) => {
            const set = (patch: Partial<typeof s>) => update({ ...module, addressSpaces: replaceAt(list, i, { ...s, ...patch }) });
            return (
              <tr key={s.id}>
                <td><Cell mono value={s.name} onChange={(v) => set({ name: v })} /></td>
                <td><Cell mono value={s.range} onChange={(v) => set({ range: v })} /></td>
                <td><Cell type="number" value={s.width} onChange={(v) => set({ width: Number(v) || 32 })} /></td>
                <td><Cell type="number" value={s.addressUnitBits ?? 8} onChange={(v) => set({ addressUnitBits: Number(v) || 8 })} /></td>
                <td className="muted">{(module.busInterfaces ?? []).filter((b) => b.addressSpaceRef === s.name).map((b) => b.name).join(", ") || "no interface"}</td>
                <td><Cell value={s.description} onChange={(v) => set({ description: v })} /></td>
                <td><RowDelete onClick={() => update({ ...module, addressSpaces: removeAt(list, i) })} /></td>
              </tr>
            );
          })}</tbody>
        </table>
      )}
    </>
  );
}

function Implementation({ module, update }: Omit<Props, "project">) {
  const list = module.textBlocks ?? [];
  return (
    <>
      <Heading title="Implementation" hint="Handwritten HDL placed inside the generated module, after the generated declarations, state machines and instances." addLabel="Add text block"
        onAdd={() => update({ ...module, textBlocks: [...list, { id: createId(), name: `block${list.length}`, language: module.language, placement: "concurrent", content: "" }] })} />
      {list.length === 0 && <Empty>No handwritten HDL. The module is generated from its diagram, state machines and tables.</Empty>}
      {list.map((b, i) => (
        <div className="text-block" key={b.id}>
          <div className="form-row">
            <label>Name<Cell mono value={b.name} onChange={(v) => update({ ...module, textBlocks: replaceAt(list, i, { ...b, name: v }) })} /></label>
            <label>Language<Pick<HDL> value={b.language} options={["systemverilog", "verilog", "vhdl"]} onChange={(v) => update({ ...module, textBlocks: replaceAt(list, i, { ...b, language: v }) })} /></label>
            <span className="grow" />
            <ToolButton icon="trash" label="Remove text block" onClick={() => update({ ...module, textBlocks: removeAt(list, i) })} />
          </div>
          <textarea className="code-area" spellCheck={false} rows={Math.min(28, Math.max(6, b.content.split("\n").length + 1))} value={b.content}
            onChange={(e) => update({ ...module, textBlocks: replaceAt(list, i, { ...b, content: e.target.value, userModified: true }) })} />
        </div>
      ))}
    </>
  );
}

function FileSets({ module, update }: Omit<Props, "project">) {
  const list = module.fileSets ?? [];
  return (
    <>
      <Heading title="File sets" hint="Extra files that belong to the component: testbenches, documentation, software drivers. The generated HDL file is listed automatically." addLabel="Add file set"
        onAdd={() => update({ ...module, fileSets: [...list, { id: createId(), name: `files${list.length}`, files: [] }] })} />
      {list.length === 0 && <Empty>No extra file sets.</Empty>}
      {list.map((fs, i) => {
        const set = (patch: Partial<typeof fs>) => update({ ...module, fileSets: replaceAt(list, i, { ...fs, ...patch }) });
        return (
          <div className="address-block" key={fs.id}>
            <div className="form-row block-head">
              <strong>File set</strong>
              <label>Name<Cell mono value={fs.name} onChange={(v) => set({ name: v })} /></label>
              <span className="grow" />
              <ToolButton icon="plus" text label="File" onClick={() => set({ files: [...fs.files, { path: "", fileType: "systemVerilogSource" }] })} />
              <ToolButton icon="trash" label="Remove file set" onClick={() => update({ ...module, fileSets: removeAt(list, i) })} />
            </div>
            <table className="grid">
              <thead><tr><th>Path</th><th>File type</th><th>Description</th><th /></tr></thead>
              <tbody>{fs.files.map((f, fi) => (
                <tr key={fi}>
                  <td><Cell mono value={f.path} onChange={(v) => set({ files: replaceAt(fs.files, fi, { ...f, path: v }) })} /></td>
                  <td><Pick value={f.fileType} options={["systemVerilogSource", "verilogSource", "vhdlSource", "cSource", "tclSource", "SDC", "unknown"]} onChange={(v) => set({ files: replaceAt(fs.files, fi, { ...f, fileType: v }) })} /></td>
                  <td><Cell value={f.description} onChange={(v) => set({ files: replaceAt(fs.files, fi, { ...f, description: v }) })} /></td>
                  <td><RowDelete onClick={() => set({ files: removeAt(fs.files, fi) })} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        );
      })}
    </>
  );
}
