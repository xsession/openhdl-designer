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
  return (
    <aside>
      <h3>Design Explorer</h3>
      <input placeholder="Filter hierarchy" />
      <ul>
        {project.modules.map((module) => (
          <li
            key={module.id}
            className={module.id === selectedModule?.id ? "selected" : ""}
            onClick={() => onSelectModule(module.id)}
          >
            [M] {module.name} <small>{module.kind}</small>
          </li>
        ))}
      </ul>
      <button onClick={onAddModule}>+ Module</button>
      <h3>Library</h3>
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
    </aside>
  );
}
