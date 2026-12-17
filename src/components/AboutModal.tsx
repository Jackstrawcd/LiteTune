import React, { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import {
  Car,
  Film,
  HardDrive,
  Info,
  Music2,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import pkg from "../../package.json";
import { isAndroidNativeAudio } from "../services/nativeCarAudio";

interface AboutModalProps {
  imageCacheBytes?: number;
  onClearImageCache?: () => Promise<void>;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function detectPlatformLabel(): string {
  if (isAndroidNativeAudio()) return "Android 手机 / 车机端";
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/Macintosh|Mac OS X/i.test(ua)) return "macOS 桌面端";
  if (/Windows/i.test(ua)) return "Windows 桌面端";
  return "跨平台桌面端";
}

export const AboutModal: React.FC<AboutModalProps> = ({
  imageCacheBytes = 0,
  onClearImageCache,
  onClose,
}) => {
  const [version, setVersion] = useState<string>(pkg.version || "1.0.0");
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    getVersion()
      .then((v) => {
        if (v) setVersion(v);
      })
      .catch(() => {});
  }, []);

  const platformLabel = detectPlatformLabel();

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card about-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Info size={18} color="var(--accent)" />
            <h3>关于 LiteTune音乐</h3>
          </div>
          <button className="btn-icon" onClick={onClose} title="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="about-hero">
          <div className="about-logo about-logo-img">
            <img src="/app-icon.png" alt="LiteTune音乐" className="brand-logo-img" />
          </div>
          <div className="about-hero-text">
            <div className="about-title-row">
              <span className="about-app-name">LiteTune音乐</span>
              <span className="about-version-pill">v{version}</span>
            </div>
            <div className="about-tagline">
              轻量化 · 零广告 · 在线 + 本地跨平台音乐播放器
            </div>
            <div className="about-platform-meta">
              当前运行环境：{platformLabel} · Tauri v2 + Rust 内核
            </div>
          </div>
        </div>

        <div className="about-feature-grid">
          <div className="about-feature-item">
            <Music2 size={15} color="var(--accent)" />
            <span>本地曲库扫描 + 多音源插件聚合</span>
          </div>
          <div className="about-feature-item">
            <Film size={15} color="var(--accent)" />
            <span>听歌 ↔ 高清 MV 无缝进度切换</span>
          </div>
          <div className="about-feature-item">
            <Sparkles size={15} color="var(--accent)" />
            <span>智能在线歌词匹配 + 偏移微调 + 桌面迷你词</span>
          </div>
          <div className="about-feature-item">
            <SlidersHorizontal size={15} color="var(--accent)" />
            <span>8 种专业 DSP 音效 + 0.75x~2x 倍速</span>
          </div>
          <div className="about-feature-item">
            <Car size={15} color="var(--accent)" />
            <span>AMOLED 驾驶模式 + 车机蓝牙切歌/歌词</span>
          </div>
          <div className="about-feature-item">
            <Palette size={15} color="var(--accent)" />
            <span>6 套个性皮肤 + 自定义壁纸毛玻璃</span>
          </div>
          <div className="about-feature-item">
            <HardDrive size={15} color="var(--accent)" />
            <span>离线下载缓存 + 长合集断点续播</span>
          </div>
          <div className="about-feature-item">
            <ShieldCheck size={15} color="var(--accent)" />
            <span>纯本地 SQLite 存储 · 零广告零追踪</span>
          </div>
        </div>

        <div className="modal-actions" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          {onClearImageCache ? (
            <button
              className="btn btn-secondary"
              style={{ fontSize: 12.5 }}
              disabled={clearingCache}
              onClick={async () => {
                setClearingCache(true);
                try {
                  await onClearImageCache();
                } finally {
                  setClearingCache(false);
                }
              }}
            >
              <Trash2 size={14} />{" "}
              {clearingCache
                ? "正在清理缓存..."
                : `清理图片缓存 (${formatBytes(imageCacheBytes)})`}
            </button>
          ) : (
            <span />
          )}
          <button className="btn btn-primary" onClick={onClose}>
            知道了
          </button>
        </div>
      </div>
    </div>
  );
};
