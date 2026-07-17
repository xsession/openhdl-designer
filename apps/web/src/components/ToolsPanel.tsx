import { useState } from "react";
import type { ProjectModel } from "@openhdl/model";
import { api } from "../lib/api";

export function ToolsPanel({ project }: { project: ProjectModel }) {
  const [result, setResult] = useState("");

  return (
    <div className="tools">
      <h2>Toolchains</h2>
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
      <pre>
        {result ||
          "Configure GHDL, NVC, Icarus, Verilator, Yosys or nextpnr in project.toolchains."}
      </pre>
    </div>
  );
}
