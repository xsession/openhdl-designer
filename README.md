# OpenHDL Designer

OpenHDL Designer is an offline, local-first graphical HDL visualizer, editor and generator inspired by the workflow class of HDL Designer and EASE. It is a clean-room implementation and does not copy proprietary code, assets or file formats.

## Working features

The workbench has ten workspaces on one project file:

- **Project**: overview, device, top unit, checks at a glance
- **Library**: every component and bus definition by vendor, library, name and version (VLNV); IP-XACT import and export
- **Component**: ports, parameters, bus interfaces with port maps, memory maps with registers and bit fields, address spaces, file sets, implementation (text, state machine, truth table)
- **Design**: hierarchical diagram in columns; bus interfaces connect with one line, single wires as ad hoc nets
- **Memory**: address spaces of the masters and the register maps they reach
- **Pins**: the FPGA pins page of [pin_configurator](https://github.com/xsession/pin_configurator): package view and assignment table (location, I/O standard, pull, drive, slew), clocks; reads and writes QSF, SDC, XDC, PCF, LPF, UCF, CST and PDC. The server hands out that page from the folder `pin_configurator` beside this one, or from `OPENHDL_PIN_CONFIGURATOR`; the pins stay in the project (`constraints`)
- **HDL**: the generated SystemVerilog, Verilog or VHDL, register banks, C headers, register pages, constraints and IP-XACT
- **Simulation**: generated testbench, Icarus Verilog or Verilator run, structure and objects panes, wave window with cursor, marker, radix and edge stepping, transcript
- **Build**: analysis, synthesis (Yosys), place and route (nextpnr for iCE40 and ECP5, nextpnr-xilinx for Artix-7 and Spartan-7), bitstream; flow summary, resource usage, Fmax, clock crossings (every path between two clocks and what protects it), netlist viewer, messages
- **Debug**: one design on two targets. A switch in the toolbar chooses the **emulator** or the **physical FPGA**; Launch (F5) builds, then starts the emulator or loads the device with openFPGALoader. Both show the pins live and let inputs be driven; switching while a session runs moves the design to the other target

The panes around the editor adapt to the work and to the window:

- Drag the bar beside a pane to resize it; drag it to the edge, press its arrow or the pane's ✕ to close it. The bar stays at the edge and opens the pane again. Double-click a bar for the first size
- The buttons at the right of the toolbar and Ctrl+B (navigator), Ctrl+J (messages) and Ctrl+Alt+B (properties) do the same; "Editor only" closes all panes and brings them back. The panes inside the workspaces (files, sections, tasks, simulation objects, transcript, package view) have the same bars. Sizes are remembered; View > Reset all pane sizes forgets them
- The navigator filters and folds; the messages filter by severity
- In the design diagram no component lies on another, a drawing that you have not moved stays fitted, and the wires of a selected component stand out

State machines are drawn with the editor of [CHSM](https://github.com/xsession/chsm) (`apps/web/src/chsm`): states with their
entry, do and exit statements, right-angled transitions with `[condition]/ action`, and the same machine beside it as an
outline (linear statechart). Drag states, lines and labels in the drawing, or the arrows in the outline to another state;
transitions are asked in the order shown, the one without a condition last. The generated SystemVerilog runs a state's exit,
the transition's action and the next state's entry in the clock cycle in which the transition is taken; what they drive is
0 otherwise. States inside of states are not supported, and the VHDL output has no state machines yet.

Also:

- Integrity checks while you edit: bus compatibility, port maps, address overlaps, field overlaps, pin clashes
- Register bank generator with APB4, AXI4-Lite, Wishbone and Avalon-MM front ends
- Undo and redo, light and dark theme, local autosave and server-side projects
- First-class OSS CAD Suite provider with detection and version reporting
- Browser UI, single-container Docker deployment and `./data` persistence
- VS Code custom editor, HDL import CodeLens and generation commands

It is a clean-room work: the workflow follows IP-XACT tools and FPGA vendor suites, but no code, asset or file of
theirs is used. See [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md) for what is and is not covered.

## Documentation

| Page | Content |
| --- | --- |
| [Getting started](docs/getting-started.md) | Install, start, and a first walk through the demonstration project |
| [User guide](docs/user-guide.md) | The screen, the ten workspaces, menus and keys |
| [Reference](docs/reference.md) | Commands, settings, the project file, generated files, the HTTP API |
| [Troubleshooting](docs/troubleshooting.md) | The messages you may meet and what to do |
| [OSS CAD Suite](docs/OSS_CAD_SUITE.md) | Installing and finding the open FPGA tools |
| [Feature matrix](docs/FEATURE_MATRIX.md) | What is covered, and the limits |
| [Architecture](docs/ARCHITECTURE.md) | The packages and how they fit together |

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

**Write generated files** (File menu, or the HDL workspace) writes the HDL, register banks, headers and constraints into the project's
own folder under `OPENHDL_DATA`: `<project name>/<Output directory>`, where *Output directory* is under Settings in the
Project workspace (`generated` when empty). The setting is a folder inside the project: leading slashes and `..` steps
are dropped, so it cannot point elsewhere. The message after writing names the folder and the number of files.

## Projects of the FPGA makers' tools

**File > Import vendor project…** reads a project folder, or a .zip of it, of

| Tool | Project file | Constraints |
| --- | --- | --- |
| Xilinx Vivado | `.xpr`, or a script (`create_project`, `read_verilog`…) | `.xdc`, `.sdc` |
| Xilinx ISE | `.xise`, or an xtclsh script | `.ucf` |
| Intel Quartus Prime (Arria 10, Cyclone, MAX, Stratix) | `.qsf` with its `.qip` files | `.qsf`, `.sdc` |
| Lattice Diamond | `.ldf`, or a script | `.lpf` |
| Lattice Radiant | `.rdf`, or a script | `.pdc`, `.sdc` |

Choose the folder that also holds the sources: a project often names files outside its own folder. The dialog shows the device, top,
sources, pins and clocks, and lists what it could not read: IP cores, block designs, schematics and memory contents.

**File > Export for a vendor's tool…** writes a .zip for one of the same five tools. Quartus opens the `.qpf` in it; the others
make their project with the script in it (`create_<name>.tcl`), and the `README.txt` says how. Source files come out exactly as they
were imported unless something in them was changed here. Constraint lines without a field of their own are kept and written back for
the same tool.

To move a design to another maker, give the order code of the new part, for example `10AX115S2F45I1SG`. Pin places stay out, because
they belong to the old part, and primitives of the old maker (clock buffers, PLLs, memories) are listed for you to replace.

The same is offered by the service: `POST /api/vendor/import` with `{files: [{path, content}], path?}` and `POST /api/vendor/export` with
`{project, tool, device?}`, where `tool` is `vivado`, `ise`, `quartus`, `diamond` or `radiant`.

## Debug targets

| | Emulator | Hardware |
| --- | --- | --- |
| What runs | The built bitstream, decoded back to a model (iCE40 with Project IceStorm; ECP5 through the Trellis reader of `fpga_emulator`, Artix-7 and Spartan-7 through its Project X-Ray reader, when `FPGA_EMULATOR_HOME` points at its `FPGA-Emulation-Pilot` folder; set `OPENHDL_PYTHON` to a Python 3.12 or newer for it), else the synthesised netlist on the family's cell models (Spartan-6, 7-series, Gowin), else the generated HDL | The built bitstream, loaded with openFPGALoader (SRAM, or flash when chosen) |
| Pins | Read and driven directly | Through the debug probe |
| Waves | Recorded from launch on | None |
| Time | Simulated, in steps | Real |

The **debug probe** is a generated serial bridge wrapped around the top unit (`debug/<top>_dbg.sv`, the synthesis top
when the probe is on). It needs a clock constraint and two pins, `dbg_rx` and `dbg_tx`, assigned in **Pins**. The
host reads a snapshot of the pins and forces inputs over a serial port at 115200 baud by default. Without the probe
the device still runs the design; its pins are then not visible from the PC.

The **SPI** tab of a session is an SPI master on four pins of the design (clock, MOSI, MISO, chip select; mode 0
to 3, 1 to 32 bits): it sends a frame and shows the answer, so an SPI slave can be tried before the firmware of
the microcontroller exists (`/api/debug/spi`). `examples/spartan6-spi-bridge` is such a design for an XC6SLX9.

The packages, pins and banks of the devices (iCE40, ECP5, MachXO, Spartan-6, Artix-7, Spartan-7) are tables of
pin_configurator (`web/fpga-parts`, made by its `tools/fpga_parts.py`).

For Artix-7 and Spartan-7 devices (xc7a35t to xc7a200t, xc7s50) **Compile** makes a `.bit` when the server finds nextpnr-xilinx and the
X-Ray tools: set `OPENXC7` to the unpacked openXC7 package and `XRAY_DB` to the database. Every port needs a pad. With
`FPGA_EMULATOR_HOME` set, **Debug** runs the built image, decoded back to logic. `examples/artix7-spi-bridge` is such a
design for an XC7A100T.

The image model for the emulator shows the pads; the HDL model shows every signal. Devices without an image reader
run the HDL model.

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
pnpm vscode:package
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

The full pnpm workspace (packages, server, web UI) builds with `pnpm build` and its tests pass with `pnpm test`
(Vitest; the register bank test also simulates with Icarus Verilog when it is found). The emulator target is
checked in simulation; the hardware target was written against openFPGALoader and the probe protocol but has not
yet programmed a board. See [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md) for the limits.

## OSS CAD Suite quick start

```bash
OSS_CAD_SUITE_VERSION=2026-07-15 pnpm toolchain:install
source scripts/openhdl-env.sh
pnpm dev
```

Check the active provider at `GET /api/toolchains/oss-cad-suite` or run **OpenHDL: OSS CAD Suite Status** in VS Code.
