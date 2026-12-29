// The workbench: menu and tool bars, the workspace rail, the navigator, the editors and the message dock.
import { railWidth, SideRail } from "./SideRail";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { createId, demoSoc, emptyProject, findModule, generatedFilesFolder, getTopModule, migrateProject, type Diagnostic, type ModuleModel, type ProjectModel } from "@openhdl/model";
import { analyzeProject, importHDLProject } from "@openhdl/hdl";
import { api } from "../lib/api";
import { newFsm, newTable } from "../lib/editorFactories";
import { download, pickFiles } from "../lib/files";
import { useHistory } from "../lib/history";
import { copyItem, openMenu } from "../lib/contextMenu";
import { resetPanes, usePane, usePanes } from "../lib/panes";
import { BuildView } from "./BuildView";
import { ComponentEditor } from "./ComponentEditor";
import { DesignCanvas, type DesignSelection } from "./DesignCanvas";
import { DesignInspector } from "./DesignInspector";
import { FsmEditor } from "./FsmEditor";
import { HdlView } from "./HdlView";
import { LibraryTree, LibraryView } from "./LibraryView";
import { MemoryDesigner } from "./MemoryDesigner";
import { PinPlanner } from "./PinPlanner";
import { SimulationView } from "./SimulationView";
import { DebugView, TargetSwitch } from "./DebugView";
import { TruthEditor } from "./TruthEditor";
import { VendorExportDialog, VendorImportDialog } from "./VendorDialog";
import { Empty, Icon, Tabs, ToolButton } from "./ui";

const workspaces = [
  { id: "Project", icon: "project", hint: "Summary and settings" }, { id: "Library", icon: "library", hint: "Components and bus definitions" },
  { id: "Component", icon: "component", hint: "Ports, bus interfaces, memory maps" }, { id: "Design", icon: "design", hint: "Block diagram, state machines, tables" },
  { id: "Memory", icon: "memory", hint: "Address spaces and register maps" }, { id: "Pins", icon: "pins", hint: "Device, pins and clocks" },
  { id: "HDL", icon: "hdl", hint: "Generated files" }, { id: "Simulation", icon: "simulation", hint: "Testbench and waveforms" }, { id: "Build", icon: "build", hint: "Synthesis, place and route" }, { id: "Debug", icon: "chip", hint: "Run on the emulator or on the device" },
] as const;
type Workspace = (typeof workspaces)[number]["id"];
type DesignTab = "Diagram" | "State machine" | "Truth table";
type Menu = { title: string; items: Array<{ label: string; run: () => void; disabled?: boolean; key?: string } | null> };

const onResize = (f: () => void) => { window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); };
const STAGE = 340;                                                           // what the editor keeps, in pixels

const load = (): ProjectModel => { try { return migrateProject(JSON.parse(localStorage.getItem("openhdl-project") || "")); } catch { return demoSoc(); } };

export default function OpenHdlDesignerApp() {
  const history = useHistory<ProjectModel>(load);
  const project = history.value, setProject = history.set;
  const [selectedModuleId, setSelectedModuleId] = useState(() => getTopModule(project)?.id);
  const [workspace, setWorkspace] = useState<Workspace>(() => (new URLSearchParams(location.search).get("workspace") as Workspace) || "Design");
  const [rail, setRail] = useState(() => railWidth("openhdl-rail"));
  const [launchRequest, setLaunchRequest] = useState(0);
  const startDebugging = () => { setWorkspace("Debug"); setLaunchRequest((n) => n + 1); };
  const [designTab, setDesignTab] = useState<DesignTab>("Diagram");
  const [selection, setSelection] = useState<DesignSelection>();
  const [place, setPlace] = useState<{ name: string; n: number }>();       // a component the navigator's menu puts into the open design
  const [status, setStatus] = useState("Ready");
  const [log, setLog] = useState<string[]>([]);
  const [toolMessages, setToolMessages] = useState<string[]>([]);
  const [linting, setLinting] = useState(false);
  const [lintOnSave, setLintOnSave] = useState(() => localStorage.getItem("openhdl-lint-on-save") !== "0");
  useEffect(() => { localStorage.setItem("openhdl-lint-on-save", lintOnSave ? "1" : "0"); }, [lintOnSave]);
  const [projectPath, setProjectPath] = useState(() => localStorage.getItem("openhdl-path") || `${project.name}/project.ohdl.json`);
  const [menu, setMenu] = useState<string>();
  const [navMode, setNavMode] = useState<"Hierarchy" | "Library">("Hierarchy");
  const [bottomTab, setBottomTab] = useState<"Messages" | "Transcript">("Messages");
  const [severities, setSeverities] = useState({ error: true, warning: true, info: true });
  const width = useSyncExternalStore(onResize, () => window.innerWidth), saved = usePanes();
  const hasInspector = workspace === "Design" && designTab === "Diagram";
  // In a narrow window one side pane is shown at a time: the one that was opened last.
  const leftWanted = saved.navigator?.open ?? true, rightWanted = hasInspector && (saved.properties?.open ?? true);
  const narrow = width < 900 && leftWanted && rightWanted, rightLast = (saved.properties?.at ?? 0) > (saved.navigator?.at ?? 0);
  const rightRoom = rightWanted && !(narrow && !rightLast) ? 200 : 0;
  const left = usePane("navigator", { edge: "left", title: "the navigator", size: 250, min: 170, keep: rail + STAGE + rightRoom, crowded: narrow && rightLast });
  const right = usePane("properties", { edge: "right", title: "the properties", size: 290, min: 200, keep: rail + STAGE + left.px, crowded: narrow && !rightLast });
  const bottom = usePane("messages", { edge: "bottom", title: "the messages", size: 150, min: 70, keep: 330, open: window.innerHeight >= 800 });
  const before = useRef<{ left: boolean; right: boolean; bottom: boolean }>(undefined);
  const focused = !left.open && !bottom.open && !(hasInspector && right.open);
  /** The editor alone, and back to the panes that were open. */
  const focus = () => {
    if (!focused) { before.current = { left: left.open, right: right.open, bottom: bottom.open }; left.setOpen(false); right.setOpen(false); bottom.setOpen(false); }
    else { const b = before.current ?? { left: true, right: true, bottom: false }; if (b.left) left.setOpen(true); if (b.right) right.setOpen(true); if (b.bottom) bottom.setOpen(true); }
  };
  const showMessages = () => { bottom.setOpen(true); setBottomTab("Messages"); };
  const [theme, setTheme] = useState(() => new URLSearchParams(location.search).get("theme") || localStorage.getItem("openhdl-theme") || "light");
  const [vendor, setVendor] = useState<"import" | "export">();
  const [dialog, setDialog] = useState<Array<{ path: string; name: string; modified: string }>>();
  const [service, setService] = useState<"checking" | "online" | "offline">("checking");

  const module = findModule(project, selectedModuleId || "") ?? getTopModule(project);
  const diagnostics = useMemo<Diagnostic[]>(() => { try { return analyzeProject(project); } catch (error) { return [{ severity: "error", code: "ANALYSIS", message: String(error) }]; } }, [project]);
  const counts = { error: diagnostics.filter((d) => d.severity === "error").length, warning: diagnostics.filter((d) => d.severity === "warning").length, info: diagnostics.filter((d) => d.severity === "info").length };
  const appendLog = (text: string) => setLog((lines) => [...lines.slice(-400), `[${new Date().toLocaleTimeString()}] ${text}`]);
  const say = (text: string) => { setStatus(text); appendLog(text); };
  const updateModule = (next: ModuleModel) => setProject((p) => ({ ...p, modules: p.modules.map((m) => (m.id === next.id ? next : m)) }));
  const openModule = (name: string) => { const m = project.modules.find((x) => x.name === name || x.id === name); if (m) { setSelectedModuleId(m.id); setSelection(undefined); } };

  useEffect(() => { localStorage.setItem("openhdl-project", JSON.stringify(project)); }, [project]);
  useEffect(() => { localStorage.setItem("openhdl-path", projectPath); }, [projectPath]);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("openhdl-theme", theme); }, [theme]);
  useEffect(() => { api<{ ok: boolean }>("/health").then(() => setService("online")).catch(() => setService("offline")); }, []);
  // ?project=<saved path> opens that project at start (the embeddyn Lab uses it to choose what the frame shows)
  useEffect(() => { const wanted = new URLSearchParams(location.search).get("project"); if (wanted) void open(wanted); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
      else if (mod && !typing && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) history.redo(); else history.undo(); }
      else if (mod && !typing && e.key.toLowerCase() === "y") { e.preventDefault(); history.redo(); }
      else if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); if (e.altKey) right.toggle(); else left.toggle(); }
      else if (mod && e.key.toLowerCase() === "j") { e.preventDefault(); bottom.toggle(); }
      else if (e.key === "F5") { e.preventDefault(); startDebugging(); }
      else if (e.key === "Escape") setMenu(undefined);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const replaceProject = (next: ProjectModel, path?: string) => { history.reset(next); setSelectedModuleId(getTopModule(next)?.id); setSelection(undefined); if (path) setProjectPath(path); };
  async function save() {
    try {
      const result = await api<{ path: string; revision: number }>("/project/save", { method: "POST", body: JSON.stringify({ path: projectPath, project }) });
      setProject((p) => ({ ...p, revision: result.revision }));
      say(`Saved ${result.path}`);
      if (lintOnSave) void lint();
    } catch (error) { say(`Save failed: ${String(error)}`); }
  }
  async function lint() {
    if (linting) return;
    setLinting(true);
    try {
      const result = await api<{ ok: boolean; messages: Array<{ severity: string; code: string; message: string; file?: string; line?: number }>; notes: string[] }>("/lint", { method: "POST", body: JSON.stringify({ project }) });
      const lines = [...result.notes.map((n) => `Lint: ${n}`), ...result.messages.map((m) => `Lint ${m.severity} ${m.code}: ${m.file ? `${m.file}${m.line ? `:${m.line}` : ""}: ` : ""}${m.message}`)];
      setToolMessages((old) => [...old.filter((m) => !m.startsWith("Lint")), ...lines]);
      const errors = result.messages.filter((m) => m.severity === "error").length;
      say(`Lint: ${errors} errors, ${result.messages.length - errors} warnings`);
    } catch (error) { say(`Lint failed: ${String(error)}`); }
    finally { setLinting(false); }
  }
  async function browse() { try { setDialog((await api<{ projects: Array<{ path: string; name: string; modified: string }> }>("/projects")).projects); } catch (error) { say(`The project list is not available: ${String(error)}`); } }
  async function open(path: string) {
    try { replaceProject(migrateProject(await api<ProjectModel>("/project/" + path)), path); setDialog(undefined); say(`Opened ${path}`); }
    catch (error) { say(`Open failed: ${String(error)}`); }
  }
  async function exportFiles() {
    try { const result = await api<{ directory: string; files: string[] }>("/export", { method: "POST", body: JSON.stringify({ project, directory: generatedFilesFolder(project) }) }); say(`Wrote ${result.files.length} files to ${result.directory}`); }
    catch (error) { say(`Export failed: ${String(error)}`); }
  }
  async function importHdl() {
    const files = await pickFiles(".v,.sv,.vh,.svh,.vhd,.vhdl");
    if (!files.length) return;
    try {
      const result = importHDLProject(files, { projectName: project.name, embedSources: true, currentProject: project });
      const known = new Set(result.project.modules.map((m) => m.name));
      setProject({ ...project, ...result.project, name: project.name, top: project.top, modules: [...project.modules.filter((m) => !known.has(m.name)), ...result.project.modules], busDefinitions: project.busDefinitions, constraints: project.constraints, simulation: project.simulation });
      say(`Imported ${result.project.modules.length} design units from ${files.length} files`);
      for (const d of result.diagnostics.slice(0, 50)) appendLog(`  ${d.severity}: ${d.message}`);
    } catch (error) { say(`Import failed: ${String(error)}`); }
  }
  function addModule() {
    const next = emptyProject("x").modules[0];
    let name = "module_0"; for (let n = 1; project.modules.some((m) => m.name === name); n++) name = `module_${n}`;
    next.name = name; next.vlnv = { vendor: "user", library: project.name, name, version: "1.0" };
    setProject((p) => ({ ...p, modules: [...p.modules, next] }));
    setSelectedModuleId(next.id); setWorkspace("Component");
  }

  /** What the right mouse button offers on a component of the navigator. */
  const moduleMenu = (event: MouseEvent, m: ModuleModel) => {
    const show = (id: string, where: Workspace) => { setSelectedModuleId(id); setSelection(undefined); setWorkspace(where); };
    const users = project.modules.filter((x) => x.instances.some((i) => i.module === m.name || i.module === m.id));
    const unique = () => { let name = `${m.name}_copy`; for (let n = 2; project.modules.some((x) => x.name === name); n++) name = `${m.name}_copy${n}`; return name; };
    openMenu(event, [
      m.name,
      { label: "Open the design", run: () => { setDesignTab("Diagram"); show(m.id, "Design"); } },
      { label: "Ports and interfaces", run: () => show(m.id, "Component") },
      { label: "Memory map", run: () => show(m.id, "Memory") },
      { label: "Show its HDL", run: () => show(m.id, "HDL") },
      null,
      ...(module && module.id !== m.id ? [{ label: `Place in ${module.name}`, run: () => { setDesignTab("Diagram"); setWorkspace("Design"); setPlace((p) => ({ name: m.name, n: (p?.n ?? 0) + 1 })); } }] : []),
      { label: "Make it the top", off: m.id === project.top, run: () => setProject((p) => ({ ...p, top: m.id })) },
      { label: "Duplicate", run: () => {
        const name = unique(), copy: ModuleModel = { ...structuredClone(m), id: createId(), name, ...(m.vlnv ? { vlnv: { ...m.vlnv, name } } : {}) };
        setProject((p) => ({ ...p, modules: [...p.modules, copy] }));
        show(copy.id, "Component");
        say(`Copied ${m.name} to ${name}`);
      } },
      copyItem("Copy name", m.name),
      null,
      { label: "Delete component", danger: true, off: m.id === project.top || users.length > 0, title: m.id === project.top ? "It is the top of the project" : users.length ? `Used in ${users.map((x) => x.name).join(", ")}` : "Undo brings it back",
        run: () => { setProject((p) => ({ ...p, modules: p.modules.filter((x) => x.id !== m.id) })); if (module?.id === m.id) setSelectedModuleId(project.top); say(`Deleted ${m.name}`); } },
    ]);
  };

  const menus: Menu[] = [
    { title: "File", items: [
      { label: "New project", run: () => replaceProject(emptyProject("untitled"), "untitled/project.ohdl.json") }, { label: "Open demonstration project", run: () => replaceProject(demoSoc(), "demo-soc/project.ohdl.json") },
      { label: "Open…", run: () => void browse() }, { label: "Save", run: () => void save(), key: "Ctrl+S" }, { label: "Download project file", run: () => download(`${project.name}.ohdl.json`, JSON.stringify(project, null, 2), "application/json") }, null,
      { label: "Import HDL files…", run: () => void importHdl() }, { label: "Import vendor project…", run: () => setVendor("import") }, { label: "Export for a vendor's tool…", run: () => setVendor("export") }, { label: "Import or export IP-XACT…", run: () => setWorkspace("Library") }, { label: "Write generated files", run: () => void exportFiles() },
    ] },
    { title: "Edit", items: [{ label: "Undo", run: history.undo, disabled: !history.canUndo, key: "Ctrl+Z" }, { label: "Redo", run: history.redo, disabled: !history.canRedo, key: "Ctrl+Shift+Z" }, null, { label: "New component", run: addModule },
      { label: "Make the open component the top", run: () => module && setProject((p) => ({ ...p, top: module.id })), disabled: !module || module.id === project.top }] },
    { title: "View", items: [
      { label: left.open ? "Close the navigator" : "Open the navigator", run: left.toggle, key: "Ctrl+B" }, { label: right.open ? "Close the properties" : "Open the properties", run: right.toggle, disabled: !hasInspector, key: "Ctrl+Alt+B" },
      { label: bottom.open ? "Close the messages" : "Open the messages", run: bottom.toggle, key: "Ctrl+J" }, { label: focused ? "Bring the panes back" : "Editor only", run: focus }, { label: "Reset all pane sizes", run: resetPanes }, null, { label: theme === "light" ? "Dark theme" : "Light theme", run: () => setTheme(theme === "light" ? "dark" : "light") },
    ] },
    { title: "Processing", items: [{ label: "Check design integrity", run: () => { showMessages(); say(`${counts.error} errors, ${counts.warning} warnings, ${counts.info} notes`); } },
      { label: "Generate HDL", run: () => setWorkspace("HDL") }, { label: "Simulate", run: () => setWorkspace("Simulation") }, { label: "Compile", run: () => setWorkspace("Build") }, { label: "Start debugging (F5)", run: startDebugging }] },
  ];
  const shell = { "--left": `${left.px}px`, "--right": `${hasInspector ? right.px : 0}px`, "--right-bar": hasInspector ? "auto" : "0px", "--bottom": `${bottom.px}px` } as CSSProperties;
  const shown = diagnostics.filter((d) => severities[d.severity as keyof typeof severities] ?? true);

  return (
    <main className="workbench" style={shell} onClick={() => menu && setMenu(undefined)}>
      <header className="menubar">
        <div className="brand"><Icon name="chip" size={18} /><strong>OpenHDL Designer</strong></div>
        {menus.map((m) => (
          <div className="menu" key={m.title}>
            <button className={menu === m.title ? "open" : ""} aria-haspopup="menu" aria-expanded={menu === m.title} onClick={(e) => { e.stopPropagation(); setMenu(menu === m.title ? undefined : m.title); }} onMouseEnter={() => menu && setMenu(m.title)}>{m.title}</button>
            {menu === m.title && (
              <div className="menu-list" role="menu">
                {m.items.map((item, i) => item ? <button key={item.label} role="menuitem" disabled={item.disabled} onClick={() => { setMenu(undefined); item.run(); }}><span>{item.label}</span><kbd>{item.key}</kbd></button> : <hr key={i} />)}
              </div>
            )}
          </div>
        ))}
        <span className="grow" />
        <span className={`service service-${service}`} title={service === "online" ? "The local service runs the tools and stores projects" : "Editing and generation work in the browser; saving, simulation and compilation need the local service"}>{service === "online" ? "local service" : service === "offline" ? "no local service" : "…"}</span>
      </header>
      <div className="toolbar">
        <ToolButton icon="new" label="New project" onClick={() => replaceProject(emptyProject("untitled"), "untitled/project.ohdl.json")} />
        <ToolButton icon="open" label="Open project" onClick={() => void browse()} />
        <ToolButton icon="save" label="Save project (Ctrl+S)" onClick={() => void save()} />
        <span className="sep" />
        <ToolButton icon="undo" label="Undo (Ctrl+Z)" disabled={!history.canUndo} onClick={history.undo} />
        <ToolButton icon="redo" label="Redo (Ctrl+Shift+Z)" disabled={!history.canRedo} onClick={history.redo} />
        <span className="sep" />
        <ToolButton icon="hdl" text label="Generate" onClick={() => setWorkspace("HDL")} />
        <ToolButton icon="simulation" text label="Simulate" onClick={() => setWorkspace("Simulation")} />
        <ToolButton icon="build" text label="Compile" onClick={() => setWorkspace("Build")} />
        <span className="sep" />
        <TargetSwitch target={project.debug?.target ?? "emulator"} onChange={(target) => { setProject((p) => ({ ...p, debug: { ...p.debug, target } })); setWorkspace("Debug"); }} />
        <ToolButton icon="play" text label="Debug" onClick={startDebugging} />
        <span className="sep" />
        <label className="project-name">Project<input value={project.name} onChange={(e) => setProject((p) => ({ ...p, name: e.target.value }))} aria-label="Project name" /></label>
        <label className="project-path">File<input className="mono" value={projectPath} onChange={(e) => setProjectPath(e.target.value)} aria-label="Project file" /></label>
        <span className="grow" />
        <ToolButton icon="paneLeft" label="Navigator (Ctrl+B)" active={left.open} onClick={left.toggle} />
        <ToolButton icon="paneBottom" label="Messages (Ctrl+J)" active={bottom.open} onClick={bottom.toggle} />
        <ToolButton icon="paneRight" label={hasInspector ? "Properties (Ctrl+Alt+B)" : "Properties: shown with the design diagram"} active={hasInspector && right.open} disabled={!hasInspector} onClick={right.toggle} />
        <ToolButton icon="focus" label={focused ? "Bring the panes back" : "Editor only: close all panes"} active={focused} onClick={focus} />
        <span className="sep" />
        <ToolButton icon="theme" label={theme === "light" ? "Dark theme" : "Light theme"} onClick={() => setTheme(theme === "light" ? "dark" : "light")} />
      </div>

      <SideRail storageKey="openhdl-rail" active={workspace} onSelect={(id) => setWorkspace(id as Workspace)} onWidth={setRail}
        items={workspaces.map((w) => ({ id: w.id, label: w.id, title: `${w.id}: ${w.hint}`, icon: w.icon }))} />

      {left.open && (
        <aside className="dock dock-left">
          <header className="dock-title"><strong>Project navigator</strong><span className="dock-actions"><ToolButton icon="plus" label="New component" onClick={addModule} /><ToolButton icon="close" label="Close the navigator (Ctrl+B)" onClick={() => left.setOpen(false)} /></span></header>
          <Tabs small items={["Hierarchy", "Library"] as const} value={navMode} onChange={setNavMode} />
          <div className="dock-scroll"><LibraryTree project={project} mode={navMode} onMenu={moduleMenu} selectedId={module?.id} onSelect={(id) => { setSelectedModuleId(id); setSelection(undefined); if (["Project", "Library", "Pins", "Simulation", "Build", "Debug"].includes(workspace)) setWorkspace("Component"); }} /></div>
        </aside>
      )}
      {left.bar}

      <section className="stage">
        <header className="crumbs">
          <span>{workspace}</span><i>/</i><span>{project.name}</span>
          {["Component", "Design", "Memory", "HDL"].includes(workspace) && module && <><i>/</i><strong>{module.name}</strong><small>{module.language} · {module.instances.length ? "hierarchical design" : module.kind} · {module.ports.length} ports{module.id === project.top ? " · top" : ""}</small></>}
          <span className="grow" />
          {workspace === "Design" && <Tabs small items={["Diagram", "State machine", "Truth table"] as const} value={designTab} onChange={setDesignTab} />}
        </header>
        <div className="stage-body">
          {workspace === "Project" && <ProjectPage project={project} setProject={setProject} diagnostics={counts} path={projectPath} onOpen={(id) => { setSelectedModuleId(id); setWorkspace("Component"); }} />}
          {workspace === "Library" && <LibraryView project={project} setProject={setProject} onSelect={setSelectedModuleId} onStatus={say} onLog={appendLog} />}
          {workspace === "Component" && (module ? <div className="page-fill"><ComponentEditor project={project} module={module} update={updateModule} /></div> : <Empty>No component is open.</Empty>)}
          {workspace === "Design" && module && designTab === "Diagram" && <DesignCanvas project={project} module={module} update={updateModule} selection={selection} onSelect={setSelection} onOpenModule={openModule} onStatus={setStatus} place={place} onPlaced={() => setPlace(undefined)}
            onProperties={() => { right.setOpen(true); setTimeout(() => document.querySelector<HTMLInputElement>(".dock-right input:not([readonly])")?.select(), 60); }} />}
          {workspace === "Design" && module && designTab === "State machine" && ((module.fsms ?? []).length ? <FsmEditor module={module} update={updateModule} />
            : <Empty>{module.name} has no state machine. <ToolButton icon="plus" text label="Add a state machine" onClick={() => updateModule({ ...module, fsms: [newFsm()], kind: module.instances.length ? module.kind : "fsm" })} /></Empty>)}
          {workspace === "Design" && module && designTab === "Truth table" && ((module.truthTables ?? []).length ? <TruthEditor module={module} update={updateModule} />
            : <Empty>{module.name} has no truth table. <ToolButton icon="plus" text label="Add a truth table" onClick={() => updateModule({ ...module, truthTables: [newTable()] })} /></Empty>)}
          {workspace === "Memory" && module && <MemoryDesigner project={project} module={module} />}
          {workspace === "Pins" && <PinPlanner project={project} setProject={setProject} onStatus={setStatus} theme={theme} />}
          {workspace === "HDL" && <HdlView project={project} module={module} onExport={() => void exportFiles()} />}
          {workspace === "Simulation" && <SimulationView project={project} setProject={setProject} onStatus={setStatus} onLog={appendLog} />}
          {workspace === "Debug" && <DebugView project={project} setProject={setProject} onStatus={setStatus} onLog={appendLog} launchRequest={launchRequest} onLaunchHandled={() => setLaunchRequest(0)} />}
          {workspace === "Build" && <BuildView project={project} onStatus={setStatus} onLog={appendLog} onProblems={setToolMessages} />}
        </div>
      </section>

      {hasInspector && right.bar}
      {hasInspector && right.open && module && (
        <aside className="dock dock-right">
          <header className="dock-title"><strong>Properties</strong><span className="dock-actions"><ToolButton icon="close" label="Close the properties (Ctrl+Alt+B)" onClick={() => right.setOpen(false)} /></span></header>
          <div className="dock-scroll"><DesignInspector project={project} module={module} update={updateModule} selection={selection} onOpenModule={openModule} /></div>
        </aside>
      )}

      {bottom.bar}
      {bottom.open && (
        <section className="dock dock-bottom">
          <header className="dock-tabs">
            <Tabs small items={["Messages", "Transcript"] as const} value={bottomTab} onChange={setBottomTab} />
            {bottomTab === "Messages" && (["error", "warning", "info"] as const).map((s) => (
              <button key={s} className={`count count-${s}${severities[s] ? "" : " off"}`} aria-pressed={severities[s]} title={`${severities[s] ? "Hide" : "Show"} the ${{ error: "errors", warning: "warnings", info: "notes" }[s]}`} onClick={() => setSeverities((v) => ({ ...v, [s]: !v[s] }))}>{counts[s]} {{ error: "errors", warning: "warnings", info: "notes" }[s]}</button>
            ))}
            <span className="grow" />
            <button className="count" disabled={linting || service === "offline"} title="Check the generated sources with Verilator and GHDL: widths, latches, unused and undriven signals" onClick={() => { setBottomTab("Messages"); void lint(); }}>{linting ? "Checking…" : "Lint"}</button>
            <button className={`count${lintOnSave ? "" : " off"}`} aria-pressed={lintOnSave} title="Lint every time the project is saved" onClick={() => setLintOnSave((v) => !v)}>on save</button>
            <ToolButton icon="close" label="Close the messages (Ctrl+J)" onClick={() => bottom.setOpen(false)} />
          </header>
          <div className="dock-scroll">
            {bottomTab === "Messages" ? (
              diagnostics.length + toolMessages.length === 0 ? <div className="message-row info">No problems: the design passes every integrity check.</div> : (
                <>
                  {shown.length === 0 && toolMessages.length === 0 && <div className="message-row info">{diagnostics.length} messages are hidden by the buttons above.</div>}
                  {shown.map((d, i) => (
                    <button key={i} className={`message-row ${d.severity}`} onClick={() => { if (d.moduleId) { setSelectedModuleId(d.moduleId); setWorkspace(/^(BUSIF|MAP)/.test(d.code) ? "Component" : /^PIN|^CLOCK/.test(d.code) ? "Pins" : /^CONNECTION|NET|INSTANCE|UNRESOLVED/.test(d.code) ? "Design" : workspace); } }}>
                      <Icon name={d.severity === "info" ? "check" : "warning"} size={14} /><span className="message-code">{d.code}</span><span>{d.message}</span>
                    </button>
                  ))}
                  {toolMessages.map((m, i) => <div key={`t${i}`} className={`message-row ${/error/i.test(m) ? "error" : "warning"}`}><Icon name="build" size={14} /><span className="message-code">TOOL</span><span>{m}</span></div>)}
                </>
              )
            ) : <pre className="transcript">{log.join("\n") || "The transcript shows what the designer and the tools did."}</pre>}
          </div>
        </section>
      )}

      <footer className="statusbar">
        <span className="status-text">{status}</span>
        <span className="grow" />
        <button title="Show the messages" onClick={() => (bottom.open && bottomTab === "Messages" ? bottom.setOpen(false) : showMessages())}>{counts.error} errors · {counts.warning} warnings</button>
        <span>top {getTopModule(project)?.name}</span>
        <span>{project.constraints?.device?.part ? `${project.constraints.device.family} ${project.constraints.device.part} ${project.constraints.device.package}` : "no device"}</span>
        <span>schema v{project.schemaVersion} · rev {project.revision ?? 0}</span>
      </footer>

      {vendor === "import" && <VendorImportDialog onClose={() => setVendor(undefined)} onOpen={(next, notes) => {
        replaceProject(next, `${next.name}/project.ohdl.json`); setVendor(undefined); say(`Imported ${next.name}: ${next.modules.filter((m) => !m.external).length} design units`);
        for (const n of notes.slice(0, 50)) appendLog(`  ${n}`);
      }} />}
      {vendor === "export" && <VendorExportDialog project={project} onClose={() => setVendor(undefined)} onDone={say} />}
      {dialog && (
        <div className="modal" onClick={() => setDialog(undefined)}>
          <div className="modal-box" role="dialog" aria-label="Open project" onClick={(e) => e.stopPropagation()}>
            <header className="dock-title"><strong>Open project</strong><span className="dock-actions"><ToolButton label="Close" text onClick={() => setDialog(undefined)} /></span></header>
            {dialog.length === 0 ? <Empty>No saved projects in the data folder yet.</Empty> : (
              <table className="grid selectable"><thead><tr><th>Project file</th><th>Changed</th></tr></thead>
                <tbody>{dialog.map((p) => <tr key={p.path} onClick={() => void open(p.path)}><td className="mono">{p.path}</td><td className="muted">{new Date(p.modified).toLocaleString()}</td></tr>)}</tbody></table>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

function ProjectPage({ project, setProject, diagnostics, path, onOpen }: { project: ProjectModel; setProject: (next: (p: ProjectModel) => ProjectModel) => void; diagnostics: { error: number; warning: number; info: number }; path: string; onOpen: (id: string) => void }) {
  const top = getTopModule(project);
  const registers = project.modules.reduce((n, m) => n + (m.memoryMaps ?? []).reduce((k, map) => k + map.addressBlocks.reduce((j, b) => j + b.registers.length, 0), 0), 0);
  const cards: Array<[string, string | number, string]> = [
    ["Design units", project.modules.length, "components in the library"], ["Bus interfaces", project.modules.reduce((n, m) => n + (m.busInterfaces?.length ?? 0), 0), "across all components"],
    ["Interconnections", project.modules.reduce((n, m) => n + (m.interconnections?.length ?? 0), 0), "bus connections in designs"], ["Registers", registers, "in memory maps"],
    ["Pins placed", (project.constraints?.pins ?? []).filter((p) => p.location).length, project.constraints?.device?.part ? `${project.constraints.device.part} ${project.constraints.device.package}` : "no device chosen"],
    ["Integrity", diagnostics.error ? `${diagnostics.error} errors` : diagnostics.warning ? `${diagnostics.warning} warnings` : "valid", "see Messages"],
  ];
  return (
    <div className="page">
      <header className="section-heading"><div><h2>{project.name}</h2><p>{path} · top-level entity {top?.name ?? "none"} · revision {project.revision ?? 0}</p></div></header>
      <div className="cards">{cards.map(([title, value, hint]) => <div className="card" key={title}><span>{title}</span><strong>{value}</strong><small>{hint}</small></div>)}</div>
      <div className="form-grid">
        <fieldset>
          <legend>Settings</legend>
          <label>Top-level entity<select className="cell" value={project.top} onChange={(e) => setProject((p) => ({ ...p, top: e.target.value }))}>{project.modules.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <label>Default language<select className="cell" value={project.settings?.defaultLanguage ?? "systemverilog"} onChange={(e) => setProject((p) => ({ ...p, settings: { ...p.settings, defaultLanguage: e.target.value as "systemverilog" } }))}><option>systemverilog</option><option>verilog</option><option>vhdl</option></select></label>
          <label title="A folder inside the project, in the designer's data folder: Write generated files puts the HDL there">Output directory<input className="cell mono" placeholder="generated" value={project.settings?.outputDirectory ?? "generated"} onChange={(e) => setProject((p) => ({ ...p, settings: { ...p.settings, outputDirectory: e.target.value } }))} /></label>
        </fieldset>
        <fieldset>
          <legend>Flow</legend>
          <ol className="flow-steps"><li><b>Library</b> components with ports, bus interfaces and memory maps</li><li><b>Design</b> instances joined bus to bus</li><li><b>Pins</b> device, locations and clocks</li><li><b>HDL</b> generated sources, register banks, IP-XACT</li><li><b>Simulation</b> testbench and waveforms</li><li><b>Build</b> synthesis, place and route, bitstream</li></ol>
        </fieldset>
      </div>
      <table className="grid selectable">
        <thead><tr><th>Design unit</th><th>Kind</th><th>Language</th><th>Ports</th><th>Instances</th><th>Bus interfaces</th><th>Description</th></tr></thead>
        <tbody>{project.modules.map((m) => (
          <tr key={m.id} onClick={() => onOpen(m.id)}><td className="mono">{m.name}{m.id === project.top && <span className="badge">top</span>}</td><td>{m.instances.length ? "hierarchical design" : m.kind}</td><td>{m.language}</td><td>{m.ports.length}</td><td>{m.instances.length || ""}</td><td>{m.busInterfaces?.length || ""}</td><td className="muted">{m.description}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
