// The pin planner: device and package, a top view of the package, and the assignment table.
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { getTopModule, parseNumber, type ClockConstraint, type Constraints, type PinAssignment, type ProjectModel, physicalPorts } from "@openhdl/model";
import { constraintFormats, generateConstraints, parsePinFile, type ConstraintFormat } from "@openhdl/hdl";
import { api } from "../lib/api";
import { download, pickFiles } from "../lib/files";
import { Cell, Empty, Pick, RowDelete, ToolButton } from "./ui";
import { usePane } from "../lib/panes";

interface DevicePin { name: string; bank?: string; function?: string; kind: "io" | "clock" | "config" }
interface DeviceFamily { family: string; source: string; parts: Array<{ part: string; packages: string[] }> }
type Props = { project: ProjectModel; setProject: (next: (p: ProjectModel) => ProjectModel) => void; onStatus: (text: string) => void };

const ROWS = "ABCDEFGHJKLMNPRTUVWY".split("");
const rowName = (i: number) => (i < ROWS.length ? ROWS[i] : `A${ROWS[i - ROWS.length]}`);
/** Pins of a package known only by its shape, e.g. "BGA 16x16" or "QFP 144". */
function genericPins(shape: string): DevicePin[] {
  const bga = shape.match(/(\d+)\s*x\s*(\d+)/i);
  if (bga) return Array.from({ length: Number(bga[1]) }, (_, r) => Array.from({ length: Number(bga[2]) }, (_, c) => ({ name: `${rowName(r)}${c + 1}`, kind: "io" as const }))).flat();
  const count = Number(shape.match(/(\d+)/)?.[1] ?? 0);
  return Array.from({ length: count }, (_, i) => ({ name: String(i + 1), kind: "io" as const }));
}

function PackageView({ pins, assigned, selected, onPick }: { pins: DevicePin[]; assigned: Map<string, string>; selected?: string; onPick: (pin: DevicePin) => void }) {
  const number = (name: string) => Number(name.replace(/^P/i, ""));           // leaded packages: 12 or P12
  const leaded = pins.every((p) => /^P?\d+$/i.test(p.name));
  const grid = !leaded && pins.every((p) => /^[A-Z]{1,2}\d+$/.test(p.name));
  const cell = (pin: DevicePin, x: number, y: number, size: number, round: boolean) => {
    const signal = assigned.get(pin.name.toUpperCase());
    const cls = `pin ${signal ? "used" : ""} kind-${pin.kind}${selected === pin.name ? " selected" : ""}`;
    const title = `${pin.name}${pin.function ? `  ${pin.function}` : ""}${pin.bank ? `  bank ${pin.bank}` : ""}${signal ? `  ->  ${signal}` : ""}`;
    return (
      <g key={pin.name} className={cls} onClick={() => onPick(pin)}>
        <title>{title}</title>
        {round ? <circle cx={x} cy={y} r={size / 2} /> : <rect x={x - size / 2} y={y - size / 2} width={size} height={size} rx={1.5} />}
        {size >= 15 && <text x={x} y={y + 3} textAnchor="middle">{signal ? signal.replace(/\[(\d+)\]$/, "$1").slice(0, 4) : ""}</text>}
      </g>
    );
  };
  if (grid) {
    const rows = [...new Set(pins.map((p) => p.name.replace(/\d+$/, "")))].sort((a, b) => a.length - b.length || a.localeCompare(b));
    const columns = Math.max(...pins.map((p) => Number(p.name.replace(/^[A-Z]+/, ""))));
    const step = Math.max(14, Math.min(30, 560 / Math.max(rows.length, columns)));
    const width = (columns + 1.5) * step, height = (rows.length + 1.5) * step;
    return (
      <svg className="package" viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: width }} role="img" aria-label="Package top view">
        <rect className="body" x={step * 0.9} y={step * 0.9} width={columns * step + step * 0.2} height={rows.length * step + step * 0.2} rx={4} />
        {Array.from({ length: columns }, (_, c) => <text key={c} className="axis" x={(c + 1.5) * step} y={step * 0.6} textAnchor="middle">{c + 1}</text>)}
        {rows.map((r, i) => <text key={r} className="axis" x={step * 0.45} y={(i + 1.5) * step + 3} textAnchor="middle">{r}</text>)}
        {pins.map((p) => cell(p, (Number(p.name.replace(/^[A-Z]+/, "")) + 0.5) * step, (rows.indexOf(p.name.replace(/\d+$/, "")) + 1.5) * step, step * 0.72, true))}
      </svg>
    );
  }
  const numeric = pins.filter((p) => /^P?\d+$/i.test(p.name)).sort((a, b) => number(a.name) - number(b.name));
  const total = Math.ceil(Math.max(4, ...numeric.map((p) => number(p.name))) / 4) * 4;
  const perSide = Math.ceil(total / 4), step = Math.max(9, Math.min(18, 520 / perSide)), side = perSide * step, margin = 40;
  const at = (n: number) => {
    const k = n - 1, s = Math.floor(k / perSide), i = k % perSide + 0.5;
    if (s === 0) return [margin - 12, margin + i * step];                       // left, downward
    if (s === 1) return [margin + i * step, margin + side + 12];                // bottom, rightward
    if (s === 2) return [margin + side + 12, margin + side - i * step];         // right, upward
    return [margin + side - i * step, margin - 12];                             // top, leftward
  };
  return (
    <svg className="package" viewBox={`0 0 ${side + margin * 2} ${side + margin * 2}`} style={{ maxWidth: side + margin * 2 }} role="img" aria-label="Package top view">
      <rect className="body" x={margin} y={margin} width={side} height={side} rx={4} />
      <circle className="mark" cx={margin + 12} cy={margin + 12} r={4} />
      {numeric.map((p) => { const [x, y] = at(number(p.name)); return cell(p, x, y, step * 0.8, false); })}
      {[1, perSide + 1, 2 * perSide + 1, 3 * perSide + 1].filter((n) => n <= total).map((n) => { const [x, y] = at(n); return <text key={n} className="axis" x={x + (n === 1 ? -14 : n > 2 * perSide && n <= 3 * perSide ? 14 : 0)} y={y + (n > perSide && n <= 2 * perSide ? 16 : n > 3 * perSide ? -10 : 3)} textAnchor="middle">{n}</text>; })}
    </svg>
  );
}

export function PinPlanner({ project, setProject, onStatus }: Props) {
  const top = getTopModule(project);
  const constraints: Constraints = project.constraints ?? { pins: [], clocks: [] };
  const device = constraints.device ?? { family: "", part: "", package: "" };
  const [families, setFamilies] = useState<DeviceFamily[]>([]);
  const [devicePins, setDevicePins] = useState<DevicePin[]>([]);
  const [note, setNote] = useState("");
  const [row, setRow] = useState<string>();
  const [format, setFormat] = useState<ConstraintFormat>("qsf");
  const known = families.find((f) => f.family.toLowerCase() === device.family.toLowerCase());
  const part = known?.parts.find((p) => p.part.toLowerCase() === device.part.toLowerCase());
  const set = (patch: Partial<Constraints>) => setProject((p) => ({ ...p, constraints: { ...{ pins: [], clocks: [] }, ...p.constraints, ...patch } }));

  useEffect(() => { api<{ families: DeviceFamily[] }>("/devices").then((r) => setFamilies(r.families)).catch(() => setFamilies([])); }, []);
  useEffect(() => {
    let live = true;
    if (known && part && device.package) {
      api<{ pins: DevicePin[] }>(`/devices/pins?family=${encodeURIComponent(known.family)}&part=${encodeURIComponent(part.part)}&package=${encodeURIComponent(device.package)}`)
        .then((r) => { if (live) { setDevicePins(r.pins); setNote(`${r.pins.length} user pins from the ${known.source}`); } })
        .catch(() => { if (live) { setDevicePins([]); setNote("This package is not in the device database"); } });
    } else { const pins = genericPins(device.package); setDevicePins(pins); setNote(pins.length ? `${pins.length} pins drawn from the package shape; pin functions are not known` : "Enter a package shape such as BGA 16x16 or QFP 144, or choose a device from the list"); }
    return () => { live = false; };
  }, [known?.family, part?.part, device.package]);

  const signals = useMemo(() => physicalPorts(project).flatMap((p) => {
    const width = /^\d+$/.test(p.width ?? "") ? parseNumber(p.width) : 1;
    return width > 1 ? Array.from({ length: width }, (_, i) => ({ name: `${p.name}[${i}]`, direction: p.direction })) : [{ name: p.name, direction: p.direction }];
  }), [top, project.debug?.probe?.enabled]);
  const byPort = new Map(constraints.pins.map((p) => [p.port, p]));
  const assigned = new Map(constraints.pins.filter((p) => p.location).map((p) => [p.location!.toUpperCase(), p.port]));
  const assign = (port: string, patch: Partial<PinAssignment>) => {
    const current = byPort.get(port) ?? { port };
    const next = { ...current, ...patch };
    const others = constraints.pins.filter((p) => p.port !== port);
    const empty = !next.location && !next.ioStandard && !next.pull && !next.drive && !next.slew;
    set({ pins: empty ? others : [...others, next] });
  };
  const pick = (pin: DevicePin) => {
    const owner = assigned.get(pin.name.toUpperCase());
    if (row && !owner) { assign(row, { location: pin.name }); const i = signals.findIndex((s) => s.name === row); setRow(signals.slice(i + 1).find((s) => !byPort.get(s.name)?.location)?.name); }
    else if (owner) setRow(owner);
    else onStatus(`Pin ${pin.name}${pin.function ? ` (${pin.function})` : ""} is free; select a signal row first`);
  };
  const free = devicePins.filter((p) => !assigned.has(p.name.toUpperCase()));
  const setClock = (i: number, patch: Partial<ClockConstraint>) => set({ clocks: constraints.clocks.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const importFile = async () => {
    const [file] = await pickFiles(".qsf,.xdc,.pcf,.lpf,.ucf,.sdc,.cst,.pdc", false);
    if (!file) return;
    const read = parsePinFile(file.content);
    set({ pins: [...constraints.pins.filter((p) => !read.pins.some((r) => r.port === p.port)), ...read.pins], clocks: read.clocks.length ? read.clocks : constraints.clocks, device: read.device ? { ...device, ...read.device, package: device.package } : constraints.device });
    onStatus(`Read ${read.pins.length} pin assignments and ${read.clocks.length} clocks from ${file.path}`);
  };
  const exportFile = () => download(`${project.name}.${format}`, generateConstraints({ ...project, constraints }, format));
  const unplaced = signals.filter((s) => !byPort.get(s.name)?.location).length;

  const pack = usePane("pin-package", { edge: "left", title: "the package view", size: 0.42, min: 260, keep: 420 });
  return (
    <div className="pin-planner">
      <div className="form-row device-row">
        <label>Family<input className="cell" list="pp-families" value={device.family} placeholder="e.g. iCE40, ECP5, Cyclone IV E" onChange={(e) => set({ device: { ...device, family: e.target.value } })} /></label>
        <datalist id="pp-families">{families.map((f) => <option key={f.family} value={f.family} />)}{["Cyclone IV E", "Cyclone V", "MAX 10", "Arria 10", "Artix-7", "Spartan-6", "Spartan-7", "Gowin"].map((f) => <option key={f} value={f} />)}</datalist>
        <label>Device<input className="cell mono" list="pp-parts" value={device.part} placeholder="part" onChange={(e) => set({ device: { ...device, part: e.target.value } })} /></label>
        <datalist id="pp-parts">{known?.parts.map((p) => <option key={p.part} value={p.part} />)}</datalist>
        <label>Package<input className="cell mono" list="pp-packages" value={device.package} placeholder={known ? "package" : "BGA 16x16 or QFP 144"} onChange={(e) => set({ device: { ...device, package: e.target.value } })} /></label>
        <datalist id="pp-packages">{part?.packages.map((p) => <option key={p} value={p} />)}{!known && ["BGA 16x16", "BGA 22x22", "QFP 100", "QFP 144"].map((p) => <option key={p} value={p} />)}</datalist>
        <span className="muted grow">{note}</span>
        <ToolButton icon="import" text label="Import pin file" onClick={importFile} />
        <Pick<ConstraintFormat> value={format} options={(Object.keys(constraintFormats) as ConstraintFormat[]).map((f) => ({ value: f, label: constraintFormats[f] }))} onChange={setFormat} />
        <ToolButton icon="export" text label="Export" onClick={exportFile} />
      </div>
      <div className="pin-split" style={{ "--pane": `${pack.px}px` } as CSSProperties}>
        {pack.open && <div className="package-pane">
          <div className="detail-title"><strong>Top view</strong><span className="muted">{assigned.size} of {devicePins.length} pins used</span>
            <span className="legend"><i className="pin-free" /> free <i className="pin-used" /> assigned <i className="pin-clock" /> clock capable</span>
          </div>
          {devicePins.length ? <PackageView pins={devicePins} assigned={assigned} selected={row ? byPort.get(row)?.location : undefined} onPick={pick} /> : <Empty>{note}</Empty>}
          <p className="muted hint">{row ? `Click a free pin to place ${row}.` : "Select a signal in the table, then click a pin."}</p>
        </div>}
        {pack.bar}
        <div className="assign-pane">
          <div className="detail-title"><strong>Assignments of {top?.name}</strong><span className={unplaced ? "warn-text" : "muted"}>{unplaced ? `${unplaced} signals without a location` : "all signals placed"}</span></div>
          <table className="grid selectable">
            <thead><tr><th>Signal</th><th>Direction</th><th>Location</th><th>Function</th><th>I/O standard</th><th>Pull</th><th>Drive mA</th><th>Slew</th><th /></tr></thead>
            <tbody>{signals.map((s) => {
              const a = byPort.get(s.name);
              const pin = devicePins.find((p) => p.name.toUpperCase() === a?.location?.toUpperCase());
              const clash = a?.location && constraints.pins.filter((p) => p.location?.toUpperCase() === a.location!.toUpperCase()).length > 1;
              const unknown = a?.location && devicePins.length > 0 && !pin;
              return (
                <tr key={s.name} className={`${row === s.name ? "selected" : ""}${clash || unknown ? " row-warn" : ""}`} onClick={() => setRow(s.name)}>
                  <td className="mono">{s.name}</td><td>{s.direction}</td>
                  <td className={clash || unknown ? "cell-bad" : ""}><input className="cell mono" style={{ width: 80 }} list="pp-free" value={a?.location ?? ""} onChange={(e) => assign(s.name, { location: e.target.value.trim() || undefined })} title={clash ? "Assigned twice" : unknown ? "Not a pin of this package" : ""} /></td>
                  <td className="muted">{pin?.function ?? ""}{pin?.bank ? `  bank ${pin.bank}` : ""}</td>
                  <td><Cell width={110} value={a?.ioStandard} placeholder="default" list="pp-standards" onChange={(v) => assign(s.name, { ioStandard: v || undefined })} /></td>
                  <td><Pick value={a?.pull} allowEmpty="" options={["none", "up", "down", "keeper"]} onChange={(v) => assign(s.name, { pull: v || undefined })} /></td>
                  <td><Cell width={60} value={a?.drive} onChange={(v) => assign(s.name, { drive: v || undefined })} /></td>
                  <td><Pick value={a?.slew} allowEmpty="" options={["slow", "fast"]} onChange={(v) => assign(s.name, { slew: v || undefined })} /></td>
                  <td>{a && <RowDelete onClick={() => set({ pins: constraints.pins.filter((p) => p.port !== s.name) })} />}</td>
                </tr>
              );
            })}</tbody>
          </table>
          <datalist id="pp-free">{free.slice(0, 400).map((p) => <option key={p.name} value={p.name}>{p.function}</option>)}</datalist>
          <datalist id="pp-standards">{["3.3-V LVTTL", "3.3-V LVCMOS", "2.5 V", "1.8 V", "LVCMOS33", "LVCMOS25", "LVCMOS18", "LVDS", "SB_LVCMOS"].map((x) => <option key={x} value={x} />)}</datalist>
          <div className="detail-title"><strong>Clocks</strong>
            <ToolButton icon="plus" text label="Clock" onClick={() => set({ clocks: [...constraints.clocks, { name: `clk${constraints.clocks.length}`, port: top?.ports.find((p) => /clk|clock/i.test(p.name))?.name ?? "", periodNs: 20 }] })} />
          </div>
          {constraints.clocks.length === 0 ? <Empty>No clock constraints.</Empty> : (
            <table className="grid">
              <thead><tr><th>Name</th><th>Port</th><th>Period ns</th><th>Frequency MHz</th><th>Duty %</th><th /></tr></thead>
              <tbody>{constraints.clocks.map((c, i) => (
                <tr key={i}>
                  <td><Cell mono value={c.name} onChange={(v) => setClock(i, { name: v })} /></td>
                  <td><Pick value={c.port} allowEmpty="" options={(top?.ports ?? []).filter((p) => p.direction !== "output").map((p) => p.name)} onChange={(v) => setClock(i, { port: v })} /></td>
                  <td><Cell type="number" value={c.periodNs} onChange={(v) => setClock(i, { periodNs: Number(v) || 0 })} /></td>
                  <td><Cell type="number" value={c.periodNs > 0 ? Number((1000 / c.periodNs).toFixed(4)) : ""} onChange={(v) => Number(v) > 0 && setClock(i, { periodNs: Number((1000 / Number(v)).toFixed(4)) })} /></td>
                  <td><Cell type="number" value={c.dutyPercent ?? 50} onChange={(v) => setClock(i, { dutyPercent: Number(v) || 50 })} /></td>
                  <td><RowDelete onClick={() => set({ clocks: constraints.clocks.filter((_, k) => k !== i) })} /></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
