import { useMemo, useState } from "react";
import { createId, type ModuleModel, type ProjectModel } from "@openhdl/model";
import { newFsm, newTable } from "../lib/editorFactories";

type Props = {
  project: ProjectModel;
  selectedModule?: ModuleModel;
  onSelectModule: (moduleId: string) => void;
  onAddModule: () => void;
  onUpdateModule: (module: ModuleModel) => void;
};

export function Sidebar({
  project,
  selectedModule,
  onSelectModule,
  onAddModule,
  onUpdateModule,
}: Props) {
  const [filter, setFilter] = useState("");
  const filteredModules = useMemo(
    () =>
      project.modules.filter((module) =>
        module.name.toLowerCase().includes(filter.trim().toLowerCase()),
      ),
    [filter, project.modules],
  );

  return (
    <aside className="side-panel">
      <div className="panel-header">
        <strong>Project Explorer</strong>
        <span>{project.modules.length} units</span>
      </div>
      <div className="panel-section">
        <div className="summary-card">
          <strong>{project.name}</strong>
          <span>{selectedModule?.name ?? "No active unit"}</span>
        </div>
      </div>
      <div className="panel-section">
        <div className="section-label">Hierarchy</div>
        <input
          placeholder="Filter hierarchy"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>
      <ul className="module-tree">
        {filteredModules.map((module) => (
          <li
            key={module.id}
            className={module.id === selectedModule?.id ? "selected" : ""}
            onClick={() => onSelectModule(module.id)}
          >
            <span className="tree-label">{module.name}</span>
            <small>{module.kind}</small>
          </li>
        ))}
      </ul>
      <div className="panel-section">
        <div className="section-label">Insert</div>
        <div className="action-grid">
          <button onClick={onAddModule}>+ Module</button>
          <button
            onClick={() =>
              selectedModule &&
              onUpdateModule({
                ...selectedModule,
                ports: [
                  ...selectedModule.ports,
                  {
                    id: createId(),
                    name: `port_${selectedModule.ports.length}`,
                    direction: "input",
                    type: "logic",
                  },
                ],
              })
            }
          >
            + Port
          </button>
          <button
            onClick={() =>
              selectedModule &&
              onUpdateModule({
                ...selectedModule,
                fsms: [...(selectedModule.fsms ?? []), newFsm()],
              })
            }
          >
            + FSM
          </button>
          <button
            onClick={() =>
              selectedModule &&
              onUpdateModule({
                ...selectedModule,
                truthTables: [...(selectedModule.truthTables ?? []), newTable()],
              })
            }
          >
            + Truth table
          </button>
        </div>
      </div>
    </aside>
  );
}
