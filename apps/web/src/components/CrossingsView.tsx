// Clock crossings: every register that takes a value from another clock, the unprotected ones first.
import { useState } from "react";
import type { ProjectModel } from "@openhdl/model";
import { api } from "../lib/api";
import { Empty, ToolButton } from "./ui";

interface Crossing { launch: string; capture: string; from: string[]; to: string; bits: number; status: string; level: "ok" | "check" | "problem"; text: string; file?: string; line?: number }
interface Report {
  ok: boolean; error?: string; notes?: string[]; crossings?: Crossing[];
  clocks?: Array<{ name: string; source: string; madeFrom: string[]; registers: number }>;
  inputs?: Array<{ input: string; capture: string; registers: number; synchronised: boolean; reset: boolean }>;
}
const levels = { problem: ["unprotected", "bad-text"], check: ["to check", "warn-text"], ok: ["protected", "ok-text"] } as const;
const sources: Record<string, string> = { input: "input pin", register: "made by a register", logic: "made by logic", cell: "from a cell (PLL, buffer)", unknown: "not driven here" };
const many = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
// the report stays while the user looks at another view, and is marked once the design has changed
let kept: { project: ProjectModel; report: Report } | undefined;

export function CrossingsView({ project, onStatus }: { project: ProjectModel; onStatus: (text: string) => void }) {
  const [, redraw] = useState(0);
  const [running, setRunning] = useState(false);
  const check = async () => {
    setRunning(true); onStatus("Reading the clock crossings…");
    try {
      const report = await api<Report>("/crossings", { method: "POST", body: JSON.stringify({ project }) });
      kept = { project, report };
      const bad = report.crossings?.filter((c) => c.level === "problem").length ?? 0;
      onStatus(report.ok ? `${many(report.crossings?.length ?? 0, "clock crossing")}, ${bad} unprotected` : "The clock crossings could not be read");
    } catch (error) { onStatus(String(error)); }
    setRunning(false); redraw((n) => n + 1);
  };
  const report = kept && kept.project.name === project.name ? kept.report : undefined;
  return (
    <>
      <p><ToolButton icon="play" text primary label={running ? "Reading…" : "Check clock crossings"} disabled={running} onClick={check} />
        {report && kept?.project !== project && <span className="warn-text"> The design has changed since this report.</span>}</p>
      <p className="muted">Reads the structure of the design; it does not need a compilation. Structural check only: it cannot see protocols, so it is not a sign-off.</p>
      {report?.error && <p className="bad-text">{report.error}</p>}
      {report?.ok && <>
        <table className="grid"><thead><tr><th>Clock</th><th>Comes from</th><th>Registers</th></tr></thead>
          <tbody>{report.clocks!.map((c) => <tr key={c.name}><td className="mono">{c.name}</td><td>{sources[c.source] ?? c.source}{c.madeFrom.length ? `, from ${c.madeFrom.join(", ")}` : ""}</td><td>{c.registers}</td></tr>)}</tbody></table>
        {report.notes!.map((n) => <p key={n} className="warn-text">{n}</p>)}
        {report.crossings!.length ? (
          <table className="grid"><thead><tr><th>State</th><th>From</th><th>To</th><th>Bits</th><th>Why</th><th>Source</th></tr></thead>
            <tbody>{report.crossings!.map((c) => (
              <tr key={`${c.launch}|${c.capture}|${c.to}|${c.status}`}><td className={levels[c.level][1]}>{levels[c.level][0]}</td>
                <td><span className="mono">{c.from.slice(0, 4).join(", ")}{c.from.length > 4 ? " …" : ""}</span> <span className="muted">({c.launch})</span></td>
                <td><span className="mono">{c.to}</span> <span className="muted">({c.capture})</span></td><td>{c.bits}</td><td>{c.text}</td>
                <td className="mono muted">{c.file ? `${c.file}:${c.line}` : ""}</td></tr>
            ))}</tbody></table>
        ) : <Empty>{report.clocks!.length > 1 ? "No register takes a value from another clock." : report.clocks!.length ? "The design has one clock: nothing crosses." : "The design has no registers."}</Empty>}
        {report.inputs!.length > 0 && <>
          <p className="muted">Input pins and the clock that reads them. A pin that is not timed to that clock (a button, a serial line) needs two registers first.</p>
          <table className="grid"><thead><tr><th>Input</th><th>Read by</th><th>Registers</th><th>State</th></tr></thead>
            <tbody>{report.inputs!.map((i) => <tr key={`${i.input}|${i.capture}|${i.reset}`}><td className="mono">{i.input}</td><td className="mono">{i.capture}</td><td>{i.registers}{i.reset ? " (reset)" : ""}</td>
              <td className={i.synchronised ? "ok-text" : "muted"}>{i.synchronised ? "through two registers" : i.reset ? "release not synchronised" : "read directly"}</td></tr>)}</tbody></table>
        </>}
      </>}
    </>
  );
}
