// The compilation workspace: the flow and its tasks, the flow summary, resource usage, the netlist viewer, messages.
import { useEffect, useState } from "react";
import { getTopModule, type ProjectModel } from "@openhdl/model";
import { api } from "../lib/api";
import { CrossingsView } from "./CrossingsView";
import { NetlistView, type YNetlist } from "./NetlistView";
import { Empty, Icon, Tabs, ToolButton } from "./ui";
import { usePane } from "../lib/panes";

interface Stage { stage: string; command: string; ok: boolean; exitCode: number | null; output: string; durationMs: number; skipped?: string }
interface SynthResult {
  ok: boolean; stages: Stage[]; directory: string; family: string; cells?: Record<string, number>; wires?: number; cellCount?: number;
  utilization?: Record<string, { used: number; available: number }>; fmax?: Record<string, { achieved: number; constraint?: number }>; netlist?: YNetlist; bitstream?: string;
}
interface Tool { name: string; available: boolean; path?: string; version?: string }
const framed = typeof window !== "undefined" && window.parent !== window;
type Props = { project: ProjectModel; onStatus: (text: string) => void; onLog: (text: string) => void; onProblems: (text: string[]) => void };
const tasks = ["elaborate", "synthesize", "place and route", "assemble"] as const;
const taskNames: Record<string, string> = { elaborate: "Analysis and elaboration", synthesize: "Synthesis", "place and route": "Place and route", assemble: "Assembler" };
/** Hands the programming file to the FPGA loader of the program around this page (the embeddyn Lab). It is chosen there,
 *  not programmed. openFPGALoader names a Xilinx part with its package (xc7a35tcsg324); others it finds by itself. */
function toLoader(project: ProjectModel, file: string) {
  const device = project.constraints?.device, board = project.debug?.hardware?.board;
  const part = /^x[ca]\d/i.test(device?.part ?? "") && device?.package ? `${device.part}${device.package}`.toLowerCase() : undefined;
  window.parent.postMessage({ type: "embeddyn:link", link: { ws: "loader", file, ...(board ? { board } : part ? { part } : {}) } }, "*");
}
type View = "Flow summary" | "Resource usage" | "Clock crossings" | "Netlist viewer" | "Messages" | "Toolchain";

export function BuildView({ project, onStatus, onLog, onProblems }: Props) {
  const top = getTopModule(project);
  const [result, setResult] = useState<SynthResult>();
  const [running, setRunning] = useState(false);
  const [pnr, setPnr] = useState(true);
  const [view, setView] = useState<View>("Flow summary");
  const [tools, setTools] = useState<{ provider: string; root?: string; tools: Tool[] }>();
  const device = project.constraints?.device;
  useEffect(() => { api<{ provider: string; root?: string; tools: Tool[] }>("/toolchains/oss-cad-suite").then(setTools).catch(() => undefined); }, []);

  const run = async () => {
    setRunning(true); onStatus("Compiling…");
    try {
      const r = await api<SynthResult>("/synth/run", { method: "POST", body: JSON.stringify({ project, placeAndRoute: pnr }) });
      setResult(r);
      onLog(r.stages.map((s) => `# ${s.stage}: ${s.command}\n${s.skipped ?? s.output}`).join("\n"));
      onProblems(r.stages.flatMap((s) => s.output.split("\n").filter((l) => /\b(error|warning)\b/i.test(l) && !/^\d+ warnings?, \d+ errors?/.test(l.trim())).map((l) => `${s.stage}: ${l.trim()}`)).slice(0, 200));
      onStatus(r.ok ? "Compilation was successful" : `Compilation failed in ${taskNames[r.stages[r.stages.length - 1]?.stage] ?? "the flow"}`);
      if (!r.ok) setView("Messages");
    } catch (error) { onStatus(String(error)); }
    setRunning(false);
  };
  const side = usePane("build-tasks", { edge: "left", title: "the tasks", size: 270, min: 200, keep: 280 });
  const stage = (name: string) => result?.stages.find((s) => s.stage === name);
  const state = (name: string) => { const s = stage(name); return !s ? (running ? "pending" : "idle") : s.skipped ? "skipped" : s.ok ? "ok" : "bad"; };
  const cells = Object.entries(result?.cells ?? {}).filter(([k]) => k !== "$scopeinfo").sort((a, b) => b[1] - a[1]);
  const largest = Math.max(1, ...cells.map(([, n]) => n));
  const summary: Array<[string, string, string?]> = [
    ["Flow status", result ? (result.ok ? "Successful" : "Failed") : "Not run", result ? (result.ok ? "ok" : "bad") : undefined],
    ["Project", project.name], ["Top-level entity", top?.name ?? ""], ["Family", device?.family || "generic"], ["Device", [device?.part, device?.package].filter(Boolean).join(" ") || "none chosen"],
    ["Total cells after synthesis", result?.cellCount !== undefined ? String(result.cellCount - (result.cells?.$scopeinfo ?? 0)) : ""],
    ...Object.entries(result?.utilization ?? {}).map(([k, v]): [string, string] => [k, `${v.used} / ${v.available} (${((v.used / v.available) * 100).toFixed(v.used / v.available < 0.1 ? 1 : 0)} %)`]),
    ...Object.entries(result?.fmax ?? {}).map(([k, v]): [string, string, string?] => [`Fmax ${k}`, `${v.achieved.toFixed(2)} MHz${v.constraint ? `, required ${v.constraint.toFixed(2)} MHz` : ""}`, v.constraint ? (v.achieved >= v.constraint ? "ok" : "bad") : undefined]),
    ["Programming file", result?.bitstream ?? ""], ["Work directory", result?.directory ?? ""],
  ];

  return (
    <div className="build" style={{ gridTemplateColumns: `${side.px}px auto minmax(0,1fr)` }}>
      {side.open && <aside className="build-tasks">
        <div className="dock-title"><strong>Tasks</strong><span className="dock-meta">Compilation</span></div>
        <div className="build-run">
          <ToolButton icon="play" text primary label={running ? "Compiling…" : "Start compilation"} disabled={running} onClick={run} />
          <label className="check"><input type="checkbox" checked={pnr} onChange={(e) => setPnr(e.target.checked)} /> Place and route when the device allows it</label>
        </div>
        <ol className="task-list">
          {tasks.map((t) => { const s = stage(t); return (
            <li key={t} className={`task task-${state(t)}`} onClick={() => setView("Messages")}>
              <span className="task-mark">{state(t) === "ok" ? <Icon name="check" size={14} /> : state(t) === "bad" ? "✕" : state(t) === "skipped" ? "–" : ""}</span>
              <span className="task-name">{taskNames[t]}</span>
              <small>{s ? (s.skipped ? "skipped" : `${(s.durationMs / 1000).toFixed(1)} s`) : ""}</small>
            </li>
          ); })}
        </ol>
        <p className="muted hint">Yosys elaborates and synthesises for the device family; nextpnr places and routes iCE40 and ECP5 parts, and Artix-7 and Spartan-7 parts when the server has the openXC7 package; other families stop after synthesis and use the exported constraints in the vendor tool.</p>
      </aside>}
      {side.bar}
      <div className="build-main">
        <Tabs items={["Flow summary", "Resource usage", "Clock crossings", "Netlist viewer", "Messages", "Toolchain"] as const} value={view} onChange={setView} />
        <div className="build-body">
          {view === "Flow summary" && (
            <>{framed && result?.ok && result.bitstream && <p><button className="tool-button text" title="Choose this programming file in the FPGA loader; nothing is programmed yet" onClick={() => toLoader(project, result.bitstream!)}><span>Open in the FPGA loader</span></button></p>}
            <table className="grid summary"><tbody>{summary.filter(([, v]) => v !== "").map(([k, v, cls]) => <tr key={k}><th>{k}</th><td className={cls ? `${cls}-text` : ""}>{v}</td></tr>)}</tbody></table></>
          )}
          {view === "Resource usage" && (cells.length ? (
            <table className="grid"><thead><tr><th>Cell type</th><th>Count</th><th className="bar-col">Share</th></tr></thead>
              <tbody>{cells.map(([name, count]) => <tr key={name}><td className="mono">{name}</td><td>{count}</td><td className="bar-col"><div className="bar"><i style={{ width: `${(count / largest) * 100}%` }} /></div></td></tr>)}</tbody></table>
          ) : <Empty>No synthesis results yet.</Empty>)}
          {view === "Clock crossings" && <CrossingsView project={project} onStatus={onStatus} />}
          {view === "Netlist viewer" && <NetlistView netlist={result?.netlist} top={top?.name} />}
          {view === "Messages" && <pre className="transcript">{result ? result.stages.map((s) => `# ${taskNames[s.stage] ?? s.stage}${s.skipped ? `: ${s.skipped}` : ` (${s.ok ? "ok" : `exit ${s.exitCode ?? "killed"}`})\n# ${s.command}\n${s.output}`}`).join("\n\n") : "# Nothing has been compiled yet."}</pre>}
          {view === "Toolchain" && (tools ? (
            <>
              <p className="muted">{tools.provider === "oss-cad-suite" ? `OSS CAD Suite at ${tools.root}` : "Tools from the system PATH"}. Only tools on the server's allow list are run.</p>
              <table className="grid"><thead><tr><th>Tool</th><th>State</th><th>Version</th></tr></thead>
                <tbody>{tools.tools.map((t) => <tr key={t.name}><td className="mono">{t.name}</td><td className={t.available ? "ok-text" : "muted"}>{t.available ? "found" : "missing"}</td><td className="muted">{t.version?.startsWith("/") ? "" : t.version}</td></tr>)}</tbody></table>
            </>
          ) : <Empty>The local service did not answer.</Empty>)}
        </div>
      </div>
    </div>
  );
}
