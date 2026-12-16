import React, { useEffect, useRef } from "react";
import {
  Bluetooth,
  Car,
  Heart,
  ListMusic,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { getSoundEffectPreset, type SoundEffectId } from "../services/audioEffects";
import { getAndroidBridge, type BluetoothLyricMode } from "../services/nativeCarAudio";
import { formatDuration } from "../services/tauriApi";
import type { LyricLine, PlayMode, Playlist, Track } from "../types/music";

interface DrivingModeProps {
  track: Track | null;
  isPlaying: boolean;
  playMode: PlayMode;
  btLyricMode: BluetoothLyricMode;
  soundEffect: SoundEffectId;
  currentTime: number;
  duration: number;
  lyricOffset: number;
  sleepTimerLabel: string | null;
  lyrics: LyricLine[];
  playlists: Playlist[];
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onToggleFavorite: (trackId: string) => void;
  onCyclePlayMode: () => void;
  onCycleBtLyricMode: () => void;
  onCycleSoundEffect: () => void;
  onOpenSleepTimer: () => void;
  onQuickPlayFavorites: () => void;
  onQuickPlayAll: () => void;
  onQuickPlayPlaylist: (playlistId: string) => void;
  onClose: () => void;
}

export const DrivingMode: React.FC<DrivingModeProps> = ({
  track,
  isPlaying,
  playMode,
  btLyricMode,
  soundEffect,
  currentTime,
  duration,
  lyricOffset,
  sleepTimerLabel,
  lyrics,
  playlists,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleFavorite,
  onCyclePlayMode,
  onCycleBtLyricMode,
  onCycleSoundEffect,
  onOpenSleepTimer,
  onQuickPlayFavorites,
  onQuickPlayAll,
  onQuickPlayPlaylist,
  onClose,
}) => {
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    // 1. Native Android FLAG_KEEP_SCREEN_ON (100% reliable on Android WebView)
    const bridge = getAndroidBridge();
    try {
      bridge?.setKeepScreenOn?.(true);
    } catch {
      // ignore
    }

    // 2. Web Screen Wake Lock API fallback (for browsers / desktop)
    let wakeLock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    const requestWakeLock = () => {
      nav.wakeLock
        ?.request("screen")
        .then((lock) => {
          wakeLock = lock;
        })
        .catch(() => {});
    };
    requestWakeLock();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      try {
        bridge?.setKeepScreenOn?.(false);
      } catch {
        // ignore
      }
      wakeLock?.release().catch(() => {});
    };
  }, []);

  const currentLyric = (() => {
    if (lyrics.length === 0) return "";
    let active = "";
    const synced = currentTime + lyricOffset;
    for (const line of lyrics) {
      if (line.time <= synced + 0.2) {
        active = line.text;
      } else {
        break;
      }
    }
    return active;
  })();

  const maxDuration = duration > 0 ? duration : track?.duration || 0;
  const seekPct = maxDuration > 0 ? Math.min(100, (currentTime / maxDuration) * 100) : 0;

  const jumpBy = (deltaSec: number) => {
    if (!track || maxDuration <= 0) return;
    const next = Math.max(0, Math.min(maxDuration - 1, currentTime + deltaSec));
    onSeek(next);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (delta > 65) {
      onPrev();
    } else if (delta < -65) {
      onNext();
    }
  };

  const modeLabel =
    playMode === "shuffle"
      ? "随机播放"
      : playMode === "repeat-one"
      ? "单曲循环"
      : "顺序循环";

  const btLyricLabel =
    btLyricMode === "title"
      ? "蓝牙歌词：歌名栏"
      : btLyricMode === "artist"
      ? "蓝牙歌词：歌手栏"
      : "蓝牙歌词：关";

  return (
    <div
      className="driving-overlay"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="driving-top">
        <div className="driving-badge">
          <Car size={18} />
          <span>驾驶模式 · 左右滑动切歌</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            className={`driving-pill-btn ${btLyricMode !== "off" ? "active" : ""}`}
            style={{ minHeight: 44, padding: "8px 14px", fontSize: 13 }}
            onClick={onCycleBtLyricMode}
          >
            <Bluetooth size={16} />
            <span>{btLyricLabel}</span>
          </button>
          <button className="driving-exit-btn" onClick={onClose}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <X size={18} /> 退出驾驶模式
            </span>
          </button>
        </div>
      </div>

      <div className="driving-track-area">
        <h1 className="driving-title">{track ? track.title : "暂未播放音乐"}</h1>
        <div className="driving-artist">
          {track ? `${track.artist}${track.album ? ` · ${track.album}` : ""}` : "点击下方快捷歌单开始播放"}
        </div>
        <div className="driving-lyric">{currentLyric || (track ? "纯音乐 / 暂无本地歌词" : "")}</div>
      </div>

      <div className="driving-progress-wrap">
        <span className="driving-time">{formatDuration(currentTime)}</span>
        <input
          className="range-slider full-range-slider driving-range-slider"
          type="range"
          min={0}
          max={maxDuration || 1}
          step={1}
          value={Math.min(currentTime, maxDuration || 1)}
          style={{ "--pct": `${seekPct}%` } as React.CSSProperties}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        <span className="driving-time" style={{ textAlign: "right" }}>
          {formatDuration(maxDuration)}
        </span>
      </div>

      <div className="driving-controls">
        <button
          className="driving-jump-btn"
          onClick={() => jumpBy(-30)}
          aria-label="快退 30 秒"
          title="快退 30 秒"
        >
          <RotateCcw size={22} />
          <span>-30s</span>
        </button>

        <button
          className="driving-circle-btn"
          onClick={onPrev}
          aria-label="上一曲"
        >
          <SkipBack size={38} />
        </button>

        <button
          className="driving-play-btn"
          onClick={onTogglePlay}
          aria-label={isPlaying ? "暂停" : "播放"}
        >
          {isPlaying ? <Pause size={48} fill="currentColor" /> : <Play size={48} fill="currentColor" style={{ marginLeft: 4 }} />}
        </button>

        <button
          className="driving-circle-btn"
          onClick={onNext}
          aria-label="下一曲"
        >
          <SkipForward size={38} />
        </button>

        <button
          className="driving-jump-btn"
          onClick={() => jumpBy(30)}
          aria-label="快进 30 秒"
          title="快进 30 秒"
        >
          <RotateCw size={22} />
          <span>+30s</span>
        </button>
      </div>

      <div className="driving-bottom-actions">
        {track && (
          <button
            className={`driving-pill-btn ${track.isFavorite ? "heart-active" : ""}`}
            onClick={() => onToggleFavorite(track.id)}
          >
            <Heart size={20} fill={track.isFavorite ? "currentColor" : "none"} />
            <span>{track.isFavorite ? "已收藏" : "收藏"}</span>
          </button>
        )}

        <button
          className={`driving-pill-btn ${soundEffect !== "off" ? "active" : ""}`}
          onClick={onCycleSoundEffect}
        >
          <SlidersHorizontal size={20} />
          <span>音效：{getSoundEffectPreset(soundEffect).shortName}</span>
        </button>

        <button
          className={`driving-pill-btn ${sleepTimerLabel ? "active" : ""}`}
          onClick={onOpenSleepTimer}
        >
          <Moon size={19} />
          <span>{sleepTimerLabel ? `定时 ${sleepTimerLabel}` : "定时关"}</span>
        </button>

        <button className="driving-pill-btn active" onClick={onCyclePlayMode}>
          {playMode === "shuffle" ? (
            <Shuffle size={20} />
          ) : playMode === "repeat-one" ? (
            <Repeat1 size={20} />
          ) : (
            <Repeat size={20} />
          )}
          <span>{modeLabel}</span>
        </button>

        <button className="driving-pill-btn" onClick={onQuickPlayFavorites}>
          <Heart size={20} />
          <span>播收藏</span>
        </button>

        <button className="driving-pill-btn" onClick={onQuickPlayAll}>
          <ListMusic size={20} />
          <span>全部随机</span>
        </button>

        {playlists.slice(0, 4).map((pl) => (
          <button
            key={pl.id}
            className="driving-pill-btn"
            onClick={() => onQuickPlayPlaylist(pl.id)}
          >
            <ListMusic size={20} />
            <span>{pl.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
