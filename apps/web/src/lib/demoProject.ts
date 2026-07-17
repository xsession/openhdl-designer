import type { ProjectModel } from "@openhdl/model";

export const demoProject: ProjectModel = {
  schemaVersion: 2,
  name: "counter-demo",
  top: "counter",
  revision: 1,
  settings: {
    outputDirectory: "generated",
    defaultLanguage: "systemverilog",
    autoSave: true,
  },
  modules: [
    {
      schemaVersion: 2,
      id: "counter",
      name: "counter",
      language: "systemverilog",
      kind: "fsm",
      ports: [
        {
          id: "clk",
          name: "clk",
          direction: "input",
          type: "logic",
          side: "left",
        },
        {
          id: "rst",
          name: "rst_n",
          direction: "input",
          type: "logic",
          side: "left",
        },
        {
          id: "enable",
          name: "enable",
          direction: "input",
          type: "logic",
          side: "left",
        },
        {
          id: "q",
          name: "q",
          direction: "output",
          type: "logic",
          width: "8",
          side: "right",
        },
      ],
      instances: [],
      nets: [],
      generics: [],
      truthTables: [],
      textBlocks: [],
      fsms: [
        {
          id: "mode",
          name: "mode_fsm",
          clock: "clk",
          reset: "rst_n",
          resetActive: "low",
          resetAsync: true,
          states: [
            {
              id: "idle",
              name: "IDLE",
              position: { x: 120, y: 100 },
              initial: true,
            },
            {
              id: "count",
              name: "COUNTING",
              position: { x: 420, y: 100 },
            },
          ],
          transitions: [
            { id: "go", from: "idle", to: "count", condition: "enable" },
            { id: "stop", from: "count", to: "idle", condition: "!enable" },
          ],
        },
      ],
    },
  ],
};
