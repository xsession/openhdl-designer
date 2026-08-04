import { Handle, Position, type Node, type NodeProps, type NodeTypes } from "@xyflow/react";
import type { Port } from "@openhdl/model";

type BlockNodeData = {
  label: string;
  ports?: Port[];
};

type StateNodeData = {
  label: string;
  initial?: boolean;
};

type BlockFlowNode = Node<BlockNodeData, "block">;
type StateFlowNode = Node<StateNodeData, "state">;

function BlockNode({ data }: NodeProps<BlockFlowNode>) {
  return (
    <div className="block-node">
      <b>{data.label}</b>
      {(data.ports ?? []).map((port) => (
        <div key={port.id} className="port-row">
          <Handle
            type={port.direction === "input" ? "target" : "source"}
            position={
              port.direction === "input" ? Position.Left : Position.Right
            }
            id={port.id}
          />
          <span>
            {port.name}
            {port.width ? `[${port.width}]` : ""}
          </span>
        </div>
      ))}
    </div>
  );
}

function StateNode({ data }: NodeProps<StateFlowNode>) {
  return (
    <div className={"state-node " + (data.initial ? "initial" : "")}>
      <Handle type="target" position={Position.Left} />
      <b>{data.label}</b>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export const nodeTypes: NodeTypes = {
  block: BlockNode,
  state: StateNode,
};
