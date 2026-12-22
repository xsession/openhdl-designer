// The wave window: signal names, values at the cursor and the waveforms on a canvas.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { changeIndex, formatTime, formatValue, nextEdge, radixes, valueAt, type Radix, type WaveData, type WaveSignal } from "@openhdl/wave";
import { ToolButton } from "./ui";
import { usePane } from "../lib/panes";

export interface WaveRow { path: string; radix?: Radix }
type Props = { data: WaveData; rows: WaveRow[]; setRows: (rows: WaveRow[]) => void };
const ROW = 24, HEAD = 26;

export function WaveView({ data, rows, setRows }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [view, setView] = useState<[number, number]>([0, Math.max(1, data.endTime)]);
  const [cursor, setCursor] = useState(0);
  const [marker, setMarker] = useState<number>();
  const [selected, setSelected] = useState(0);
  const byPath = useMemo(() => new Map(data.signals.map((s) => [s.path, s])), [data]);
  const signals = rows.map((r) => byPath.get(r.path));
  const end = Math.max(1, data.endTime);

  useEffect(() => { setView([0, end]); setCursor(0); setMarker(undefined); }, [data, end]);
  useEffect(() => {
    if (!holder.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(120, Math.floor(entry.contentRect.width))));
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);

  const clamp = useCallback((a: number, b: number): [number, number] => {
    let span = Math.min(Math.max(b - a, 4), end * 1.05);
    let start = Math.max(-end * 0.02, Math.min(a, end * 1.03 - span));
    if (span >= end) { start = 0; span = end * 1.03; }
    return [start, start + span];
  }, [end]);
  const zoom = (factor: number, around?: number) => setView(([a, b]) => { const c = around ?? (a + b) / 2; return clamp(c - (c - a) * factor, c + (b - c) * factor); });
  const toTime = (clientX: number) => { const box = canvas.current!.getBoundingClientRect(); return view[0] + ((clientX - box.left) / box.width) * (view[1] - view[0]); };

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { const shift = ((e.deltaX || e.deltaY) / element.clientWidth) * (view[1] - view[0]); setView(([a, b]) => clamp(a + shift, b + shift)); }
      else zoom(e.deltaY > 0 ? 1.25 : 0.8, toTime(e.clientX));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  });

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const ratio = window.devicePixelRatio || 1;
    const height = HEAD + rows.length * ROW + 4;
    element.width = width * ratio; element.height = height * ratio; element.style.height = `${height}px`;
    const g = element.getContext("2d")!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const css = getComputedStyle(element);
    const color = (name: string) => css.getPropertyValue(name).trim();
    const [t0, t1] = view;
    const x = (t: number) => ((t - t0) / (t1 - t0)) * width;
    g.fillStyle = color("--wave-bg"); g.fillRect(0, 0, width, height);
    g.font = "11px " + (color("--font-mono") || "monospace");
    // time axis
    const raw = (t1 - t0) / Math.max(2, width / 90);
    const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
    const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? power);
    g.strokeStyle = color("--wave-grid"); g.fillStyle = color("--text-muted"); g.lineWidth = 1;
    for (let t = Math.ceil(Math.max(0, t0) / step) * step; t <= t1; t += step) {
      const px = Math.round(x(t)) + 0.5;
      g.beginPath(); g.moveTo(px, HEAD - 6); g.lineTo(px, height); g.stroke();
      g.fillText(formatTime(t, data), px + 3, 12);
    }
    g.strokeStyle = color("--border-default"); g.beginPath(); g.moveTo(0, HEAD - 0.5); g.lineTo(width, HEAD - 0.5); g.stroke();

    signals.forEach((signal, r) => {
      const top = HEAD + r * ROW + 4, bottom = HEAD + (r + 1) * ROW - 4, middle = (top + bottom) / 2;
      if (r === selected) { g.fillStyle = color("--wave-selected"); g.fillRect(0, HEAD + r * ROW, width, ROW); }
      if (!signal || !signal.times.length) return;
      const radix = rows[r].radix ?? "hex";
      const first = Math.max(0, changeIndex(signal, t0));
      let lastPixel = -10;
      for (let i = first; i < signal.times.length && signal.times[i] < t1; i++) {
        const from = Math.max(signal.times[i], t0), to = Math.min(signal.times[i + 1] ?? Math.max(end, t1), t1);
        const x0 = x(from), x1 = x(to), value = signal.values[i];
        const unknown = /x/.test(value), floating = !unknown && /z/.test(value);
        g.strokeStyle = unknown ? color("--wave-x") : floating ? color("--wave-z") : color("--wave-line");
        if (x1 - x0 < 1.2) {                                       // too dense to draw: one column per pixel
          if (Math.floor(x0) !== lastPixel) { g.beginPath(); g.moveTo(Math.floor(x0) + 0.5, top); g.lineTo(Math.floor(x0) + 0.5, bottom); g.stroke(); lastPixel = Math.floor(x0); }
          continue;
        }
        if (signal.width === 1 && signal.kind !== "real") {
          const y = unknown || floating ? middle : value === "1" ? top : bottom;
          if (unknown) { g.fillStyle = color("--wave-x-fill"); g.fillRect(x0, top, x1 - x0, bottom - top); }
          g.beginPath();
          if (i > 0 && signal.times[i] >= t0) { const before = signal.values[i - 1]; const yb = /[xz]/.test(before) ? middle : before === "1" ? top : bottom; g.moveTo(x0 + 0.5, yb); g.lineTo(x0 + 0.5, y); }
          g.moveTo(x0, y + 0.5); g.lineTo(x1, y + 0.5); g.stroke();
          if (value === "1") { g.fillStyle = color("--wave-high-fill"); g.fillRect(x0, top, x1 - x0, bottom - top); }
        } else {
          const slant = Math.min(4, (x1 - x0) / 2);
          g.beginPath(); g.moveTo(x0, middle); g.lineTo(x0 + slant, top); g.lineTo(x1 - slant, top); g.lineTo(x1, middle); g.lineTo(x1 - slant, bottom); g.lineTo(x0 + slant, bottom); g.closePath();
          g.fillStyle = unknown ? color("--wave-x-fill") : color("--wave-bus-fill"); g.fill(); g.stroke();
          const text = formatValue(value, radix, signal.kind);
          if (x1 - x0 > 14) { g.fillStyle = color("--text-primary"); const fit = Math.floor((x1 - x0 - 8) / 6.6); g.fillText(text.length > fit ? (fit > 1 ? text.slice(0, fit - 1) + "…" : "") : text, x0 + 5, middle + 4); }
        }
      }
    });
    const line = (t: number | undefined, name: string, label: string) => {
      if (t === undefined || t < t0 || t > t1) return;
      const px = Math.round(x(t)) + 0.5;
      g.strokeStyle = color(name); g.lineWidth = 1; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, height); g.stroke();
      g.fillStyle = color(name); g.fillRect(px, HEAD - 12, label.length * 6.6 + 8, 12); g.fillStyle = color("--wave-bg"); g.fillText(label, px + 4, HEAD - 2);
    };
    line(marker, "--wave-marker", marker !== undefined ? formatTime(marker, data) : "");
    line(cursor, "--wave-cursor", formatTime(cursor, data));
  }, [data, rows, signals, view, width, cursor, marker, selected, end]);

  const click = (e: React.MouseEvent) => {
    const box = canvas.current!.getBoundingClientRect();
    const r = Math.floor((e.clientY - box.top - HEAD) / ROW);
    let t = Math.max(0, Math.min(end, toTime(e.clientX)));
    const signal = signals[r];
    if (signal) {                                                   // snap to an edge of the row under the pointer
      const near = [nextEdge(signal, t, -1), signal.times[changeIndex(signal, t)], nextEdge(signal, t, 1)].filter((v): v is number => v !== undefined);
      const best = near.sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
      if (best !== undefined && Math.abs(best - t) / (view[1] - view[0]) * box.width < 6) t = best;
    }
    if (r >= 0 && r < rows.length) setSelected(r);
    if (e.shiftKey) setMarker(Math.round(t)); else setCursor(Math.round(t));
  };
  const jump = (direction: 1 | -1) => {
    const signal = signals[selected];
    const t = signal && nextEdge(signal, cursor, direction);
    if (t === undefined) return;
    setCursor(t);
    if (t < view[0] || t > view[1]) { const span = view[1] - view[0]; setView(clamp(t - span / 2, t + span / 2)); }
  };
  const move = (delta: number) => {
    const to = selected + delta;
    if (to < 0 || to >= rows.length) return;
    const next = [...rows]; [next[selected], next[to]] = [next[to], next[selected]]; setRows(next); setSelected(to);
  };
  const names = usePane("wave-names", { edge: "left", title: "the signal names", size: 300, min: 150, keep: 220, closable: false });
  const delta = marker !== undefined ? Math.abs(cursor - marker) : undefined;

  return (
    <div className="wave">
      <div className="wave-toolbar">
        <ToolButton icon="zoomIn" label="Zoom in" onClick={() => zoom(0.5, cursor >= view[0] && cursor <= view[1] ? cursor : undefined)} />
        <ToolButton icon="zoomOut" label="Zoom out" onClick={() => zoom(2)} />
        <ToolButton icon="fit" label="Zoom full" onClick={() => setView([0, end * 1.03])} />
        <span className="sep" />
        <ToolButton icon="left" label="Previous edge of the selected signal" onClick={() => jump(-1)} />
        <ToolButton icon="right" label="Next edge of the selected signal" onClick={() => jump(1)} />
        <span className="sep" />
        <ToolButton label="▲" onClick={() => move(-1)} /><ToolButton label="▼" onClick={() => move(1)} />
        <ToolButton icon="trash" label="Remove the selected signal" onClick={() => { setRows(rows.filter((_, i) => i !== selected)); setSelected(Math.max(0, selected - 1)); }} />
        <span className="grow" />
        <span className="readout"><b className="c-cursor">Cursor</b> {formatTime(cursor, data)}</span>
        {marker !== undefined && <span className="readout"><b className="c-marker">Marker</b> {formatTime(marker, data)}</span>}
        {delta !== undefined && <span className="readout"><b>Δ</b> {formatTime(delta, data)}{delta > 0 ? `  (${Number((1 / (delta * data.unitSeconds) / 1e6).toPrecision(4))} MHz)` : ""}</span>}
      </div>
      <div className="wave-body" style={{ gridTemplateColumns: `${names.px}px auto minmax(0,1fr)` }}>
        <div className="wave-names">
          <div className="wave-head"><span>Signal</span><span>Value</span></div>
          {rows.map((row, r) => {
            const signal: WaveSignal | undefined = signals[r];
            return (
              <div key={row.path} className={`wave-name${r === selected ? " selected" : ""}${signal ? "" : " missing"}`} onClick={() => setSelected(r)} title={row.path}>
                <span className="wave-label">{row.path.split(".").slice(1).join(".") || row.path}</span>
                <button className="radix" title="Radix: click to change" onClick={(e) => { e.stopPropagation(); const now = row.radix ?? "hex"; setRows(rows.map((x, i) => (i === r ? { ...x, radix: radixes[(radixes.indexOf(now) + 1) % radixes.length] } : x))); }}>{signal && signal.width > 1 ? (row.radix ?? "hex") : ""}</button>
                <span className="wave-value">{signal ? formatValue(valueAt(signal, cursor), row.radix ?? "hex", signal.kind) : "not in the dump"}</span>
              </div>
            );
          })}
        </div>
        {names.bar}
        <div className="wave-canvas" ref={holder}>
          <canvas ref={canvas} style={{ width: "100%" }} onClick={click} />
        </div>
      </div>
      <div className="wave-foot muted">Click sets the cursor, Shift+click the marker. Wheel zooms, Shift+wheel pans. Timescale {data.timescale.value} {data.timescale.unit}, {data.signals.length} signals, end {formatTime(data.endTime, data)}.</div>
    </div>
  );
}
