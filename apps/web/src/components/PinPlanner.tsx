// Pins: the FPGA pins page of pin_configurator (web/fpga-pins.html), served by our server under /api/pin-configurator, with
// this project in it. Package view, assignments, clocks, constraint files and the pin tables of the devices are kept there;
// what comes back is project.constraints.
import { useEffect, useMemo, useRef, useState } from "react";
import { getTopModule, parseNumber, physicalPorts, type Constraints, type ProjectModel } from "@openhdl/model";
import { api } from "../lib/api";
import { Empty } from "./ui";

type Props = { project: ProjectModel; setProject: (next: (p: ProjectModel) => ProjectModel) => void; onStatus: (text: string) => void; theme: string };
type PinDocument = Constraints & { name: string; top: string; signals: Array<{ name: string; direction: string }> };
/** Our colours under the names that the page uses. */
const LOOK = { bg: "surface-editor", bg2: "surface-panel", bg3: "surface-head", field: "surface-editor", fg: "text-primary", "fg-dim": "text-secondary", border: "border-default", accent: "accent", "on-used": "text-inverse", hover: "surface-hover" };
const none = (c?: Constraints): Constraints => ({ ...c, pins: c?.pins ?? [], clocks: c?.clocks ?? [] });

export function PinPlanner({ project, setProject, onStatus, theme }: Props) {
  const [found, setFound] = useState<{ available: boolean; looked: string[] }>();
  const [ready, setReady] = useState(0);
  const [first] = useState(theme);                       // later changes are sent, the page is not loaded anew
  const frame = useRef<HTMLIFrameElement>(null);
  const known = useRef("");                              // the constraints that the page has
  const top = getTopModule(project);
  useEffect(() => { api<{ available: boolean; looked: string[] }>("/pin-configurator").then(setFound).catch(() => setFound({ available: false, looked: [] })); }, []);

  const signals = useMemo(() => physicalPorts(project).flatMap((p) => {
    const width = /^\d+$/.test(p.width ?? "") ? parseNumber(p.width) : 1;
    return width > 1 ? Array.from({ length: width }, (_, i) => ({ name: `${p.name}[${i}]`, direction: p.direction })) : [{ name: p.name, direction: p.direction }];
  }), [top, project.debug?.probe?.enabled]);
  const modules = project.modules.map(({ name, language, external }) => ({ name, language, external }));
  const design = JSON.stringify([project.name, top?.name, signals, modules]);
  const constraints = JSON.stringify(none(project.constraints));

  useEffect(() => {
    if (!ready || known.current === design + constraints) return;
    known.current = design + constraints;
    frame.current?.contentWindow?.postMessage({ type: "fpga-pins:set", document: { ...JSON.parse(constraints), name: project.name, top: top?.name ?? "", signals, modules } }, location.origin);
  }, [ready, design, constraints]);
  useEffect(() => {
    if (!ready) return;
    const style = getComputedStyle(document.documentElement), page = frame.current?.contentWindow;
    page?.postMessage({ type: "embeddyn:theme", theme }, location.origin);
    page?.postMessage({ type: "fpga-pins:look", colors: Object.fromEntries(Object.entries(LOOK).map(([name, ours]) => [name, style.getPropertyValue(`--${ours}`).trim()]).filter(([, color]) => color)) }, location.origin);
  }, [ready, theme]);
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== location.origin) return;
      if (event.data?.type === "fpga-pins:ready") { known.current = ""; setReady((n) => n + 1); }
      if (event.data?.type === "fpga-pins:status") onStatus(event.data.text);
      if (event.data?.type === "fpga-pins:changed") {
        const { device, pins, clocks, other } = event.data.document as PinDocument;
        const next: Constraints = { ...(device && (device.family || device.part || device.package) ? { device } : {}), pins, clocks, ...(other?.length ? { other } : {}) };
        known.current = design + JSON.stringify(none(next));
        setProject((p) => ({ ...p, constraints: next }));
      }
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [design, setProject, onStatus]);

  if (!found) return <Empty>Looking for the FPGA pins page…</Empty>;
  if (!found.available) {
    const pins = project.constraints?.pins ?? [];
    return (
      <div className="page pin-planner-off">
        <h2>Pins are set in pin_configurator</h2>
        <p>Its FPGA pins page shows here when its folder is found. Put <code>pin_configurator</code> beside this program, or set <code>OPENHDL_PIN_CONFIGURATOR</code> to its folder, and start the server again.</p>
        <p className="muted">Looked in: {found.looked.join(", ") || "nothing"}</p>
        {pins.length > 0 && <table className="grid"><thead><tr><th>Signal</th><th>Location</th><th>I/O standard</th><th>Pull</th></tr></thead>
          <tbody>{pins.map((p) => <tr key={p.port}><td className="mono">{p.port}</td><td className="mono">{p.location}</td><td>{p.ioStandard}</td><td>{p.pull}</td></tr>)}</tbody></table>}
      </div>
    );
  }
  return <iframe ref={frame} className="pin-planner" title="FPGA pins" src={`/api/pin-configurator/fpga-pins.html?theme=${first}`} />;
}
