// Where the boxes of a block diagram go: no box lies on another, whatever their sizes.
export type Box = { id: string; x: number; y: number; width: number; height: number };
export type Place = { x: number; y: number };

export const GAP_X = 110, GAP_Y = 40;

const hits = (a: Box, b: Box, gap = 0) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
export const overlapping = (boxes: Box[], left = -Infinity) => boxes.some((a, i) => a.x < left || boxes.slice(i + 1).some((b) => hits(a, b)));

/** Boxes that lie on each other move apart; their columns and their order stay. A drawing without overlaps stays as it is. */
export function spread(boxes: Box[], left = -Infinity): Map<string, Place> {
  const out = new Map(boxes.map((b) => [b.id, { x: b.x, y: b.y }]));
  if (!overlapping(boxes, left)) return out;
  const columns: Box[][] = [];
  for (const b of [...boxes].sort((a, c) => a.x - c.x)) {
    const last = columns[columns.length - 1];
    if (last && b.x - last[0].x < 60) last.push(b); else columns.push([b]);
  }
  let end = left;
  for (const column of columns) {
    const x = Math.max(column[0].x, end);
    let y = -Infinity;
    for (const b of column.sort((a, c) => a.y - c.y)) { const at = Math.max(b.y, y); out.set(b.id, { x, y: at }); y = at + b.height + GAP_Y; }
    end = x + Math.max(...column.map((b) => b.width)) + GAP_X;
  }
  return out;
}

/** The free place nearest to where the box was put. */
export function freeSpot(box: Box, others: Box[], left = -Infinity, gap = 20): Place {
  const free = (x: number, y: number) => x >= left && !others.some((o) => hits({ ...box, x, y }, o, gap - 1));
  const x0 = Math.max(box.x, left);
  if (free(x0, box.y)) return { x: x0, y: box.y };
  const xs = [x0, ...others.flatMap((o) => [o.x - box.width - gap, o.x + o.width + gap])], ys = [box.y, ...others.flatMap((o) => [o.y - box.height - gap, o.y + o.height + gap])];
  let best: Place | undefined, far = Infinity;
  for (const x of xs) for (const y of ys) {
    const d = Math.hypot(x - box.x, y - box.y);
    if (d < far && free(x, y)) { best = { x, y }; far = d; }
  }
  return best ?? { x: x0, y: Math.max(...others.map((o) => o.y + o.height)) + gap };
}

/** Columns in the direction of the data flow. A pair joined both ways follows its majority; what closes a loop is left out. */
export function arrange(boxes: Box[], links: Array<[string, string]>, origin: Place): Map<string, Place> {
  const known = new Set(boxes.map((b) => b.id)), weight = new Map<string, Map<string, number>>(boxes.map((b) => [b.id, new Map()]));
  for (const [a, b] of links) if (a !== b && known.has(a) && known.has(b)) weight.get(a)!.set(b, (weight.get(a)!.get(b) ?? 0) + 1);
  const next = new Map(boxes.map((b) => [b.id, [...weight.get(b.id)!].filter(([to, n]) => { const back = weight.get(to)!.get(b.id) ?? 0; return n > back || (n === back && b.id < to); }).map(([to]) => to)]));
  const state = new Map<string, 1 | 2>(), order: string[] = [], before = new Map<string, string[]>(boxes.map((b) => [b.id, []]));
  const visit = (id: string) => {
    state.set(id, 1);
    for (const to of next.get(id)!) { if (state.get(to) === 1) continue; before.get(to)!.push(id); if (!state.has(to)) visit(to); }
    state.set(id, 2); order.unshift(id);
  };
  const entered = new Set([...next.values()].flat());
  for (const b of [...boxes.filter((x) => !entered.has(x.id)), ...boxes]) if (!state.has(b.id)) visit(b.id);
  const level = new Map<string, number>();
  for (const id of order) level.set(id, Math.max(-1, ...before.get(id)!.map((p) => level.get(p) ?? 0)) + 1);

  const out = new Map<string, Place>(), middle = new Map<string, number>();
  let x = origin.x;
  for (let l = 0; l <= Math.max(0, ...level.values()); l++) {
    const column = boxes.filter((b) => level.get(b.id) === l);
    if (!column.length) continue;
    const pull = (b: Box) => { const m = before.get(b.id)!.map((p) => middle.get(p)).filter((v): v is number => v !== undefined); return m.length ? m.reduce((s, v) => s + v, 0) / m.length : 0; };
    let y = origin.y;
    for (const b of column.map((box) => ({ box, p: pull(box) })).sort((a, c) => a.p - c.p).map((e) => e.box)) { out.set(b.id, { x, y }); middle.set(b.id, y + b.height / 2); y += b.height + GAP_Y; }
    x += Math.ceil((Math.max(...column.map((b) => b.width)) + GAP_X) / 10) * 10;
  }
  return out;
}
