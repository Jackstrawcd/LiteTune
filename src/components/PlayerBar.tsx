import React, { useRef } from "react";
import {
  Car,
  Heart,
  ListMusic,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from "lucide-react";
import { getSoundEffectPreset, type SoundEffectId } from "../services/audioEffects";
import { isAndroidNativeAudio } from "../services/nativeCarAudio";
import { formatDuration, getTrackCoverUrl } from "../services/tauriApi";
import {
  createSwipeStart,
  detectSwipeEnd,
  type SwipeTracker,
} from "../services/touchGestures";
import type { PlayMode, ServerInfo, Track } from "../types/music";
import { CoverImage } from "./CoverImage";
import { MarqueeText } from "./MarqueeText";

interface PlayerBarProps {
  track: Track | null;
  serverInfo: ServerInfo | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playbackRate: number;
  playMode: PlayMode;
  queueLength: number;
  soundEffect: SoundEffectId;
  sleepTimerLabel: string | null;
  floatingLyricsOpen: boolean;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (vol: number) => void;
  onCyclePlaybackRate: () => void;
  onCyclePlayMode: () => void;
  onToggleFavorite: (trackId: string) => void;
  onOpenAudioEffect: () => void;
  onOpenSleepTimer: () => void;
  onToggleFloatingLyrics: () => void;
  onOpenFullPlayer: () => void;
  onOpenDrivingMode: () => void;
  onToggleQueue: () => void;
}

export const PlayerBar: React.FC<PlayerBarProps> = ({
  track,
  serverInfo,
  isPlaying,
  currentTime,
  duration,
  volume,
  playbackRate,
  playMode,
  queueLength,
  soundEffect,
  sleepTimerLabel,
  floatingLyricsOpen,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onCyclePlaybackRate,
  onCyclePlayMode,
  onToggleFavorite,
  onOpenAudioEffect,
  onOpenSleepTimer,
  onToggleFloatingLyrics,
  onOpenFullPlayer,
  onOpenDrivingMode,
  onToggleQueue,
}) => {
  const coverUrl = track ? getTrackCoverUrl(track, serverInfo) : null;
  const maxDuration = duration > 0 ? duration : track?.duration || 0;
  const seekPct = maxDuration > 0 ? Math.min(100, (currentTime / maxDuration) * 100) : 0;
  const volPct = Math.round(Math.max(0, Math.min(1, volume)) * 100);
  const fxPreset = getSoundEffectPreset(soundEffect);

  const swipeRef = useRef<SwipeTracker | null>(null);
  const swipeConsumedRef = useRef(false);

  const handleTouchStart = (e: React.TouchEvent) => {
    swipeRef.current = createSwipeStart(e);
    swipeConsumedRef.current = false;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const dir = detectSwipeEnd(swipeRef.current, e, { minDx: 50, minDy: 34 });
    swipeRef.current = null;
    if (!dir) return;
    swipeConsumedRef.current = true;
    window.setTimeout(() => {
      swipeConsumedRef.current = false;
    }, 260);
    if (dir === "up") {
      onOpenFullPlayer();
    } else if (dir === "left") {
      onNext();
    } else if (dir === "right") {
      onPrev();
    }
  };

  return (
    <footer
      className="player-bar"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="player-mini-progress" aria-hidden="true">
        <div className="player-mini-progress-fill" style={{ width: `${seekPct}%` }} />
      </div>

      <div
        className="player-track-info"
        onClick={() => {
          if (swipeConsumedRef.current) return;
          onOpenFullPlayer();
        }}
      >
        <div className={`player-cover ${isPlaying ? "playing" : ""}`}>
          <CoverImage src={coverUrl} variant="track" iconSize={20} />
        </div>
        <div className="track-main">
          <MarqueeText
            text={track ? track.title : "LiteTune音乐 就绪"}
            className="track-title"
          />
          <div className="track-artist">
            {track ? track.artist : "点击任意歌曲开始播放"}
          </div>
        </div>
        {track && (
          <button
            className={`btn-icon mobile-hide ${track.isFavorite ? "heart-active" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(track.id);
            }}
            title={track.isFavorite ? "取消收藏" : "收藏"}
          >
            <Heart size={17} fill={track.isFavorite ? "currentColor" : "none"} />
          </button>
        )}
      </div>

      <div className="player-center">
        <div className="player-controls">
          <button
            className="btn-icon mobile-hide"
            onClick={onCyclePlayMode}
            title={
              playMode === "shuffle"
                ? "随机播放"
                : playMode === "repeat-one"
                ? "单曲循环"
                : "顺序循环"
            }
          >
            {playMode === "shuffle" ? (
              <Shuffle size={16} />
            ) : playMode === "repeat-one" ? (
              <Repeat1 size={16} />
            ) : (
              <Repeat size={16} />
            )}
          </button>

          <button className="btn-icon" onClick={onPrev} title="上一曲">
            <SkipBack size={18} />
          </button>

          <button className="play-btn" onClick={onTogglePlay} title={isPlaying ? "暂停" : "播放"}>
            {isPlaying ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>

          <button className="btn-icon" onClick={onNext} title="下一曲">
            <SkipForward size={18} />
          </button>

          <button
            className="btn-icon mobile-hide"
            onClick={onOpenDrivingMode}
            title="进入极简驾驶模式"
          >
            <Car size={17} />
          </button>
        </div>

        <div className="progress-row">
          <span className="time-label">{formatDuration(currentTime)}</span>
          <input
            className="range-slider"
            type="range"
            min={0}
            max={maxDuration || 1}
            step={0.5}
            value={Math.min(currentTime, maxDuration || 1)}
            style={{ "--pct": `${seekPct}%` } as React.CSSProperties}
            onChange={(e) => onSeek(Number(e.target.value))}
          />
          <span className="time-label" style={{ textAlign: "right" }}>
            {formatDuration(maxDuration)}
          </span>
        </div>
      </div>

      <div className="player-right">
        <button
          className={`player-mini-pill ${playbackRate !== 1 ? "active" : ""}`}
          onClick={onCyclePlaybackRate}
          title="切换播放倍速（0.75x / 1x / 1.25x / 1.5x / 2x）"
        >
          {playbackRate === 1 ? "1x" : `${playbackRate}x`}
        </button>

        <button
          className={`player-mini-pill ${sleepTimerLabel ? "active" : ""}`}
          onClick={onOpenSleepTimer}
          title="睡眠定时关闭"
        >
          <Moon size={13} />
          {sleepTimerLabel && <span>{sleepTimerLabel}</span>}
        </button>

        {!isAndroidNativeAudio() && (
          <button
            className={`player-mini-pill ${floatingLyricsOpen ? "active" : ""}`}
            onClick={onToggleFloatingLyrics}
            title="开启 / 关闭桌面迷你歌词条"
          >
            词
          </button>
        )}

        <button
          className={`btn-icon ${soundEffect !== "off" ? "active" : ""}`}
          onClick={onOpenAudioEffect}
          title={`音效：${fxPreset.name}`}
        >
          <SlidersHorizontal size={17} />
        </button>

        <button className="btn-icon" onClick={onToggleQueue} title={`播放队列 (${queueLength})`}>
          <ListMusic size={18} />
        </button>

        <div className="volume-wrap" title={`音量 ${volPct}%`}>
          <button
            className="btn-icon"
            onClick={() => onVolumeChange(volume > 0 ? 0 : 0.85)}
            title={volume === 0 ? "取消静音" : "静音"}
          >
            {volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </button>
          <input
            className="range-slider"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={volume}
            style={{ "--pct": `${volPct}%` } as React.CSSProperties}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
          />
        </div>
      </div>
    </footer>
  );
};
