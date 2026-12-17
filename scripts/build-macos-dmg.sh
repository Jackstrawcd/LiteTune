#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE_BIN="/Users/wangdongming/.nvm/versions/node/v24.18.0/bin"
CARGO_BIN="/Users/wangdongming/.cargo/bin"
export PATH="$NODE_BIN:$CARGO_BIN:$PATH"

cd "$ROOT_DIR"

VERSION="$(node -p "require('./package.json').version")"
APP_NAME="$(node -p "require('./src-tauri/tauri.conf.json').productName")"
OUT_DIR="$ROOT_DIR/dist-release"
OUT_DMG="$OUT_DIR/LiteTune-v${VERSION}-macOS-AppleSilicon.dmg"
STAGE_DIR="/tmp/litetune-dmg-stage"

echo "Building macOS ${APP_NAME} v${VERSION} (.app + .dmg)..."
npx tauri build --bundles app -- --offline

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR" "$OUT_DIR"
cp -R "$ROOT_DIR/src-tauri/target/release/bundle/macos/${APP_NAME}.app" "$STAGE_DIR/${APP_NAME}.app"
ln -s /Applications "$STAGE_DIR/Applications"
codesign --force --deep --sign - "$STAGE_DIR/${APP_NAME}.app"

hdiutil create -volname "${APP_NAME}" -srcfolder "$STAGE_DIR" -ov -format UDZO "$OUT_DMG"
rm -rf "$STAGE_DIR"

echo "macOS DMG ready:"
ls -lh "$OUT_DMG"
