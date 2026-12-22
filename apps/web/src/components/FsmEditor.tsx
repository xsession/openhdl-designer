// State machines as CHSM shows them: the drawing, and the same machine as an outline.
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { ModuleModel, State, StateMachine, Transition } from "@openhdl/model";
import { DrawingView } from "../chsm/drawing_view.js";
import { LinearView } from "../chsm/linear_view.js";
import { Model } from "../chsm/model.js";
import { TOP, apart, mend, type Drawing } from "../chsm/layout";
import { draw, edit, faults, freeName, labelOf, leaving, read, rows, sync, type Edit } from "../chsm/machine";
import { openMenu, type MenuItem } from "../lib/contextMenu";
import { usePane } from "../lib/panes";
import { EmptyState } from "./EmptyState";
import { ToolButton } from "./ui";
import "../chsm/drawing.css";
import "../styles/chsm.css";

type Selection = { type: "state" | "transition" | "row" | null; id?: string; line?: number };
type Hooks = { update: (fsm: StateMachine) => void; selected: (selection: Selection, fresh?: boolean) => void; tool: (name: string) => void; say: (text: string) => void };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** CHSM's model on one level: a state that is moved never goes into another one. */
class FlatModel extends Model {
  constructor(data: Drawing, private name: () => string) { super(data); }
  make_new_id(_: object, prefix: string) { return prefix + crypto.randomUUID().slice(0, 8); }
  make_new_state(at: [number, number], prefix = "state_", type = "normal", size = [12, 6]): string {
    const id: string = (Model.prototype as unknown as FlatModel).make_new_state.call(this, at, prefix, type, size), s = this.data.states[id];
    if (s && type === "normal") { s.title = this.name(); s.text = []; }
    return id;
  }
  update_parents() { /* they stay where they are */ }
  update_parent(id: string) {
    const s = this.data.states[id];
    if (s.parent !== null) return;
    if (s.type === "initial" && Object.values(this.data.states).some((o) => o !== s && o.type === "initial")) this.delete_state(id);
    else this.set_parent(id, TOP);
  }
}

/** What CHSM's two views expect of their editor. */
class Machine {
  model: Model;
  drawing: DrawingView;
  linear: LinearView;
  selection: Selection = { type: null };
  running = { active: [] as string[], transition: "" };
  marks = new Map<string, string>();
  panels = { ways: {}, firing: false, clicked: () => false };
  private shown: StateMachine;
  private ending = new AbortController();

  constructor(private fsm: StateMachine, svg: SVGSVGElement, outline: HTMLElement, public hooks: Hooks) {
    this.model = this.make(fsm);
    this.shown = fsm;
    svg.querySelector(".drawing")!.replaceChildren();
    outline.replaceChildren();
    this.drawing = new DrawingView(this, svg, this.ending.signal);
    const { gui } = this.drawing, state = gui.render_state.bind(gui), way = gui.render_transition.bind(gui);
    gui.render_state = (p) => state({ ...p, on_txt_click: () => undefined });
    gui.render_transition = (p) => { way({ ...p, on_txt_click: () => undefined }); gui.paths[p.id].obj.querySelector("text")!.addEventListener("click", p.on_click); };
    this.linear = new LinearView(this, outline);
    this.show();
  }
  dispose() { this.ending.abort(); this.drawing.watch?.disconnect(); }

  private make(fsm: StateMachine) { return new FlatModel(draw(fsm), () => freeName(this.fsm)); }
  private show() {
    this.marks = new Map(faults(this.fsm).map((f) => [f.id, f.level]));
    this.drawing.redraw();
    this.mark();
  }
  /** The project has another machine, or this one in another form. */
  load(fsm: StateMachine) {
    if (fsm === this.shown || same(fsm, this.shown)) return;
    const other = fsm.id !== this.fsm.id;
    this.fsm = this.shown = fsm;
    this.model = this.make(fsm);
    const { type, id } = this.selection;
    if (other || (type && !this.model.data.states[id!] && !this.model.data.transitions[id!])) this.select(null);
    this.show();
    if (other) this.drawing.fit();
  }
  private put(fsm: StateMachine) { this.fsm = this.shown = fsm; this.hooks.update(fsm); }

  /** After every gesture on the drawing. */
  changed() {
    const { data } = this.model, known = (id: string) => this.fsm.states.some((s) => s.id === id) || this.fsm.transitions.some((t) => t.id === id);
    const base = read(this.make(this.fsm).data, this.fsm), lay = apart(data);
    mend(data);
    const next = read(data, this.fsm);
    if (same(next, base)) return;
    const added = [...next.transitions, ...next.states].find((e) => !known(e.id)), structure = added || lay || next.states.length !== this.fsm.states.length || next.transitions.length !== this.fsm.transitions.length;
    sync(data, next);
    this.put(read(data, next));
    if (structure) this.show(); else { this.marks = new Map(faults(this.fsm).map((f) => [f.id, f.level])); this.linear.render(); }
    if (added) this.select({ type: next.states.some((s) => s.id === added.id) ? "state" : "transition", id: added.id }, false, true);
    else if (this.selection.type && !known(this.selection.id!)) this.select(null);
  }

  /** The commands of the outline and of the panel. */
  edit(command: Edit) {
    try {
      const { fsm, select } = edit(this.model.data, this.fsm, command);
      this.put(fsm);
      this.model = this.make(fsm);
      this.show();
      const kind = fsm.transitions.some((t) => t.id === select) ? "transition" : fsm.states.some((s) => s.id === select) ? "state" : null;
      this.select(kind && { type: kind, id: select }, true, command.do.startsWith("add_"));
      if (command.do === "arrange") this.drawing.fit();
    } catch (error) { this.show(); this.hooks.say((error as Error).message); }
  }

  select(selection: Selection | { type: "name" } | null, show = false, fresh = false) {
    this.selection = selection && selection.type !== "name" ? selection : { type: null };
    this.mark();
    this.hooks.selected(this.selection, fresh);
    if (show) this.linear.show(this.selection);
  }
  mark() { this.drawing?.mark(); this.linear?.render(); }
  tool(name: string) { this.drawing.use(name); this.hooks.tool(name); }
  rowText(state: string, line: number) { const s = this.fsm.states.find((e) => e.id === state); return s ? rows(s)[line]?.text ?? "" : ""; }
  remove() {
    const { type, id, line } = this.selection;
    if (type === "row") return this.edit({ do: "set_row", state: id, line, text: "" });
    if (!type) return;
    if (this.fsm.transitions.some((t) => t.id === id)) this.edit({ do: "delete_transition", transition: id });
    else if (this.model.data.states[id!]) this.edit({ do: "delete_state", state: id });
    else this.hooks.say("The start mark leads to the first state; draw another way from it, or delete it with the delete tool.");
  }
  /** A new way from a state, first back to itself; its arrow in the outline is then dragged to the goal. */
  way() {
    const from = this.linear.chosen?.state ?? (this.selection.type === "state" ? this.selection.id : undefined);
    if (from && this.fsm.states.some((s) => s.id === from)) this.edit({ do: "add_transition", start: from, end: from }); else this.hooks.say("Select the state that it leaves first.");
  }
  key(event: globalThis.KeyboardEvent, outline: boolean): boolean {
    if (!outline) return this.drawing.key(event);
    if (!event.ctrlKey && !event.metaKey && !event.altKey && ["t", "c"].includes(event.key)) { this.way(); return true; }
    if (["e", "S", "Tab"].includes(event.key) || (event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key))) return false;      // states inside of states
    return this.linear.key(event);
  }
  /** What lies under the mouse. */
  at(target: Node): Selection {
    const { states, paths } = this.drawing.gui, find = (o: Record<string, { obj: SVGElement }>) => Object.keys(o).find((k) => o[k].obj.contains(target)), state = find(states), way = find(paths);
    return state && this.fsm.states.some((s) => s.id === state) ? { type: "state", id: state } : way && this.fsm.transitions.some((t) => t.id === way) ? { type: "transition", id: way } : { type: null };
  }
}

const Glyph = ({ children }: { children: ReactNode }) => <svg viewBox="0 0 20 20" aria-hidden="true">{children}</svg>;
const TOOLS: [string, string, ReactNode][] = [
  ["state", "State (S): click where it goes", <><rect x="3" y="5" width="14" height="10" rx="2" /><path d="M3 8.5h14" /></>],
  ["initial", "Start mark (I): lead it to the first state", <><circle cx="5" cy="10" r="2.5" fill="currentColor" /><path d="M8 10h8m-3-3 3 3-3 3" /></>],
  ["transition", "Transition (T): click the border of a state, then the border of the other one", <path d="M4 15V7h11m-3-3 3 3-3 3" />],
  ["delete", "Delete (D): click what goes", <path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10" />],
];
const KEYS = [["S, I, T", "a state, the start mark, a transition"], ["Space, Backspace", "while drawing: the other corner, one corner back"], ["Double click a line", "another corner"], ["Shift+click a line", "draw the rest of it anew"],
  ["Ctrl+click", "select several states"], ["F", "show all"], ["Ctrl+wheel", "zoom"], ["Delete", "delete what is selected"], ["Enter", "outline: write in the row"], ["Alt+↑ ↓", "outline: move the row"], ["Drag an arrow", "outline: to another state"]];

type Props = { module?: ModuleModel; update: (module: ModuleModel) => void };

export function FsmEditor({ module, update }: Props) {
  const root = useRef<HTMLDivElement>(null), [narrow, setNarrow] = useState(false);                // no room for both views
  const outline = usePane("fsm-outline", { crowded: narrow, edge: "right", title: "the outline", size: 0.36, min: 200, keep: 520 });
  const side = usePane("fsm-properties", { edge: "right", title: "the state machine's properties", size: 290, min: 220, keep: 420 });
  const [wanted, setWanted] = useState<string>();
  const [only, setOnly] = useState(false);
  const [selection, setSelection] = useState<Selection>({ type: null });
  const [tool, setTool] = useState("");
  const [note, setNote] = useState("");
  const paper = useRef<SVGSVGElement>(null), list = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null);
  const machine = useRef<Machine>(undefined), focus = useRef<"drawing" | "outline">("drawing"), fresh = useRef(false);
  const fsm = module?.fsms?.find((f) => f.id === wanted) ?? module?.fsms?.[0];

  useEffect(() => {
    if (!root.current) return;
    const watch = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 760));
    watch.observe(root.current);
    return () => watch.disconnect();
  }, [Boolean(fsm)]);   // eslint-disable-line react-hooks/exhaustive-deps

  const updateFsm = (next: StateMachine) => { if (module) update({ ...module, fsms: (module.fsms ?? []).map((f) => (f.id === next.id ? next : f)) }); };
  const hooks: Hooks = { update: updateFsm, tool: setTool, say: setNote, selected: (s, isNew) => { setSelection(s); setNote(""); fresh.current = Boolean(isNew); } };

  useEffect(() => {
    if (!paper.current || !list.current || !fsm) return;
    const made = machine.current = new Machine(fsm, paper.current, list.current, hooks);
    const t = setTimeout(() => made.drawing.fit(), 60);
    return () => { clearTimeout(t); made.dispose(); machine.current = undefined; };
  }, [Boolean(fsm)]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!machine.current || !fsm) return; machine.current.hooks = hooks; machine.current.load(fsm); });
  useEffect(() => {
    if (!fresh.current) return;
    fresh.current = false;
    const input = panel.current?.querySelector<HTMLInputElement>("[data-first]");
    if (focus.current === "drawing") { input?.focus(); input?.select(); }
  }, [selection]);

  if (!module || !fsm) return <EmptyState text="Add an FSM from the library." />;
  const run = (command: Edit) => machine.current?.edit(command);
  const state = selection.type === "state" || selection.type === "row" ? fsm.states.find((s) => s.id === selection.id) : undefined;
  const transition = selection.type === "transition" ? fsm.transitions.find((t) => t.id === selection.id) : undefined;
  const name = (id: string) => fsm.states.find((s) => s.id === id)?.name ?? "?";
  const pick = (type: "state" | "transition", id: string) => machine.current?.select({ type, id }, true);
  const setState = (patch: Partial<State>) => state && updateFsm({ ...fsm, states: fsm.states.map((s) => (s.id === state.id ? { ...s, ...patch } : s)) });
  const setWay = (patch: Partial<Transition>) => transition && updateFsm({ ...fsm, transitions: fsm.transitions.map((t) => (t.id === transition.id ? { ...t, ...patch } : t)) });
  const found = faults(fsm);

  const key = (event: KeyboardEvent) => {
    if ((event.target as HTMLElement).closest("input, textarea, select") || ((event.target as HTMLElement).closest("button") && ["Enter", " ", "Tab"].includes(event.key))) return;
    if (machine.current?.key(event.nativeEvent, only || (outline.open && focus.current === "outline"))) event.preventDefault();
  };
  const menu = (event: MouseEvent) => {
    const m = machine.current;
    if (!m) return;
    const on = m.at(event.target as Node), at = m.drawing.gui.get_absolute_pos(event);
    m.select(on);
    const items: MenuItem[] = on.type === "state" ? [name(on.id!), { label: "Start here", run: () => run({ do: "set_initial", state: on.id }), off: fsm.states.find((s) => s.id === on.id)?.initial },
      { label: "Transition from here", run: () => { m.way(); }, keys: "T" }, null, { label: "Delete", danger: true, keys: "Del", run: () => m.remove() }]
      : on.type === "transition" ? [{ label: "Asked earlier", run: () => run({ do: "move", transition: on.id, by: -1 }) }, { label: "Asked later", run: () => run({ do: "move", transition: on.id, by: 1 }) }, null, { label: "Delete", danger: true, keys: "Del", run: () => m.remove() }]
      : [{ label: "State here", keys: "S", run: () => m.drawing.place("state", at) }, { label: "Start mark here", keys: "I", off: Boolean(fsm.start || fsm.states.some((s) => s.initial)), run: () => m.drawing.place("initial", at) }, null,
        { label: "Arrange", run: () => run({ do: "arrange" }) }, { label: "Show all", keys: "F", run: () => m.drawing.fit() }];
    openMenu(event, items);
  };
  const view = only ? "outline" : outline.open ? "both" : "drawing";
  const show = (next: string) => { setOnly(next === "outline"); if (next !== "outline" && !narrow) outline.setOpen(next === "both"); };
  const wayRow = (t: Transition) => <button key={t.id} className="way" onClick={() => pick("transition", t.id)}><span>{labelOf(fsm, t)}</span><b>→ {name(t.to)}</b></button>;

  return (
    <div ref={root} className="chsm" data-view={view} data-narrow={narrow || undefined} tabIndex={-1} onKeyDown={key} style={{ gridTemplateColumns: only ? `0 0 minmax(0,1fr) auto ${side.px}px` : `minmax(0,1fr) auto ${outline.px}px auto ${side.px}px` }}>
      <section className="drawing-pane" tabIndex={0} aria-label="Drawing" onPointerDown={() => { focus.current = "drawing"; }} onContextMenu={menu}>
        <svg ref={paper} className="paper" width="100%" height="100%">
          <defs><path id="arrow" d="M 0 0 L 0.9 -0.4 L 0.9 0.4 Z" /></defs>
          <g className="drawing" transform="translate(10, 10) scale(10, 10)" />
        </svg>
        <div className="tools" role="toolbar" aria-label="Drawing tools" onContextMenu={(e) => e.stopPropagation()}>
          {TOOLS.map(([id, label, glyph]) => <button key={id} title={label} aria-label={label} aria-pressed={tool === id} onClick={() => machine.current?.tool(tool === id ? "" : id)}><Glyph>{glyph}</Glyph></button>)}
          <hr />
          <button title="Closer (Ctrl+wheel)" aria-label="Closer" onClick={() => machine.current?.drawing.zoom(1.25)}>+</button>
          <button title="Farther" aria-label="Farther" onClick={() => machine.current?.drawing.zoom(0.8)}>−</button>
          <button title="Show all (F)" aria-label="Show all" onClick={() => machine.current?.drawing.fit()}><Glyph><path d="M4 8V4h4m4 0h4v4m0 4v4h-4m-4 0H4v-4" /></Glyph></button>
          <button title="Arrange: draw it anew, in order" aria-label="Arrange" onClick={() => run({ do: "arrange" })}><Glyph><rect x="3" y="3" width="6" height="5" rx="1" /><rect x="11" y="12" width="6" height="5" rx="1" /><path d="M6 8v6h5" /></Glyph></button>
        </div>
        {!fsm.states.length && <div className="nothing"><p>Draw the first state: press <kbd>S</kbd>, or</p><ToolButton icon="plus" text primary label="Add a state" onClick={() => run({ do: "add_state" })} /></div>}
      </section>
      {outline.bar}
      <section className="outline-pane" aria-label="Outline" hidden={!only && !outline.open} onPointerDown={() => { focus.current = "outline"; }}>
        <div className="outline-tools" role="toolbar" aria-label="Outline tools">
          <button onClick={() => run({ do: "add_state", after: state?.id })}>+ State</button>
          <button onClick={() => machine.current?.way()} title="From the selected state (T); drag its arrow to the goal">+ Transition</button>
          <span className="sep" />
          {([["↑", "up", "Up (Alt+↑)"], ["↓", "down", "Down (Alt+↓)"], ["✕", "delete", "Delete"]] as const).map(([sign, command, label]) => <button key={command} title={label} aria-label={label} disabled={!selection.type} onClick={() => void machine.current?.linear.run(command)}>{sign}</button>)}
        </div>
        <div ref={list} className="outline" tabIndex={0} />
      </section>
      {side.bar}
      <div ref={panel} className="panel" hidden={!side.open}>
        <div className="view-switch" role="radiogroup" aria-label="View">
          {[["drawing", "Drawing"], ["both", "Both"], ["outline", "Outline"]].filter(([id]) => !narrow || id !== "both").map(([id, label]) => <button key={id} role="radio" aria-checked={view === id} onClick={() => show(id)}>{label}</button>)}
        </div>
        {note && <p className="warn-text" role="status">{note}</p>}
        {state ? <>
          <h3>State</h3>
          <label>Name<input data-first className="mono" value={state.name} onChange={(e) => setState({ name: e.target.value })} /></label>
          {(["entry", "during", "exit"] as const).map((field) => <label key={field}>{{ entry: "entry/ on every way in", during: "do/ while in it", exit: "exit/ on every way out" }[field]}
            <textarea className="mono" rows={2} spellCheck={false} value={state[field] ?? ""} onChange={(e) => setState({ [field]: e.target.value || undefined })} /></label>)}
          <h4>Ways out, in the order asked</h4>
          {leaving(fsm, state.id).map(wayRow)}
          <div className="panel-buttons">
            <ToolButton icon="plus" text label="Transition" onClick={() => machine.current?.way()} />
            <ToolButton text label="Start here" disabled={state.initial} onClick={() => run({ do: "set_initial", state: state.id })} />
            <ToolButton icon="trash" text label="Delete" onClick={() => run({ do: "delete_state", state: state.id })} />
          </div>
        </> : transition ? <>
          <h3>{name(transition.from)} → {name(transition.to)}</h3>
          <label>Condition<input data-first className="mono" placeholder={leaving(fsm, transition.from).length > 1 ? "else" : "always"} value={transition.condition ?? ""} onChange={(e) => setWay({ condition: e.target.value })} /></label>
          <label>Action, when it is taken<textarea className="mono" rows={2} spellCheck={false} value={transition.action ?? ""} onChange={(e) => setWay({ action: e.target.value || undefined })} /></label>
          <label>Goal<select value={transition.to} onChange={(e) => run({ do: "retarget", transition: transition.id, end: e.target.value })}>{fsm.states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <div className="panel-buttons">
            <ToolButton text label="Asked earlier" onClick={() => run({ do: "move", transition: transition.id, by: -1 })} />
            <ToolButton text label="Asked later" onClick={() => run({ do: "move", transition: transition.id, by: 1 })} />
            <ToolButton icon="trash" text label="Delete" onClick={() => run({ do: "delete_transition", transition: transition.id })} />
          </div>
        </> : <>
          <h3>State machine</h3>
          {(module.fsms?.length ?? 0) > 1 && <label>Shown<select value={fsm.id} onChange={(e) => setWanted(e.target.value)}>{module.fsms!.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
          <label>Name<input className="mono" value={fsm.name} onChange={(e) => updateFsm({ ...fsm, name: e.target.value })} /></label>
          <label>Clock<input className="mono" value={fsm.clock} onChange={(e) => updateFsm({ ...fsm, clock: e.target.value })} /></label>
          <label>Reset<input className="mono" placeholder="none" value={fsm.reset ?? ""} onChange={(e) => updateFsm({ ...fsm, reset: e.target.value || undefined })} /></label>
          {fsm.reset && <div className="pair">
            <label>Active<select value={fsm.resetActive ?? "high"} onChange={(e) => updateFsm({ ...fsm, resetActive: e.target.value as "high" | "low" })}><option value="high">high</option><option value="low">low</option></select></label>
            <label>Works<select value={fsm.resetAsync ? "at once" : "at the clock"} onChange={(e) => updateFsm({ ...fsm, resetAsync: e.target.value === "at once" })}><option>at once</option><option>at the clock</option></select></label>
          </div>}
          <p className="small muted">{fsm.states.length} states, {fsm.transitions.length} transitions. In HDL: {fsm.name}_state.</p>
        </>}
        {(found.length > 0 || module.language === "vhdl") && <>
          <h4>Checks</h4>
          {module.language === "vhdl" && <p className="small warn-text">The VHDL that is generated has no state machines yet; make this component SystemVerilog.</p>}
          {found.map((f, i) => <button key={i} className={`fault ${f.level}`} onClick={() => fsm.states.some((s) => s.id === f.id) ? pick("state", f.id) : fsm.transitions.some((t) => t.id === f.id) && pick("transition", f.id)}>{f.text}</button>)}
        </>}
        <details><summary>Mouse and keys</summary><dl>{KEYS.map(([k, t]) => <div key={k}><dt>{k}</dt><dd>{t}</dd></div>)}</dl></details>
      </div>
    </div>
  );
}
