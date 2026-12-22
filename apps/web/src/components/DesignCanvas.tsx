// The hardware design diagram: component instances with bus interfaces, interconnections and ad hoc nets.
import {
  Background, Controls, Handle, MiniMap, Panel as FlowPanel, Position, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps, type NodeTypes,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState, type DragEvent, type MouseEvent as Press } from "react";
import {
  createId, findBus, modesCompatible, resolveInterface,
  type BusInterface, type Instance, type InterfaceMode, type ModuleModel, type NetEndpoint, type Port, type ProjectModel,
} from "@openhdl/model";
import { arrange, freeSpot, spread, type Box } from "../lib/arrange";
import { AutoFit, FIT } from "../lib/autofit";
import { copyItem, openMenu } from "../lib/contextMenu";
import { setPane, usePanes } from "../lib/panes";
import { Icon, ToolButton } from "./ui";

export type DesignSelection = { kind: "instance" | "interconnection" | "net" | "interface"; id: string } | undefined;
type Props = {
  project: ProjectModel; module: ModuleModel; update: (module: ModuleModel) => void;
  selection: DesignSelection; onSelect: (selection: DesignSelection) => void; onOpenModule: (name: string) => void; onStatus: (text: string) => void;
  onProperties: () => void; place?: { name: string; n: number }; onPlaced: () => void;
};
type Row = { key: string; handle: string; label: string; kind: "bus" | "port"; mode?: InterfaceMode; busName?: string; connected: boolean; side: "left" | "right" };
type ComponentData = { name: string; module: string; vlnv?: string; kind: string; missing: boolean; hierarchical: boolean; rows: Row[] };
type EndData = { label: string; kind: "bus" | "port"; mode?: InterfaceMode; busName?: string; side: "left" | "right"; handle: string; connected: boolean };
type LaneData = { label: string; width: number; height: number };

const outward = (mode: InterfaceMode) => mode === "master" || mode === "mirroredSlave";
const busShort = (busType: string) => busType.split(":")[2] ?? busType;
const moduleOf = (project: ProjectModel, i: Instance) => project.modules.find((m) => m.name === i.module || m.id === i.module);

/** Room for the longest name of one side of a box: the name, its bus and the margins. */
const sideWidth = (rows: Row[]) => Math.max(40, ...rows.map((r) => r.label.length * 7.1 + (r.kind === "bus" ? (r.busName?.length ?? 0) * 6.6 + 5 : 0) + 30));

function RowView({ row }: { row: Row }) {
  return (
    <div className={`df-row df-${row.side} df-${row.kind}${row.connected ? " connected" : ""}`}>
      <Handle id={row.handle} type="source" position={row.side === "left" ? Position.Left : Position.Right}
        className={row.kind === "bus" ? `df-bus-handle mode-${row.mode} bus-${row.busName}` : "df-port-handle"} />
      <span className="df-row-label" title={row.kind === "bus" ? `${row.label}: ${row.busName} ${row.mode}` : row.label}>{row.label}</span>
      {row.kind === "bus" && <span className="df-row-bus">{row.busName}</span>}
    </div>
  );
}

function ComponentNode({ data, selected }: NodeProps<Node<ComponentData, "component">>) {
  const left = data.rows.filter((r) => r.side === "left"), right = data.rows.filter((r) => r.side === "right");
  const [l, r] = [sideWidth(left), sideWidth(right)];
  return (
    <div className={`df-component kind-${data.kind}${data.hierarchical ? " hierarchical" : ""}${data.missing ? " missing" : ""}${selected ? " selected" : ""}`}>
      <header>
        <strong>{data.name}</strong>
        <span>{data.module}{data.missing ? " (unresolved)" : ""}</span>
      </header>
      <div className="df-sides" style={{ gridTemplateColumns: `minmax(0,${l}fr) minmax(0,${r}fr)` }}>
        <div className="df-side">{left.map((r) => <RowView key={r.key} row={r} />)}</div>
        <div className="df-side">{right.map((r) => <RowView key={r.key} row={r} />)}</div>
      </div>
      {data.vlnv && <footer>{data.vlnv}</footer>}
    </div>
  );
}

function EndNode({ data, selected }: NodeProps<Node<EndData, "end">>) {
  return (
    <div className={`df-end df-end-${data.kind} df-end-${data.side}${data.connected ? " connected" : ""}${selected ? " selected" : ""}${data.mode ? ` mode-${data.mode}` : ""}`}>
      <span className="df-end-label">{data.label}</span>
      {data.busName && <span className="df-row-bus">{data.busName}</span>}
      <Handle id={data.handle} type="source" position={data.side === "left" ? Position.Right : Position.Left}
        className={data.kind === "bus" ? `df-bus-handle mode-${data.mode} bus-${data.busName}` : "df-port-handle"} />
    </div>
  );
}

function LaneNode({ data }: NodeProps<Node<LaneData, "lane">>) {
  return <div className="df-lane" style={{ width: data.width, height: data.height }}><span>{data.label}</span></div>;
}

const nodeTypes: NodeTypes = { component: ComponentNode, end: EndNode, lane: LaneNode };
const ROW = 24, HEAD = 46, MIN_WIDTH = 230, MAX_WIDTH = 520;
const LEFT = 190;                                                          // the components start right of the design's inputs

function Canvas({ project, module, update, selection, onSelect, onOpenModule, onStatus, onProperties, place, onPlaced }: Props) {
  const flow = useReactFlow();
  const [allPorts, setAllPorts] = useState(false);
  const [toAdd, setToAdd] = useState("");
  const [fit, setFit] = useState(0);
  const map = usePanes()["overview-map"]?.open ?? true;
  const candidates = project.modules.filter((m) => m.id !== module.id);

  const graph = useMemo(() => {
    const interconnections = module.interconnections ?? [];
    const usedInterfaces = new Set(interconnections.flatMap((c) => [`${c.a.instanceId ?? ""}/${c.a.busInterface}`, `${c.b.instanceId ?? ""}/${c.b.busInterface}`]));
    const portKey = (e: NetEndpoint) => `${e.instanceId ?? ""}/${e.portId}`;
    const netPorts = new Set(module.nets.flatMap((n) => [n.from, ...n.to]).map(portKey));
    const nodes: Node[] = [];
    let maxX = 600, maxY = 300, minY = 0;
    const boxes: Box[] = [], contents = new Map<string, ComponentData>();

    for (const instance of module.instances) {
      const definition = moduleOf(project, instance);
      const interfaces = definition?.busInterfaces ?? [];
      const mapped = new Set(interfaces.flatMap((b) => b.portMaps.map((m) => m.physical)));
      const rows: Row[] = interfaces.map((b: BusInterface) => ({
        key: `if:${b.name}`, handle: `if:${b.name}`, label: b.name, kind: "bus", mode: b.mode, busName: busShort(b.busType),
        connected: usedInterfaces.has(`${instance.id}/${b.name}`), side: outward(b.mode) ? "right" : "left",
      }));
      for (const p of instance.ports) {
        const inNet = netPorts.has(`${instance.id}/${p.id}`) || netPorts.has(`${instance.id}/${p.name}`);
        if (mapped.has(p.name) && !allPorts && !inNet) continue;
        rows.push({ key: p.id, handle: p.id, label: `${p.name}${p.width ? `[${p.width}]` : ""}`, kind: "port", connected: inNet, side: p.direction === "output" ? "right" : "left" });
      }
      const height = HEAD + Math.max(rows.filter((r) => r.side === "left").length, rows.filter((r) => r.side === "right").length, 1) * ROW + 26;
      const data: ComponentData = { name: instance.name, module: instance.module, kind: definition?.kind ?? "blackbox", missing: !definition, hierarchical: (definition?.instances.length ?? 0) > 0,
        vlnv: definition?.vlnv ? `${definition.vlnv.vendor}:${definition.vlnv.library}:${definition.vlnv.version}` : undefined, rows };
      const width = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.max(instance.name.length, instance.module.length) * 7.8 + 24, sideWidth(rows.filter((r) => r.side === "left")) + sideWidth(rows.filter((r) => r.side === "right")) + 6)));
      boxes.push({ id: instance.id, x: instance.position.x, y: instance.position.y, width, height });
      contents.set(instance.id, data);
    }
    const places = spread(boxes, LEFT);                                      // boxes of an imported design may lie on each other
    for (const b of boxes) {
      Object.assign(b, places.get(b.id));
      maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height); minY = Math.min(minY, b.y);
      nodes.push({ id: b.id, type: "component", position: { x: b.x, y: b.y }, data: contents.get(b.id)!, selected: selection?.kind === "instance" && selection.id === b.id, style: { width: b.width } });
    }

    const ownMapped = new Set((module.busInterfaces ?? []).flatMap((b) => b.portMaps.map((m) => m.physical)));
    const ends: Array<{ id: string; data: EndData }> = [];
    for (const b of module.busInterfaces ?? []) ends.push({ id: `hif:${b.name}`, data: { label: b.name, kind: "bus", mode: b.mode, busName: busShort(b.busType), side: outward(b.mode) ? "right" : "left", handle: `if:${b.name}`, connected: usedInterfaces.has(`/${b.name}`) } });
    for (const p of module.ports) {
      const inNet = netPorts.has(`/${p.id}`) || netPorts.has(`/${p.name}`);
      if (ownMapped.has(p.name) && !allPorts && !inNet) continue;
      ends.push({ id: `port:${p.id}`, data: { label: `${p.name}${p.width ? `[${p.width}]` : ""}`, kind: "port", side: p.direction === "output" ? "right" : "left", handle: p.id, connected: inNet } });
    }
    const leftX = -40, rightX = maxX + 130, top = Math.min(minY, 0) - 20;
    let yl = top + 44, yr = top + 44;
    for (const end of ends) {
      const left = end.data.side === "left";
      nodes.push({ id: end.id, type: "end", position: { x: left ? leftX : rightX, y: left ? yl : yr }, data: end.data, draggable: false, selected: selection?.kind === "interface" && selection.id === end.id });
      if (left) yl += 38; else yr += 38;
    }
    const laneHeight = Math.max(maxY, yl, yr) - top + 40;
    const lane = (id: string, label: string, x: number, width: number): Node => ({ id, type: "lane", position: { x, y: top }, data: { label, width, height: laneHeight } as LaneData, draggable: false, selectable: false, zIndex: -1, focusable: false });
    nodes.unshift(lane("lane:in", "Design inputs", leftX - 30, 220), lane("lane:components", "Components", leftX + 210, rightX - leftX - 230), lane("lane:out", "Design outputs", rightX - 10, 220));

    const edges: Edge[] = [];
    const endOf = (ref: { instanceId?: string; busInterface: string }) => {
      const resolved = resolveInterface(project, module, ref);
      const name = resolved?.iface.name ?? ref.busInterface;
      const instance = ref.instanceId ? module.instances.find((i) => i.id === ref.instanceId || i.name === ref.instanceId) : undefined;
      return { node: ref.instanceId ? instance?.id ?? ref.instanceId : `hif:${name}`, handle: `if:${name}`, resolved };
    };
    for (const c of interconnections) {
      const a = endOf(c.a), b = endOf(c.b);
      const bus = busShort(a.resolved?.iface.busType ?? b.resolved?.iface.busType ?? "");
      const light = bus === "clock" || bus === "reset" || bus === "interrupt";
      edges.push({ id: `ic:${c.id}`, source: a.node, sourceHandle: a.handle, target: b.node, targetHandle: b.handle, type: "smoothstep", className: `df-edge-bus bus-${bus}`,
        label: light ? undefined : `${c.name} (${bus})`, selected: selection?.kind === "interconnection" && selection.id === c.id, style: { strokeWidth: light ? 1.6 : 3.2 } });
    }
    const portEnd = (e: NetEndpoint) => {
      if (e.instanceId) { const instance = module.instances.find((i) => i.id === e.instanceId || i.name === e.instanceId); const port = instance?.ports.find((p) => p.id === e.portId || p.name === e.portId); return { node: instance?.id ?? e.instanceId, handle: port?.id ?? e.portId }; }
      const port = module.ports.find((p) => p.id === e.portId || p.name === e.portId);
      return { node: `port:${port?.id ?? e.portId}`, handle: port?.id ?? e.portId };
    };
    // The wires leaving one box turn at different places, so that they do not all lie on one line.
    const leaving = new Map<string, number>(), turn = new Map<string, number>();
    for (const n of module.nets) { const from = portEnd(n.from).node; turn.set(n.id, leaving.get(from) ?? 0); leaving.set(from, (leaving.get(from) ?? 0) + 1); }
    for (const n of module.nets) n.to.forEach((sink, k) => {
      const a = portEnd(n.from), b = portEnd(sink);
      edges.push({ id: `net:${n.id}:${k}`, source: a.node, sourceHandle: a.handle, target: b.node, targetHandle: b.handle, type: "smoothstep", className: "df-edge-net", pathOptions: { stepPosition: 0.15 + 0.7 * ((turn.get(n.id)! + 0.5) / leaving.get(a.node)!) },
        label: k === 0 ? `${n.name}${n.width ? `[${n.width}]` : ""}` : undefined, selected: selection?.kind === "net" && selection.id === n.id, style: { strokeWidth: n.width ? 2 : 1.2 } } as Edge);
    });
    // What belongs to the selection stands out, the other wires step back.
    const centre = selection?.kind === "instance" || selection?.kind === "interface" ? selection.id : undefined;
    if (selection) for (const e of edges) { const near = centre ? e.source === centre || e.target === centre : e.selected; e.className += near ? " near" : " far"; if (near) e.zIndex = 5; }
    return { nodes, edges, boxes };
  }, [project, module, allPorts, selection]);

  const [nodes, setNodes, onNodesChange] = useNodesState(graph.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(graph.edges);
  useEffect(() => setNodes(graph.nodes), [graph.nodes, setNodes]);
  useEffect(() => setEdges(graph.edges), [graph.edges, setEdges]);

  const addInstance = useCallback((name: string, position?: { x: number; y: number }) => {
    const definition = project.modules.find((m) => m.name === name);
    if (!definition) return;
    if (definition.id === module.id) return onStatus("A design cannot contain itself");
    let instanceName = `u_${definition.name}`;
    for (let n = 1; module.instances.some((i) => i.name === instanceName); n++) instanceName = `u_${definition.name}_${n}`;
    const rows = Math.max(definition.ports.filter((p) => p.direction !== "output").length, definition.ports.filter((p) => p.direction === "output").length, 3);
    const at = freeSpot({ id: "", ...(position ?? { x: 260, y: 60 }), width: 320, height: HEAD + rows * ROW + 26 }, graph.boxes, LEFT, 40);
    const instance: Instance = { id: createId(), name: instanceName, module: definition.name, position: at, ports: definition.ports.map((p) => ({ ...p, id: createId() })), connections: {}, parameters: {} };
    update({ ...module, kind: module.kind === "text" || module.kind === "blackbox" ? "block" : module.kind, instances: [...module.instances, instance] });
    onSelect({ kind: "instance", id: instance.id });
    onStatus(`Added ${instanceName}`);
  }, [project, module, update, onSelect, onStatus, graph.boxes]);

  useEffect(() => { if (place) { addInstance(place.name); onPlaced(); } }, [place]);   // eslint-disable-line react-hooks/exhaustive-deps

  const connect = (c: Connection) => {
    if (!c.source || !c.target || !c.sourceHandle || !c.targetHandle) return;
    const busA = c.sourceHandle.startsWith("if:"), busB = c.targetHandle.startsWith("if:");
    if (busA !== busB) return onStatus("Join a bus interface with a bus interface, or a port with a port");
    const instanceId = (node: string) => (node.startsWith("hif:") || node.startsWith("port:") ? undefined : node);
    if (busA) {
      const a = { instanceId: instanceId(c.source), busInterface: c.sourceHandle.slice(3) }, b = { instanceId: instanceId(c.target), busInterface: c.targetHandle.slice(3) };
      const ra = resolveInterface(project, module, a), rb = resolveInterface(project, module, b);
      if (!ra || !rb) return;
      if (!a.instanceId && !b.instanceId) return onStatus("Two interfaces of the design itself cannot be joined");
      if (ra.iface.busType !== rb.iface.busType) return onStatus(`Different buses: ${busShort(ra.iface.busType)} and ${busShort(rb.iface.busType)}`);
      const hierarchical = !a.instanceId || !b.instanceId;
      if (!modesCompatible(ra.iface.mode, rb.iface.mode, hierarchical)) return onStatus(hierarchical ? `Across the hierarchy the modes must be equal (${ra.iface.mode} and ${rb.iface.mode})` : `A ${ra.iface.mode} cannot be joined with a ${rb.iface.mode}`);
      if ((module.interconnections ?? []).some((x) => [x.a, x.b].every((e) => [a, b].some((n) => n.instanceId === e.instanceId && n.busInterface === e.busInterface)))) return;
      const name = `${ra.instanceName ?? ra.iface.name}_${rb.instanceName ?? rb.iface.name}_${busShort(ra.iface.busType)}`;
      const id = createId();
      update({ ...module, interconnections: [...(module.interconnections ?? []), { id, name, a, b }] });
      onSelect({ kind: "interconnection", id });
      return onStatus(`Connected ${busShort(ra.iface.busType)}: ${ra.instanceName ?? "design"}.${ra.iface.name} to ${rb.instanceName ?? "design"}.${rb.iface.name}`);
    }
    const end = (node: string, handle: string) => {
      const inst = instanceId(node);
      const port: Port | undefined = inst ? module.instances.find((i) => i.id === inst)?.ports.find((p) => p.id === handle) : module.ports.find((p) => p.id === handle);
      return port && { endpoint: { instanceId: inst, portId: handle } as NetEndpoint, port, drives: inst ? port.direction === "output" : port.direction === "input" };
    };
    const a = end(c.source, c.sourceHandle), b = end(c.target, c.targetHandle);
    if (!a || !b) return;
    if (a.drives === b.drives && a.port.direction !== "inout" && b.port.direction !== "inout") return onStatus(a.drives ? "Both ends drive: a net has one driver" : "Neither end drives the net");
    const [driver, sink] = a.drives ? [a, b] : [b, a];
    const same = (x: NetEndpoint, y: NetEndpoint) => x.instanceId === y.instanceId && x.portId === y.portId;
    const existing = module.nets.find((n) => same(n.from, driver.endpoint));
    if (existing) {
      if (existing.to.some((t) => same(t, sink.endpoint))) return;
      update({ ...module, nets: module.nets.map((n) => (n === existing ? { ...n, to: [...n.to, sink.endpoint] } : n)) });
      return onSelect({ kind: "net", id: existing.id });
    }
    const top = !driver.endpoint.instanceId ? driver.port : !sink.endpoint.instanceId ? sink.port : undefined;
    let name = top?.name ?? driver.port.name;
    for (let n = 1; !top && (module.nets.some((x) => x.name === name) || module.ports.some((p) => p.name === name)); n++) name = `${driver.port.name}_${n}`;
    const id = createId();
    update({ ...module, nets: [...module.nets, { id, name, width: driver.port.width, from: driver.endpoint, to: [sink.endpoint] }] });
    onSelect({ kind: "net", id });
  };

  const remove = ({ nodes: gone, edges: lost }: { nodes: Node[]; edges: Edge[] }) => {
    const instances = new Set(gone.filter((n) => n.type === "component").map((n) => n.id));
    const connections = new Set(lost.filter((e) => e.id.startsWith("ic:")).map((e) => e.id.slice(3)));
    const sinks = new Map<string, Set<number>>();
    for (const e of lost) if (e.id.startsWith("net:")) { const [, id, k] = e.id.split(":"); if (!sinks.has(id)) sinks.set(id, new Set()); sinks.get(id)!.add(Number(k)); }
    update({
      ...module,
      instances: module.instances.filter((i) => !instances.has(i.id)),
      interconnections: (module.interconnections ?? []).filter((c) => !connections.has(c.id) && !instances.has(c.a.instanceId ?? "") && !instances.has(c.b.instanceId ?? "")),
      nets: module.nets.map((n) => ({ ...n, to: n.to.filter((t, k) => !sinks.get(n.id)?.has(k) && !instances.has(t.instanceId ?? "")) })).filter((n) => n.to.length > 0 && !instances.has(n.from.instanceId ?? "")),
    });
    onSelect(undefined);
  };

  const layout = () => {
    const links: Array<[string, string]> = [];
    for (const c of module.interconnections ?? []) {
      const a = resolveInterface(project, module, c.a), b = resolveInterface(project, module, c.b);
      if (!c.a.instanceId || !c.b.instanceId || !a || !b) continue;
      const bus = findBus(project, a.iface.busType);
      if (!bus?.addressable && busShort(a.iface.busType) !== "axi4stream") continue;
      links.push(outward(a.iface.mode) ? [c.a.instanceId, c.b.instanceId] : [c.b.instanceId, c.a.instanceId]);
    }
    for (const n of module.nets) for (const t of n.to) if (n.from.instanceId && t.instanceId) links.push([n.from.instanceId, t.instanceId]);
    const at = arrange(graph.boxes, links, { x: 260, y: 40 });
    update({ ...module, instances: module.instances.map((i) => ({ ...i, position: at.get(i.id) ?? i.position })) });
    setFit((n) => n + 1);
  };

  const chosen = (kind: "node" | "edge", id: string) => {
    // on one of several selected things the menu is for all of them
    const picked = { nodes: nodes.filter((n) => n.selected && n.type === "component"), edges: edges.filter((e) => e.selected) };
    if (picked.nodes.length + picked.edges.length > 1 && (kind === "node" ? picked.nodes : picked.edges).some((x) => x.id === id)) return picked;
    return kind === "node" ? { nodes: nodes.filter((n) => n.id === id), edges: [] } : { nodes: [], edges: edges.filter((e) => e.id === id) };
  };
  const wiresOf = (ids: Set<string>) => edges.filter((e) => ids.has(e.source) || ids.has(e.target));

  const nodeMenu = (event: Press, node: Node) => {
    if (node.type === "lane") return sheetMenu(event);
    if (node.type === "end") {
      onSelect({ kind: "interface", id: node.id });
      const own = wiresOf(new Set([node.id]));
      return openMenu(event, [(node.data as EndData).label, copyItem("Copy name", (node.data as EndData).label), { label: `Disconnect (${own.length})`, off: !own.length, run: () => remove({ nodes: [], edges: own }) }]);
    }
    const instance = module.instances.find((i) => i.id === node.id);
    if (!instance) return;
    const picked = chosen("node", node.id), ids = new Set(picked.nodes.map((n) => n.id)), several = ids.size > 1 ? ` (${ids.size})` : "", own = wiresOf(ids);
    if (!several) onSelect({ kind: "instance", id: instance.id });
    openMenu(event, [
      several ? `${ids.size} instances` : `${instance.name} : ${instance.module}`,
      { label: "Properties", off: !!several, run: onProperties },
      { label: "Open the component", keys: "double click", off: !!several || !moduleOf(project, instance), run: () => onOpenModule(instance.module) },
      { label: `Duplicate${several}`, run: () => {
        const names = new Set(module.instances.map((i) => i.name));
        const taken = [...graph.boxes];
        const spot = (id: string) => { const b = graph.boxes.find((x) => x.id === id)!, at = freeSpot({ ...b, x: b.x + 40, y: b.y + 40 }, taken, LEFT, 40); taken.push({ ...b, ...at }); return at; };
        const copies = module.instances.filter((i) => ids.has(i.id)).map((i) => {
          let name = i.name; for (let n = 1; names.has(name); n++) name = `${i.name.replace(/_\d+$/, "")}_${n}`;
          names.add(name);
          return { ...structuredClone(i), id: createId(), name, position: spot(i.id), ports: i.ports.map((p) => ({ ...p, id: createId() })), connections: {} };
        });
        update({ ...module, instances: [...module.instances, ...copies] });
        onSelect({ kind: "instance", id: copies[0].id });
        onStatus(`Added ${copies.map((c) => c.name).join(", ")}; not connected yet`);
      } },
      copyItem("Copy name", module.instances.filter((i) => ids.has(i.id)).map((i) => i.name).join("\n")),
      null,
      { label: `Disconnect everything (${own.length})`, off: !own.length, run: () => remove({ nodes: [], edges: own }) },
      { label: `Delete${several}`, keys: "Delete", danger: true, run: () => remove({ nodes: picked.nodes, edges: picked.edges }) },
    ]);
  };

  const edgeMenu = (event: Press, edge: Edge) => {
    const bus = edge.id.startsWith("ic:"), id = bus ? edge.id.slice(3) : edge.id.split(":")[1];
    const picked = chosen("edge", edge.id), several = picked.edges.length > 1 ? ` (${picked.edges.length})` : "";
    if (!several) onSelect(bus ? { kind: "interconnection", id } : { kind: "net", id });
    const net = bus ? undefined : module.nets.find((n) => n.id === id);
    const name = bus ? module.interconnections?.find((c) => c.id === id)?.name : net?.name;
    openMenu(event, [
      several ? `${picked.edges.length} connections` : name ?? "",
      { label: "Properties", off: !!several, run: onProperties },
      copyItem("Copy name", name ?? ""),
      null,
      ...(net && net.to.length > 1 && !several ? [{ label: `Delete the whole net (${net.to.length} ends)`, danger: true, run: () => remove({ nodes: [], edges: edges.filter((e) => e.id.startsWith(`net:${id}:`)) }) }] : []),
      { label: net && net.to.length > 1 && !several ? "Delete this branch" : `Delete${several}`, keys: "Delete", danger: true, run: () => remove(picked) },
    ]);
  };

  const sheetMenu = (event: Press | MouseEvent) => {
    const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    openMenu(event, [
      module.name,
      { label: "Arrange by data flow", off: !module.instances.length, run: layout },
      { label: allPorts ? "Show only ad hoc ports" : "Show all ports", run: () => setAllPorts((v) => !v) },
      { label: "Fit the drawing", run: () => setFit((n) => n + 1) },
      null,
      "Place here",
      ...candidates.map((m) => ({ label: m.name, run: () => addInstance(m.name, { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 }) })),
    ]);
  };

  /** Boxes put down on another one move to the nearest free place; the others stay where they are shown. */
  const dropped = (_: unknown, node: Node, all: Node[]) => {
    const moved = new Map((all.length ? all : [node]).filter((n) => n.type === "component").map((n) => [n.id, n.position]));
    if (!moved.size) return;
    const placed = graph.boxes.filter((b) => !moved.has(b.id));
    for (const b of graph.boxes) if (moved.has(b.id)) placed.push({ ...b, ...freeSpot({ ...b, ...moved.get(b.id)! }, placed, LEFT) });
    const at = new Map(placed.map((b) => [b.id, { x: b.x, y: b.y }]));
    update({ ...module, instances: module.instances.map((i) => ({ ...i, position: at.get(i.id) ?? i.position })) });
  };

  const onDrop = (event: DragEvent) => {
    const name = event.dataTransfer.getData("application/openhdl-module");
    if (!name) return;
    event.preventDefault();
    addInstance(name, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={connect} onDelete={remove}
      connectionMode={"loose" as never} className={module.nets.length > 20 ? "many-nets" : ""} fitView fitViewOptions={FIT} minZoom={0.05} deleteKeyCode={["Delete", "Backspace"]} snapToGrid snapGrid={[10, 10]}
      onNodeDragStop={dropped}
      onNodeClick={(_, node) => onSelect(node.type === "component" ? { kind: "instance", id: node.id } : node.type === "end" ? { kind: "interface", id: node.id } : undefined)}
      onEdgeClick={(_, edge) => onSelect(edge.id.startsWith("ic:") ? { kind: "interconnection", id: edge.id.slice(3) } : { kind: "net", id: edge.id.split(":")[1] })}
      onPaneClick={() => onSelect(undefined)}
      onNodeContextMenu={nodeMenu} onEdgeContextMenu={edgeMenu} onPaneContextMenu={sheetMenu}
      onSelectionContextMenu={(event, picked) => picked[0] && nodeMenu(event, picked[0])}
      onNodeDoubleClick={(_, node) => { if (node.type === "component") onOpenModule((node.data as ComponentData).module); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("application/openhdl-module")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }} onDrop={onDrop}
    >
      <Background gap={20} size={1} />
      <Controls showInteractive={false} fitViewOptions={FIT} />
      <AutoFit subject={`${module.id}/${allPorts}/${fit}`} />
      {map && <MiniMap pannable zoomable nodeClassName={(n) => `mini-${n.type}`} />}
      <FlowPanel position="top-left" className="df-toolbar">
        <select value={toAdd} onChange={(e) => setToAdd(e.target.value)} aria-label="Component to add">
          <option value="">Add component…</option>
          {candidates.map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
        </select>
        <ToolButton icon="plus" label="Add instance" disabled={!toAdd} onClick={() => addInstance(toAdd)} />
        <ToolButton icon="design" label="Arrange by data flow" onClick={layout} />
        <ToolButton icon="pins" label={allPorts ? "Show only ad hoc ports" : "Show all ports"} active={allPorts} onClick={() => setAllPorts((v) => !v)} />
        <ToolButton icon="map" label={map ? "Hide the overview map" : "Show the overview map"} active={map} onClick={() => setPane("overview-map", { open: !map })} />
        <span className="df-legend">
          <i className="df-bus-handle mode-master" /> master <i className="df-bus-handle mode-slave" /> slave <i className="df-bus-handle mode-mirroredMaster" /> mirrored <i className="df-port-handle" /> port
        </span>
      </FlowPanel>
      {module.instances.length === 0 && (
        <FlowPanel position="top-center" className="df-hint"><Icon name="library" /> Drag components here from the library, or choose one above. Drag between two bus interfaces to connect a whole bus.</FlowPanel>
      )}
    </ReactFlow>
  );
}

export function DesignCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
