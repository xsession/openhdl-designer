# Changelog

## 0.6.1

- Fixed missing theme-variable fallbacks that caused serif text, transparent nodes, and invisible selected cards outside a fully initialized VS Code theme.
- Corrected top-level input/output handle orientation so wires no longer pass through I/O cards.
- Added lane-aware orthogonal routing with junction dots so unrelated signals cannot look electrically shorted.
- Added explicit `HDL`, `local`, `expr`, and `open` connection-state markers.
- Marked outputs driven by preserved behavioral HDL, including process/always-block assignments.
- Changed numeric vector labels from ambiguous forms such as `[8]` to `8b`.
- Corrected the Full-HD reference test so it captures the original design before component-insertion tests mutate it.
- Increased imported-project layout margins to reserve routing corridors around top-level ports.

## 0.6.0

- Added the OpenHDL Activity Bar container with Hierarchy and Components views.
- Replaced the JSON textarea custom editor with a graphical component-layout editor.
- Added draggable instances, top-level ports, net creation, automatic layout, zoom, pan, fit, and hierarchy navigation.
- Added two-way source navigation for VHDL, Verilog, and SystemVerilog.
- Added per-unit CodeLens actions, editor title actions, keyboard shortcuts, and a diagram/code status-bar switcher.
- Added component instantiation from the Components view and diagram property editing with VS Code undo/redo integration.
