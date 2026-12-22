// Reading a project of Vivado, ISE, Quartus, Diamond or Radiant, and writing one.
import { useMemo, useRef, useState } from "react";
import type { ProjectModel } from "@openhdl/model";
import { exportVendorProject, findVendorProjects, importVendorProject, partCode, readPart, toolOfFamily, vendorFileNeeded, vendorTools, type VendorFile, type VendorTool } from "@openhdl/hdl";
import { makeZip, readZip } from "../lib/zip";
import { ToolButton } from "./ui";

const LARGEST = 8 * 1024 * 1024;
const EXAMPLES: Record<VendorTool, string> = { vivado: "xc7a35tcpg236-1", ise: "xc6slx9tqg144-2", quartus: "10AX115S2F45I1SG", diamond: "LFE5U-25F-6BG256C", radiant: "LIFCL-40-9BG400C" };
const attempt = <T,>(make: () => T): { value?: T; error?: string } => { try { return { value: make() }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; } };

export function VendorImportDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (project: ProjectModel, notes: string[]) => void }) {
  const [files, setFiles] = useState<VendorFile[]>(), [chosen, setChosen] = useState<string>(), [busy, setBusy] = useState(""), [problem, setProblem] = useState("");
  const folder = useRef<HTMLInputElement>(null), single = useRef<HTMLInputElement>(null);
  const found = useMemo(() => findVendorProjects(files ?? []), [files]);
  const path = chosen ?? found[0]?.path;
  const read = useMemo(() => files && path ? attempt(() => importVendorProject(files, path)) : undefined, [files, path]);
  async function take(list: FileList | null) {
    if (!list?.length) return;
    setProblem(""); setChosen(undefined); setFiles(undefined);
    const out: VendorFile[] = [];
    try {
      for (const f of [...list]) {
        const name = f.webkitRelativePath || f.name;
        if (/\.zip$/i.test(name)) { setBusy(`Reading ${name}…`); out.push(...await readZip(f, vendorFileNeeded)); }
        else if (vendorFileNeeded(name) && f.size <= LARGEST) { if (out.length % 25 === 0) setBusy(`Reading ${out.length} files…`); out.push({ path: name, content: await f.text() }); }
      }
      setFiles(out);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
    setBusy("");
  }
  const v = read?.value;
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-box vendor" role="dialog" aria-label="Import a vendor project" onClick={(e) => e.stopPropagation()}>
        <header className="dock-title"><strong>Import a vendor project</strong><span className="dock-actions"><ToolButton label="Close" onClick={onClose} /></span></header>
        <div className="vendor-body">
          <p>Choose the folder of a Vivado, ISE, Quartus Prime, Diamond or Radiant project, together with the folders its sources are in. A .zip of it works too.</p>
          <p className="vendor-row">
            <ToolButton icon="open" text primary label="Choose folder…" onClick={() => folder.current?.click()} />
            <ToolButton text label="Choose files or a .zip…" onClick={() => single.current?.click()} />
            <span className="muted">{busy}</span>
          </p>
          <input ref={folder} type="file" hidden aria-label="Project folder" {...{ webkitdirectory: "" }} onChange={(e) => { void take(e.target.files); e.target.value = ""; }} />
          <input ref={single} type="file" hidden multiple aria-label="Project files or .zip" onChange={(e) => { void take(e.target.files); }} />
          {problem && <p className="vendor-error">{problem}</p>}
          {files && !found.length && <p className="vendor-error">No project file (.xpr, .xise, .qsf, .ldf, .rdf or a project script) is among these files.</p>}
          {found.length > 1 && <label>Project<select className="cell" value={path} onChange={(e) => setChosen(e.target.value)}>{found.map((f) => <option key={f.path} value={f.path}>{`${vendorTools[f.tool]}: ${f.path}`}</option>)}</select></label>}
          {read?.error && <p className="vendor-error">{read.error}</p>}
          {v && <>
            <table className="grid"><tbody>
              <tr><td>Project</td><td>{v.vendor.name} ({vendorTools[v.vendor.tool]})</td></tr>
              <tr><td>Device</td><td>{v.vendor.device ? `${partCode(v.vendor.device)}, ${v.vendor.device.family}` : "not named"}</td></tr>
              <tr><td>Top</td><td>{v.project.modules.find((m) => m.id === v.project.top)?.name ?? "none"}</td></tr>
              <tr><td>Sources</td><td>{v.statistics.files} files, {v.statistics.modules} modules, {v.statistics.instances} instances</td></tr>
              <tr><td>Constraints</td><td>{v.project.constraints?.pins.filter((p) => p.location).length ?? 0} pins, {v.project.constraints?.clocks.length ?? 0} clocks from {v.vendor.constraints.length} files</td></tr>
            </tbody></table>
            {v.notes.length > 0 && <ul className="vendor-notes">{v.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            <p className="vendor-row end"><ToolButton icon="check" text primary label="Open as a new project" disabled={!v.statistics.files} onClick={() => onOpen(v.project, [...v.notes, ...v.diagnostics.filter((d) => d.severity !== "info").map((d) => `${d.severity}: ${d.message}`)])} /></p>
          </>}
        </div>
      </div>
    </div>
  );
}

export function VendorExportDialog({ project, onClose, onDone }: { project: ProjectModel; onClose: () => void; onDone: (message: string) => void }) {
  const own = project.constraints?.device, home = toolOfFamily(own?.family);
  const [tool, setTool] = useState<VendorTool>(home ?? "vivado"), [parts, setParts] = useState<Partial<Record<VendorTool, string>>>({});
  const code = parts[tool] ?? (own?.part && home === tool ? partCode(own) : "");
  const made = useMemo(() => {
    const same = own?.part && code.trim().toLowerCase() === partCode(own).toLowerCase(), device = same ? undefined : readPart(code);
    if (!code.trim()) return { error: `Give the order code of the device, for example ${EXAMPLES[tool]}.` };
    if (!same && !device) return { error: `${code} is not a part name known here. An example for ${vendorTools[tool]}: ${EXAMPLES[tool]}.` };
    return attempt(() => exportVendorProject(project, tool, device));
  }, [project, tool, code]);
  const out = "value" in made ? made.value : undefined, names = Object.keys(out?.files ?? {});
  function save() {
    const a = document.createElement("a"), url = URL.createObjectURL(makeZip(out!.files)), name = `${project.name || "design"}-${tool}.zip`;
    a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    onDone(`Wrote ${name} with ${names.length} files. ${out!.open}`); onClose();
  }
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-box vendor" role="dialog" aria-label="Export for a vendor's tool" onClick={(e) => e.stopPropagation()}>
        <header className="dock-title"><strong>Export for a vendor's tool</strong><span className="dock-actions"><ToolButton label="Close" onClick={onClose} /></span></header>
        <div className="vendor-body">
          <div className="vendor-row">
            <label>Tool<select className="cell" value={tool} onChange={(e) => setTool(e.target.value as VendorTool)}>{Object.entries(vendorTools).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
            <label>Device<input className="cell mono" value={code} placeholder={EXAMPLES[tool]} spellCheck={false} onChange={(e) => setParts((p) => ({ ...p, [tool]: e.target.value }))} /></label>
            <span className="muted">{readPart(code)?.family}</span>
          </div>
          {made.error && <p className="vendor-error">{made.error}</p>}
          {out && <>
            {out.notes.length > 0 && <ul className="vendor-notes">{out.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            <p>{out.open}</p>
            <pre className="vendor-files">{names.join("\n")}</pre>
            <p className="vendor-row end"><ToolButton icon="export" text primary label="Download .zip" onClick={save} /></p>
          </>}
        </div>
      </div>
    </div>
  );
}
