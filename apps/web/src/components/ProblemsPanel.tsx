import type { Diagnostic } from "@openhdl/model";
import { EmptyState } from "./EmptyState";

export function ProblemsPanel({ items }: { items: Diagnostic[] }) {
  return (
    <div className="problems">
      {items.length === 0 ? (
        <EmptyState text="No diagnostics. Run Analyze." />
      ) : (
        items.map((item, index) => (
          <div className={`problem-row ${item.severity}`} key={`${item.code}-${index}`}>
            <div className="problem-meta">
              <b>{item.code}</b>
              <span>{item.severity.toUpperCase()}</span>
            </div>
            <div>{item.message}</div>
          </div>
        ))
      )}
    </div>
  );
}
