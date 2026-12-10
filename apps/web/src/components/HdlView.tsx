// Everything the project generates, file by file.
import { useMemo, useState } from "react";
import { generateProject } from "@openhdl/hdl";
import { exportLibrary } from "@openhdl/ipxact";
import type { ModuleModel, ProjectModel } from "@openhdl/model";
import { download, highlight, languageOf } from "../lib/files";
import { Icon, ToolButton } from "./ui";

export function HdlView({ project, module, onExport }: { project: ProjectModel; module?: ModuleModel; onExport: () => void }) {
  const files = useMemo(() => {
    try { return { ...generateProject(project), ...Object.fromEntries(Object.entries(exportLibrary(project)).map(([k, v]) => [`ipxact/${k.split("/").pop()}`, v])) } as Record<string, string>; }
    catch (error) { return { "error.txt": String(error) } as Record<string, string>; }
  }, [project]);
  const names = Object.keys(files);
  const preferred = module && names.find((n) => n.replace(/\.(sv|v|vhd)$/, "") === module.name);
  const [chosen, setChosen] = useState<string>();
  const [followed, setFollowed] = useState(preferred);
  if (preferred !== followed) { setFollowed(preferred); setChosen(preferred); }
  const current = chosen && files[chosen] !== undefined ? chosen : preferred ?? names[0];
  const groups = new Map<string, string[]>();
  for (const n of names) { const g = n.includes("/") ? n.split("/")[0] : "hdl"; groups.set(g, [...(groups.get(g) ?? []), n]); }
  const text = files[current] ?? "";
  return (
    <div className="hdl-view">
      <nav className="file-list" aria-label="Generated files">
        {[...groups.entries()].map(([group, list]) => (
          <div key={group}>
            <div className="tree-group">{group}</div>
            {list.map((n) => <button key={n} className={n === current ? "active" : ""} onClick={() => setChosen(n)}><Icon name="hdl" size={13} />{n.split("/").pop()}</button>)}
          </div>
        ))}
      </nav>
      <div className="code-pane">
        <header className="code-head">
          <strong className="mono">{current}</strong><span className="muted">{text.split("\n").length} lines, generated from the model</span>
          <span className="grow" />
          <ToolButton icon="export" text label="Download file" onClick={() => download(current.split("/").pop()!, text)} />
          <ToolButton icon="save" text label="Write all to the project folder" onClick={onExport} />
        </header>
        <pre className="code"><code dangerouslySetInnerHTML={{ __html: highlight(text, languageOf(current)) }} /></pre>
      </div>
    </div>
  );
}
