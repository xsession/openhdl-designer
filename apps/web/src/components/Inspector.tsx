import type { HDL, ModuleKind, ModuleModel } from "@openhdl/model";

type Props = {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
};

export function Inspector({ module, update }: Props) {
  if (!module) {
    return <aside className="right" />;
  }

  return (
    <aside className="right">
      <h3>Properties</h3>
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
      <h3>Ports</h3>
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
