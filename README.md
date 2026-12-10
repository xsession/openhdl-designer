# OpenHDL Designer

OpenHDL Designer is an offline, local-first graphical HDL visualizer, editor and generator inspired by the workflow class of HDL Designer and EASE. It is a clean-room implementation and does not copy proprietary code, assets or file formats.

## Working features

The workbench has nine workspaces on one project file:

- **Project**: overview, device, top unit, checks at a glance
- **Library**: every component and bus definition by vendor, library, name and version (VLNV); IP-XACT import and export
- **Component**: ports, parameters, bus interfaces with port maps, memory maps with registers and bit fields, address spaces, file sets, implementation (text, state machine, truth table)
- **Design**: hierarchical diagram in columns; bus interfaces connect with one line, single wires as ad hoc nets
- **Memory**: address spaces of the masters and the register maps they reach
- **Pins**: package view and assignment table (location, I/O standard, pull, drive, slew), clocks; reads and writes QSF, SDC, XDC, PCF, LPF, UCF and CST
- **HDL**: the generated SystemVerilog, Verilog or VHDL, register banks, C headers, register pages, constraints and IP-XACT
- **Simulation**: generated testbench, Icarus Verilog or Verilator run, structure and objects panes, wave window with cursor, marker, radix and edge stepping, transcript
- **Build**: analysis, synthesis (Yosys), place and route (nextpnr for iCE40 and ECP5), bitstream; flow summary, resource usage, Fmax, netlist viewer, messages

Also:

- Integrity checks while you edit: bus compatibility, port maps, address overlaps, field overlaps, pin clashes
- Register bank generator with APB4, AXI4-Lite, Wishbone and Avalon-MM front ends
- Undo and redo, light and dark theme, local autosave and server-side projects
- First-class OSS CAD Suite provider with detection and version reporting
- Browser UI, single-container Docker deployment and `./data` persistence
- VS Code custom editor, HDL import CodeLens and generation commands

It is a clean-room work: the workflow follows IP-XACT tools and FPGA vendor suites, but no code, asset or file of
theirs is used. See [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md) for what is and is not covered.

## Run locally

```bash
corepack enable
pnpm install
pnpm build
pnpm dev
```

During development open `http://localhost:4300`. The API runs at `http://localhost:4310`.
A new session opens the demo design (an APB master, a timer with registers and an LED counter on an iCE40 HX8K);
the same project is in `examples/demo-soc`.

After `pnpm build`, one process serves both the API and the UI:

```bash
OPENHDL_HOST=127.0.0.1 OPENHDL_PORT=4310 pnpm start
```

`OPENHDL_DATA` is the project folder (default `./data`), `OPENHDL_WEB` the built UI, `OSS_CAD_SUITE_ROOT` the
tool suite. `?workspace=Design` and `?theme=dark` in the address choose the first view.

## Tests

```bash
pnpm test
```

The register bank test simulates the generated bank when `iverilog` is on the path or under `OSS_CAD_SUITE_ROOT`.

## Docker

```bash
docker compose up --build
```

Open `http://localhost:4300`. Project data is stored under `./data` beside the Compose file. The image embeds a pinned OSS CAD Suite nightly, including synthesis, simulation, formal, place-and-route, programming and waveform tools. See [`docs/OSS_CAD_SUITE.md`](docs/OSS_CAD_SUITE.md).

## Project format

Projects use versioned `.ohdl.json` files. Schema v1 files are migrated to schema v2 when opened; bus interfaces, memory maps, constraints and the simulation setup are optional fields of schema v2. Generated HDL is deterministic and the graphical model is the source of truth.

## Toolchain example

```json
{
  "toolchains": {
    "lint": {
      "kind": "lint",
      "command": "verilator",
      "args": ["--lint-only", "generated/top.sv"]
    },
    "simulate": {
      "kind": "simulate",
      "command": "iverilog",
      "args": ["-g2012", "-o", "build/sim", "generated/top.sv", "tb/top_tb.sv"]
    }
  }
}
```

Only commands present in `OPENHDL_ALLOWED_TOOLS` may be executed by the local service.

## VS Code extension

```bash
pnpm --filter @openhdl/vscode package
```

The extension provides:

- `.ohdl.json` custom editor
- **OpenHDL: Open Designer**
- **OpenHDL: Generate HDL**
- **OpenHDL: Import Current HDL**
- CodeLens on Verilog, SystemVerilog and VHDL files
- `openhdl.serverUrl` configuration

## Cherry native host

InfiniteHQ Cherry is a C++/Lua framework. The TypeScript editor therefore runs behind a typed local service boundary while `apps/cherry-host` owns the native Windows/Linux launcher. `scripts/bootstrap-cherry.sh` fetches Cherry. Pin a tested Cherry commit before release and replace the launcher browser opening with the selected Cherry web-surface or native canvas integration.

## Validation status

The model, protocol and HDL packages compile with TypeScript 5.8 in the supplied environment. Full pnpm workspace and GUI builds require npm registry access; registry DNS was unavailable during archive generation.

## OSS CAD Suite quick start

```bash
OSS_CAD_SUITE_VERSION=2026-07-15 pnpm toolchain:install
source scripts/openhdl-env.sh
pnpm dev
```

Check the active provider at `GET /api/toolchains/oss-cad-suite` or run **OpenHDL: OSS CAD Suite Status** in VS Code.
