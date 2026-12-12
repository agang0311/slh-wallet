#!/bin/sh
set -eu
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="$PWD/.build/target" TMPDIR="$PWD/.build/tmp"
mkdir -p "$TMPDIR"
if ! command -v cargo >/dev/null; then
    export PATH="$HOME/.rustup/toolchains/1.93.1-x86_64-unknown-linux-gnu/bin:$HOME/.cargo/bin:$PATH"
fi
# The isolated audit runner has an offline mirror. Keep its original files read-only.
mirror="${XDG_CACHE_HOME:-$HOME/.cache}/slh-wallet-vm-v2.1.0/cargo"
if [ -z "${CARGO_HOME:-}" ] && [ -d "$mirror" ]; then
    export CARGO_HOME="$PWD/.build/cargo"
    if [ ! -d "$CARGO_HOME" ]; then cp -a "$mirror" "$CARGO_HOME"; fi
fi
cargo build --release --locked --offline -j "${CARGO_BUILD_JOBS:-4}"
