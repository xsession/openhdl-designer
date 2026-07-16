# Architecture

1. **Model (`packages/model`)** — schema v2 JSON graph, migration, validation and project utilities.
2. **HDL (`packages/hdl`)** — import, deterministic generation, FSM/table compilation and diagnostics.
3. **Local service (`apps/server`)** — persistence, export, analysis and allow-listed tool execution.
4. **TypeScript UI (`apps/web`)** — block, FSM, truth-table, HDL, diagnostics and tool views.
5. **VS Code (`apps/vscode`)** — custom document editor, import, CodeLens and generated-file export.
6. **Cherry host (`apps/cherry-host`)** — native process/window boundary for Windows and Linux.

The `.ohdl.json` model is the source of truth. Generated HDL is deterministic. User-owned handwritten code belongs in explicit text blocks, avoiding accidental overwrite of arbitrary source.

## Security

- Project paths are resolved under `OPENHDL_DATA` and traversal is rejected.
- Tool commands are matched against `OPENHDL_ALLOWED_TOOLS`.
- Tool execution avoids shell expansion and has a timeout.
- The application has no cloud dependency or telemetry.

## Extension points

- Replace the basic import routines with tree-sitter or slang/GHDL semantic adapters.
- Add VCD/FST readers behind a waveform service.
- Add simulator/synthesizer adapters as named toolchains.
- Add a native Cherry canvas while retaining the model and RPC protocol.
