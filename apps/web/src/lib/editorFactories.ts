import { createId, type StateMachine, type TruthTable } from "@openhdl/model";

export function newFsm(): StateMachine {
  return {
    id: createId(),
    name: "fsm",
    clock: "clk",
    states: [
      {
        id: createId(),
        name: "IDLE",
        position: { x: 100, y: 100 },
        initial: true,
      },
    ],
    transitions: [],
  };
}

export function newTable(): TruthTable {
  return {
    id: createId(),
    name: "logic_table",
    inputs: ["a", "b"],
    outputs: ["y"],
    rows: [{ id: createId(), values: { a: "0", b: "0", y: "0" } }],
  };
}
