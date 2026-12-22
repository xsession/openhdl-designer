// The simulation workspace: structure and objects on the left, the wave window, transcript and stimulus below.
import { useMemo, useState } from "react";
import { generateTestbench, simulationDefaults } from "@openhdl/hdl";
import { getTopModule, type ProjectModel, type SimulationSetup } from "@openhdl/model";
import { formatValue, parseVcd, valueAt, type WaveData, type WaveScope } from "@openhdl/wave";
import { api } from "../lib/api";
import { highlight } from "../lib/files";
import { Cell, Empty, Icon, Pick, RowDelete, Tabs, ToolButton } from "./ui";
import { usePane } from "../lib/panes";
import { WaveView, type WaveRow } from "./WaveView";

interface Stage { stage: string; command: string; ok: boolean; exitCode: number | null; output: string; durationMs: number }
interface SimResult { ok: boolean; stages: Stage[]; vcd?: string; vcdTruncated?: boolean; directory: string }
type Props = { project: ProjectModel; setProject: (next: (p: ProjectModel) => ProjectModel) => void; onStatus: (text: string) => void; onLog: (text: string) => void };

function ScopeTree({ scope, depth, selected, onSelect }: { scope: WaveScope; depth: number; selected: string; onSelect: (path: string) => void }) {
  return (
    <>
      {scope.name && (
        <li className={scope.path === selected ? "selected" : ""} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => onSelect(scope.path)}>
          <Icon name={scope.scopes.length ? "design" : "component"} size={14} /><span className="tree-label">{scope.name}</span><small>{scope.signals.length}</small>
        </li>
      )}
      {scope.scopes.map((s) => <ScopeTree key={s.path} scope={s} depth={scope.name ? depth + 1 : depth} selected={selected} onSelect={onSelect} />)}
    </>
  );
}
const findScope = (scope: WaveScope, path: string): WaveScope | undefined => (scope.path === path ? scope : scope.scopes.map((s) => findScope(s, path)).find(Boolean));

export function SimulationView({ project, setProject, onStatus, onLog }: Props) {
  const top = getTopModule(project);
  const setup = useMemo(() => simulationDefaults(project), [project]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimResult>();
  const [wave, setWave] = useState<WaveData>();
  const [scopePath, setScopePath] = useState("");
  const [lower, setLower] = useState<"Transcript" | "Stimulus" | "Testbench">("Transcript");
  const rows: WaveRow[] = (project.simulation?.waveSignals ?? []).map((entry) => { const [path, radix] = entry.split("|"); return { path, radix: radix as WaveRow["radix"] }; });
  const set = (patch: Partial<SimulationSetup>) => setProject((p) => ({ ...p, simulation: { ...p.simulation, ...patch } }));
  const setRows = (next: WaveRow[]) => set({ waveSignals: next.map((r) => (r.radix ? `${r.path}|${r.radix}` : r.path)) });
  const inputs = (top?.ports ?? []).filter((p) => p.direction === "input");
  const testbench = useMemo(() => { try { return generateTestbench(project); } catch (e) { return String(e); } }, [project]);

  const run = async () => {
    setRunning(true); onStatus("Simulating…");
    try {
      const r = await api<SimResult>("/sim/run", { method: "POST", body: JSON.stringify({ project }) });
      setResult(r);
      onLog(r.stages.map((s) => `# ${s.stage}: ${s.command}\n${s.output}`).join("\n"));
      if (r.ok && r.vcd) {
        const data = parseVcd(r.vcd);
        setWave(data);
        const root = data.root.scopes[0];
        setScopePath(root?.path ?? "");
        if (!rows.length || !rows.some((row) => data.signals.some((s) => s.path === row.path))) setRows((root?.signals ?? []).map((s) => ({ path: s.path })));
        onStatus(`Simulation finished: ${data.signals.length} signals${r.vcdTruncated ? " (dump truncated)" : ""}`);
      } else { setLower("Transcript"); onStatus(`Simulation failed at ${r.stages[r.stages.length - 1]?.stage ?? "start"}`); }
    } catch (error) { onStatus(String(error)); onLog(String(error)); }
    setRunning(false);
  };
  const side = usePane("sim-objects", { edge: "left", title: "the simulation objects", size: 250, min: 170, keep: 260 });
  const lowerPane = usePane("sim-lower", { edge: "bottom", title: "transcript, stimulus and testbench", size: 170, min: 80, keep: 230 });
  const scope = wave && findScope(wave.root, scopePath);
  const add = (path: string) => !rows.some((r) => r.path === path) && setRows([...rows, { path }]);
  const stimulus = setup.stimulus ?? [];

  return (
    <div className="sim" style={{ gridTemplateRows: `auto minmax(0,1fr) auto ${lowerPane.px}px` }}>
      <div className="sim-toolbar">
        <ToolButton icon="play" text primary label={running ? "Running…" : "Compile and run"} disabled={running} onClick={run} />
        <label>Simulator<Pick value={setup.simulator} options={[{ value: "iverilog", label: "Icarus Verilog" }, { value: "verilator", label: "Verilator" }]} onChange={(v) => set({ simulator: v })} /></label>
        <label>Clock<Pick value={setup.clock} allowEmpty="none" options={inputs.map((p) => p.name)} onChange={(v) => set({ clock: v || undefined })} /></label>
        <label>Period ns<Cell type="number" width={70} value={setup.periodNs} onChange={(v) => set({ periodNs: Number(v) || 10 })} /></label>
        <label>Reset<Pick value={setup.reset} allowEmpty="none" options={inputs.map((p) => p.name)} onChange={(v) => set({ reset: v || undefined })} /></label>
        <label>Active<Pick value={setup.resetActive} options={["low", "high"]} onChange={(v) => set({ resetActive: v })} /></label>
        <label>Reset ns<Cell type="number" width={70} value={setup.resetNs} onChange={(v) => set({ resetNs: Number(v) || 0 })} /></label>
        <label>Run ns<Cell type="number" width={90} value={setup.runNs} onChange={(v) => set({ runNs: Number(v) || 1000 })} /></label>
        <span className="grow" />
        {result && <span className={`status-chip ${result.ok ? "ok" : "bad"}`}>{result.ok ? "finished" : "failed"}</span>}
      </div>
      <div className="sim-main" style={{ gridTemplateColumns: `${side.px}px auto minmax(0,1fr)` }}>
        {side.open && <aside className="sim-side">
          <div className="dock-title"><strong>sim</strong><span className="dock-meta">Structure</span></div>
          <ul className="tree sim-structure">{wave ? <ScopeTree scope={wave.root} depth={0} selected={scopePath} onSelect={setScopePath} /> : <li className="tree-group">Run the simulation to see the design hierarchy.</li>}</ul>
          <div className="dock-title"><strong>Objects</strong><span className="dock-meta">{scope?.path}</span>
            <span className="dock-actions">{scope && <ToolButton icon="plus" label="Add all to the wave window" onClick={() => setRows([...rows, ...scope.signals.filter((s) => !rows.some((r) => r.path === s.path)).map((s) => ({ path: s.path }))])} />}</span>
          </div>
          <ul className="tree sim-objects">
            {(scope?.signals ?? []).map((s) => (
              <li key={s.path} onDoubleClick={() => add(s.path)} title="Double-click to add to the wave window">
                <span className="tree-label mono">{s.name}</span><small className="mono">{formatValue(valueAt(s, wave!.endTime), "hex", s.kind)}</small>
                <button className="row-delete" aria-label={`Add ${s.name} to the wave window`} onClick={() => add(s.path)}><Icon name="plus" size={13} /></button>
              </li>
            ))}
          </ul>
        </aside>}
        {side.bar}
        <div className="sim-wave">
          {wave ? (rows.length ? <WaveView data={wave} rows={rows} setRows={setRows} /> : <Empty>No signals in the wave window. Add them from Objects.</Empty>)
            : <Empty>{running ? "Compiling and simulating…" : `Press Compile and run. The testbench for ${top?.name ?? "the top module"} is generated from the setup above and the stimulus table.`}</Empty>}
        </div>
      </div>
      {lowerPane.bar}
      <div className="sim-lower">
        <Tabs small items={["Transcript", "Stimulus", "Testbench"] as const} value={lower} onChange={setLower} />
        {lower === "Transcript" && (
          <pre className="transcript">{result ? result.stages.map((s) => `# ${s.stage} (${s.durationMs} ms, ${s.ok ? "ok" : `exit ${s.exitCode ?? "killed"}`})\n# ${s.command}\n${s.output}`).join("\n") : "# No simulation has run yet."}</pre>
        )}
        {lower === "Stimulus" && (
          <div className="stimulus">
            <table className="grid">
              <thead><tr><th>Time ns</th><th>Input</th><th>Value</th><th><ToolButton icon="plus" text label="Event" onClick={() => set({ stimulus: [...stimulus, { timeNs: (stimulus[stimulus.length - 1]?.timeNs ?? setup.resetNs) + setup.periodNs * 4, signal: inputs.find((p) => p.name !== setup.clock && p.name !== setup.reset)?.name ?? "", value: "1'b1" }] })} /></th></tr></thead>
              <tbody>{stimulus.map((e, i) => (
                <tr key={i}>
                  <td><Cell type="number" value={e.timeNs} onChange={(v) => set({ stimulus: stimulus.map((x, k) => (k === i ? { ...x, timeNs: Number(v) || 0 } : x)) })} /></td>
                  <td><Pick value={e.signal} allowEmpty="" options={inputs.map((p) => p.name)} onChange={(v) => set({ stimulus: stimulus.map((x, k) => (k === i ? { ...x, signal: v } : x)) })} /></td>
                  <td><Cell mono value={e.value} onChange={(v) => set({ stimulus: stimulus.map((x, k) => (k === i ? { ...x, value: v } : x)) })} /></td>
                  <td><RowDelete onClick={() => set({ stimulus: stimulus.filter((_, k) => k !== i) })} /></td>
                </tr>
              ))}</tbody>
            </table>
            {stimulus.length === 0 && <Empty>No stimulus besides clock and reset. Add timed assignments to the inputs.</Empty>}
          </div>
        )}
        {lower === "Testbench" && <pre className="code"><code dangerouslySetInnerHTML={{ __html: highlight(testbench, "sv") }} /></pre>}
      </div>
    </div>
  );
}
