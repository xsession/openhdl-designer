import { Background, Controls, ReactFlow } from "@xyflow/react";
import { createId, type ModuleModel, type StateMachine } from "@openhdl/model";
import { EmptyState } from "./EmptyState";
import { nodeTypes } from "./flowNodes";

type Props = {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
};

export function FsmEditor({ module, update }: Props) {
  const fsm = module?.fsms?.[0];

  if (!module || !fsm) {
    return <EmptyState text="Add an FSM from the library." />;
  }

  const nodes = fsm.states.map((state) => ({
    id: state.id,
    type: "state",
    position: state.position,
    data: { label: state.name, initial: state.initial },
  }));

  const edges = fsm.transitions.map((transition) => ({
    id: transition.id,
    source: transition.from,
    target: transition.to,
    label: transition.condition || "else",
  }));

  function updateFsm(nextFsm: StateMachine) {
    update({
      ...module,
      fsms: (module.fsms ?? []).map((entry) =>
        entry.id === fsm.id ? nextFsm : entry,
      ),
    });
  }

  return (
    <div className="split">
      <ReactFlow nodeTypes={nodeTypes} nodes={nodes} edges={edges} fitView>
        <Background />
        <Controls />
      </ReactFlow>
      <div className="panel">
        <h3>{fsm.name}</h3>
        <button
          onClick={() =>
            updateFsm({
              ...fsm,
              states: [
                ...fsm.states,
                {
                  id: createId(),
                  name: `STATE_${fsm.states.length}`,
                  position: { x: 100 + fsm.states.length * 140, y: 260 },
                },
              ],
            })
          }
        >
          + State
        </button>
        {fsm.transitions.map((transition) => (
          <input
            key={transition.id}
            value={transition.condition ?? ""}
            onChange={(event) =>
              updateFsm({
                ...fsm,
                transitions: fsm.transitions.map((entry) =>
                  entry.id === transition.id
                    ? { ...entry, condition: event.target.value }
                    : entry,
                ),
              })
            }
          />
        ))}
        <button
          disabled={fsm.states.length < 2}
          onClick={() =>
            updateFsm({
              ...fsm,
              transitions: [
                ...fsm.transitions,
                {
                  id: createId(),
                  from: fsm.states[0]!.id,
                  to: fsm.states[1]!.id,
                  condition: "1'b1",
                },
              ],
            })
          }
        >
          + Transition
        </button>
      </div>
    </div>
  );
}
