import type { ReactNode } from "react";

const paths: Record<string, string> = {
  "rail-open": "M3 4h18v16H3zM9 4v16M13 9l3 3-3 3", "rail-close": "M3 4h18v16H3zM9 4v16M16 9l-3 3 3 3",
  project: "M3 5h7l2 2h9v12H3z", library: "M4 4h4v16H4zM10 4h4v16h-4zM16 6l4-1 2 14-4 1z", component: "M5 5h14v14H5zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3",
  design: "M3 4h7v6H3zM14 14h7v6h-7zM10 7h4v10h0M14 17h-4", memory: "M4 4h16v4H4zM4 10h16v4H4zM4 16h16v4H4z", pins: "M4 4h16v16H4zM8 8h2v2H8zM14 8h2v2h-2zM8 14h2v2H8zM14 14h2v2h-2z",
  hdl: "M8 6l-5 6 5 6M16 6l5 6-5 6M13 4l-2 16", simulation: "M2 16h4V8h5v8h4V8h5v8h2", build: "M14 3l7 7-4 4-7-7zM9 9l-6 9 3 3 9-6", fsm: "M6 12a3 3 0 1 0 0.01 0M18 12a3 3 0 1 0 0.01 0M9 12h6",
  save: "M5 3h11l3 3v15H5zM8 3v6h7V3M8 21v-7h8v7", open: "M3 6h6l2 2h10v3H3zM3 11h18l-2 9H5z", new: "M6 3h8l4 4v14H6zM14 3v4h4", undo: "M9 7L4 12l5 5M4 12h10a5 5 0 0 1 0 10h-2", redo: "M15 7l5 5-5 5M20 12H10a5 5 0 0 0 0 10h2",
  play: "M7 4l12 8-12 8z", check: "M4 12l5 5L20 6", export: "M12 3v12M7 10l5 5 5-5M4 19h16", import: "M12 15V3M7 8l5-5 5 5M4 19h16", plus: "M12 5v14M5 12h14", trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  zoomIn: "M10 4a6 6 0 1 0 0.01 0M15 15l5 5M7 10h6M10 7v6", zoomOut: "M10 4a6 6 0 1 0 0.01 0M15 15l5 5M7 10h6", fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", theme: "M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z",
  paneLeft: "M3 4h18v16H3zM9 4v16M5.5 8h1M5.5 11h1", paneRight: "M3 4h18v16H3zM15 4v16M17.5 8h1M17.5 11h1", paneBottom: "M3 4h18v16H3zM3 14h18M6 17h4", focus: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M9 9h6v6H9z", close: "M6 6l12 12M18 6L6 18", map: "M3 4h18v16H3zM13 13h6v5h-6z", fold: "M7 4l5 5 5-5M7 20l5-5 5 5",
  chip: "M7 7h10v10H7zM10 4v3M14 4v3M10 17v3M14 17v3M4 10h3M4 14h3M17 10h3M17 14h3", left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", bus: "M3 9h14l4 3-4 3H3z", warning: "M12 3l10 18H2zM12 10v5M12 18v.5",
};
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name] ?? paths.component} />
    </svg>
  );
}

export function ToolButton({ icon, label, onClick, disabled, primary, active, text }: { icon?: string; label: string; onClick?: () => void; disabled?: boolean; primary?: boolean; active?: boolean; text?: boolean }) {
  return (
    <button aria-pressed={active} className={`tool-button${text ? " text" : ""}${primary ? " primary" : ""}${active ? " active" : ""}`} title={label} aria-label={label} onClick={onClick} disabled={disabled}>
      {icon && <Icon name={icon} />}
      {(text || !icon) && <span>{label}</span>}
    </button>
  );
}

export function Panel({ title, meta, actions, children, className = "" }: { title: string; meta?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`dock-panel ${className}`}>
      <header className="dock-title">
        <strong>{title}</strong>
        {meta !== undefined && <span className="dock-meta">{meta}</span>}
        <span className="dock-actions">{actions}</span>
      </header>
      <div className="dock-body">{children}</div>
    </section>
  );
}

export function Tabs<T extends string>({ items, value, onChange, small }: { items: readonly T[] | Array<{ id: T; label: ReactNode }>; value: T; onChange: (value: T) => void; small?: boolean }) {
  return (
    <nav className={`tabs${small ? " small" : ""}`} role="tablist">
      {items.map((item) => {
        const id = typeof item === "string" ? item : item.id;
        return <button key={id} role="tab" aria-selected={id === value} className={id === value ? "active" : ""} onClick={() => onChange(id)}>{typeof item === "string" ? item : item.label}</button>;
      })}
    </nav>
  );
}

/** A text cell that edits in place. */
export function Cell({ value, onChange, mono, placeholder, list, type = "text", width }: { value: string | number | undefined; onChange: (value: string) => void; mono?: boolean; placeholder?: string; list?: string; type?: string; width?: number }) {
  return <input className={`cell${mono ? " mono" : ""}`} style={width ? { width } : undefined} type={type} list={list} value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} spellCheck={false} />;
}
export function Pick<T extends string>({ value, options, onChange, allowEmpty }: { value: T | undefined; options: readonly T[] | Array<{ value: T; label: string }>; onChange: (value: T) => void; allowEmpty?: string }) {
  return (
    <select className="cell" value={value ?? ""} onChange={(e) => onChange(e.target.value as T)}>
      {allowEmpty !== undefined && <option value="">{allowEmpty}</option>}
      {options.map((o) => typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
export function RowDelete({ onClick }: { onClick: () => void }) {
  return <button className="row-delete" title="Remove" aria-label="Remove" onClick={onClick}><Icon name="trash" size={14} /></button>;
}
export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div>; }
