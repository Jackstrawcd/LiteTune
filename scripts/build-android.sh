#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export JAVA_HOME="${JAVA_HOME:-/Users/wangdongming/Library/Android/jdk17/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-/Users/wangdongming/Library/Android/sdk-modern}"
export NDK_HOME="${NDK_HOME:-$ANDROID_HOME/ndk/27.2.12479018}"
export PATH="/Users/wangdongming/.nvm/versions/node/v24.18.0/bin:/Users/wangdongming/.cargo/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

cd "$ROOT_DIR"

VERSION="$(node -p "require('./package.json').version")"
echo "Using JAVA_HOME=$JAVA_HOME"
echo "Using ANDROID_HOME=$ANDROID_HOME"
echo "Using NDK_HOME=$NDK_HOME"
echo "Building Android APK LiteTune v${VERSION}..."

npx tauri android build --apk --target aarch64

SRC_APK="$ROOT_DIR/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk"
OUT_DIR="$ROOT_DIR/dist-release"
OUT_APK="$OUT_DIR/LiteTune-v${VERSION}-Android-arm64.apk"
mkdir -p "$OUT_DIR"
cp "$SRC_APK" "$OUT_APK"

echo "Android APK ready:"
ls -lh "$OUT_APK"
