import type { Drawing } from "./layout";
export class Model {
  constructor(data: Drawing);
  data: Drawing;
  selection: Set<string>;
  set_parent(state: string, parent: string): void;
  delete_state(state: string): void;
  delete_transition(transition: string): void;
}
