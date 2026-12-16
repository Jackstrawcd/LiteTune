# LiteTune

<p align="center">
  <strong>轻量化 · 零广告 · 跨平台（macOS / Windows / Android 手机 & 车机）在线 + 本地音乐播放器</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.0.0-3ddc97?style=flat-square" alt="v1.0.0" />
  <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Rust-SQLite-orange?style=flat-square" alt="Rust + SQLite" />
  <img src="https://img.shields.io/badge/macOS-3.8MB-black?style=flat-square" alt="macOS 3.8MB" />
  <img src="https://img.shields.io/badge/Windows-7.0MB-0078D6?style=flat-square" alt="Windows 7.0MB" />
  <img src="https://img.shields.io/badge/Android-10MB-3DDC84?style=flat-square" alt="Android 10MB" />
</p>

**LiteTune** 是一款基于 **Tauri v2（Rust + React 19 + TypeScript + SQLite）** 打造的个人音乐播放器，定位为远离臃肿广告的日常听歌与车载蓝牙替代方案：包体极小、零广告、纯本地 SQLite 存储，兼顾在线聚合听歌/看 MV 与本地曲库离线播放。

---

## 核心特性

### 1. 极致轻量化 & 零广告三端覆盖
- **macOS（Apple Silicon）**：标准 `.dmg` 安装镜像仅 **3.8 MB**，免安装依赖，支持系统菜单栏托盘控制与关闭最小化到后台。
- **Windows x64**：单文件绿色便携 `.exe` 仅 **7.0 MB**，双击即用，支持系统托盘后台播放。
- **Android（手机 / 车机）**：`arm64` 安装包仅 **10 MB**，内置原生 Kotlin Media3 媒体播放服务。

### 2. 多音源插件生态 & 在线发现
- 内置免登录直连的 **B站音乐全曲源**（实时热榜、场景榜单、推荐歌单广场、全自动分页加载），并针对 macOS WKWebView 上的 6~10 小时超长合集内置 Rust 本地 HLS Byte-Range 转换代理，实现秒开拖拽。
- 兼容 **MusicFree 规范** `.js` 音源插件与 GitHub `plugins.json` 订阅源热更新，支持音源优先级排序、一键批量可用性检测与失效清理。
- 支持多源聚合搜索、搜索历史记录、跨源自动兜底与异常曲目自动跳过。

### 3. 沉浸式播放页 · 听歌 ↔ 高清 MV · 智能歌词
- **一键「听歌 ↔ 看 MV」无缝切换**：支持在全屏播放页或任意歌单/榜单行内直接点 `MV` 观看高清 MP4 视频流，切回听歌自动继承播放进度。
- **智能在线歌词匹配**：内置歌名关键词清洗与免登录 LRC 匹配（支持手动开关与「换词」重搜），支持按曲目保存 **`-0.5s / +0.5s` 歌词时间偏移微调**。
- **桌面悬浮迷你歌词**：macOS / Windows 支持置顶可拖拽双行迷你歌词条（带上下曲/暂停控制）。
- **动态视觉效果**：黑胶唱盘流光光环、双色极光呼吸背景、12 柱律动频谱条，浅色/深色皮肤下高对比度清晰可读。

### 4. 专业双端音效 & 个性外观
- **8 种实时 DSP 音效**：纯净人声、3D 环绕、音乐厅、高保真 Hi-Fi、LIVE 现场、车载重低音、轻柔助眠（桌面端基于 Web Audio API，Android 端直调系统硬件 AudioFX）。
- **播放倍速**：三端同步支持 `0.75x / 1.0x / 1.25x / 1.5x / 2.0x`。
- **6 套个性皮肤 + 自定义壁纸**：支持一键切换深色/清爽晨白等 6 套主题，并可上传自定义背景图片，实时调节壁纸透明度、模糊度与毛玻璃卡片透光度。

### 5. 车机蓝牙深度适配 & AMOLED 极简驾驶模式
- **原生后台播放服务**：Android 端使用 Media3 `ExoPlayer` + `ForegroundService` + `MediaSessionCompat`，支持息屏预加载下一曲队列（避免 WebView 冻结断播）、一键申请电池优化后台保活。
- **车机蓝牙联动**：支持方向盘/中控上下曲切换、锁屏与通知栏专辑封面、导航播报自动压低音量（Audio Focus Ducking）、蓝牙断开自动暂停（Becoming Noisy）与蓝牙歌词透传（歌名栏/歌手栏）。
- **全厂商安全区与标准灵动胶囊**：支持 `displayCutout()` 挖孔/灵动岛全方向避让，符合标准 `CATEGORY_TRANSPORT` 媒体通知规范，并提供可选状态栏歌词透传。
- **极简驾驶模式**：纯黑 AMOLED 防误触大按钮、高对比进度条、`-30s / +30s` 快退快进、左右滑动切歌、屏幕常亮与快捷歌单直达。

### 6. 本地曲库 · 离线管理 · 日常细节
- **本地曲库**：Rust 后台线程扫描（`lofty` 读取 MP3 / FLAC / M4A / WAV / OGG 内嵌封面与同目录 `.lrc`），支持歌单创建/重命名、排序与 `.json` / `.m3u` 导入导出及外部歌单跨源匹配导入。
- **离线下载管理**：支持单曲与整单并发离线缓存（自动附带 `.lrc`），显示离线存储/封面占用大小、一键清空缓存与「仅 Wi-Fi 下载」流量保护。
- **断点续播 & 日常工具**：自动记忆上次播放队列、进度、音量、播放模式，支持 ≥ 10 分钟长合集独立断点续播；内置「最近播放 / 常听热歌 TOP」、队列插队（下一首播放）与睡眠定时关闭。

---

## 下载与安装（Releases）

前往本仓库的 **[Releases](../../releases)** 页面下载对应平台安装包：

| 平台 | 文件名 | 说明 |
| :--- | :--- | :--- |
| **macOS (Apple Silicon)** | `LiteTune-v1.0.0-macOS-AppleSilicon.dmg` | 仅支持 M1 / M2 / M3 / M4 芯片；双击 `.dmg` 拖入 `Applications` 即可 |
| **Windows (x64)** | `LiteTune-v1.0.0-Windows-x64.exe` | 绿色便携单文件，双击直接运行（依赖系统自带 WebView2） |
| **Android (arm64)** | `LiteTune-v1.0.0-Android-arm64.apk` | 适用于 Android 7.0+ 手机与车机 |

> **macOS 首次打开提示说明**：由于未购买 Apple 开发者年度公证证书，从网络下载后首次打开若提示“无法验证开发者”或“已损坏”，将其拖入「应用程序」后打开终端执行一次以下命令即可永久放行：
> ```bash
> xattr -cr /Applications/LiteTune.app
> ```

---

## 本地开发与三端构建

环境要求：Node.js 22+ / Rust stable / Tauri v2 CLI（Android 需 JDK 17 + Android SDK/NDK；Windows 交叉编译需 `cargo-xwin` + LLVM）。详细打包规则见 [AGENTS.md](./AGENTS.md)。

```bash
# 安装前端依赖
npm install

# 启动本地开发模式
npm run tauri dev

# 前端类型检查与构建
npm run build

# 打包 macOS Apple Silicon (.dmg) -> dist-release/
./scripts/build-macos-dmg.sh

# 交叉打包 Windows x64 便携版 (.exe) -> dist-release/
./scripts/build-windows.sh

# 打包 Android arm64 (.apk) -> dist-release/
./scripts/build-android.sh
```

---

## 项目结构

```text
├── src/                      # React 19 + TypeScript 前端界面与插件运行时
│   ├── components/           # 发现页、曲库、全屏播放/MV、驾驶模式、音效/皮肤/定时/关于弹窗
│   ├── plugins/              # 内置音源与默认订阅配置
│   ├── services/             # MusicFree 插件沙箱、在线歌词/MV解析、DSP音效、原生桥接
│   └── styles/               # 主题变量与响应式样式
├── src-tauri/                # Rust 核心后端与 Android 原生代码
│   ├── src/                  # SQLite 数据层、本地扫描、流式下载、音频/HLS 代理、托盘
│   └── gen/android/          # Android Media3 CarMediaService & MainActivity (Kotlin)
├── scripts/                  # macOS / Windows / Android 一键发版脚本
├── dist-release/             # 统一带版本号的正式构建产物输出目录（不纳入 Git）
└── AGENTS.md                 # 版本号同步与三端发版规范
```

---

## 免责声明

本项目仅供个人学习、技术研究与本地音频管理使用，本身不存储、不托管任何受版权保护的音视频内容。所有在线音源均通过第三方插件机制由用户自行接入，请遵守当地法律法规并支持正版音乐。
