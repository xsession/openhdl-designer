import { describe, expect, it } from 'vitest';
import { arrange, freeSpot, overlapping, spread, type Box } from '../src/lib/arrange';

const box = (id: string, x: number, y: number, height = 200, width = 250): Box => ({ id, x, y, width, height });
const put = (boxes: Box[], at: Map<string, { x: number; y: number }>) => boxes.map((b) => ({ ...b, ...at.get(b.id)! }));

describe('block diagram placement', () => {
  it('leaves a drawing without overlaps alone', () => {
    const boxes = [box('a', 200, 0), box('b', 500, 0), box('c', 200, 300)];
    expect(put(boxes, spread(boxes))).toEqual(boxes);
  });
  it('moves the boxes of an imported design apart and keeps their columns', () => {   // the steps an importer uses, with tall components
    const boxes = [box('core', 2090, 86, 700), box('jtag', 1410, 86, 500, 380), box('sram', 1410, 306, 300), box('plic', 1750, 86, 380), box('bus', 1860, 450, 1300, 420), box('rst', 1750, 306, 170)];
    expect(overlapping(boxes)).toBe(true);
    const after = put(boxes, spread(boxes));
    expect(overlapping(after)).toBe(false);
    const x = (id: string) => after.find((b) => b.id === id)!.x;
    expect(x('jtag')).toBe(x('sram')); expect(x('plic')).toBe(x('rst'));
    expect(x('jtag') < x('plic') && x('plic') < x('bus') && x('bus') < x('core')).toBe(true);
  });
  it('keeps boxes right of the inputs', () => { const boxes = [box('a', 0, 0), box('b', 0, 900)]; expect(spread(boxes, 190).get('a')!.x).toBe(190); });
  it('puts a dropped box on the nearest free place', () => {
    const others = [box('a', 200, 0), box('b', 600, 0)], dropped = box('c', 210, 150);
    const at = freeSpot(dropped, others);
    expect(overlapping([...others, { ...dropped, ...at }])).toBe(false);
    expect(Math.hypot(at.x - 210, at.y - 150)).toBeLessThan(100);
    expect(freeSpot(box('c', 210, 500), others)).toEqual({ x: 210, y: 500 });
  });
  it('arranges along the data flow, with loops and any height', () => {
    const boxes = [box('mem', 0, 0, 900), box('cpu', 0, 0, 500), box('bus', 0, 0, 1400), box('uart', 0, 0), box('alone', 0, 0)];
    const at = arrange(boxes, [['cpu', 'bus'], ['cpu', 'bus'], ['bus', 'cpu'], ['bus', 'mem'], ['bus', 'mem'], ['mem', 'bus'], ['bus', 'uart'], ['uart', 'cpu'], ['cpu', 'cpu']], { x: 260, y: 40 });
    expect(overlapping(put(boxes, at))).toBe(false);
    expect(at.get('cpu')!.x < at.get('bus')!.x && at.get('bus')!.x < at.get('mem')!.x).toBe(true);
    expect(at.get('uart')!.x).toBe(at.get('mem')!.x);
  });
});
