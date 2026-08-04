# OpenHDL Designer for VS Code

Open `.ohdl.json` projects as editable graphical HDL diagrams and move between hierarchy, component layout, and VHDL/Verilog/SystemVerilog source without leaving VS Code.

## Main workflow

1. Run **OpenHDL: Import HDL Workspace** or open an existing `.ohdl.json` project.
2. Use the **OpenHDL / Hierarchy** Activity Bar view to browse design units, instances, ports, nets, FSMs, and truth tables.
3. Drag blocks in the custom diagram editor, connect ports, add components, or run **Auto layout**.
4. Press `Ctrl+Alt+C` to open the selected object's HDL source.
5. In an HDL editor, press `Ctrl+Alt+D` or use the CodeLens above a module/entity to return to its diagram.

The visual editor changes the `.ohdl.json` text document through the VS Code edit API, so standard save, dirty-state, undo, redo, and file watching behavior are retained. Independent nets use separate orthogonal routing lanes, top-level handles face the design interior, and behavioral or expression-based connections are clearly marked.

## Install the packaged extension

With registry access, build a canonical package through `@vscode/vsce`:

```bash
pnpm build
pnpm package
```

For an isolated/offline build after `dist/` has been compiled:

```bash
python3 scripts/package-offline-vsix.py
```

Install the resulting `.vsix` from **Extensions: Install from VSIX...** or with:

```bash
code --install-extension openhdl-designer-vscode-0.6.1.vsix
```

