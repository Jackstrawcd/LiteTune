import React, { useState } from "react";
import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Heart,
  Loader2,
  MoreHorizontal,
  Play,
  Shuffle,
  Trash2,
  Wifi,
} from "lucide-react";
import { formatDuration, getTrackCoverUrl } from "../services/tauriApi";
import type {
  DownloadProgressEvent,
  DownloadStorageStats,
  ServerInfo,
  Track,
} from "../types/music";
import { CoverImage } from "./CoverImage";
import { ActionSheetModal } from "./TrackActionSheet";

interface DownloadsViewProps {
  downloadDir: string;
  storageStats: DownloadStorageStats | null;
  wifiOnlyDownload: boolean;
  activeDownloads: Record<string, DownloadProgressEvent>;
  downloadedTracks: Track[];
  currentTrackId: string | null;
  serverInfo: ServerInfo | null;
  onChangeDownloadDir: () => Promise<void>;
  onToggleWifiOnlyDownload: (enabled: boolean) => void;
  onClearImageCache: () => Promise<void>;
  onClearAllDownloads: () => Promise<void>;
  onPlayTrackList: (list: Track[], startIndex: number, shuffle?: boolean) => void;
  onToggleFavorite: (trackId: string) => void;
  onRemoveDownloaded: (trackId: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const DownloadsView: React.FC<DownloadsViewProps> = React.memo(({
  downloadDir,
  storageStats,
  wifiOnlyDownload,
  activeDownloads,
  downloadedTracks,
  currentTrackId,
  serverInfo,
  onChangeDownloadDir,
  onToggleWifiOnlyDownload,
  onClearImageCache,
  onClearAllDownloads,
  onPlayTrackList,
  onToggleFavorite,
  onRemoveDownloaded,
}) => {
  const [sheetTrack, setSheetTrack] = useState<Track | null>(null);
  const activeList = Object.values(activeDownloads).filter(
    (d) => d.status === "downloading"
  );

  return (
    <>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>离线下载管理</h1>
          <div className="page-subtitle">
            已离线 {downloadedTracks.length} 首（播放时自动优先读本地，地库/高速无网零卡顿）
          </div>
        </div>
        <div className="header-actions">
          {downloadedTracks.length > 0 && (
            <>
              <button
                className="btn btn-primary"
                onClick={() => onPlayTrackList(downloadedTracks, 0, false)}
              >
                <Play size={15} fill="currentColor" /> 离线播放全部
              </button>
              <button
                className="btn btn-secondary"
                onClick={() =>
                  onPlayTrackList(
                    downloadedTracks,
                    Math.floor(Math.random() * downloadedTracks.length),
                    true
                  )
                }
                title="随机播放"
              >
                <Shuffle size={15} />
                <span className="mobile-hide-label">随机播放</span>
              </button>
            </>
          )}
          <button
            className="btn btn-secondary"
            onClick={onChangeDownloadDir}
            title="更改下载目录"
          >
            <FolderOpen size={15} />
            <span className="mobile-hide-label">更改下载目录</span>
          </button>
        </div>
      </div>

      <div className="toolbar" style={{ paddingBottom: 4, justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", fontSize: 12, color: "var(--text-subtle)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <HardDrive size={14} color="var(--accent)" />
            离线占用：
            <strong style={{ color: "var(--text)" }}>
              {formatBytes(storageStats?.totalBytes || 0)}
            </strong>
            {storageStats && storageStats.coverCacheBytes > 0 && (
              <span>（图片缓存 {formatBytes(storageStats.coverCacheBytes)}）</span>
            )}
          </span>
          <span className="mobile-hide">
            路径：<code>{downloadDir || "默认音乐目录"}</code>
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <label className="wifi-toggle-pill" title="开启后在手机移动网络下会阻止在线下载以节省流量">
            <input
              type="checkbox"
              checked={wifiOnlyDownload}
              onChange={(e) => onToggleWifiOnlyDownload(e.target.checked)}
            />
            <Wifi size={13} />
            <span>仅 Wi-Fi 下载</span>
          </label>

          <button
            className="btn btn-secondary"
            style={{ padding: "5px 10px", fontSize: 12 }}
            onClick={() => void onClearImageCache()}
            title="清理本地缓存的歌单/歌曲封面图片（上限自动控制在 35MB）"
          >
            <Trash2 size={13} /> 清理图片缓存
          </button>

          {downloadedTracks.length > 0 && (
            <button
              className="btn btn-danger"
              style={{ padding: "5px 10px", fontSize: 12 }}
              onClick={() => {
                if (window.confirm(`确定清空全部 ${downloadedTracks.length} 首离线缓存文件吗？`)) {
                  void onClearAllDownloads();
                }
              }}
            >
              <Trash2 size={13} /> 清空离线音频
            </button>
          )}
        </div>
      </div>

      <div className="scroll-area" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        {activeList.length > 0 && (
          <section className="panel-card">
            <div className="panel-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Loader2 size={16} className="spin" color="#3ddc97" />
                <h3>正在下载 ({activeList.length})</h3>
              </div>
            </div>
            <div className="plugin-list">
              {activeList.map((item) => (
                <div key={item.trackId} className="plugin-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                  <div className="progress-meta-row">
                    <span style={{ color: "var(--text)", fontWeight: 500 }}>{item.title}</span>
                    <span className="progress-pct">
                      {item.totalBytes > 0
                        ? `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)} (${item.percent}%)`
                        : formatBytes(item.downloadedBytes)}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${item.totalBytes === 0 ? "indeterminate" : ""}`}
                      style={item.totalBytes > 0 ? { width: `${item.percent}%` } : undefined}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {downloadedTracks.length === 0 ? (
          <div className="empty-state">
            <Download size={44} color="#556074" />
            <h3>还没有离线下载的歌曲</h3>
            <p>
              在「发现与榜单」或「我的歌单」中点击单曲下载图标，或点击「离线下载整单」，
              即可将音频与 LRC 歌词一起缓存到本地目录，开车断网也能听。
            </p>
          </div>
        ) : (
          <div className="track-list">
            {downloadedTracks.map((track, idx) => {
              const isCurrent = track.id === currentTrackId;
              const coverUrl = getTrackCoverUrl(track, serverInfo);
              return (
                <div
                  key={track.id}
                  className={`track-row ${isCurrent ? "playing" : ""}`}
                  onClick={() => onPlayTrackList(downloadedTracks, idx, false)}
                >
                  <div className="track-index">{isCurrent ? "▶" : idx + 1}</div>
                  <div className="track-cover">
                    <CoverImage src={coverUrl} variant="track" iconSize={16} />
                  </div>
                  <div className="track-main">
                    <div className="track-title">
                      <span className="track-title-text">{track.title}</span>
                      <span className="cap-chip mobile-hide">
                        <CheckCircle2 size={10} style={{ verticalAlign: "-1px", marginRight: 3 }} />
                        已离线 {track.format.toUpperCase()}
                      </span>
                    </div>
                    <div className="track-artist">{track.artist}</div>
                  </div>
                  <div className="track-album">{track.album || "离线缓存"}</div>
                  <div className="track-duration">{formatDuration(track.duration)}</div>
                  <div className="track-actions" onClick={(e) => e.stopPropagation()}>
                    <div className="desktop-row-actions">
                      <button
                        className={`btn-icon ${track.isFavorite ? "heart-active" : ""}`}
                        onClick={() => onToggleFavorite(track.id)}
                        title="收藏"
                      >
                        <Heart size={15} fill={track.isFavorite ? "currentColor" : "none"} />
                      </button>
                      <button
                        className="btn-icon"
                        onClick={() => onRemoveDownloaded(track.id)}
                        title="删除离线缓存文件"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <button
                      className="btn-icon mobile-more-btn"
                      onClick={() => setSheetTrack(track)}
                      title="更多操作"
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {sheetTrack && (
        <ActionSheetModal
          title={sheetTrack.title}
          subtitle={sheetTrack.artist}
          onClose={() => setSheetTrack(null)}
          items={[
            {
              id: "fav",
              label: sheetTrack.isFavorite ? "取消收藏" : "收藏到我喜欢的",
              icon: <Heart size={17} fill={sheetTrack.isFavorite ? "currentColor" : "none"} />,
              active: sheetTrack.isFavorite,
              onClick: () => onToggleFavorite(sheetTrack.id),
            },
            {
              id: "del",
              label: "删除本地离线缓存",
              icon: <Trash2 size={17} />,
              danger: true,
              onClick: () => {
                void onRemoveDownloaded(sheetTrack.id);
              },
            },
          ]}
        />
      )}
    </>
  );
});
