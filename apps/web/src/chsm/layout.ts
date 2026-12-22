// Places the states of a machine and routes its transitions: CHSM's layout.py for machines without states inside of states.
export type Side = "left" | "right" | "top" | "bottom" | "all";
export type XY = [number, number];
export type DrawnState = { pos: XY; size: XY; title: string; text: string[]; connectors: string[]; parent: string | null; children: string[]; type: "normal" | "initial" | "top" };
export type Connector = { parent: string | null; offset: number; side: Side; dir: "in" | "out"; transition: string };
export type DrawnTransition = { start: string; end: string; vertices: XY[]; label: string; label_offset: XY; label_anchor: number; label_pos: XY };
export type Drawing = { states: Record<string, DrawnState>; connectors: Record<string, Connector>; transitions: Record<string, DrawnTransition>; notes: Record<string, string>; view: { translate: XY; scale: number } };

export const TOP = "__top__";
const ROW = 2, GAP = 6, EDGE = 3, CHARACTER = 0.72, LABEL: XY = [0.5, -0.4];
type Box = [number, number, number, number];

export const box = ({ pos: [x, y], size: [w, h], type }: DrawnState): Box => (type === "initial" ? [x - 1, y - 1, x + 1, y + 1] : [x, y, x + w, y + h]);
const overlap = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** The size that shows all of the text. */
export const smallest = (s: DrawnState): XY => [Math.max(10, Math.ceil(Math.max(s.title.length + 2, ...s.text.map((t) => t.length)) * 0.95) + 2), ROW * (s.text.length + 2)];
export const ends = (d: Drawing, t: DrawnTransition): [string, string] => [d.connectors[t.start].parent!, d.connectors[t.end].parent!];
const normal = (d: Drawing) => d.states[TOP].children.filter((c) => d.states[c].type === "normal");

/** Where a connector is. */
export function anchor(d: Drawing, connector: string): XY {
  const { side, offset, parent } = d.connectors[connector], { pos: [x, y], size: [w, h] } = d.states[parent!];
  return side === "left" ? [x, y + offset] : side === "right" ? [x + w, y + offset] : side === "top" ? [x + offset, y] : side === "bottom" ? [x + offset, y + h] : [x, y];
}

/** Puts the label on the longest horizontal piece. */
function label(t: DrawnTransition): void {
  let best = 0, length = -1;
  t.vertices.slice(1).forEach((b, i) => { const a = t.vertices[i]; if (a[1] === b[1] && Math.abs(a[0] - b[0]) > length) { best = i; length = Math.abs(a[0] - b[0]); } });
  const a = t.vertices[best], x = Math.min(a[0], t.vertices[best + 1][0]) + LABEL[0];
  t.label_anchor = best;
  t.label_offset = [x - a[0], LABEL[1]];
  t.label_pos = [x, a[1] + LABEL[1]];
}

/** Keeps a transition at its connectors, the way the editor does it when a state is dragged. */
function follow(d: Drawing, key: string): void {
  const t = d.transitions[key], v = t.vertices, last = v.length - 1;
  for (const [at, beside, connector] of [[0, 1, t.start], [last, last - 1, t.end]] as const) {
    const point = anchor(d, connector), { side } = d.connectors[connector];
    if (point[0] === v[at][0] && point[1] === v[at][1]) continue;
    v[at] = point;
    v[beside] = side === "left" || side === "right" ? [v[beside][0], point[1]] : side === "all" ? [...point] : [point[0], v[beside][1]];
  }
  if (v.some((b, i) => i && v[i - 1][0] !== b[0] && v[i - 1][1] !== b[1])) route(d, key); else label(t);
}

/** Puts a connector to a side of a state, where there is room. */
function connect(d: Drawing, key: string, state: string, side: Side): void {
  const c = d.connectors[key], s = d.states[state], old = d.states[c.parent ?? ""];
  if (old) old.connectors = old.connectors.filter((k) => k !== key);
  if (s.type === "initial") side = "all";
  const length = side === "left" || side === "right" ? s.size[1] : s.size[0], middle = length / 2;
  const taken = s.connectors.map((k) => d.connectors[k]).filter((o) => o.side === side).map((o) => o.offset);
  let best = Math.floor(middle), room = -1;
  for (let o = 1; o < length; o++) {
    if (taken.includes(o)) continue;
    const r = Math.min(2, ...taken.map((u) => Math.abs(o - u)));
    if (r > room || (r === room && Math.abs(o - middle) < Math.abs(best - middle))) { best = o; room = r; }
  }
  Object.assign(c, { parent: state, side, offset: side === "all" ? 0 : best });
  s.connectors.push(key);
}

/** The sides that look at each other. */
function sides(d: Drawing, a: string, b: string): [Side, Side] {
  if (a === b) return ["right", "right"];
  const [ax1, ay1, ax2, ay2] = box(d.states[a]), [bx1, by1, bx2, by2] = box(d.states[b]);
  const ways: [number, Side, Side][] = [[bx1 - ax2, "right", "left"], [ax1 - bx2, "left", "right"], [by1 - ay2, "bottom", "top"], [ay1 - by2, "top", "bottom"]];
  const [, from, to] = ways.reduce((m, w) => (w[0] > m[0] ? w : m));
  return [from, to];
}

const STEPS: XY[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];                // the opposite of step i is step i ^ 1
const OUT: Record<Side, number> = { right: 0, left: 1, bottom: 2, top: 3, all: -1 };

/** What is nearest first; equal ones in the order they came. */
class Queue {
  private a: [number, number, number][] = [];
  private count = 0;
  private less(i: number, j: number) { const [p, q] = [this.a[i], this.a[j]]; return p[0] < q[0] || (p[0] === q[0] && p[1] < q[1]); }
  private swap(i: number, j: number) { [this.a[i], this.a[j]] = [this.a[j], this.a[i]]; }
  push(price: number, node: number) {
    let i = this.a.push([price, this.count++, node]) - 1;
    while (i && this.less(i, (i - 1) >> 1)) { this.swap(i, (i - 1) >> 1); i = (i - 1) >> 1; }
  }
  pop(): number | undefined {
    if (!this.a.length) return undefined;
    this.swap(0, this.a.length - 1);
    const node = this.a.pop()![2];
    for (let i = 0; ;) {
      let m = i;
      for (const c of [2 * i + 1, 2 * i + 2]) if (c < this.a.length && this.less(c, m)) m = c;
      if (m === i) return node;
      this.swap(i, m); i = m;
    }
  }
}

/** A path of horizontal and vertical pieces around the states. */
export function route(d: Drawing, key: string): void {
  const t = d.transitions[key], start = anchor(d, t.start), end = anchor(d, t.end);
  const from = d.connectors[t.start].side, to = d.connectors[t.end].side, out = OUT[from], into = OUT[to];
  const all = Object.values(d.states).filter((s) => s.type !== "top").map(box);
  const low = [0, 1].map((i) => Math.min(...all.map((b) => b[i]), start[i], end[i]) - GAP), high = [0, 1].map((i) => Math.max(...all.map((b) => b[i + 2]), start[i], end[i]) + GAP);
  const wide = high[0] - low[0] + 1, tall = high[1] - low[1] + 1, inside = (x: number, y: number) => x >= low[0] && x <= high[0] && y >= low[1] && y <= high[1];
  const cell = (x: number, y: number) => (y - low[1]) * wide + x - low[0];
  const blocked = new Uint8Array(wide * tall), lines = new Uint8Array(wide * tall);            // lines: 1 horizontal, 2 vertical
  for (const [x1, y1, x2, y2] of all) for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) blocked[cell(x, y)] = 1;
  for (const [other, o] of Object.entries(d.transitions)) if (other !== key) o.vertices.slice(1).forEach(([x2, y2], i) => {
    const [x, y] = o.vertices[i], sx = Math.sign(x2 - x), sy = Math.sign(y2 - y);
    for (let n = 0; n <= Math.abs(x2 - x) + Math.abs(y2 - y); n++) if (inside(x + sx * n, y + sy * n)) lines[cell(x + sx * n, y + sy * n)] = sx ? 1 : 2;
  });
  const step = ([x, y]: XY, way: number): XY => (way < 0 ? [x, y] : [x + STEPS[way][0], y + STEPS[way][1]]);
  const first = step(start, out), goal = step(end, into);
  for (const p of [first, goal, start, end]) blocked[cell(...p)] = 0;
  const cost = new Float64Array(wide * tall * 5).fill(Infinity), came = new Int32Array(wide * tall * 5).fill(-1), queue = new Queue();
  const node = (x: number, y: number, way: number) => cell(x, y) * 5 + way + 1;
  const begin = node(...first, out), target = cell(...goal);
  cost[begin] = 0; queue.push(0, begin);
  let done = -1;
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    const c = Math.floor(n / 5), way = (n % 5) - 1, x = (c % wide) + low[0], y = Math.floor(c / wide) + low[1];
    if (c === target) { done = n; break; }
    for (let s = 0; s < 4; s++) {
      if (way >= 0 && s === (way ^ 1)) continue;
      const [nx, ny] = step([x, y], s);
      if (!inside(nx, ny)) continue;
      const at = cell(nx, ny), flat = s < 2;
      if (blocked[at] || (at === target && s === into)) continue;       // the second: it would come from behind
      const near = flat ? [-1, 1].filter((q) => inside(nx, ny + q) && lines[cell(nx, ny + q)] === 1).length : 0;      // room for the labels
      const line = lines[at], turn = way >= 0 && s !== way;
      const price = cost[n] + 1 + 0.8 * near + (turn ? 4 : 0) + (!line ? 0 : line === (flat ? 1 : 2) ? 12 : 1.5) + (at === target && into >= 0 && s !== (into ^ 1) ? 4 : 0);
      const next = at * 5 + s + 1;
      if (price < cost[next]) { cost[next] = price; came[next] = n; queue.push(price + Math.abs(goal[0] - nx) + Math.abs(goal[1] - ny), next); }
    }
  }
  let path: XY[];
  if (done < 0) {
    const mx = Math.floor((start[0] + end[0]) / 2), my = Math.floor((start[1] + end[1]) / 2), a = out === 0 || out === 1, b = into === 0 || into === 1;
    path = a && b ? [start, [mx, start[1]], [mx, end[1]], end] : !a && !b ? [start, [start[0], my], [end[0], my], end] : a ? [start, [end[0], start[1]], [end[0], start[1]], end] : [start, [start[0], end[1]], [start[0], end[1]], end];
  } else {
    const points: XY[] = [end];
    for (let n = done; n >= 0; n = came[n]) { const c = Math.floor(n / 5); points.push([(c % wide) + low[0], Math.floor(c / wide) + low[1]]); }
    points.push(start);
    path = points.reverse().filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1])
      .filter((p, i, a) => !i || i === a.length - 1 || !((a[i - 1][0] === p[0] && p[0] === a[i + 1][0]) || (a[i - 1][1] === p[1] && p[1] === a[i + 1][1])));
  }
  while (path.length < 4) {                                            // the editor wants a piece at each end and one between
    const i = path.length >> 1;
    path.splice(i, 0, path.length === 3 ? [...path[i]] : [Math.floor((path[0][0] + path[1][0]) / 2), Math.floor((path[0][1] + path[1][1]) / 2)]);
  }
  t.vertices = path.map((p) => [...p]);
  label(t);
}

/** Connects a transition to two states and routes it. */
export function join(d: Drawing, key: string, start: string, end: string): void {
  const [a, b] = sides(d, start, end), t = d.transitions[key];
  connect(d, t.start, start, a);
  connect(d, t.end, end, b);
  route(d, key);
}

function moved(d: Drawing, key: string, dx: number, dy: number): void {
  if (!dx && !dy) return;
  const s = d.states[key];
  s.pos = [s.pos[0] + dx, s.pos[1] + dy];
  for (const [id, t] of Object.entries(d.transitions)) {
    const [a, b] = ends(d, t);
    if (a === key && b === key) { t.vertices = t.vertices.map(([x, y]) => [x + dx, y + dy]); t.label_pos = [t.label_pos[0] + dx, t.label_pos[1] + dy]; }
    else if (a === key || b === key) follow(d, id);
  }
}

/** Leads lines that do not end at their connectors there. */
export function mend(d: Drawing): void {
  for (const [key, t] of Object.entries(d.transitions)) {
    const first = anchor(d, t.start), last = anchor(d, t.end), end = t.vertices[t.vertices.length - 1];
    if (String(first) !== String(t.vertices[0]) || String(last) !== String(end)) route(d, key);
  }
}

/** Moves states that lie on each other apart; true when there were any. */
export function apart(d: Drawing): boolean {
  const keys = normal(d);
  let any = false;
  for (let turn = 0; turn < keys.length; turn++) {
    let again = false;
    keys.forEach((a, i) => { for (const b of keys.slice(i + 1)) if (overlap(box(d.states[a]), box(d.states[b]))) {
      const [first, second] = [a, b].sort((p, q) => d.states[p].pos[1] - d.states[q].pos[1] || d.states[p].pos[0] - d.states[q].pos[0]);
      moved(d, second, 0, box(d.states[first])[3] - d.states[second].pos[1] + GAP);
      again = any = true;
    } });
    if (!again) break;
  }
  return any;
}

/** Makes a state as large as its text needs and moves its neighbours out of the way. */
export function grow(d: Drawing, key: string): void {
  const s = d.states[key], [x, y, x2, y2] = box(s), need = smallest(s), size: XY = [Math.max(s.size[0], need[0]), Math.max(s.size[1], need[1])];
  if (size[0] === s.size[0] && size[1] === s.size[1]) return;
  s.size = size;
  const grown: Box = [x - 1, y - 1, x + size[0] + GAP - 1, y + size[1] + GAP - 1];
  for (const other of normal(d)) {
    const [ox, oy] = d.states[other].pos;
    if (other !== key && overlap(grown, box(d.states[other])) && !overlap([x, y, x2, y2], box(d.states[other]))) moved(d, other, ox >= x2 ? grown[2] - ox : 0, ox >= x2 ? 0 : grown[3] - oy);
  }
  for (const c of s.connectors) follow(d, d.connectors[c].transition);
  apart(d);
}

/** A free place for a state: beside or below the others. */
export function place(d: Drawing, key: string): void {
  const s = d.states[key], others = d.states[TOP].children.filter((c) => c !== key).map((c) => box(d.states[c])), [w, h] = s.size;
  const left = Math.min(...others.map((o) => o[0]), others.length ? Infinity : 4), top = Math.min(...others.map((o) => o[1]), others.length ? Infinity : 4);
  const right = Math.max(left, ...others.map((o) => o[2])) + 40, bottom = Math.max(top, ...others.map((o) => o[3]));
  for (let y = top; y <= bottom; y += 2) for (let x = left; x <= right - w; x += 2)
    if (!others.some((o) => overlap([x - GAP, y - EDGE, x + w + GAP, y + h + EDGE], o))) return moved(d, key, x - s.pos[0], y - s.pos[1]);
  moved(d, key, left - s.pos[0], bottom + GAP - s.pos[1]);
}

/** Draws the whole machine anew: rows in the order in which the states are reached. */
export function arrange(d: Drawing): void {
  const keys = normal(d), marks = d.states[TOP].children.filter((c) => d.states[c].type === "initial"), wanted = Object.entries(d.transitions).map(([k, t]) => [k, ...ends(d, t)] as const);
  const order: string[] = [], links = new Map<string, number>();
  const visit = (id: string) => { if (order.includes(id) || !keys.includes(id)) return; order.push(id); for (const [, a, b] of wanted) if (a === id) visit(b); };
  for (const [, a, b] of wanted) if (marks.includes(a)) visit(b);
  keys.forEach(visit);
  for (const [, a, b] of wanted) for (const e of [a, b]) links.set(e, (links.get(e) ?? 0) + 1);
  for (const key of d.states[TOP].children) d.states[key].connectors = [];
  for (const c of Object.values(d.connectors)) c.parent = null;
  for (const t of Object.values(d.transitions)) t.vertices = [];       // nothing drawn yet that a route would have to avoid
  const texts = wanted.filter(([, a, b]) => a !== b).map(([k]) => d.transitions[k].label.length), wide = Math.max(GAP, Math.min(36, Math.ceil(Math.max(0, ...texts) * CHARACTER) + 4));
  const columns = keys.length === 2 ? 2 : Math.max(1, Math.ceil(Math.sqrt(keys.length))), x0 = EDGE + 3, y0 = EDGE + (marks.length ? 4 : 1);
  let x = x0, y = y0, deep = 0;
  order.forEach((key, i) => {
    const s = d.states[key], [w, h] = smallest(s);
    s.size = [w, Math.max(h, Math.min(60, 2 * (links.get(key) ?? 0) + 2))];
    if (i && i % columns === 0) { x = x0; y += deep + GAP + Math.min(8, texts.length); deep = 0; }
    s.pos = [x, y];
    x += s.size[0] + wide;
    deep = Math.max(deep, s.size[1]);
  });
  for (const mark of marks) d.states[mark].pos = [x0 + 2, y0 - 4];
  const far = (a: string, b: string) => (marks.includes(a) ? -1 : Math.abs(d.states[a].pos[0] - d.states[b].pos[0]) + Math.abs(d.states[a].pos[1] - d.states[b].pos[1]));
  for (const [key, a, b] of [...wanted].sort((p, q) => far(p[1], p[2]) - far(q[1], q[2]))) join(d, key, a, b);
}
