import { Background, Controls, ReactFlow } from "@xyflow/react";
import { createId, type ModuleModel, type StateMachine } from "@openhdl/model";
import { EmptyState } from "./EmptyState";
import { nodeTypes } from "./flowNodes";

type Props = {
  module?: ModuleModel;
  update: (module: ModuleModel) => void;
};

export function FsmEditor({ module, update }: Props) {
  if (!module) {
    return <EmptyState text="Add an FSM from the library." />;
  }

  const fsm = module.fsms?.[0];
  if (!fsm) {
    return <EmptyState text="Add an FSM from the library." />;
  }

  const currentModule: ModuleModel = module;
  const currentFsm: StateMachine = fsm;

  const nodes = currentFsm.states.map((state) => ({
    id: state.id,
    type: "state",
    position: state.position,
    data: { label: state.name, initial: state.initial },
  }));

  const edges = currentFsm.transitions.map((transition) => ({
    id: transition.id,
    source: transition.from,
    target: transition.to,
    label: transition.condition || "else",
  }));

  function updateFsm(nextFsm: StateMachine) {
    update({
      ...currentModule,
      fsms: currentModule.fsms?.map((entry) =>
        entry.id === currentFsm.id ? nextFsm : entry,
      ) ?? [],
    });
  }

  return (
    <div className="split">
      <ReactFlow nodeTypes={nodeTypes} nodes={nodes} edges={edges} fitView>
        <Background />
        <Controls />
      </ReactFlow>
      <div className="panel">
        <h3>{currentFsm.name}</h3>
        <button
          onClick={() =>
            updateFsm({
              ...currentFsm,
              states: [
                ...currentFsm.states,
                {
                  id: createId(),
                  name: `STATE_${currentFsm.states.length}`,
                  position: { x: 100 + currentFsm.states.length * 140, y: 260 },
                },
              ],
            })
          }
        >
          + State
        </button>
        {currentFsm.transitions.map((transition) => (
          <input
            key={transition.id}
            value={transition.condition ?? ""}
            onChange={(event) =>
              updateFsm({
                ...currentFsm,
                transitions: currentFsm.transitions.map((entry) =>
                  entry.id === transition.id
                    ? { ...entry, condition: event.target.value }
                    : entry,
                ),
              })
            }
          />
        ))}
        <button
          disabled={currentFsm.states.length < 2}
          onClick={() =>
            updateFsm({
              ...currentFsm,
              transitions: [
                ...currentFsm.transitions,
                {
                  id: createId(),
                  from: currentFsm.states[0]!.id,
                  to: currentFsm.states[1]!.id,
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
