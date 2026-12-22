export class LinearView {
  constructor(editor: object, host: HTMLElement);
  svg: SVGSVGElement;
  render(): void; show(selection: object): void; rename(): void; run(command: string): Promise<unknown>; key(event: KeyboardEvent): boolean;
  chosen?: { state: string; kind: string; transition?: string; target?: string };
}
