// The debug workspace: one design, two targets. The switch chooses the emulator or the physical FPGA; the same
// controls launch it, the same panel shows the pins and lets inputs be driven.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { guessSpiPins, physicalPorts, probeEnabled, probeLayout, PROBE_RX, PROBE_TX, type DebugHardware, type DebugSetup, type DebugSpi, type DebugTarget, type ProjectModel } from "@openhdl/model";
import { parseVcd, type WaveData } from "@openhdl/wave";
import { api } from "../lib/api";
import { Cell, Empty, Icon, Pick, Tabs, ToolButton } from "./ui";
import { usePane } from "../lib/panes";
import { WaveView, type WaveRow } from "./WaveView";

interface Stage { stage: string; command: string; ok: boolean; exitCode: number | null; output: string; durationMs: number; skipped?: string }
interface Pin { name: string; direction: "input" | "output" | "inout"; value: string; clock?: boolean; forceable?: boolean; forced?: boolean }
interface Session { id: string; target: DebugTarget; model?: "image" | "netlist" | "rtl"; alive: boolean; timeNs?: number; pins: Pin[]; notes: string[]; stages: Stage[]; bitstream?: string; waves: boolean }
interface Targets { loader: boolean; cables: Array<{ name: string; description: string }>; serialPorts: string[]; scan: string; emulator: { iverilog: boolean; images: string[] } }
type Props = { project: ProjectModel; setProject: (next: (p: ProjectModel) => ProjectModel) => void; onStatus: (text: string) => void; onLog: (text: string) => void; launchRequest?: number; onLaunchHandled?: () => void };

const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });
const message = (e: unknown) => { const text = (e as Error).message; try { return JSON.parse(text).error ?? text; } catch { return text; } };
const time = (ns: number) => (ns >= 1e9 ? `${(ns / 1e9).toFixed(3)} s` : ns >= 1e6 ? `${(ns / 1e6).toFixed(3)} ms` : ns >= 1e3 ? `${(ns / 1e3).toFixed(3)} us` : `${ns} ns`);

/** The pins by port: a vector is one group with its bits, most significant first. */
function groups(pins: Pin[]) {
  const out: Array<{ name: string; pins: Pin[]; vector: boolean }> = [];
  for (const pin of pins) {
    const base = pin.name.replace(/\[\d+\]$/, "");
    const group = base !== pin.name ? out.find((g) => g.name === base && g.vector) : undefined;
    if (group) group.pins.push(pin); else out.push({ name: base, pins: [pin], vector: base !== pin.name });
  }
  for (const g of out) g.pins.sort((a, b) => Number(b.name.match(/\[(\d+)\]$/)?.[1] ?? 0) - Number(a.name.match(/\[(\d+)\]$/)?.[1] ?? 0));
  return out;
}
const hexOf = (pins: Pin[]) => (pins.every((p) => p.value === "0" || p.value === "1") ? `0x${parseInt(pins.map((p) => p.value).join(""), 2).toString(16).toUpperCase().padStart(Math.ceil(pins.length / 4), "0")}` : pins.map((p) => p.value).join(""));

export function TargetSwitch({ target, onChange, busy }: { target: DebugTarget; onChange: (target: DebugTarget) => void; busy?: boolean }) {
  return (
    <div className="target-switch" role="radiogroup" aria-label="Debug target">
      {(["emulator", "hardware"] as const).map((t) => (
        <button key={t} role="radio" aria-checked={target === t} className={target === t ? "active" : ""} disabled={busy} title={t === "emulator" ? "Run on the emulator" : "Run on the physical FPGA"} onClick={() => onChange(t)}>
          <Icon name={t === "emulator" ? "simulation" : "chip"} size={14} /><span>{t === "emulator" ? "Emulator" : "Hardware"}</span>
        </button>
      ))}
    </div>
  );
}

export function DebugView({ project, setProject, onStatus, onLog, launchRequest, onLaunchHandled }: Props) {
  const setup: DebugSetup = project.debug ?? {};
  const target: DebugTarget = setup.target ?? "emulator";
  const hardware: DebugHardware = setup.hardware ?? {};
  const slice = setup.sliceNs && setup.sliceNs > 0 ? setup.sliceNs : 100_000;
  const [session, setSession] = useState<Session>();
  const [busy, setBusy] = useState("");
  const [running, setRunning] = useState(false);
  const [targets, setTargets] = useState<Targets>();
  const [wave, setWave] = useState<WaveData>();
  const [rows, setRows] = useState<WaveRow[]>([]);
  const [lower, setLower] = useState<"Pins" | "SPI" | "Waves" | "Launch log">("Pins");
  const [spiWord, setSpiWord] = useState("0000");
  const [spiBusy, setSpiBusy] = useState(false);
  const [spiLog, setSpiLog] = useState<Array<{ n: number; sent: string; received: string; at: string }>>([]);
  const [rate, setRate] = useState<number>();
  const projectRef = useRef(project); projectRef.current = project;
  const sessionRef = useRef(session); sessionRef.current = session;
  const set = (patch: Partial<DebugSetup>) => setProject((p) => ({ ...p, debug: { ...p.debug, ...patch } }));
  const setHardware = (patch: Partial<DebugHardware>) => set({ hardware: { ...hardware, ...patch } });
  const layout = useMemo(() => probeLayout(project), [project]);
  const probeOn = probeEnabled(project);
  const probePins = [PROBE_RX, PROBE_TX].map((name) => ({ name, location: project.constraints?.pins.find((p) => p.port === name)?.location }));

  const scan = useCallback(() => { api<Targets>("/debug/targets").then(setTargets).catch(() => setTargets(undefined)); }, []);
  useEffect(scan, [scan]);

  const stop = useCallback(async () => {
    setRunning(false);
    const current = sessionRef.current;
    if (current?.alive) { try { await post("/debug/stop", { id: current.id }); } catch { /* already gone */ } }
    setSession((s) => (s ? { ...s, alive: false } : s));
  }, []);

  const launch = useCallback(async (on: DebugTarget) => {
    setRunning(false); setWave(undefined); setRate(undefined);
    setBusy(on === "hardware" ? "Building and loading the device…" : "Building and starting the emulator…");
    onStatus(on === "hardware" ? "Debug: loading the device" : "Debug: starting the emulator");
    try {
      const next = await post<Session>("/debug/start", { project: { ...projectRef.current, debug: { ...projectRef.current.debug, target: on } }, target: on });
      setSession(next);
      for (const s of next.stages) onLog(`# ${s.stage} (${s.durationMs} ms, ${s.skipped ? "skipped" : s.ok ? "ok" : `exit ${s.exitCode ?? "killed"}`})\n# ${s.command}\n${s.skipped ?? s.output}`);
      onStatus(next.alive ? `Debug: ${on === "hardware" ? "the device is loaded" : `emulator ready (${next.model === "image" ? "image model" : next.model === "netlist" ? "netlist model" : "HDL model"})`}` : "Debug: the session did not start");
      if (next.alive) { setRunning(true); setLower("Pins"); } else setLower("Launch log");
    } catch (e) { onStatus(`Debug: ${message(e)}`); }
    setBusy("");
  }, [onLog, onStatus]);

  // the switch: with a live session it moves the design to the other target at once
  const switchTarget = (next: DebugTarget) => {
    if (next === target) return;
    set({ target: next });
    if (sessionRef.current?.alive) void launch(next);
  };
  // a launch asked for from the toolbar or with F5, also when this view was not open yet
  useEffect(() => { if (launchRequest) { onLaunchHandled?.(); void launch(target); } }, [launchRequest]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { const s = sessionRef.current; if (s?.alive) void post("/debug/stop", { id: s.id }).catch(() => undefined); }, []);

  // the run loop: the emulator advances a slice per turn, the device is polled
  useEffect(() => {
    if (!running || !session?.alive) return;
    let live = true;
    const id = session.id, emulator = session.target === "emulator";
    (async () => {
      while (live) {
        const started = performance.now();
        try {
          const next = await post<Session>("/debug/step", { id, ns: emulator ? slice : 0 });
          if (!live) return;
          setSession(next);
          if (emulator) setRate(slice / 1e9 / Math.max(1e-3, (performance.now() - started) / 1000));
          if (!next.alive) { setRunning(false); return; }
        } catch (e) { if (live) { onStatus(`Debug: ${message(e)}`); setRunning(false); setSession((s) => (s ? { ...s, alive: false } : s)); } return; }
        await new Promise((r) => setTimeout(r, emulator ? 40 : 200));
      }
    })();
    return () => { live = false; };
  }, [running, session?.id, session?.alive, session?.target, slice, onStatus]);

  // the SPI master: pins guessed from their names until chosen
  const guessed = useMemo(() => guessSpiPins(project), [project]);
  const spi: DebugSpi = { ...guessed, ...Object.fromEntries(Object.entries(setup.spi ?? {}).filter(([, v]) => v !== undefined && v !== "")) };
  const setSpi = (patch: Partial<DebugSpi>) => set({ spi: { ...setup.spi, ...patch } });
  const spiPinNames = (direction: "input" | "output") => physicalPorts(project).filter((p) => p.direction === direction && !(Number(p.width) > 1)).map((p) => p.name);
  const sendSpi = async () => {
    if (!session?.alive || !spi.sclk || !spi.mosi || !spi.miso) return;
    const bits = spi.bits ?? 16, digits = Math.ceil(bits / 4);
    const word = parseInt(spiWord.replace(/^0x/i, "").replace(/[\s_]/g, "") || "0", 16);
    if (Number.isNaN(word)) { onStatus("Debug: the frame is not a hexadecimal number"); return; }
    setRunning(false); setSpiBusy(true);
    try {
      const got = await post<{ received: number; state: Session }>("/debug/spi", { id: session.id, ...spi, word });
      setSession(got.state);
      const hex = (v: number) => (v >>> 0).toString(16).toUpperCase().padStart(digits, "0").slice(-digits);
      setSpiLog((log) => [{ n: (log[0]?.n ?? 0) + 1, sent: hex(word), received: hex(got.received), at: got.state.timeNs !== undefined ? time(got.state.timeNs) : "" }, ...log].slice(0, 200));
    } catch (e) { onStatus(`Debug: ${message(e)}`); }
    setSpiBusy(false);
  };

  const step = async () => { if (!session?.alive) return; setRunning(false); try { setSession(await post<Session>("/debug/step", { id: session.id, ns: session.target === "emulator" ? slice : 0 })); } catch (e) { onStatus(`Debug: ${message(e)}`); } };
  const force = async (pin: Pin, value: "0" | "1" | "release") => { if (!session?.alive) return; try { setSession(await post<Session>("/debug/force", { id: session.id, pin: pin.name, value })); } catch (e) { onStatus(`Debug: ${message(e)}`); } };
  const loadWaves = async () => {
    if (!session?.alive) return;
    try {
      const got = await post<{ vcd: string; truncated: boolean }>("/debug/wave", { id: session.id });
      if (!got.vcd) return;
      const data = parseVcd(got.vcd);
      setWave(data);
      if (!rows.length) { const scope = data.root.scopes[0]; const pick = (session.model === "rtl" ? scope?.scopes[0]?.signals : scope?.signals.filter((s) => !/^(in_bits|out_bits|code|a|b|cmd)\b/.test(s.name))) ?? []; setRows(pick.slice(0, 24).map((s) => ({ path: s.path }))); }
      if (got.truncated) onStatus("Debug: the wave file is long; only its first part is shown");
    } catch (e) { onStatus(`Debug: ${message(e)}`); }
  };
  useEffect(() => { if (lower === "Waves" && session?.alive && session.waves && !running) void loadWaves(); }, [lower, running, session?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  const side = usePane("debug-target", { edge: "left", title: "target and probe", size: 300, min: 220, keep: 280 });
  const alive = !!session?.alive;
  const cables = [...new Set([...(targets?.cables.map((c) => c.name) ?? []), ...(hardware.cable ? [hardware.cable] : [])])];
  const inputs = groups((session?.pins ?? []).filter((p) => p.direction === "input"));
  const outputs = groups((session?.pins ?? []).filter((p) => p.direction !== "input"));
  const unknownPads = (physicalPorts(project).length > 0 && session?.target === "hardware" && !probeOn);

  return (
    <div className="debug">
      <div className="sim-toolbar debug-toolbar">
        <TargetSwitch target={target} onChange={switchTarget} busy={!!busy} />
        <ToolButton icon="play" text primary label={busy ? "Starting…" : alive ? "Restart" : "Launch"} disabled={!!busy} onClick={() => void launch(target)} />
        <ToolButton text label={running ? "Pause" : "Run"} disabled={!alive || !!busy} onClick={() => setRunning(!running)} />
        <ToolButton text label={session?.target === "hardware" ? "Read" : "Step"} disabled={!alive || !!busy} onClick={() => void step()} />
        <ToolButton text label="Stop" disabled={!alive || !!busy} onClick={() => void stop()} />
        {target === "emulator" && <label>Step ns<Cell type="number" width={96} value={slice} onChange={(v) => set({ sliceNs: Math.max(1, Number(v) || 100_000) })} /></label>}
        <span className="grow" />
        {session?.timeNs !== undefined && session.target === "emulator" && <span className="debug-time mono">t = {time(session.timeNs)}</span>}
        {running && rate !== undefined && session?.target === "emulator" && <span className="dock-meta">{rate >= 1 ? `${rate.toFixed(1)}x` : `1/${Math.round(1 / rate)}`} real time</span>}
        <span className={`status-chip ${alive ? "ok" : session ? "bad" : ""}`}>{busy ? "starting" : alive ? `${session!.target === "hardware" ? "device" : session!.model === "image" ? "emulator · image" : session!.model === "netlist" ? "emulator · netlist" : "emulator · HDL"}${running ? " · running" : " · paused"}` : session ? "stopped" : "no session"}</span>
      </div>
      <div className="debug-main" style={{ gridTemplateColumns: `${side.px}px auto minmax(0,1fr)` }}>
        {side.open && <aside className="debug-side">
          <div className="dock-title"><strong>Target</strong><span className="dock-meta">{target === "emulator" ? "Emulator" : "Hardware"}</span></div>
          <div className="debug-form">
            {target === "emulator" ? (
              <>
                <label>Model<Pick value={setup.emulatorModel ?? "image"} options={[{ value: "image", label: "Built image (as on the device)" }, { value: "netlist", label: "Synthesised netlist (device cells)" }, { value: "rtl", label: "Generated HDL (all signals)" }]} onChange={(v) => set({ emulatorModel: v })} /></label>
                <p className="hint">The image model decodes the bitstream that the build makes, so the emulator runs what the device would run. Image readers here: {targets?.emulator.images.join(", ") ?? "…"}. Other devices run the synthesised netlist on the family's cell models (Spartan-6, 7-series, Gowin), and the HDL when there are none.</p>
                {targets && !targets.emulator.iverilog && <p className="hint bad">Icarus Verilog was not found: the emulator cannot start.</p>}
              </>
            ) : (
              <>
                <label>Cable<input className="cell mono" list="debug-cables" value={hardware.cable ?? ""} placeholder="e.g. ft2232, ice40_generic" onChange={(e) => setHardware({ cable: e.target.value || undefined })} /></label>
                <datalist id="debug-cables">{cables.map((c) => <option key={c} value={c} />)}</datalist>
                <label>Board<Cell mono value={hardware.board} placeholder="e.g. ice40_generic, ulx3s (optional)" onChange={(v) => setHardware({ board: v || undefined })} /></label>
                <label className="check"><input type="checkbox" checked={!!hardware.flash} onChange={(e) => setHardware({ flash: e.target.checked })} />Write the configuration flash (kept after power off)</label>
                <label>Probe serial port<input className="cell mono" list="debug-ports" value={hardware.serialPort ?? ""} placeholder="/dev/ttyUSB1" onChange={(e) => setHardware({ serialPort: e.target.value || undefined })} /></label>
                <datalist id="debug-ports">{(targets?.serialPorts ?? []).map((c) => <option key={c} value={c} />)}</datalist>
                <div className="debug-found">
                  <div className="debug-found-head"><span>Plugged in</span><ToolButton text label="Scan" onClick={scan} /></div>
                  {!targets ? <p className="hint">The local service is not reachable.</p> : !targets.loader ? <p className="hint bad">openFPGALoader was not found.</p> : (
                    <ul>
                      {targets.cables.map((c) => <li key={c.name + c.description}><button onClick={() => setHardware({ cable: c.name })} title="Use this cable"><b className="mono">{c.name}</b> {c.description}</button></li>)}
                      {targets.cables.length === 0 && <li className="hint">No programming cable that openFPGALoader knows.</li>}
                      {targets.serialPorts.map((p) => <li key={p}><button onClick={() => setHardware({ serialPort: p })} title="Use this port for the probe"><b className="mono">{p}</b> serial port</button></li>)}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
          <div className="dock-title"><strong>Probe</strong><span className="dock-meta">{probeOn ? "in the design" : "off"}</span></div>
          <div className="debug-form">
            <label className="check"><input type="checkbox" checked={probeOn} onChange={(e) => set({ probe: { ...setup.probe, enabled: e.target.checked } })} />Add the debug probe to the design</label>
            {probeOn && (
              <>
                <label>Baud<Cell type="number" width={96} value={layout.baud} onChange={(v) => set({ probe: { ...setup.probe, enabled: true, baud: Number(v) || undefined } })} /></label>
                <p className="hint">{layout.clock ? `Runs on ${layout.clock.port} (${(layout.clock.hz / 1e6).toFixed(3)} MHz): ${layout.observed.length} pins observed, ${layout.forceable.length} inputs can be forced.` : "Needs a clock constraint in Pins."}</p>
                <ul className="debug-probe-pins">{probePins.map((p) => <li key={p.name} className={p.location ? "" : "bad"}><span className="mono">{p.name}</span><span>{p.location ?? "no pin yet: assign it in Pins"}</span></li>)}</ul>
              </>
            )}
            <p className="hint">The probe is a small serial bridge wrapped around the top unit. Through it the pins of the real device are read and inputs are forced, as on the emulator.</p>
          </div>
        </aside>}
        {side.bar}
        <div className="debug-body">
          <Tabs small items={["Pins", "SPI", "Waves", "Launch log"] as const} value={lower} onChange={setLower} />
          {lower === "Pins" && (
            <div className="debug-pins">
              {!session ? <Empty>{busy || <span>Choose the target with the switch and press <b>Launch</b>. The design is built, then started on the emulator or loaded into the device. Switching the target while a session runs moves the design to the other one.</span>}</Empty> : (
                <>
                  {session.notes.map((n, i) => <p key={i} className="debug-note">{n}</p>)}
                  {unknownPads && alive && <p className="debug-note warn">Pin values are unknown without the probe.</p>}
                  {[{ title: "Inputs", list: inputs }, { title: "Outputs", list: outputs }].map((section) => section.list.length > 0 && (
                    <section key={section.title} className="pin-section">
                      <h3>{section.title}</h3>
                      {section.list.map((g) => (
                        <div key={g.name} className="pin-group">
                          <span className="pin-name mono" title={g.name}>{g.name}{g.pins.length > 1 ? `[${g.pins.length - 1}:0]` : ""}</span>
                          <span className="pin-bits">
                            {g.pins.map((p) => p.clock ? <span key={p.name} className="pin-clock">clock</span> : p.direction === "input" ? (
                              <button key={p.name} className={`pin-switch v${p.value}${p.forced ? " forced" : ""}`} disabled={!alive || !p.forceable} title={`${p.name} = ${p.value}${p.forced ? " (driven from here)" : ""}${p.forceable ? ": click to toggle" : ""}`} onClick={() => void force(p, p.value === "1" ? "0" : "1")}>{p.value}</button>
                            ) : <span key={p.name} className={`pin-lamp v${p.value}`} title={`${p.name} = ${p.value}`} />)}
                          </span>
                          <span className="pin-value mono">{g.pins.some((p) => p.clock) ? "" : g.pins.length > 1 ? hexOf(g.pins) : g.pins[0].value}</span>
                          {g.pins.some((p) => p.forced) && <button className="pin-release" onClick={() => g.pins.filter((p) => p.forced).forEach((p) => void force(p, "release"))}>release</button>}
                        </div>
                      ))}
                    </section>
                  ))}
                </>
              )}
            </div>
          )}
          {lower === "SPI" && (
            <div className="debug-spi">
              <p className="debug-note">An SPI master on the design's pins: it plays the microcontroller. Each frame is clocked in bit by bit, most significant bit first; chip select is active low.</p>
              <div className="debug-spi-form">
                {(["sclk", "mosi", "miso", "cs"] as const).map((role) => (
                  <label key={role}>{role === "cs" ? "CS" : role.toUpperCase()}<Pick value={spi[role] ?? ""} options={[{ value: "", label: role === "cs" ? "(none)" : "choose…" }, ...spiPinNames(role === "miso" ? "output" : "input").map((n) => ({ value: n, label: n }))]} onChange={(v) => setSpi({ [role]: v || undefined })} /></label>
                ))}
                <label>Mode<Pick value={String(spi.mode ?? 0)} options={["0", "1", "2", "3"].map((m) => ({ value: m, label: m }))} onChange={(v) => setSpi({ mode: Number(v) as 0 | 1 | 2 | 3 })} /></label>
                <label>Bits<Cell type="number" width={64} value={spi.bits ?? 16} onChange={(v) => setSpi({ bits: Math.max(1, Math.min(32, Number(v) || 16)) })} /></label>
                {target === "emulator" && <label>Half period ns<Cell type="number" width={88} value={spi.halfNs ?? 500} onChange={(v) => setSpi({ halfNs: Math.max(1, Number(v) || 500) })} /></label>}
              </div>
              <div className="debug-spi-send">
                <label>Frame (hex)<input className="cell mono" value={spiWord} placeholder="0000" onChange={(e) => setSpiWord(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void sendSpi(); }} /></label>
                <ToolButton text primary label={spiBusy ? "Sending…" : "Send"} disabled={!alive || spiBusy || !spi.sclk || !spi.mosi || !spi.miso} onClick={() => void sendSpi()} />
                <span className="dock-meta">{!alive ? "Launch a session first." : !spi.sclk || !spi.mosi || !spi.miso ? "Choose the SPI pins." : `${spi.bits ?? 16} bits, mode ${spi.mode ?? 0}`}</span>
              </div>
              <table className="debug-spi-log">
                <thead><tr><th>#</th><th>sent (MOSI)</th><th>received (MISO)</th><th>at</th></tr></thead>
                <tbody>{spiLog.map((row) => <tr key={row.n}><td>{row.n}</td><td className="mono">0x{row.sent}</td><td className="mono">0x{row.received}</td><td className="mono">{row.at}</td></tr>)}</tbody>
              </table>
              {spiLog.length === 0 && <Empty>No frame sent yet.</Empty>}
            </div>
          )}
          {lower === "Waves" && (
            <div className="debug-waves">
              <div className="debug-waves-bar"><ToolButton text label="Read waves" disabled={!alive || !session?.waves} onClick={() => void loadWaves()} /><span className="dock-meta">{session?.target === "hardware" ? "The device has no wave capture; the emulator records every step." : wave ? `${wave.signals.length} signals up to ${time(wave.endTime * wave.unitSeconds * 1e9)}` : "Recorded by the emulator from the launch on."}</span></div>
              {wave && rows.length ? <WaveView data={wave} rows={rows} setRows={setRows} /> : <Empty>{session?.waves ? "Press Read waves to load what the emulator recorded so far." : "Waves come from the emulator target."}</Empty>}
            </div>
          )}
          {lower === "Launch log" && <pre className="transcript">{session ? [...session.notes.map((n) => `# ${n}`), ""].join("\n") + session.stages.map((s) => `# ${s.stage} (${s.durationMs} ms, ${s.skipped ? "skipped" : s.ok ? "ok" : `exit ${s.exitCode ?? "killed"}`})\n# ${s.command}\n${s.skipped ?? s.output}`).join("\n") : "# Nothing has been launched yet."}</pre>}
        </div>
      </div>
    </div>
  );
}
