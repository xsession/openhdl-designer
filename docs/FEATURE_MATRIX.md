# Feature matrix

## Implemented in this repository

- Versioned schema v2, migration from schema v1, validation and stable IDs
- Hierarchical modules, ports, buses, instances, nets, parameters/generics and source anchors
- Interactive block canvas with editable module and port properties
- FSM model/editor, transition guards/actions and synthesizable SystemVerilog generation
- Truth-table model/editor, overlap and binary coverage analysis, combinational generation
- Structural SystemVerilog/Verilog and VHDL generation with real net-to-port mapping
- Basic Verilog/SystemVerilog module and VHDL entity import
- Deterministic whole-project generation and export
- Project diagnostics and unresolved hierarchy checks
- Local-first autosave cache plus server-side project persistence and discovery
- Restricted subprocess adapters for GHDL, NVC, Icarus, Verilator, Yosys, nextpnr and openFPGALoader
- Browser/Docker application and persistent `./data` storage
- VS Code custom editor, HDL import, generation command, CodeLens and configurable server URL
- Windows/Linux CMake launcher boundary for the Cherry native host

## Architecture-ready but not equivalent to decades-old proprietary implementations

- Full IEEE grammar parsing and semantic elaboration
- Lossless arbitrary HDL round-trip editing
- Vendor encrypted IP and proprietary database compatibility
- Proprietary simulator/synthesis integrations requiring commercial SDKs or licenses
- Native Cherry diagram renderer and docking widgets (the browser editor is the working UI)
- FST waveform decoding, timing diagrams and interactive signal forcing
- Formal verification, CDC/RDC, constraint editing and device-specific pin planning
- Team database, license server and enterprise PLM integrations

These remaining items need separate tool-specific engineering and, for proprietary formats, vendor permission. The project format and service boundaries are designed so they can be added without rewriting the editor.
