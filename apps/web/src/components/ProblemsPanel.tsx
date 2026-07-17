import type { Diagnostic } from "@openhdl/model";
import { EmptyState } from "./EmptyState";

export function ProblemsPanel({ items }: { items: Diagnostic[] }) {
  return (
    <div className="problems">
      {items.length === 0 ? (
        <EmptyState text="No diagnostics. Run Analyze." />
      ) : (
        items.map((item, index) => (
          <div className={item.severity} key={`${item.code}-${index}`}>
            <b>
              {item.severity.toUpperCase()} {item.code}
            </b>{" "}
            {item.message}
          </div>
        ))
      )}
    </div>
  );
}
