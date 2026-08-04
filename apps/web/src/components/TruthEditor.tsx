import { createId, type ModuleModel, type TruthTable } from "@openhdl/model";
import { EmptyState } from "./EmptyState";

type Props = {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
};

export function TruthEditor({ module, update }: Props) {
  if (!module) {
    return <EmptyState text="Add a truth table from the library." />;
  }

  const table = module.truthTables?.[0];
  if (!table) {
    return <EmptyState text="Add a truth table from the library." />;
  }

  const currentModule: ModuleModel = module;
  const currentTable: TruthTable = table;
  const columns = [...currentTable.inputs, ...currentTable.outputs];

  function updateTable(nextTable: TruthTable) {
    update({
      ...currentModule,
      truthTables: currentModule.truthTables?.map((entry) =>
        entry.id === currentTable.id ? nextTable : entry,
      ) ?? [],
    });
  }

  function changeCell(rowId: string, column: string, value: string) {
    updateTable({
      ...currentTable,
      rows: currentTable.rows.map((row) =>
        row.id === rowId
          ? { ...row, values: { ...row.values, [column]: value } }
          : row,
      ),
    });
  }

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {currentTable.rows.map((row) => (
            <tr key={row.id}>
              {columns.map((column) => (
                <td key={`${row.id}-${column}`}>
                  <input
                    value={row.values[column] ?? ""}
                    onChange={(event) =>
                      changeCell(row.id, column, event.target.value)
                    }
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <button
        onClick={() =>
          updateTable({
            ...currentTable,
            rows: [...currentTable.rows, { id: createId(), values: {} }],
          })
        }
      >
        + Row
      </button>
    </div>
  );
}
