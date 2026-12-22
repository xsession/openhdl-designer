import type { Model } from "./model";
export type View = { translate: [number, number]; scale: number };
type Params = { id: string; on_txt_click: (e: MouseEvent) => void; on_click: (e: MouseEvent) => void };
export class DrawingView {
  constructor(editor: object, svg: SVGSVGElement, signal: AbortSignal);
  readonly model: Model;
  readonly placing: string;
  watch?: ResizeObserver;
  mouse_pos: [number, number];
  gui: {
    svg: SVGSVGElement; view: View; get_view(): View; set_view(view: View): void; clear(): void;
    get_absolute_pos(event: { clientX: number; clientY: number }): [number, number];
    render_state(params: Params): void; render_transition(params: Params): void;
    states: Record<string, { obj: SVGElement }>; paths: Record<string, { obj: SVGElement }>;
  };
  fit(): void; redraw(): void; mark(): void; use(tool: string): void; zoom(factor: number): void;
  place(kind: "state" | "initial", at: [number, number]): void;
  key(event: KeyboardEvent): boolean;
}
