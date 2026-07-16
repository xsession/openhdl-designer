#!/usr/bin/env bash
ROOT="${OSS_CAD_SUITE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/tools/oss-cad-suite}"
[[ -f "$ROOT/environment" ]] || { echo "OSS CAD Suite not found at $ROOT" >&2; return 1 2>/dev/null || exit 1; }
export OSS_CAD_SUITE_ROOT="$ROOT"
source "$ROOT/environment"
