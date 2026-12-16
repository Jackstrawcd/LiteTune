#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE_BIN="/Users/wangdongming/.nvm/versions/node/v24.18.0/bin"
CARGO_BIN="/Users/wangdongming/.cargo/bin"
NDK_LLVM_BIN="/Users/wangdongming/Library/Android/sdk-modern/ndk/27.2.12479018/toolchains/llvm/prebuilt/darwin-x86_64/bin"

export PATH="$NODE_BIN:$CARGO_BIN:$NDK_LLVM_BIN:$PATH"

cd "$ROOT_DIR"

VERSION="$(node -p "require('./package.json').version")"
echo "Building Windows x64 portable executable LiteTune v${VERSION} via cargo-xwin..."
npx tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --no-bundle

SRC_EXE="$ROOT_DIR/src-tauri/target/x86_64-pc-windows-msvc/release/litetune.exe"
OUT_DIR="$ROOT_DIR/dist-release"
OUT_EXE="$OUT_DIR/LiteTune-v${VERSION}-Windows-x64.exe"
mkdir -p "$OUT_DIR"
cp "$SRC_EXE" "$OUT_EXE"

echo "Windows portable executable ready:"
ls -lh "$OUT_EXE"
