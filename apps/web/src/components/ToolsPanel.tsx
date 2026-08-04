import { useState } from "react";
import type { ProjectModel } from "@openhdl/model";
import { api } from "../lib/api";

export function ToolsPanel({ project }: { project: ProjectModel }) {
  const [result, setResult] = useState("");

  return (
    <div className="tools">
      <div className="panel-header">
        <strong>Toolchains</strong>
        <span>{Object.keys(project.toolchains ?? {}).length} configured</span>
      </div>
      <div className="tool-list">
        {Object.keys(project.toolchains ?? {}).map((name) => (
          <button
            key={name}
            onClick={async () =>
              setResult(
                JSON.stringify(
                  await api("/tool/run", {
                    method: "POST",
                    body: JSON.stringify({ project, name }),
                  }),
                  null,
                  2,
                ),
              )
            }
          >
            Run {name}
          </button>
        ))}
      </div>
      <pre className="tool-output">
        {result ||
          "Configure GHDL, NVC, Icarus, Verilator, Yosys or nextpnr in project.toolchains."}
      </pre>
    </div>
  );
}
