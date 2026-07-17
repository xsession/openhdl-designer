import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { Port } from "@openhdl/model";

type BlockNodeData = {
  label: string;
  ports?: Port[];
};

type StateNodeData = {
  label: string;
  initial?: boolean;
};

function BlockNode({ data }: NodeProps<BlockNodeData>) {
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

function StateNode({ data }: NodeProps<StateNodeData>) {
  return (
    <div className={"state-node " + (data.initial ? "initial" : "")}>
      <Handle type="target" position={Position.Left} />
      <b>{data.label}</b>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export const nodeTypes = {
  block: BlockNode,
  state: StateNode,
};
