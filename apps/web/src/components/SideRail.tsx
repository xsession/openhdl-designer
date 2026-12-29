import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";

/** The bar of pages at the left: symbols, or symbols with names. The button at its top or its right edge makes it wider. */
export interface RailItem { id: string; label: string; title: string; icon: string; badge?: number }

export const NARROW = 40, WIDE = 150, MOST = 260;

export function railWidth(key: string): number {
  try { return Number(localStorage.getItem(key)) || NARROW; } catch { return NARROW; }
}

export function SideRail({ items, active, onSelect, storageKey, onWidth }: { items: RailItem[]; active: string; onSelect: (id: string) => void; storageKey: string; onWidth?: (px: number) => void }) {
  const [width, setWidth] = useState(() => railWidth(storageKey));
  const bar = useRef<HTMLElement>(null);
  const wide = width > NARROW;
  const resize = (px: number) => setWidth(px < 90 ? NARROW : Math.min(MOST, Math.round(px)));
  useEffect(() => {
    try { localStorage.setItem(storageKey, String(width)); } catch { /* without storage the width lasts as long as the page */ }
    onWidth?.(width);
  }, [storageKey, width, onWidth]);
  const action = wide ? "Show only the symbols" : "Show the names of the pages";
  return (
    <nav ref={bar} className={wide ? "side-rail wide" : "side-rail"} style={{ width }} aria-label="Pages">
      <div className="side-rail-items">
        <button type="button" className="side-rail-names" title={action} aria-label={action} aria-expanded={wide} onClick={() => setWidth(wide ? NARROW : WIDE)}>
          <Icon name={wide ? "rail-close" : "rail-open"} size={20} />{wide && <span>Collapse</span>}
        </button>
        {items.map(item => (
          <button type="button" key={item.id} className={item.id === active ? "active" : ""} title={item.title} aria-label={item.label}
            aria-current={item.id === active ? "page" : undefined} onClick={() => onSelect(item.id)}>
            <Icon name={item.icon} size={20} />{wide && <span>{item.label}</span>}{Boolean(item.badge) && <i className="side-rail-badge">{item.badge}</i>}
          </button>
        ))}
      </div>
      <div className="side-rail-edge" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Width of the bar" aria-valuemin={NARROW} aria-valuemax={MOST} aria-valuenow={width}
        title="Drag to resize. Double click: usual width" onDoubleClick={() => setWidth(NARROW)}
        onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.clientX - (bar.current?.getBoundingClientRect().left ?? 0)); }}
        onKeyDown={event => {
          const by = event.key === "ArrowLeft" ? -10 : event.key === "ArrowRight" ? 10 : 0;
          if (by) { event.preventDefault(); resize(!wide && by > 0 ? 90 : width + by); }
        }} />
    </nav>
  );
}
