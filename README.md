# OpenHDL Designer

OpenHDL Designer is an offline, local-first graphical HDL visualizer, editor and generator inspired by the workflow class of HDL Designer and EASE. It is a clean-room implementation and does not copy proprietary code, assets or file formats.

## Working features

- Hierarchical block diagrams with ports, buses, instances and nets
- FSM and truth-table editors with synthesizable HDL generation
- SystemVerilog, Verilog and VHDL project generation
- Basic HDL module/entity import and project diagnostics
- Local project persistence, deterministic export and schema migration
- First-class OSS CAD Suite provider with detection, version reporting and environment activation
- GHDL/NVC/Icarus/Verilator/Yosys/Slang/SBY/nextpnr/openFPGALoader adapters
- Browser UI, single-container Docker deployment and `./data` persistence
- VS Code custom editor, HDL import CodeLens and generation commands
- Cherry-compatible native host boundary for Windows/Linux packaging

See [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md) for exact parity boundaries.

## Run locally

```bash
corepack enable
pnpm install
pnpm build
pnpm dev
```

During development open `http://localhost:4300`. The API runs at `http://localhost:4310`.

## Docker

```bash
docker compose up --build
```

Open `http://localhost:4300`. Project data is stored under `./data` beside the Compose file. The image embeds a pinned OSS CAD Suite nightly, including synthesis, simulation, formal, place-and-route, programming and waveform tools. See [`docs/OSS_CAD_SUITE.md`](docs/OSS_CAD_SUITE.md).

## Project format

Projects use versioned `.ohdl.json` files. Schema v1 files are migrated to schema v2 when opened. Generated HDL is deterministic and the graphical model is the source of truth.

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
