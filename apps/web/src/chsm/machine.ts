// Between the project's state machine and CHSM's drawing of it. The project's machine is what counts: names, conditions
// and statements are taken from it, only places and paths come back from the drawing.
import { createId, type Route, type State, type StateMachine, type Transition } from "@openhdl/model";
import { Model } from "./model.js";
import { TOP, anchor, arrange, ends, grow, join, place, smallest, type Drawing, type XY } from "./layout";

const MARK = "istate_start", START = "trans_start", PX = 10;
const flat = (text?: string) => (text ?? "").trim().replace(/\s+/g, " ");

// text ---------------------------------------------------------------------------------------------------
export const FIELDS = [["entry", "entry"], ["do", "during"], ["exit", "exit"]] as const;
/** The lines of a state's text, with the field that each one shows. */
export const rows = (s: State) => FIELDS.filter(([, f]) => flat(s[f])).map(([word, field]) => ({ field, text: `${word}/ ${flat(s[field])}` }));
/** Without a condition: what remains when no other is taken. */
export function labelOf(fsm: StateMachine, t: Transition): string {
  const condition = flat(t.condition), action = flat(t.action), alone = fsm.transitions.filter((o) => o.from === t.from).length === 1;
  return `${condition ? `[${condition}]` : alone ? "always" : "[else]"}${action ? `/ ${action}` : ""}`;
}
/** `[condition]/ action`; the brackets may be left out. */
export function parseLabel(label: string): { condition: string; action: string } {
  const text = label.trim();
  let cut = text.indexOf("/"), condition = cut < 0 ? text : text.slice(0, cut);
  if (text.startsWith("[")) {
    let depth = 0, at = 0;
    for (; at < text.length; at++) { if (text[at] === "[") depth++; if (text[at] === "]" && --depth === 0) break; }
    condition = text.slice(1, at);
    cut = text.indexOf("/", at);
  }
  condition = condition.trim();
  return { condition: condition === "else" || condition === "always" ? "" : condition, action: cut < 0 ? "" : text.slice(cut + 1).trim() };
}
/** The order in which the code asks for them. */
export const leaving = (fsm: StateMachine, state: string) => fsm.transitions.filter((t) => t.from === state)
  .sort((a, b) => Number(!flat(a.condition)) - Number(!flat(b.condition)) || (a.priority ?? 0) - (b.priority ?? 0));

/** What an empty label of the drawing's own would be; the same for every state and transition. */
export function sync(d: Drawing, fsm: StateMachine): void {
  for (const s of fsm.states) { const drawn = d.states[s.id]; if (drawn) { drawn.title = s.name; drawn.text = rows(s).map((r) => r.text); } }
  for (const t of fsm.transitions) if (d.transitions[t.id]) d.transitions[t.id].label = labelOf(fsm, t);
  for (const s of fsm.states) if (d.states[s.id]) grow(d, s.id);
}

// there and back -----------------------------------------------------------------------------------------
const link = (d: Drawing, key: string, label = "") => {
  for (const dir of ["out", "in"] as const) d.connectors[`${key}:${dir}`] = { parent: null, offset: 0, side: "left", dir, transition: key };
  d.transitions[key] = { start: `${key}:out`, end: `${key}:in`, vertices: [], label, label_offset: [0, 0], label_anchor: 0, label_pos: [0, 0] };
};
const add = (d: Drawing, key: string, type: "normal" | "initial", title: string, text: string[]) => {
  d.states[key] = { pos: [0, 0], size: [2, 2], title, text, connectors: [], parent: TOP, children: [], type };
  if (type === "normal") d.states[key].size = smallest(d.states[key]);
  d.states[TOP].children.push(key);
};

/** The outline lists the ways out of a state as the code asks for them. */
function inOrder(d: Drawing, fsm: StateMachine): Drawing {
  const asked = new Map(fsm.states.flatMap((s) => leaving(fsm, s.id)).map((t, i) => [t.id, i])), rank = (c: string) => asked.get(d.connectors[c].transition) ?? -1;
  for (const s of Object.values(d.states)) s.connectors.sort((a, b) => rank(a) - rank(b));
  return d;
}

export function draw(fsm: StateMachine): Drawing {
  const d: Drawing = { states: { [TOP]: { pos: [-1e8, -1e8], size: [2e8, 2e8], title: TOP, text: [], connectors: [], parent: null, children: [], type: "top" } }, connectors: {}, transitions: {}, notes: {}, view: { translate: [80, 30], scale: 10 } };
  const known = new Set(fsm.states.map((s) => s.id)), begin = fsm.states.find((s) => s.initial);
  if (begin || fsm.start) add(d, MARK, "initial", "", []);
  for (const s of fsm.states) add(d, s.id, "normal", s.name, rows(s).map((r) => r.text));
  if (begin) link(d, START);
  for (const s of fsm.states) for (const t of leaving(fsm, s.id)) if (known.has(t.to)) link(d, t.id, labelOf(fsm, t));
  const goals = new Map<string, [string, string, Route | undefined]>(fsm.transitions.filter((t) => d.transitions[t.id]).map((t) => [t.id, [t.from, t.to, t.route]]));
  if (begin) goals.set(START, [MARK, begin.id, fsm.start?.route]);

  const fresh = fsm.states.length > 0 && fsm.states.every((s) => !s.size);          // never drawn: from a file, from HDL
  for (const s of fsm.states) if (s.size || !fresh) Object.assign(d.states[s.id], { pos: [Math.round(s.position.x / PX), Math.round(s.position.y / PX)], ...(s.size ? { size: [...s.size] } : {}) });
  if (fsm.start) d.states[MARK].pos = [Math.round(fsm.start.position.x / PX), Math.round(fsm.start.position.y / PX)];
  if (fresh) {
    for (const [key, [a, b]] of goals) { d.connectors[`${key}:out`].parent = a; d.connectors[`${key}:in`].parent = b; }
    arrange(d);
    return inOrder(d, fsm);
  }
  if (begin && !fsm.start) place(d, MARK);
  const lost: string[] = [];
  for (const key of Object.keys(d.transitions)) {
    const [a, b, r] = goals.get(key)!, t = d.transitions[key];
    if (r) {
      for (const [c, state, end] of [[t.start, a, r.from], [t.end, b, r.to]] as const) { Object.assign(d.connectors[c], { parent: state, ...end }); d.states[state].connectors.push(c); }
      const [first, last] = [anchor(d, t.start), anchor(d, t.end)], [p, q] = [r.points[0], r.points[r.points.length - 1]], corner = r.points[r.label[0]];
      if (corner && r.points.length > 2 && String(first) === String(p) && String(last) === String(q)) {
        Object.assign(t, { vertices: r.points.map((v) => [...v]), label_anchor: r.label[0], label_offset: [r.label[1], r.label[2]], label_pos: [corner[0] + r.label[1], corner[1] + r.label[2]] });
        continue;
      }
      for (const [c, state] of [[t.start, a], [t.end, b]] as const) { d.connectors[c].parent = null; d.states[state].connectors = d.states[state].connectors.filter((k) => k !== c); }
    }
    lost.push(key);
  }
  const waiting = new Map(lost.map((key) => [key, d.transitions[key]]));            // grow and route look at drawn ones only
  for (const key of lost) delete d.transitions[key];
  for (const s of fsm.states) grow(d, s.id);
  for (const key of lost) { d.transitions[key] = waiting.get(key)!; const [a, b] = goals.get(key)!; join(d, key, a, b); }
  return inOrder(d, fsm);
}

const px = ([x, y]: XY) => ({ x: x * PX, y: y * PX });
const routeOf = (d: Drawing, key: string): Route => {
  const t = d.transitions[key], end = (c: string) => ({ side: d.connectors[c].side, offset: d.connectors[c].offset });
  return { points: t.vertices.map(([x, y]) => [x, y]), from: end(t.start), to: end(t.end), label: [t.label_anchor, t.label_offset[0], t.label_offset[1]] };
};

/** The project's machine with the places and paths of the drawing, and with what was drawn or deleted there. */
export function read(d: Drawing, fsm: StateMachine): StateMachine {
  const before = new Map(fsm.states.map((s) => [s.id, s])), old = new Map(fsm.transitions.map((t) => [t.id, t]));
  const top = d.states[TOP].children, mark = top.find((c) => d.states[c].type === "initial");
  const begin = Object.keys(d.transitions).find((key) => ends(d, d.transitions[key])[0] === mark), goal = begin && ends(d, d.transitions[begin])[1];
  const states = top.filter((c) => d.states[c].type === "normal").map((id): State => {
    const { initial, ...rest } = before.get(id) ?? { id, name: d.states[id].title, position: { x: 0, y: 0 } } as State;
    return { ...rest, position: px(d.states[id].pos), size: [...d.states[id].size], ...(id === goal ? { initial: true } : {}) };
  });
  const drawn = Object.keys(d.transitions).filter((key) => key !== begin);
  const transitions = [...fsm.transitions.filter((t) => d.transitions[t.id] || !before.has(t.to) || !before.has(t.from)).map((t) => t.id), ...drawn.filter((key) => !old.has(key))].map((id): Transition => {
    if (!d.transitions[id]) return old.get(id)!;                       // leads to no state: a fault to be seen, not to be lost
    const [from, to] = ends(d, d.transitions[id]), others = fsm.transitions.filter((t) => t.from === from && t.priority !== undefined);
    return { ...(old.get(id) ?? { id, ...(others.length ? { priority: Math.max(...others.map((t) => t.priority!)) + 1 } : {}) }), from, to, route: routeOf(d, id) };
  });
  const { start, ...rest } = fsm;
  return { ...rest, states, transitions, ...(mark ? { start: { position: px(d.states[mark].pos), ...(begin ? { route: routeOf(d, begin) } : {}) } } : {}) };
}

// names and faults ----------------------------------------------------------------------------------------
export const freeName = (fsm: StateMachine) => { let n = fsm.states.length; while (fsm.states.some((s) => s.name === `STATE_${n}`)) n++; return `STATE_${n}`; };
export type Fault = { id: string; level: "error" | "warning"; text: string };
export function faults(fsm: StateMachine): Fault[] {
  const out: Fault[] = [], begin = fsm.states.find((s) => s.initial), reached = new Set<string>(), ahead = begin ? [begin.id] : [];
  while (ahead.length) { const id = ahead.pop()!; if (!reached.has(id)) { reached.add(id); ahead.push(...fsm.transitions.filter((t) => t.from === id).map((t) => t.to)); } }
  if (fsm.states.length && !begin) out.push({ id: fsm.id, level: "warning", text: "No state is the first one: draw the start mark and lead it to a state." });
  for (const s of fsm.states) {
    if (!/^[A-Za-z_]\w*$/.test(s.name)) out.push({ id: s.id, level: "error", text: `"${s.name}" is no name for HDL: letters, digits and _ only.` });
    else if (fsm.states.some((o) => o !== s && o.name === s.name)) out.push({ id: s.id, level: "error", text: `Two states are called ${s.name}.` });
    if (begin && !reached.has(s.id)) out.push({ id: s.id, level: "warning", text: `No transition leads to ${s.name}.` });
    leaving(fsm, s.id).filter((t) => !flat(t.condition)).slice(1).forEach((t) => out.push({ id: t.id, level: "warning", text: `${s.name} has more than one transition without a condition; this one is never taken.` }));
  }
  for (const t of fsm.transitions) if (!fsm.states.some((s) => s.id === t.to) || !fsm.states.some((s) => s.id === t.from)) out.push({ id: t.id, level: "error", text: "A transition leads to a state that is not there." });
  return out;
}

// edits ---------------------------------------------------------------------------------------------------
export type Edit = { do: string; state?: string; transition?: string; parent?: string; before?: string; after?: string; start?: string; end?: string; label?: string; title?: string; text?: string; line?: number; by?: number };
const swap = <T,>(list: T[], a: number, b: number) => { const out = [...list]; [out[a], out[b]] = [out[b], out[a]]; return out; };

/** The edits of the outline. `d` follows; the answer is the changed machine and what to select. */
export function edit(d: Drawing, fsm: StateMachine, c: Edit): { fsm: StateMachine; select: string } {
  const change = <T extends { id: string }>(list: T[], id: string, patch: Partial<T>) => list.map((e) => (e.id === id ? { ...e, ...patch } : e));
  const done = (next: StateMachine, select = "") => { sync(d, next); return { fsm: read(d, next), select }; };
  const model = new Model(d), state = fsm.states.find((s) => s.id === c.state), transition = fsm.transitions.find((t) => t.id === c.transition);
  const begin = (id: string) => {
    if (!d.states[TOP].children.some((k) => d.states[k].type === "initial")) { add(d, MARK, "initial", "", []); place(d, MARK); }
    const mark = d.states[TOP].children.find((k) => d.states[k].type === "initial")!, key = Object.keys(d.transitions).find((k) => ends(d, d.transitions[k])[0] === mark) ?? START;
    if (!d.transitions[key]) link(d, key);
    join(d, key, mark, id);
  };
  switch (c.do) {
    case "add_state": {
      const id = createId();
      add(d, id, "normal", freeName(fsm), []);
      place(d, id);
      const { children } = d.states[TOP];
      if (c.after && children.includes(c.after)) { children.pop(); children.splice(children.indexOf(c.after) + 1, 0, id); }
      if (!fsm.states.length) begin(id);
      return done(read(d, fsm), id);
    }
    case "rename": return done({ ...fsm, states: change(fsm.states, c.state!, { name: c.title!.trim() || state!.name }) }, c.state);
    case "delete_state": model.delete_state(c.state!); return done(read(d, fsm));
    case "set_initial": begin(c.state!); return done(read(d, fsm), c.state);
    case "add_transition": { const id = createId(); link(d, id); join(d, id, c.start!, c.end!); return done(read(d, fsm), id); }
    case "retarget":
      join(d, c.transition!, ends(d, d.transitions[c.transition!])[0], c.end!);
      return done(read(d, fsm), c.transition);
    case "set_label": return transition ? done({ ...fsm, transitions: change(fsm.transitions, transition.id, parseLabel(c.label!)) }, transition.id) : { fsm, select: "" };
    case "delete_transition": model.delete_transition(c.transition!); return done(read(d, fsm));
    case "set_row": {
      const row = rows(state!)[c.line!], text = c.text!.trim(), word = /^(entry|do|exit)\s*\/\s*/.exec(text);
      if (text && !word) throw new Error("A line in a state begins with entry/, do/ or exit/.");
      const field = word ? FIELDS.find(([w]) => w === word[1])![1] : row?.field;
      return field ? done({ ...fsm, states: change(fsm.states, state!.id, { ...(row ? { [row.field]: undefined } : {}), [field]: word ? text.slice(word[0].length) || undefined : undefined }) }, state!.id) : { fsm, select: c.state! };
    }
    case "move": {
      if (transition) {
        const list = leaving(fsm, transition.from), at = list.indexOf(transition), to = at + c.by!;
        if (!list[to] || !flat(list[to].condition) || !flat(transition.condition)) return { fsm, select: transition.id };       // "else" stays the last one
        const order = swap(list, at, to).map((t) => t.id);
        return { fsm: { ...fsm, transitions: fsm.transitions.map((t) => (t.from === transition.from ? { ...t, priority: order.indexOf(t.id) } : t)) }, select: transition.id };
      }
      const at = fsm.states.indexOf(state!), to = at + c.by!;
      return { fsm: fsm.states[to] && c.line === undefined ? { ...fsm, states: swap(fsm.states, at, to) } : fsm, select: c.state! };
    }
    case "set_parent": {                                               // dragged onto another one: before it
      const goal = c.before || (c.parent !== TOP ? c.parent : undefined), rest = fsm.states.filter((s) => s !== state), at = rest.findIndex((s) => s.id === goal);
      return { fsm: { ...fsm, states: goal ? [...rest.slice(0, at), state!, ...rest.slice(at)] : [...rest, state!] }, select: c.state! };
    }
    case "arrange": arrange(d); return done(read(d, fsm));
    default: throw new Error("A state machine in HDL has no states inside of states and no events of its own: conditions are asked at every clock.");
  }
}
