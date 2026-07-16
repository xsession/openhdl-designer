#!/usr/bin/env bash
set -euo pipefail
VERSION="${OSS_CAD_SUITE_VERSION:-latest}"
DEST="${OSS_CAD_SUITE_DEST:-$PWD/tools}"
ARCH="${OSS_CAD_SUITE_ARCH:-}"
case "$(uname -s)-$(uname -m)" in
 Linux-x86_64) DEFAULT_ARCH=linux-x64;; Linux-aarch64|Linux-arm64) DEFAULT_ARCH=linux-arm64;;
 Darwin-x86_64) DEFAULT_ARCH=darwin-x64;; Darwin-arm64) DEFAULT_ARCH=darwin-arm64;;
 *) echo "Unsupported platform; set OSS_CAD_SUITE_ARCH" >&2; exit 2;; esac
ARCH="${ARCH:-$DEFAULT_ARCH}"
if [[ "$VERSION" == latest ]]; then VERSION="$(curl -fsSL https://api.github.com/repos/YosysHQ/oss-cad-suite-build/releases/latest | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"])')"; fi
STAMP="${VERSION//-/}"
FILE="oss-cad-suite-${ARCH}-${STAMP}.tgz"
URL="https://github.com/YosysHQ/oss-cad-suite-build/releases/download/${VERSION}/${FILE}"
mkdir -p "$DEST"; TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
echo "Downloading $URL"; curl -fL --retry 3 "$URL" -o "$TMP/$FILE"
tar -xzf "$TMP/$FILE" -C "$DEST"
"$DEST/oss-cad-suite/bin/yosys" -V
echo "Installed at $DEST/oss-cad-suite"
