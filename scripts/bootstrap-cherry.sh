#!/usr/bin/env sh
set -eu
mkdir -p external
[ -d external/Cherry/.git ] || git clone --depth 1 https://github.com/infiniteHQ/Cherry.git external/Cherry
cmake -S apps/cherry-host -B build/cherry -DOPENHDL_FETCH_CHERRY=OFF -DCherry_DIR="$PWD/external/Cherry"
cmake --build build/cherry --config Release
