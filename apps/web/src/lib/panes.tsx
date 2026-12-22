// Panes that can be resized and closed. Every pane has a bar on its inner edge: drag it to resize, drag it
// far enough to close, double-click it for the first size, press its arrow to close or open the pane.
// Sizes and open panes are remembered in the browser.
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

type Saved = { size?: number; open?: boolean; at?: number };
const KEY = "openhdl-panes";
const listeners = new Set<() => void>();
let panes: Record<string, Saved> = (() => { try { const p = JSON.parse(localStorage.getItem(KEY) || "{}"); return p && typeof p === "object" ? p : {}; } catch { return {}; } })();

const store = (next: Record<string, Saved>) => {
  panes = next;
  try { localStorage.setItem(KEY, JSON.stringify(panes)); } catch { /* the sizes last until the page is closed */ }
  listeners.forEach((f) => f());
};
const subscribe = (f: () => void) => { listeners.add(f); return () => void listeners.delete(f); };
export const usePanes = () => useSyncExternalStore(subscribe, () => panes);
export const setPane = (id: string, patch: Saved) => store({ ...panes, [id]: { ...panes[id], ...patch, ...(patch.open ? { at: Date.now() } : {}) } });
/** Every pane at its first size, open or closed as at the first start. */
export const resetPanes = () => store({});

export type PaneOptions = {
  /** Where the pane lies, seen from the main part. */
  edge: "left" | "right" | "bottom";
  title: string;
  /** First size: pixels, or a part of the room when below 1. */
  size: number;
  min?: number;
  /** What the main part keeps, in pixels. */
  keep?: number;
  open?: boolean;
  closable?: boolean;
  /** Closed for want of room; opening it is still possible. */
  crowded?: boolean;
};
export type Pane = { px: number; open: boolean; setOpen: (open: boolean) => void; toggle: () => void; bar: ReactNode };

export const paneSize = (wanted: number, room: number, min: number, keep: number) => Math.round(Math.max(min, Math.min(wanted, room ? room - keep : wanted)));

export function usePane(id: string, { edge, title, size, min = 140, keep = 240, open: first = true, closable = true, crowded = false }: PaneOptions): Pane {
  const saved = usePanes()[id] ?? {};
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; size: number }>(undefined);
  const [room, setRoom] = useState(0);
  const across = edge !== "bottom";
  const open = !closable || ((saved.open ?? first) && !crowded);

  useLayoutEffect(() => {
    const parent = bar.current?.parentElement;
    if (!parent) return;
    const measure = () => setRoom(across ? parent.clientWidth : parent.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [across]);

  const start = size < 1 ? size * room : size;
  const px = open ? paneSize(saved.size ?? start, room, min, keep) : 0;
  const setOpen = (next: boolean) => setPane(id, { open: next });
  const toggle = () => setOpen(!open);
  const wish = (next: number) => {
    if (closable && next < min / 2) { if (open) setPane(id, { open: false, size: drag.current?.size || saved.size }); }   // it opens again at the size it had
    else setPane(id, { size: paneSize(next, room, min, keep), ...(open ? {} : { open: true }) });
  };
  const at = (e: PointerEvent) => (across ? e.clientX : e.clientY);
  const sign = edge === "left" ? 1 : -1;
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: at(e), size: px };
  };
  const move = (e: PointerEvent) => { if (drag.current && at(e) !== drag.current.from) wish(drag.current.size + sign * (at(e) - drag.current.from)); };
  const up = () => { drag.current = undefined; };
  const key = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const step = { ArrowRight: across ? 1 : 0, ArrowLeft: across ? -1 : 0, ArrowDown: across ? 0 : 1, ArrowUp: across ? 0 : -1 }[e.key];
    if (step && open) { e.preventDefault(); setPane(id, { size: paneSize(px + sign * step * 20, room, min, keep) }); }
    else if (e.key === "Enter" && closable) { e.preventDefault(); toggle(); }
  };
  const turn = { left: open ? 180 : 0, right: open ? 0 : 180, bottom: open ? 90 : 270 }[edge];
  const label = `${open ? "Close" : "Open"} ${title}`;

  return {
    px, open, setOpen, toggle,
    bar: (
      <div ref={bar} className={`splitter splitter-${edge}${open ? "" : " closed"}`} role="separator" tabIndex={0} aria-label={`Size of ${title}`} aria-orientation={across ? "vertical" : "horizontal"} aria-valuenow={px}
        title={open ? "Drag to resize, double-click for the first size" : `Drag or click to open ${title}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
        onDoubleClick={() => setPane(id, { size: undefined, open: true })} onKeyDown={key}>
        {closable && (
          <button type="button" tabIndex={-1} title={label} aria-label={label} onClick={toggle} onDoubleClick={(e) => e.stopPropagation()}>
            <svg width="8" height="8" viewBox="0 0 8 8" style={{ transform: `rotate(${turn}deg)` }} aria-hidden="true"><path d="M2.5 1l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
          </button>
        )}
      </div>
    ),
  };
}
