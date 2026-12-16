# LiteTune Agent 开发与发版打包规范

本文件定义了 **LiteTune**（Tauri v2 + Rust + React 19 + TypeScript + SQLite）跨平台（macOS / Windows / Android）构建、版本管理与发版产物输出规则。后续任何开发与发版任务都应遵守以下规范。

---

## 1. 版本号同步规则

发版或升级版本号（遵循语义化版本 `MAJOR.MINOR.PATCH`，例如 `1.0.0`）时，必须同步更新以下 4 个文件：

1. `package.json` → `"version"`
2. `src-tauri/tauri.conf.json` → `"version"`
3. `src-tauri/Cargo.toml` → `[package].version`
4. `src-tauri/gen/android/app/tauri.properties` → `tauri.android.versionName` 与递增后的 `tauri.android.versionCode`

> App 内的「关于 LiteTune」弹窗（`src/components/AboutModal.tsx`）会优先读取 Tauri 运行时版本号（`getVersion()`）并以 `package.json` 版本号兜底，确保界面展示与包体元数据完全一致。

---

## 2. 发版产物输出目录与命名规范

- **统一输出目录**：所有平台正式构建产物必须统一输出至项目根目录下的 `dist-release/`。
- **强制携带版本号**：文件名统一采用 `LiteTune-v<VERSION>-<PLATFORM>.<EXT>` 格式（版本号由打包脚本自动从 `package.json` 读取）：

| 目标平台 | 架构 / 形式 | 输出路径模板 |
| :--- | :--- | :--- |
| **macOS** | Apple Silicon (`arm64`) 标准 `.dmg` 安装镜像（不构建 Intel） | `dist-release/LiteTune-v{VERSION}-macOS-AppleSilicon.dmg` |
| **Windows** | `x86_64` 绿色便携单文件 `.exe` | `dist-release/LiteTune-v{VERSION}-Windows-x64.exe` |
| **Android** | `arm64-v8a` 手机 / 车机 `.apk` | `dist-release/LiteTune-v{VERSION}-Android-arm64.apk` |

---

## 3. 本机工具链约定（macOS Apple Silicon 宿主机）

构建脚本已内嵌以下路径，手动执行命令时也必须使用同一套工具链：

- **Node.js（原生 arm64）**：`/Users/wangdongming/.nvm/versions/node/v24.18.0/bin`（禁止使用旧版/x86_64 Node）
- **Rust & `cargo-xwin`**：`/Users/wangdongming/.cargo/bin`
- **JDK 17**：`/Users/wangdongming/Library/Android/jdk17/Contents/Home`
- **Android SDK**：`/Users/wangdongming/Library/Android/sdk-modern`
- **Android NDK r27c**：`/Users/wangdongming/Library/Android/sdk-modern/ndk/27.2.12479018`
- **Windows 交叉编译 LLVM 工具链**：直接复用 NDK r27c 内置 `toolchains/llvm/prebuilt/darwin-x86_64/bin`（提供 `clang-cl`、`lld-link`、`llvm-lib`、`llvm-rc`）

---

## 4. 标准三端打包命令

发版前先执行前端类型与构建检查：

```bash
PATH="/Users/wangdongming/.nvm/versions/node/v24.18.0/bin:$PATH" npm run build
```

然后按需运行以下一键脚本（均会自动读取 `package.json` 版本号并输出至 `dist-release/`）：

1. **macOS Apple Silicon `.dmg`**：
   ```bash
   ./scripts/build-macos-dmg.sh
   ```
   > 流程：`npx tauri build --bundles app -- --offline` → 拷贝 `LiteTune.app` 与 `/Applications` 软链到暂存目录 → `codesign --force --deep --sign -` 完整本地签名 → `hdiutil create -format UDZO` 生成标准 `.dmg`。
   > 如将 `.dmg` 分享给其他 Mac 用户，提示对方拖入「应用程序」后首次打开若被 Gatekeeper 拦截，在终端运行一次 `xattr -cr /Applications/LiteTune.app` 即可。

2. **Windows x64 便携 `.exe`**：
   ```bash
   ./scripts/build-windows.sh
   ```
   > 流程：通过 `cargo-xwin` 交叉编译 `x86_64-pc-windows-msvc` 并复制到 `dist-release/LiteTune-v{VERSION}-Windows-x64.exe`。

3. **Android 手机 / 车机 `.apk`**：
   ```bash
   ./scripts/build-android.sh
   ```
   > 流程：`npx tauri android build --apk --target aarch64` 并将产物复制到 `dist-release/LiteTune-v{VERSION}-Android-arm64.apk`。

---

## 5. 核心架构防回归守则

修改代码或发版前请勿破坏以下关键设计：

- **macOS WKWebView 音频流兼容**：
  - 仅在 Apple WebKit 桌面端对 ≥ 15 分钟的 B站 `.m4s` 长合集启用 Rust 本地 HLS Byte-Range 代理（`/hls/remote.m3u8`），普通曲目、Windows WebView2 与 Android ExoPlayer 均直走 `/stream/remote`。
  - 绝不对 HLS 流挂载 Web Audio `createMediaElementSource` 或 `crossOrigin="anonymous"`，且需在点击手势中同步调用 `unlockWebAudioOnGesture()`。
- **Android 后台与车机兼容**：
  - 保持 `CarMediaService`（Media3 `ExoPlayer` + `ForegroundService` + `MEDIA_BUTTON` + 预加载下一曲队列 + `CATEGORY_TRANSPORT` 媒体通知）及 `MainActivity` 的 `systemBars() or displayCutout()` 挖孔/灵动岛避让。
- **轻量化原则**：
  - 避免引入重型第三方运行时或多余依赖，优先复用纯 CSS、Web API、Rust 标准库及已缓存的 Cargo 依赖（支持离线编译）。
