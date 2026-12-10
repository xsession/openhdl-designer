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

## Packages

| Package | Role |
| --- | --- |
| `packages/model` | Project schema, component and bus model, built-in buses, integrity checks, demo design |
| `packages/hdl` | HDL, register bank, C header, testbench and constraint generation; pin file reader |
| `packages/ipxact` | IP-XACT reader and writer with a small XML parser of its own |
| `packages/wave` | VCD reader and value formatting for the wave window |
| `apps/server` | Fastify API: projects, export, device lists, simulation and build flows in `<data>/.work/<project>` |
| `apps/web` | React workbench; generation and checks run in the browser, tools run through the server |

The server starts tools without a shell, with a time limit, inside the project's work folder. It listens on
`OPENHDL_HOST` (default all interfaces; use `127.0.0.1` on a desktop).

## Debug sessions

`apps/server/src/debug.ts` keeps one session at a time. Both targets answer the same calls (`/api/debug/start`,
`step`, `force`, `wave`, `stop`) with the same state: pins with their values and which of them can be driven.

- Emulator: the model (decoded image, synthesised netlist with the family's Yosys cell library, or generated HDL) is compiled with a command bench and runs as a `vvp`
  co-process. Commands on its standard input advance simulated time, set inputs and flush the wave file.
- Hardware: the build's image is loaded with openFPGALoader; the probe's serial line is set up with `stty` and
  spoken to as a file. The layout of the probe (`probeLayout` in `packages/model`) is shared by the generator
  and the host, and the probe reports its counts so a stale image is noticed.
