import React from "react";
import { Clock, Download, Heart, Info, ListMusic, Music2, Palette, Plug, ShieldCheck } from "lucide-react";
import { isAndroidNativeAudio } from "../services/nativeCarAudio";
import type { NavTab } from "../types/music";

export type MineSubTab = Extract<
  NavTab,
  "favorites" | "recent" | "library" | "playlists" | "downloads" | "plugins"
>;

interface MineSubNavProps {
  activeSubTab: MineSubTab;
  favoritesCount: number;
  recentCount: number;
  playlistsCount: number;
  downloadsCount: number;
  activeDownloadCount: number;
  pluginsCount: number;
  currentThemeName: string;
  batteryKeepAliveOk?: boolean;
  onSelectSubTab: (tab: MineSubTab) => void;
  onOpenThemeModal: () => void;
  onOpenAboutModal: () => void;
  onRequestBatteryKeepAlive?: () => void;
}

export const MineSubNav: React.FC<MineSubNavProps> = React.memo(
  ({
    activeSubTab,
    favoritesCount,
    recentCount,
    playlistsCount,
    downloadsCount,
    activeDownloadCount,
    pluginsCount,
    currentThemeName,
    batteryKeepAliveOk = false,
    onSelectSubTab,
    onOpenThemeModal,
    onOpenAboutModal,
    onRequestBatteryKeepAlive,
  }) => {
    const items: Array<{
      id: MineSubTab;
      label: string;
      icon: React.ReactNode;
      badge?: string | number;
    }> = [
      {
        id: "favorites",
        label: "我喜欢的",
        icon: <Heart size={15} />,
        badge: favoritesCount > 0 ? favoritesCount : undefined,
      },
      {
        id: "recent",
        label: "最近播放",
        icon: <Clock size={15} />,
        badge: recentCount > 0 ? recentCount : undefined,
      },
      {
        id: "library",
        label: "本地曲库",
        icon: <Music2 size={15} />,
      },
      {
        id: "playlists",
        label: "我的歌单",
        icon: <ListMusic size={15} />,
        badge: playlistsCount > 0 ? playlistsCount : undefined,
      },
      {
        id: "downloads",
        label: "离线下载",
        icon: <Download size={15} />,
        badge:
          activeDownloadCount > 0
            ? `${activeDownloadCount}↓`
            : downloadsCount > 0
            ? downloadsCount
            : undefined,
      },
      {
        id: "plugins",
        label: "音源插件",
        icon: <Plug size={15} />,
        badge: pluginsCount > 0 ? pluginsCount : undefined,
      },
    ];

    return (
      <div className="mine-top-shell">
        <div className="mine-top-row">
          <div className="mine-top-title">我的音乐</div>
          <div className="mine-top-actions">
            {isAndroidNativeAudio() && onRequestBatteryKeepAlive && (
              <button
                className="theme-trigger-btn mobile-icon-btn"
                onClick={onRequestBatteryKeepAlive}
                style={
                  batteryKeepAliveOk
                    ? { color: "var(--accent)", borderColor: "var(--accent-border)" }
                    : undefined
                }
                title="设置忽略电池优化，防止息屏后台播歌被系统杀死"
              >
                <ShieldCheck size={15} />
                <span className="mobile-hide-label">
                  {batteryKeepAliveOk ? "后台已保活" : "后台保活"}
                </span>
              </button>
            )}
            <button
              className="theme-trigger-btn mobile-icon-btn"
              onClick={onOpenThemeModal}
              title={`切换应用皮肤主题（当前：${currentThemeName}）`}
            >
              <Palette size={15} />
              <span className="mobile-hide-label">皮肤 · {currentThemeName}</span>
            </button>
            <button
              className="theme-trigger-btn mobile-icon-btn"
              onClick={onOpenAboutModal}
              title="关于 LiteTune 与版本信息"
            >
              <Info size={15} />
              <span className="mobile-hide-label">关于</span>
            </button>
          </div>
        </div>

        <div className="mine-subnav-bar" role="tablist" aria-label="我的音乐二级导航">
          {items.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={activeSubTab === item.id}
              className={`mine-subnav-tab ${activeSubTab === item.id ? "active" : ""}`}
              onClick={() => onSelectSubTab(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && <span className="mine-subnav-badge">{item.badge}</span>}
            </button>
          ))}
        </div>
      </div>
    );
  }
);
