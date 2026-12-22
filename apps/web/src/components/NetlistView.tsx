// The netlist viewer: the elaborated design from Yosys as a schematic, laid out by data flow.
import { AutoFit } from "../lib/autofit";
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, type Edge, type Node, type NodeProps, type NodeTypes } from "@xyflow/react";
import { useMemo, useState } from "react";
import { Empty } from "./ui";

interface YCell { type: string; port_directions?: Record<string, string>; connections: Record<string, Array<number | string>>; hide_name?: number }
interface YModule { ports?: Record<string, { direction: string; bits: Array<number | string> }>; cells?: Record<string, YCell>; netnames?: Record<string, { bits: Array<number | string>; hide_name?: number }> }
export interface YNetlist { modules?: Record<string, YModule> }
type CellData = { title: string; subtitle: string; inputs: string[]; outputs: string[]; kind: "cell" | "in" | "out" | "ff" | "module" };

const symbols: Record<string, string> = { $add: "+", $sub: "−", $mul: "×", $and: "&", $or: "|", $xor: "^", $not: "~", $eq: "=", $ne: "≠", $lt: "<", $le: "≤", $gt: ">", $ge: "≥", $mux: "MUX", $pmux: "PMUX", $logic_not: "!", $logic_and: "&&", $logic_or: "||", $reduce_or: "|r", $reduce_and: "&r", $reduce_bool: "bool", $shl: "<<", $shr: ">>" };
const isRegister = (type: string) => /^\$(a?dff|dffe|adffe|sdff|sdffe|sdffce|dffsr|dlatch|aldff|aldffe)/.test(type) || /DFF|_FF_|FD[RCPS]E?/.test(type);
const pretty = (name: string) => name.replace(/^\\/, "").replace(/^\$paramod\\([^\\]+)\\.*/, "$1");

function CellNode({ data }: NodeProps<Node<CellData, "cell">>) {
  const rows = Math.max(data.inputs.length, data.outputs.length, 1);
  return (
    <div className={`nl-cell nl-${data.kind}`} style={{ minHeight: 22 + rows * 16 }}>
      <div className="nl-title">{data.title}</div>
      {data.subtitle && <div className="nl-sub">{data.subtitle}</div>}
      {data.inputs.map((p, i) => <div key={p} className="nl-pin nl-pin-in" style={{ top: 24 + i * 16 }}><Handle id={p} type="target" position={Position.Left} />{data.kind === "cell" || data.kind === "ff" || data.kind === "module" ? p : ""}</div>)}
      {data.outputs.map((p, i) => <div key={p} className="nl-pin nl-pin-out" style={{ top: 24 + i * 16 }}>{data.kind === "cell" || data.kind === "ff" || data.kind === "module" ? p : ""}<Handle id={p} type="source" position={Position.Right} /></div>)}
    </div>
  );
}
const nodeTypes: NodeTypes = { cell: CellNode };

function build(module: YModule, names: Set<string>) {
  const nodes: Array<{ id: string; data: CellData; register: boolean }> = [];
  const drivers = new Map<number, { node: string; pin: string }>();
  const sinks: Array<{ node: string; pin: string; bits: Array<number | string> }> = [];
  for (const [name, port] of Object.entries(module.ports ?? {})) {
    const width = port.bits.length > 1 ? `[${port.bits.length - 1}:0]` : "";
    if (port.direction === "input") { nodes.push({ id: `p:${name}`, data: { title: `${name}${width}`, subtitle: "", inputs: [], outputs: ["o"], kind: "in" }, register: false }); for (const b of port.bits) if (typeof b === "number") drivers.set(b, { node: `p:${name}`, pin: "o" }); }
    else { nodes.push({ id: `p:${name}`, data: { title: `${name}${width}`, subtitle: "", inputs: ["i"], outputs: [], kind: "out" }, register: false }); sinks.push({ node: `p:${name}`, pin: "i", bits: port.bits }); }
  }
  for (const [name, cell] of Object.entries(module.cells ?? {})) {
    if (cell.type === "$scopeinfo") continue;
    const inputs: string[] = [], outputs: string[] = [];
    for (const [pin, bits] of Object.entries(cell.connections)) {
      const output = cell.port_directions ? cell.port_directions[pin] === "output" : /^(Y|Q|O|Z|DO)/.test(pin);
      if (output) { outputs.push(pin); for (const b of bits) if (typeof b === "number") drivers.set(b, { node: `c:${name}`, pin }); }
      else { inputs.push(pin); sinks.push({ node: `c:${name}`, pin, bits }); }
    }
    const sub = names.has(cell.type);
    const register = isRegister(cell.type);
    nodes.push({ id: `c:${name}`, register, data: { title: sub ? pretty(cell.type) : symbols[cell.type] ?? cell.type.replace(/^\$/, ""), subtitle: cell.hide_name ? "" : pretty(name), inputs, outputs, kind: sub ? "module" : register ? "ff" : "cell" } });
  }
  const edges: Edge[] = [];
  const seen = new Set<string>();
  for (const sink of sinks) for (const bit of sink.bits) {
    const driver = typeof bit === "number" ? drivers.get(bit) : undefined;
    if (!driver) continue;
    const id = `${driver.node}.${driver.pin}>${sink.node}.${sink.pin}`;
    if (seen.has(id)) continue;
    seen.add(id);
    edges.push({ id, source: driver.node, sourceHandle: driver.pin, target: sink.node, targetHandle: sink.pin, type: "smoothstep", style: { strokeWidth: sink.bits.length > 1 ? 2 : 1 } });
  }
  // layers by data flow: edges into registers and edges that close a loop do not push a cell further right
  const level = new Map(nodes.map((n) => [n.id, n.data.kind === "in" ? 0 : 1]));
  const register = new Set(nodes.filter((n) => n.register).map((n) => n.id));
  const forward = new Map<string, Edge[]>();
  for (const e of edges) if (!register.has(e.target) && e.source !== e.target) forward.set(e.source, [...(forward.get(e.source) ?? []), e]);
  const state = new Map<string, 1 | 2>();
  const loop = new Set<string>();
  const order: string[] = [];
  const visit = (start: string) => {
    const stack: Array<{ id: string; next: number }> = [{ id: start, next: 0 }];
    state.set(start, 1);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const out = forward.get(frame.id) ?? [];
      if (frame.next >= out.length) { state.set(frame.id, 2); order.push(frame.id); stack.pop(); continue; }
      const edge = out[frame.next++];
      const seenAs = state.get(edge.target);
      if (seenAs === 1) loop.add(edge.id);
      else if (!seenAs) { state.set(edge.target, 1); stack.push({ id: edge.target, next: 0 }); }
    }
  };
  for (const n of nodes) if (!state.has(n.id)) visit(n.id);
  for (const id of order.reverse()) for (const e of forward.get(id) ?? []) if (!loop.has(e.id)) level.set(e.target, Math.max(level.get(e.target) ?? 1, (level.get(id) ?? 0) + 1));
  const last = Math.max(1, ...[...level.entries()].filter(([id]) => !id.startsWith("p:")).map(([, l]) => l)) + 1;
  const stacks = new Map<number, number>();
  const placed: Node[] = nodes.map((n) => {
    const column = n.data.kind === "out" ? last : level.get(n.id) ?? 1;
    const y = stacks.get(column) ?? 0, height = 34 + Math.max(n.data.inputs.length, n.data.outputs.length, 1) * 16;
    stacks.set(column, y + height + 18);
    return { id: n.id, type: "cell", position: { x: column * 230, y }, data: n.data };
  });
  return { nodes: placed, edges };
}

export function NetlistView({ netlist, top }: { netlist?: YNetlist; top?: string }) {
  const modules = netlist?.modules ?? {};
  const names = Object.keys(modules);
  const [chosen, setChosen] = useState<string>();
  const current = chosen && modules[chosen] ? chosen : names.find((n) => pretty(n) === top) ?? names[0];
  const graph = useMemo(() => (current ? build(modules[current], new Set(names)) : undefined), [netlist, current]);
  if (!current || !graph) return <Empty>Run the compilation to see the elaborated netlist.</Empty>;
  const cells = Object.keys(modules[current].cells ?? {}).length;
  return (
    <div className="netlist">
      <div className="netlist-bar">
        <label>Module<select className="cell auto" value={current} onChange={(e) => setChosen(e.target.value)}>{names.map((n) => <option key={n} value={n}>{pretty(n)}</option>)}</select></label>
        <span className="muted">{cells} cells, {graph.edges.length} connections. Double-click a module instance to look inside.</span>
      </div>
      {cells > 600 ? <Empty>This module has {cells} cells, too many to draw. Choose a smaller module.</Empty> : (
        <ReactFlow key={current} nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes} fitView minZoom={0.05} nodesConnectable={false} deleteKeyCode={null}
          onNodeDoubleClick={(_, node) => { const type = modules[current].cells?.[node.id.slice(2)]?.type; if (type && modules[type]) setChosen(type); }}>
          <Background gap={20} size={1} /><Controls showInteractive={false} /><AutoFit subject={current} /><MiniMap pannable zoomable />
        </ReactFlow>
      )}
    </div>
  );
}
