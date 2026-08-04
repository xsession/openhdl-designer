import { useEffect, useMemo, useState } from "react";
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

const workspaces = [
  "Project",
  "Design",
  "Pins",
  "Routes",
  "HDL",
  "Simulation",
  "Build",
  "Plugins",
] as const;

type Workspace = (typeof workspaces)[number];

const workspaceTabs: Partial<Record<Workspace, Tab>> = {
  Design: "Block Diagram",
  HDL: "HDL",
  Build: "Tools",
};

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
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace>("Design");
  const [menuOpen, setMenuOpen] = useState(false);
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [bottomPanelOpen, setBottomPanelOpen] = useState(true);

  const selectedModule =
    findModule(project, selectedModuleId || "") ?? getTopModule(project);
  const selectedSummary = selectedModule
    ? `${selectedModule.language} | ${selectedModule.kind} | ${selectedModule.ports.length} ports`
    : "No active design unit";
  const topModule = getTopModule(project);
  const diagnosticsLabel = useMemo(() => {
    const counts = {
      error: diagnostics.filter((item) => item.severity === "error").length,
      warning: diagnostics.filter((item) => item.severity === "warning").length,
      info: diagnostics.filter((item) => item.severity === "info").length,
    };

    return `${counts.error}E ${counts.warning}W ${counts.info}I`;
  }, [diagnostics]);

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

  function selectWorkspace(workspace: Workspace) {
    setActiveWorkspace(workspace);
    const nextTab = workspaceTabs[workspace];
    if (nextTab) {
      setTab(nextTab);
    }
    setStatus(`${workspace} workspace active`);
  }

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

  const menuActions = [
    { label: "New project", run: () => setProject(emptyProject()) },
    { label: "Open project", run: load },
    { label: "Save project", run: save },
    { label: "Analyze design", run: analyze },
    { label: "Export HDL", run: exportFiles },
    { label: leftPanelOpen ? "Hide explorer" : "Show explorer", run: () => setLeftPanelOpen((value) => !value) },
    { label: rightPanelOpen ? "Hide inspector" : "Show inspector", run: () => setRightPanelOpen((value) => !value) },
    { label: bottomPanelOpen ? "Hide bottom panel" : "Show bottom panel", run: () => setBottomPanelOpen((value) => !value) },
  ];

  return (
    <main
      className={`designer-app ${leftPanelOpen ? "" : "left-closed"} ${
        rightPanelOpen ? "" : "right-closed"
      } ${bottomPanelOpen ? "" : "bottom-closed"}`}
    >
      <header className="app-topbar">
        <div className="topbar-group topbar-brand">
          <div className="menu-root">
            <button
              className="nav-button"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
            >
              Menu
            </button>
            {menuOpen && (
              <div className="command-menu">
                {menuActions.map((action) => (
                  <button
                    key={action.label}
                    onClick={() => {
                      setMenuOpen(false);
                      void action.run();
                    }}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="brand-block">
            <strong>OpenHDL Designer</strong>
            <span>Dense engineering workstation</span>
          </div>
        </div>
        <div className="topbar-group topbar-project">
          <span className="group-label">Project</span>
          <button className="project-chip">{project.name}</button>
          <button className="project-chip">{topModule?.name ?? "top"}</button>
        </div>
        <div className="topbar-group topbar-actions">
          <button onClick={() => setProject(emptyProject())}>New</button>
          <button onClick={load}>Open</button>
          <button onClick={save}>Save</button>
          <button onClick={analyze}>Analyze</button>
          <button className="primary-action" onClick={exportFiles}>
            Export HDL
          </button>
        </div>
        <div className="topbar-group topbar-search">
          <input
            className="path"
            value={projectPath}
            aria-label="Project path"
            onChange={(event) => setProjectPath(event.target.value)}
          />
        </div>
        <div className="topbar-group topbar-runstate">
          <span className="status-pill status-ok">LOCAL</span>
          <span className="status-pill">{status}</span>
        </div>
      </header>
      <section className="workspace">
        <aside className="nav-rail" aria-label="Workspace navigation">
          {workspaces.map((workspace) => (
            <button
              key={workspace}
              className={`nav-rail-item ${workspace === activeWorkspace ? "active" : ""}`}
              onClick={() => selectWorkspace(workspace)}
            >
              <span className="nav-rail-glyph">{workspace.slice(0, 2)}</span>
              <span className="nav-rail-label">{workspace}</span>
            </button>
          ))}
        </aside>
        {leftPanelOpen && (
          <Sidebar
            project={project}
            selectedModule={selectedModule}
            onSelectModule={setSelectedModuleId}
            onAddModule={addModule}
            onUpdateModule={updateModule}
          />
        )}
        <section className="document-space">
          <div className="document-header">
            <div className="breadcrumbs">
              <span>{activeWorkspace}</span>
              <span>/</span>
              <span>{project.name}</span>
              <span>/</span>
              <strong>{selectedModule?.name ?? "No module"}</strong>
            </div>
            <div className="document-meta">
              <span>{selectedSummary}</span>
              <span>{projectPath}</span>
            </div>
          </div>
          <article className="editor-stack">
            <nav className="document-tabs">
              {tabs.map((entry) => (
                <button
                  key={entry}
                  className={tab === entry ? "active" : ""}
                  onClick={() => {
                    setTab(entry);
                    setActiveWorkspace(entry === "HDL" ? "HDL" : entry === "Tools" ? "Build" : "Design");
                  }}
                >
                  {entry}
                </button>
              ))}
            </nav>
            <div className="canvas">
              {activeWorkspace === "Project" && (
                <ProjectWorkspace project={project} projectPath={projectPath} />
              )}
              {activeWorkspace === "Pins" && (
                <PinsWorkspace module={selectedModule} update={updateModule} />
              )}
              {activeWorkspace === "Routes" && (
                <RoutesWorkspace module={selectedModule} />
              )}
              {activeWorkspace === "Simulation" && (
                <SimulationWorkspace module={selectedModule} status={status} />
              )}
              {activeWorkspace === "Plugins" && <PluginsWorkspace />}
              {["Design", "HDL", "Build"].includes(activeWorkspace) && (
                <>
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
                </>
              )}
            </div>
          </article>
          {bottomPanelOpen && (
            <BottomPanel diagnostics={diagnostics} status={status} project={project} />
          )}
        </section>
        {rightPanelOpen && <Inspector module={selectedModule} update={updateModule} />}
      </section>
      <footer className="statusbar">
        <button className="statusbar-button" onClick={() => setLeftPanelOpen((value) => !value)}>
          Explorer {leftPanelOpen ? "on" : "off"}
        </button>
        <button className="statusbar-button" onClick={() => setRightPanelOpen((value) => !value)}>
          Inspector {rightPanelOpen ? "on" : "off"}
        </button>
        <button className="statusbar-button" onClick={() => setBottomPanelOpen((value) => !value)}>
          Bottom {bottomPanelOpen ? "on" : "off"}
        </button>
        <span className="statusbar-item">Target local</span>
        <button className="statusbar-button" onClick={() => setTab("Problems")}>
          {diagnosticsLabel}
        </button>
        <span className="statusbar-item">{selectedSummary}</span>
        <span className="statusbar-item statusbar-item-right">
          Schema v{project.schemaVersion} | rev {project.revision ?? 0}
        </span>
      </footer>
    </main>
  );
}

function ProjectWorkspace({
  project,
  projectPath,
}: {
  project: ProjectModel;
  projectPath: string;
}) {
  const rows = [
    ["Name", project.name],
    ["Path", projectPath],
    ["Top", project.top],
    ["Modules", String(project.modules.length)],
    ["Revision", String(project.revision ?? 0)],
    ["Default HDL", project.settings?.defaultLanguage ?? "systemverilog"],
  ];

  return (
    <div className="workspace-view">
      <div className="data-panel">
        <div className="panel-header">
          <strong>Project Summary</strong>
          <span>{project.name}</span>
        </div>
        <table className="property-table">
          <tbody>
            {rows.map(([key, value]) => (
              <tr key={key}>
                <th>{key}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="data-panel">
        <div className="panel-header">
          <strong>Design Units</strong>
          <span>{project.modules.length}</span>
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Kind</th>
              <th>Language</th>
              <th>Ports</th>
              <th>Instances</th>
            </tr>
          </thead>
          <tbody>
            {project.modules.map((module) => (
              <tr key={module.id}>
                <td>{module.name}</td>
                <td>{module.kind}</td>
                <td>{module.language}</td>
                <td>{module.ports.length}</td>
                <td>{module.instances.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PinsWorkspace({
  module,
  update,
}: {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
}) {
  if (!module) {
    return <div className="workspace-view muted-view">No active module.</div>;
  }

  return (
    <div className="workspace-view">
      <div className="data-panel full-span">
        <div className="panel-header">
          <strong>Pin and Port Map</strong>
          <span>{module.ports.length} ports</span>
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Direction</th>
              <th>Type</th>
              <th>Width</th>
              <th>Side</th>
            </tr>
          </thead>
          <tbody>
            {module.ports.map((port) => (
              <tr key={port.id}>
                <td>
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
                </td>
                <td>{port.direction}</td>
                <td>{port.type}</td>
                <td>{port.width ?? "1"}</td>
                <td>{port.side ?? "auto"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RoutesWorkspace({ module }: { module?: ModuleModel }) {
  if (!module) {
    return <div className="workspace-view muted-view">No active module.</div>;
  }

  return (
    <div className="workspace-view">
      <div className="data-panel full-span">
        <div className="panel-header">
          <strong>Routes and Nets</strong>
          <span>{module.nets.length} nets</span>
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Net</th>
              <th>Width</th>
              <th>Source</th>
              <th>Targets</th>
            </tr>
          </thead>
          <tbody>
            {module.nets.map((net) => (
              <tr key={net.id}>
                <td>{net.name}</td>
                <td>{net.width ?? "1"}</td>
                <td>{net.from.instanceId ?? "top"}:{net.from.portId}</td>
                <td>{net.to.map((target) => `${target.instanceId ?? "top"}:${target.portId}`).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SimulationWorkspace({
  module,
  status,
}: {
  module?: ModuleModel;
  status: string;
}) {
  return (
    <div className="workspace-view">
      <div className="data-panel">
        <div className="panel-header">
          <strong>Simulation</strong>
          <span>{module?.name ?? "No module"}</span>
        </div>
        <table className="property-table">
          <tbody>
            <tr>
              <th>Clock</th>
              <td>{module?.fsms?.[0]?.clock ?? "clk"}</td>
            </tr>
            <tr>
              <th>Reset</th>
              <td>{module?.fsms?.[0]?.reset ?? "rst_n"}</td>
            </tr>
            <tr>
              <th>Status</th>
              <td>{status}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="data-panel">
        <div className="panel-header">
          <strong>Run Controls</strong>
          <span>local</span>
        </div>
        <div className="control-grid">
          <button>Compile testbench</button>
          <button>Run simulation</button>
          <button>Open waveform</button>
          <button>Stop</button>
        </div>
      </div>
    </div>
  );
}

function PluginsWorkspace() {
  const plugins = [
    ["HDL Importer", "enabled", "VHDL, Verilog, SystemVerilog"],
    ["OSS CAD Suite", "enabled", "Local synthesis and simulation tools"],
    ["VS Code Extension", "enabled", "Diagram and source navigation"],
  ];

  return (
    <div className="workspace-view">
      <div className="data-panel full-span">
        <div className="panel-header">
          <strong>Plugins</strong>
          <span>{plugins.length} available</span>
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>State</th>
              <th>Capability</th>
            </tr>
          </thead>
          <tbody>
            {plugins.map(([name, state, capability]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{state}</td>
                <td>{capability}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BottomPanel({
  diagnostics,
  status,
  project,
}: {
  diagnostics: Diagnostic[];
  status: string;
  project: ProjectModel;
}) {
  return (
    <section className="bottom-panel">
      <div className="bottom-tabs">
        <button className="active">Problems</button>
        <button>Output</button>
        <button>Build</button>
        <button>Tests</button>
      </div>
      <div className="bottom-content">
        <span>{diagnostics.length} diagnostics</span>
        <span>{status}</span>
        <span>{project.modules.length} modules loaded</span>
      </div>
    </section>
  );
}
