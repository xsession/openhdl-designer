import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
} from "@xyflow/react";
import { useEffect, useMemo } from "react";
import { createId, type ModuleModel } from "@openhdl/model";
import { nodeTypes } from "./flowNodes";

type Props = {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
};

export function BlockDiagramCanvas({ module, update }: Props) {
  const blockNodes = useMemo(
    () =>
      module
        ? [
            {
              id: module.id,
              type: "block",
              position: { x: 300, y: 120 },
              data: { label: module.name, ports: module.ports },
            },
            ...module.instances.map((instance) => ({
              id: instance.id,
              type: "block",
              position: instance.position,
              data: {
                label: `${instance.name}: ${instance.module}`,
                ports: instance.ports,
              },
            })),
          ]
        : [],
    [module],
  );

  const blockEdges = useMemo(
    () =>
      module
        ? module.nets.flatMap((net) =>
            net.to.map((target, index) => ({
              id: `${net.id}-${index}`,
              source: net.from.instanceId ?? module.id,
              sourceHandle: net.from.portId,
              target: target.instanceId ?? module.id,
              targetHandle: target.portId,
              label: net.name,
            })),
          )
        : [],
    [module],
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(blockNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(blockEdges);

  useEffect(() => setNodes(blockNodes), [blockNodes, setNodes]);
  useEffect(() => setEdges(blockEdges), [blockEdges, setEdges]);

  const connect = (connection: Connection) => {
    if (!module || !connection.source || !connection.target) {
      return;
    }

    const nextNet = {
      id: createId(),
      name: `net_${module.nets.length}`,
      from: {
        instanceId: connection.source === module.id ? undefined : connection.source,
        portId: connection.sourceHandle || "",
      },
      to: [
        {
          instanceId: connection.target === module.id ? undefined : connection.target,
          portId: connection.targetHandle || "",
        },
      ],
    };

    update({ ...module, nets: [...module.nets, nextNet] });
    setEdges((currentEdges) => addEdge(connection, currentEdges));
  };

  return (
    <ReactFlow
      nodeTypes={nodeTypes}
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={connect}
      fitView
    >
      <Background />
      <Controls />
      <MiniMap />
    </ReactFlow>
  );
}
