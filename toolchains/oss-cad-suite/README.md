# OSS CAD Suite provider

OpenHDL detects `OSS_CAD_SUITE_ROOT`, then prepends its `bin` and `py3bin` directories for every restricted tool invocation. The `/api/toolchains/oss-cad-suite` endpoint reports paths and versions.

Recommended project commands include Yosys synthesis, Slang linting, Icarus/Verilator/GHDL simulation, SBY formal verification, nextpnr place-and-route, and openFPGALoader programming.
