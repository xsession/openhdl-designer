import { createId, type ModuleModel, type TruthTable } from "@openhdl/model";
import { EmptyState } from "./EmptyState";

type Props = {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
};

export function TruthEditor({ module, update }: Props) {
  const table = module?.truthTables?.[0];

  if (!module || !table) {
    return <EmptyState text="Add a truth table from the library." />;
  }

  const columns = [...table.inputs, ...table.outputs];

  function updateTable(nextTable: TruthTable) {
    update({
      ...module,
      truthTables: (module.truthTables ?? []).map((entry) =>
        entry.id === table.id ? nextTable : entry,
      ),
    });
  }

  function changeCell(rowId: string, column: string, value: string) {
    updateTable({
      ...table,
      rows: table.rows.map((row) =>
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
          {table.rows.map((row) => (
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
            ...table,
            rows: [...table.rows, { id: createId(), values: {} }],
          })
        }
      >
        + Row
      </button>
    </div>
  );
}
