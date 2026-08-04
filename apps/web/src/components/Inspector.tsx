import type { HDL, ModuleKind, ModuleModel } from "@openhdl/model";

type Props = {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
};

export function Inspector({ module, update }: Props) {
  if (!module) {
    return (
      <aside className="side-panel right-panel">
        <div className="panel-header">
          <strong>Inspector</strong>
          <span>No selection</span>
        </div>
      </aside>
    );
  }

  return (
    <aside className="side-panel right-panel">
      <div className="panel-header">
        <strong>Inspector</strong>
        <span>{module.language}</span>
      </div>
      <div className="summary-card">
        <strong>{module.name}</strong>
        <span>{module.kind} | {module.ports.length} ports</span>
      </div>
      <div className="section-label">Identity</div>
      <label>
        Name
        <input
          value={module.name}
          onChange={(event) => update({ ...module, name: event.target.value })}
        />
      </label>
      <label>
        Language
        <select
          value={module.language}
          onChange={(event) =>
            update({ ...module, language: event.target.value as HDL })
          }
        >
          <option>systemverilog</option>
          <option>verilog</option>
          <option>vhdl</option>
        </select>
      </label>
      <label>
        Implementation
        <select
          value={module.kind}
          onChange={(event) =>
            update({ ...module, kind: event.target.value as ModuleKind })
          }
        >
          <option value="block">Block Diagram</option>
          <option value="fsm">State Machine</option>
          <option value="truth-table">Truth Table</option>
          <option value="text">HDL Text</option>
        </select>
      </label>
      <div className="section-label">Ports</div>
      {module.ports.map((port, index) => (
        <div className="port-edit" key={port.id}>
          <input
            value={port.name}
            onChange={(event) =>
              update({
                ...module,
                ports: module.ports.map((entry) =>
                  entry.id === port.id
                    ? { ...entry, name: event.target.value }
                    : entry,
                ),
              })
            }
          />
          <select
            value={port.direction}
            onChange={(event) =>
              update({
                ...module,
                ports: module.ports.map((entry) =>
                  entry.id === port.id
                    ? { ...entry, direction: event.target.value as typeof entry.direction }
                    : entry,
                ),
              })
            }
          >
            <option>input</option>
            <option>output</option>
            <option>inout</option>
          </select>
          <input
            placeholder="width"
            value={port.width ?? ""}
            onChange={(event) =>
              update({
                ...module,
                ports: module.ports.map((entry) =>
                  entry.id === port.id
                    ? { ...entry, width: event.target.value || undefined }
                    : entry,
                ),
              })
            }
          />
          <button
            onClick={() =>
              update({
                ...module,
                ports: module.ports.filter((_, currentIndex) => currentIndex !== index),
              })
            }
          >
            x
          </button>
        </div>
      ))}
    </aside>
  );
}
