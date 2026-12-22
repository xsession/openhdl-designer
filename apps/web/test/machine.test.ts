import { expect, it } from "vitest";
import { demoSoc, type StateMachine } from "@openhdl/model";
import { generateSystemVerilogFsm } from "@openhdl/hdl";
import { box, type Drawing } from "../src/chsm/layout";
import { draw, edit, faults, leaving, parseLabel, read } from "../src/chsm/machine";

const boot = demoSoc().modules.flatMap((m) => m.fsms ?? [])[0];
const ring = (n: number): StateMachine => ({ id: "f", name: "ring", clock: "clk", states: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `S${i}`, position: { x: 0, y: 0 }, ...(i ? {} : { initial: true }) })),
  transitions: Array.from({ length: n * 2 }, (_, i) => ({ id: `t${i}`, from: `s${i % n}`, to: `s${(i < n ? i + 1 : i * 3) % n}`, ...(i < n ? { condition: `go[${i}]` } : {}) })) });
const sound = (d: Drawing) => {
  const states = Object.values(d.states).filter((s) => s.type === "normal").map(box);
  states.forEach((a, i) => states.slice(i + 1).forEach((b) => expect(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]).toBe(false)));
  for (const t of Object.values(d.transitions)) {
    expect(t.vertices.length).toBeGreaterThanOrEqual(4);
    t.vertices.slice(1).forEach(([x, y], i) => {
      const [a, b] = t.vertices[i];
      expect(a === x || b === y).toBe(true);
      for (const s of states) expect(Math.max(a, x) > s[0] && Math.min(a, x) < s[2] && Math.max(b, y) > s[1] && Math.min(b, y) < s[3]).toBe(false);      // through no state
    });
  }
};

it("draws a machine that was never drawn: nothing overlaps, no line runs through a state", () => { sound(draw(boot)); sound(draw(ring(12))); });
it("comes back from its drawing unchanged but for the places", () => {
  const once = read(draw(boot), boot), strip = (f: StateMachine) => ({ ...f, start: undefined, states: f.states.map(({ size, position, ...s }) => s), transitions: f.transitions.map(({ route, ...t }) => t) });
  expect(strip(once)).toEqual(strip(boot));
  expect(read(draw(once), once)).toEqual(once);
  expect(generateSystemVerilogFsm(once)).toBe(generateSystemVerilogFsm(boot));
});
it("reads labels", () => {
  expect(parseLabel("[a[3] && !b]/ x = 1;")).toEqual({ condition: "a[3] && !b", action: "x = 1;" });
  expect(parseLabel("ready / y = 2;")).toEqual({ condition: "ready", action: "y = 2;" });
  expect(parseLabel("[else]")).toEqual({ condition: "", action: "" });
});
it("edits: a new state, a way to it, its text, its order, and away again", () => {
  const step = (f: StateMachine, c: Parameters<typeof edit>[2]) => { const d = draw(f), out = edit(d, f, c); sound(draw(out.fsm)); return out; };
  const a = step(boot, { do: "add_state" }), way = step(a.fsm, { do: "add_transition", start: boot.states[2].id, end: a.select });
  let f = step(way.fsm, { do: "set_label", transition: way.select, label: "pslverr/ bad = 1'b1" }).fsm;
  expect(f.transitions.find((t) => t.id === way.select)).toMatchObject({ condition: "pslverr", action: "bad = 1'b1" });
  f = step(f, { do: "move", transition: way.select, by: -1 }).fsm;
  expect(leaving(f, boot.states[2].id)[0].id).toBe(way.select);
  f = step(f, { do: "set_row", state: a.select, line: 9, text: "entry/ a_very_long_signal_name_that_needs_room <= 1'b1;" }).fsm;
  f = step(f, { do: "set_initial", state: a.select }).fsm;
  expect(f.states.filter((s) => s.initial).map((s) => s.id)).toEqual([a.select]);
  f = step(f, { do: "delete_state", state: a.select }).fsm;
  expect([f.states.length, f.transitions.length, f.states.some((s) => s.initial)]).toEqual([boot.states.length, boot.transitions.length, false]);
  expect(faults(f)[0].text).toMatch(/first one/);
  expect(() => step(boot, { do: "indent", state: boot.states[1].id })).toThrow(/inside/);
});
it("writes entry, exit and actions into the transitions, and no latches", () => {
  const f = ring(2);
  f.states[0].exit = "a = 1'b1"; f.states[1].entry = "b[2] = 1'b1;"; f.states[1].during = "if (x == 1) c = d;"; f.transitions[0].action = "e = 2'd1;";
  const text = generateSystemVerilogFsm(f);
  expect(text).toContain("if (go[0]) begin ring_next = S1; a = 1'b1; e = 2'd1; b[2] = 1'b1; end");
  for (const name of ["a", "b", "c", "e"]) expect(text).toContain(`    ${name} = '0;\n`);
  expect(text).not.toContain("x = '0");
});
it("lists the ways out as the code asks for them, whatever was drawn first", () => {
  const f = ring(3), d = draw(f), at = d.states.s0.connectors.map((c) => d.connectors[c]).filter((c) => c.dir === "out").map((c) => c.transition);
  expect(at).toEqual(leaving(f, "s0").map((t) => t.id));
  const later = { ...read(d, f), transitions: read(d, f).transitions.map((t) => (t.id === "t0" ? { ...t, route: undefined } : t)) }, again = draw(later);
  expect(again.states.s0.connectors.map((c) => again.connectors[c]).filter((c) => c.dir === "out").map((c) => c.transition)).toEqual(leaving(f, "s0").map((t) => t.id));
});
