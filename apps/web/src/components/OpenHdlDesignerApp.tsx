import { useEffect, useState } from "react";
import "@xyflow/react/dist/style.css";
import {
  emptyProject,
  findModule,
  getTopModule,
  migrateProject,
  type Diagnostic,
  type ModuleModel,
  type ProjectModel,
} from "@openhdl/model";
import { api } from "../lib/api";
import { demoProject } from "../lib/demoProject";
import { tabs, type Tab } from "../lib/tabs";
import { BlockDiagramCanvas } from "./BlockDiagramCanvas";
import { CodeEditor } from "./CodeEditor";
import { FsmEditor } from "./FsmEditor";
import { Inspector } from "./Inspector";
import { ProblemsPanel } from "./ProblemsPanel";
import { Sidebar } from "./Sidebar";
import { ToolsPanel } from "./ToolsPanel";
import { TruthEditor } from "./TruthEditor";

export default function OpenHdlDesignerApp() {
  const [project, setProject] = useState<ProjectModel>(() => {
    try {
      return migrateProject(
        JSON.parse(localStorage.getItem("openhdl-project") || ""),
      );
    } catch {
      return demoProject;
    }
  });
  const [selectedModuleId, setSelectedModuleId] = useState(
    getTopModule(project)?.id,
  );
  const [tab, setTab] = useState<Tab>("Block Diagram");
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [source, setSource] = useState("");
  const [status, setStatus] = useState("Offline ready");
  const [projectPath, setProjectPath] = useState(
    "counter-demo/project.ohdl.json",
  );

  const selectedModule =
    findModule(project, selectedModuleId || "") ?? getTopModule(project);

  const updateModule = (nextModule: ModuleModel) =>
    setProject((currentProject) => ({
      ...currentProject,
      modules: currentProject.modules.map((module) =>
        module.id === nextModule.id ? nextModule : module,
      ),
    }));

  useEffect(() => {
    localStorage.setItem("openhdl-project", JSON.stringify(project));
  }, [project]);

  useEffect(() => {
    if (tab === "HDL" && selectedModule) {
      void generate();
    }
  }, [tab, selectedModuleId]);

  async function generate() {
    if (!selectedModule) {
      return;
    }

    try {
      const result = await api<{ source: string }>("/hdl/generate", {
        method: "POST",
        body: JSON.stringify({ module: selectedModule }),
      });
      setSource(result.source);
      setStatus("HDL generated");
    } catch (error) {
      setStatus(String(error));
    }
  }

  async function analyze() {
    try {
      const result = await api<{ diagnostics: Diagnostic[] }>("/analyze", {
        method: "POST",
        body: JSON.stringify({ project }),
      });
      setDiagnostics(result.diagnostics);
      setTab("Problems");
      setStatus(`${result.diagnostics.length} diagnostics`);
    } catch (error) {
      setStatus(String(error));
    }
  }

  async function save() {
    try {
      const result = await api<{ path: string; revision: number }>("/project/save", {
        method: "POST",
        body: JSON.stringify({ path: projectPath, project }),
      });
      setProject((currentProject) => ({
        ...currentProject,
        revision: result.revision,
      }));
      setStatus(`Saved ${result.path}`);
    } catch (error) {
      setStatus(String(error));
    }
  }

  async function load() {
    try {
      const result = await api<ProjectModel>("/project/" + projectPath);
      const migratedProject = migrateProject(result);
      setProject(migratedProject);
      setSelectedModuleId(getTopModule(migratedProject)?.id);
      setStatus(`Loaded ${projectPath}`);
    } catch (error) {
      setStatus(String(error));
    }
  }

  async function exportFiles() {
    try {
      const result = await api<{ directory: string; files: string[] }>("/export", {
        method: "POST",
        body: JSON.stringify({ project }),
      });
      setStatus(`Exported ${result.files.length} files to ${result.directory}`);
    } catch (error) {
      setStatus(String(error));
    }
  }

  function addModule() {
    const nextModule = emptyProject("x").modules[0];
    nextModule.name = `module_${project.modules.length}`;
    setProject((currentProject) => ({
      ...currentProject,
      modules: [...currentProject.modules, nextModule],
    }));
    setSelectedModuleId(nextModule.id);
  }

  return (
    <main className="designer-app">
      <header>
        <b>OpenHDL Designer</b>
        <button onClick={() => setProject(emptyProject())}>New</button>
        <button onClick={load}>Open</button>
        <button onClick={save}>Save</button>
        <button onClick={analyze}>Analyze</button>
        <button onClick={exportFiles}>Export HDL</button>
        <input
          className="path"
          value={projectPath}
          onChange={(event) => setProjectPath(event.target.value)}
        />
      </header>
      <section className="workspace">
        <Sidebar
          project={project}
          selectedModule={selectedModule}
          onSelectModule={setSelectedModuleId}
          onAddModule={addModule}
          onUpdateModule={updateModule}
        />
        <article>
          <nav>
            {tabs.map((entry) => (
              <button
                key={entry}
                className={tab === entry ? "active" : ""}
                onClick={() => setTab(entry)}
              >
                {entry}
              </button>
            ))}
          </nav>
          <div className="canvas">
            {tab === "Block Diagram" && (
              <BlockDiagramCanvas module={selectedModule} update={updateModule} />
            )}
            {tab === "State Machine" && (
              <FsmEditor module={selectedModule} update={updateModule} />
            )}
            {tab === "Truth Table" && (
              <TruthEditor module={selectedModule} update={updateModule} />
            )}
            {tab === "HDL" && (
              <CodeEditor
                source={source}
                setSource={setSource}
                generate={() => void generate()}
              />
            )}
            {tab === "Problems" && <ProblemsPanel items={diagnostics} />}
            {tab === "Tools" && <ToolsPanel project={project} />}
          </div>
        </article>
        <Inspector module={selectedModule} update={updateModule} />
      </section>
      <footer>
        {status} | Schema v{project.schemaVersion} | rev {project.revision ?? 0}
      </footer>
    </main>
  );
}
