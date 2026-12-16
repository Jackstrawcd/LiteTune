import React, { useEffect, useRef, useState } from "react";
import {
  Car,
  CheckCircle2,
  ChevronDown,
  Disc3,
  Download,
  Film,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Moon,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { getSoundEffectPreset, type SoundEffectId } from "../services/audioEffects";
import { isAndroidNativeAudio } from "../services/nativeCarAudio";
import { cleanSongKeyword, resolveTrackMvUrl } from "../services/pluginRuntime";
import { formatDuration, getTrackCoverUrl } from "../services/tauriApi";
import type {
  DownloadProgressEvent,
  LyricLine,
  PlayMode,
  ServerInfo,
  Track,
} from "../types/music";

interface FullPlayerProps {
  track: Track | null;
  serverInfo: ServerInfo | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playbackRate: number;
  playMode: PlayMode;
  lyrics: LyricLine[];
  lyricsLoading: boolean;
  lyricOffset: number;
  autoOnlineLyrics: boolean;
  statusBarLyric: boolean;
  initialMvMode?: boolean;
  isOffline: boolean;
  downloadState?: DownloadProgressEvent;
  queueLength: number;
  soundEffect: SoundEffectId;
  sleepTimerLabel: string | null;
  floatingLyricsOpen: boolean;
  onTogglePlay: () => void;
  onPauseAudioForMv: () => void;
  onResumeAudioFromMv: (positionSec: number, shouldPlay: boolean) => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onCyclePlaybackRate: () => void;
  onCyclePlayMode: () => void;
  onToggleFavorite: (trackId: string) => void;
  onDownloadTrack: (track: Track) => Promise<void>;
  onToggleAutoOnlineLyrics: (enabled: boolean) => void;
  onToggleStatusBarLyric: (enabled: boolean) => void;
  onAdjustLyricOffset: (deltaSec: number | "reset") => void;
  onManualMatchLyrics: (keyword: string) => Promise<void>;
  onOpenAudioEffect: () => void;
  onOpenSleepTimer: () => void;
  onToggleFloatingLyrics: () => void;
  onToggleQueue: () => void;
  onOpenDrivingMode: () => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const SPECTRUM_DELAYS = [0, 0.18, 0.35, 0.1, 0.42, 0.25, 0.08, 0.38, 0.15, 0.48, 0.22, 0.31];

export const FullPlayer: React.FC<FullPlayerProps> = ({
  track,
  serverInfo,
  isPlaying,
  currentTime,
  duration,
  volume,
  playbackRate,
  playMode,
  lyrics,
  lyricsLoading,
  lyricOffset,
  autoOnlineLyrics,
  statusBarLyric,
  initialMvMode = false,
  isOffline,
  downloadState,
  queueLength,
  soundEffect,
  sleepTimerLabel,
  floatingLyricsOpen,
  onTogglePlay,
  onPauseAudioForMv,
  onResumeAudioFromMv,
  onPrev,
  onNext,
  onSeek,
  onCyclePlaybackRate,
  onCyclePlayMode,
  onToggleFavorite,
  onDownloadTrack,
  onToggleAutoOnlineLyrics,
  onToggleStatusBarLyric,
  onAdjustLyricOffset,
  onManualMatchLyrics,
  onOpenAudioEffect,
  onOpenSleepTimer,
  onToggleFloatingLyrics,
  onToggleQueue,
  onOpenDrivingMode,
  onNotify,
  onClose,
}) => {
  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mvReqIdRef = useRef(0);
  const mvInitialSeekRef = useRef<number>(0);

  const [mobilePane, setMobilePane] = useState<"disc" | "lyrics">("disc");
  const [mvMode, setMvMode] = useState<boolean>(initialMvMode);
  const [mvLoading, setMvLoading] = useState(false);
  const [mvUrl, setMvUrl] = useState<string | null>(null);
  const [mvTitle, setMvTitle] = useState<string>("");
  const [mvError, setMvError] = useState<string | null>(null);
  const [mvPlaying, setMvPlaying] = useState(false);
  const [mvTime, setMvTime] = useState(0);
  const [mvDuration, setMvDuration] = useState(0);

  // Manual lyric re-match inline search
  const [showLyricSearch, setShowLyricSearch] = useState(false);
  const [lyricQuery, setLyricQuery] = useState("");

  const coverUrl = track ? getTrackCoverUrl(track, serverInfo) : null;
  const effectiveTime = mvMode ? mvTime : currentTime;
  const effectiveDuration = mvMode
    ? mvDuration > 0
      ? mvDuration
      : track?.duration || 0
    : duration > 0
    ? duration
    : track?.duration || 0;
  const effectivePlaying = mvMode ? mvPlaying : isPlaying;
  const seekPct =
    effectiveDuration > 0 ? Math.min(100, (effectiveTime / effectiveDuration) * 100) : 0;
  const isDownloading = downloadState?.status === "downloading";
  const fxPreset = getSoundEffectPreset(soundEffect);

  // Sync manual lyric search box default keyword on track change
  useEffect(() => {
    if (track) {
      setLyricQuery(cleanSongKeyword(track));
    }
    setShowLyricSearch(false);
  }, [track?.id]);

  // If caller requests MV mode (e.g. clicking MV badge on a track row), enter MV mode
  useEffect(() => {
    if (initialMvMode) {
      setMvMode(true);
    }
  }, [initialMvMode]);

  // Keep video volume & playback speed synced
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.playbackRate = playbackRate;
    }
  }, [volume, playbackRate]);

  // Load MV video whenever mvMode is active or track changes while in MV mode
  useEffect(() => {
    if (!mvMode || !track || !serverInfo) {
      return;
    }
    const reqId = ++mvReqIdRef.current;
    onPauseAudioForMv();
    mvInitialSeekRef.current = currentTime > 2 ? currentTime : 0;
    setMvLoading(true);
    setMvError(null);
    setMvUrl(null);
    setMvPlaying(false);
    setMvTime(mvInitialSeekRef.current);
    setMvDuration(track.duration || 0);

    resolveTrackMvUrl(track, serverInfo)
      .then((res) => {
        if (reqId !== mvReqIdRef.current) return;
        setMvUrl(res.url);
        setMvTitle(res.title);
      })
      .catch((err) => {
        if (reqId !== mvReqIdRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setMvError(msg);
        onNotify(`加载 MV 失败：${msg}`);
      })
      .finally(() => {
        if (reqId === mvReqIdRef.current) {
          setMvLoading(false);
        }
      });
  }, [mvMode, track?.id, serverInfo]);

  // When leaving MV mode (or unmounting FullPlayer while in MV), hand position smoothly back to audio
  const exitMvBackToAudio = () => {
    const vid = videoRef.current;
    const pos = vid ? vid.currentTime || 0 : mvTime;
    const wasPlaying = vid ? !vid.paused : mvPlaying;
    if (vid) {
      vid.pause();
    }
    setMvMode(false);
    setMvUrl(null);
    setMvPlaying(false);
    onResumeAudioFromMv(pos, wasPlaying);
  };

  const handleCloseFull = () => {
    if (mvMode) {
      const vid = videoRef.current;
      const pos = vid ? vid.currentTime || 0 : mvTime;
      const wasPlaying = vid ? !vid.paused : mvPlaying;
      if (vid) vid.pause();
      setMvMode(false);
      setMvUrl(null);
      onResumeAudioFromMv(pos, wasPlaying);
    }
    onClose();
  };

  const handleEnterDriving = () => {
    if (mvMode) {
      const vid = videoRef.current;
      const pos = vid ? vid.currentTime || 0 : mvTime;
      const wasPlaying = vid ? !vid.paused : mvPlaying;
      if (vid) vid.pause();
      setMvMode(false);
      setMvUrl(null);
      onResumeAudioFromMv(pos, wasPlaying);
    }
    onOpenDrivingMode();
  };

  const handleToggleEffectivePlay = () => {
    if (mvMode) {
      const vid = videoRef.current;
      if (!vid) return;
      if (vid.paused) {
        vid.play().catch(() => {});
      } else {
        vid.pause();
      }
      return;
    }
    onTogglePlay();
  };

  const handleEffectiveSeek = (sec: number) => {
    if (mvMode) {
      const vid = videoRef.current;
      if (vid) {
        vid.currentTime = sec;
      }
      setMvTime(sec);
      return;
    }
    onSeek(sec);
  };

  const handleRequestFullscreen = () => {
    const vid = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (!vid) return;
    if (vid.requestFullscreen) {
      vid.requestFullscreen().catch(() => {});
    } else if (vid.webkitEnterFullscreen) {
      vid.webkitEnterFullscreen();
    }
  };

  let activeIdx = -1;
  const syncedLyricTime = effectiveTime + lyricOffset;
  for (let i = 0; i < lyrics.length; i++) {
    if (lyrics[i].time <= syncedLyricTime + 0.2) {
      activeIdx = i;
    } else {
      break;
    }
  }
  const activeLyricText = activeIdx >= 0 ? lyrics[activeIdx]?.text || "" : "";

  useEffect(() => {
    activeLineRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [activeIdx, mobilePane]);

  const modeTitle =
    playMode === "shuffle"
      ? "随机播放"
      : playMode === "repeat-one"
      ? "单曲循环"
      : "顺序循环";

  const handleManualLyricSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = lyricQuery.trim();
    if (!q) return;
    await onManualMatchLyrics(q);
    setShowLyricSearch(false);
  };

  return (
    <div className="full-player">
      {/* Ambient blurred cover backdrop + floating aurora glow */}
      {coverUrl && (
        <div
          className="full-player-bg"
          style={{ backgroundImage: `url(${coverUrl})` }}
          aria-hidden="true"
        />
      )}
      <div className={`full-aurora-orb orb-1 ${effectivePlaying ? "alive" : ""}`} aria-hidden="true" />
      <div className={`full-aurora-orb orb-2 ${effectivePlaying ? "alive" : ""}`} aria-hidden="true" />
      <div className="full-player-scrim" aria-hidden="true" />

      <div className="full-player-inner">
        {/* Top Bar */}
        <header className="full-player-header">
          <button className="btn-icon full-header-icon" onClick={handleCloseFull} title="收起播放页">
            <ChevronDown size={22} />
          </button>

          {/* Center Switcher: Audio Disc / Lyrics (mobile) / MV */}
          <div className="full-top-switcher">
            <button
              className={`full-switch-pill ${!mvMode && mobilePane === "disc" ? "active" : ""}`}
              onClick={() => {
                if (mvMode) exitMvBackToAudio();
                setMobilePane("disc");
              }}
            >
              <Disc3 size={14} />
              <span>听歌</span>
            </button>
            <button
              className={`full-switch-pill full-mobile-only ${!mvMode && mobilePane === "lyrics" ? "active" : ""}`}
              onClick={() => {
                if (mvMode) exitMvBackToAudio();
                setMobilePane("lyrics");
              }}
            >
              <span>歌词</span>
            </button>
            <button
              className={`full-switch-pill ${mvMode ? "active" : ""}`}
              onClick={() => {
                if (!track) return;
                if (!mvMode) setMvMode(true);
              }}
            >
              <Film size={14} />
              <span>MV</span>
            </button>
          </div>

          <button
            className="full-drive-btn"
            onClick={handleEnterDriving}
            title="切换极简驾驶模式"
          >
            <Car size={15} />
            <span>驾驶</span>
          </button>
        </header>

        {/* Center Stage: MV Cinema OR Spinning Vinyl + Synced Lyrics */}
        {mvMode ? (
          <div className="full-mv-stage">
            <div className="mv-video-frame">
              {mvLoading ? (
                <div className="mv-status-overlay">
                  <Loader2 size={34} className="spin" color="var(--accent)" />
                  <div>正在加载高清 MV 视频流...</div>
                </div>
              ) : mvError ? (
                <div className="mv-status-overlay">
                  <Film size={36} color="rgba(255,255,255,0.35)" />
                  <div>{mvError}</div>
                  <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
                    <button
                      className="btn btn-primary"
                      onClick={() => {
                        setMvMode(false);
                        window.setTimeout(() => setMvMode(true), 20);
                      }}
                    >
                      重试加载
                    </button>
                    <button className="full-drive-btn" onClick={exitMvBackToAudio}>
                      切回听歌
                    </button>
                  </div>
                </div>
              ) : mvUrl ? (
                <>
                  <video
                    ref={videoRef}
                    src={mvUrl}
                    className="mv-video-el"
                    playsInline
                    autoPlay
                    onLoadedMetadata={() => {
                      const vid = videoRef.current;
                      if (!vid) return;
                      vid.volume = volume;
                      vid.playbackRate = playbackRate;
                      setMvDuration(vid.duration || track?.duration || 0);
                      if (
                        mvInitialSeekRef.current > 2 &&
                        Number.isFinite(vid.duration) &&
                        mvInitialSeekRef.current < vid.duration - 2
                      ) {
                        vid.currentTime = mvInitialSeekRef.current;
                      }
                      vid.play().catch(() => {});
                    }}
                    onPlay={() => setMvPlaying(true)}
                    onPause={() => setMvPlaying(false)}
                    onTimeUpdate={() => {
                      if (videoRef.current) setMvTime(videoRef.current.currentTime || 0);
                    }}
                    onEnded={() => onNext()}
                    onError={() => setMvError("MV 视频流加载失败，可切回纯音频播放")}
                  />
                  <button
                    className="mv-fullscreen-btn"
                    onClick={handleRequestFullscreen}
                    title="全屏观看 MV"
                  >
                    <Maximize2 size={16} />
                  </button>
                </>
              ) : null}
            </div>

            <div className="mv-meta-bar">
              <div className="full-track-title" style={{ fontSize: 18 }}>
                {mvTitle || track?.title || "MV 播放"}
              </div>
              {activeLyricText && (
                <div className="mv-lyric-sub">{activeLyricText}</div>
              )}
            </div>
          </div>
        ) : (
          <div className={`full-player-body pane-${mobilePane}`}>
            {/* Left / Vinyl Disc Stage */}
            <div className="full-disc-stage">
              <div
                className="vinyl-turntable"
                onClick={() => setMobilePane((p) => (p === "disc" ? "lyrics" : "disc"))}
              >
                <div className={`vinyl-aura-ring ${isPlaying ? "pulsing" : ""}`} aria-hidden="true" />
                <div className={`vinyl-tonearm ${isPlaying ? "engaged" : ""}`} aria-hidden="true">
                  <div className="vinyl-tonearm-pivot" />
                  <div className="vinyl-tonearm-arm" />
                  <div className="vinyl-tonearm-head" />
                </div>

                <div className="vinyl-platter">
                  <div className={`vinyl-disc ${isPlaying ? "spinning" : "paused"}`}>
                    <div className="vinyl-grooves" />
                    <div className="vinyl-sheen" />
                    <div className="vinyl-cover">
                      {coverUrl ? (
                        <img src={coverUrl} alt={track?.title || "cover"} />
                      ) : (
                        <div className="vinyl-cover-placeholder">
                          <Disc3 size={56} color="var(--accent)" />
                        </div>
                      )}
                    </div>
                    <div className="vinyl-spindle" />
                  </div>
                </div>
              </div>

              <div className="full-track-meta">
                <h2 className="full-track-title">{track ? track.title : "暂未播放音乐"}</h2>
                <div className="full-track-artist">
                  {track
                    ? `${track.artist}${track.album ? ` · ${track.album}` : ""}`
                    : "挑选一首喜欢的歌开始播放"}
                </div>

                {/* Live Animated Rhythm Spectrum Visualizer */}
                <div
                  className={`full-spectrum ${isPlaying ? "playing" : ""}`}
                  aria-hidden="true"
                >
                  {SPECTRUM_DELAYS.map((delay, i) => (
                    <span
                      key={i}
                      className="full-spectrum-bar"
                      style={{ animationDelay: `${delay}s` }}
                    />
                  ))}
                </div>

                {activeLyricText && (
                  <div
                    className="full-lyric-preview"
                    onClick={() => setMobilePane("lyrics")}
                  >
                    {activeLyricText}
                  </div>
                )}
              </div>
            </div>

            {/* Right / Lyrics Stage with Online Match Toggle & Manual Search */}
            <div className="full-lyrics-stage">
              <div className="lyrics-toolbar">
                <label className="lyrics-toggle-pill" title="关闭后仅读取本地 .lrc 歌词文件">
                  <input
                    type="checkbox"
                    checked={autoOnlineLyrics}
                    onChange={(e) => onToggleAutoOnlineLyrics(e.target.checked)}
                  />
                  <Sparkles size={13} />
                  <span>在线歌词：{autoOnlineLyrics ? "开" : "关"}</span>
                </label>

                {isAndroidNativeAudio() && (
                  <label
                    className="lyrics-toggle-pill"
                    title="开启后向支持标准状态栏歌词的安卓系统/模块透传实时歌词"
                  >
                    <input
                      type="checkbox"
                      checked={statusBarLyric}
                      onChange={(e) => onToggleStatusBarLyric(e.target.checked)}
                    />
                    <span>状态栏词：{statusBarLyric ? "开" : "关"}</span>
                  </label>
                )}

                {track && lyrics.length > 0 && (
                  <div className="lyric-offset-group" title="微调歌词与音频/MV的同步时间">
                    <button
                      type="button"
                      className="lyric-offset-btn"
                      onClick={() => onAdjustLyricOffset(-0.5)}
                      title="歌词延后 0.5 秒"
                    >
                      -0.5s
                    </button>
                    <button
                      type="button"
                      className="lyric-offset-val"
                      onClick={() => onAdjustLyricOffset("reset")}
                      title="点击重置歌词时间偏移"
                    >
                      {lyricOffset === 0
                        ? "对齐"
                        : `${lyricOffset > 0 ? "+" : ""}${lyricOffset.toFixed(1)}s`}
                    </button>
                    <button
                      type="button"
                      className="lyric-offset-btn"
                      onClick={() => onAdjustLyricOffset(0.5)}
                      title="歌词提前 0.5 秒"
                    >
                      +0.5s
                    </button>
                  </div>
                )}

                {track && (
                  <button
                    className="lyrics-search-trigger"
                    onClick={() => setShowLyricSearch((v) => !v)}
                    title="手动输入歌名重新匹配歌词"
                  >
                    <Search size={13} />
                    <span>换词</span>
                  </button>
                )}
              </div>

              {showLyricSearch && track && (
                <form className="lyrics-search-form" onSubmit={handleManualLyricSubmit}>
                  <input
                    className="lyrics-search-input"
                    value={lyricQuery}
                    onChange={(e) => setLyricQuery(e.target.value)}
                    placeholder="输入 歌名 歌手 重新匹配歌词..."
                    autoFocus
                  />
                  <button type="submit" className="btn btn-primary" style={{ padding: "5px 12px", fontSize: 12 }}>
                    匹配
                  </button>
                </form>
              )}

              <div className="lyrics-box">
                {lyricsLoading ? (
                  <div className="lyrics-empty">
                    <Loader2 size={26} className="spin" color="var(--accent)" />
                    <div>正在智能匹配在线滚动歌词...</div>
                  </div>
                ) : lyrics.length > 0 ? (
                  lyrics.map((line, i) => (
                    <div
                      key={`${line.time}-${i}`}
                      ref={i === activeIdx ? activeLineRef : undefined}
                      className={`lyric-line ${i === activeIdx ? "active" : ""}`}
                      onClick={() => handleEffectiveSeek(line.time)}
                      style={{ cursor: "pointer" }}
                    >
                      {line.text}
                    </div>
                  ))
                ) : (
                  <div className="lyrics-empty">
                    <Music2 size={32} color="rgba(255,255,255,0.28)" />
                    <div>
                      {autoOnlineLyrics
                        ? "纯音乐或暂未匹配到滚动歌词"
                        : "已关闭在线歌词匹配（仅显示本地 .lrc）"}
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.72 }}>
                      {autoOnlineLyrics
                        ? "可点击右上角「换词」输入简洁歌名精准搜索"
                        : "打开上方「在线匹配歌词」即可自动补全滚动歌词"}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Bottom Dock: Quick Actions + High-Contrast Progress Bar + Transport Controls */}
        <footer className="full-player-dock">
          {track && (
            <div className="full-action-row">
              <button
                className={`full-action-btn ${track.isFavorite ? "heart-active" : ""}`}
                onClick={() => onToggleFavorite(track.id)}
                title={track.isFavorite ? "取消收藏" : "收藏到我喜欢"}
              >
                <Heart size={18} fill={track.isFavorite ? "currentColor" : "none"} />
                <span>{track.isFavorite ? "已喜欢" : "喜欢"}</span>
              </button>

              <button
                className={`full-action-btn ${isOffline ? "active" : ""}`}
                disabled={isDownloading}
                onClick={() => onDownloadTrack(track)}
                title={isOffline ? "已离线保存本地" : "离线下载到本地"}
              >
                {isDownloading ? (
                  <Loader2 size={18} className="spin" />
                ) : isOffline ? (
                  <CheckCircle2 size={18} />
                ) : (
                  <Download size={18} />
                )}
                <span>
                  {isDownloading
                    ? `${downloadState?.percent || 0}%`
                    : isOffline
                    ? "已离线"
                    : "下载"}
                </span>
              </button>

              <button
                className={`full-action-btn ${mvMode ? "active" : ""}`}
                onClick={() => {
                  if (mvMode) exitMvBackToAudio();
                  else setMvMode(true);
                }}
                title={mvMode ? "切回纯音频听歌模式" : "切换观看高清 MV"}
              >
                <Film size={18} />
                <span>{mvMode ? "切回听歌" : "看 MV"}</span>
              </button>

              <button
                className={`full-action-btn ${soundEffect !== "off" ? "active" : ""}`}
                onClick={onOpenAudioEffect}
                title={`音效设置：${fxPreset.name}`}
              >
                <SlidersHorizontal size={17} />
                <span>{soundEffect === "off" ? "音效" : fxPreset.shortName}</span>
              </button>

              <button
                className={`full-action-btn ${playbackRate !== 1 ? "active" : ""}`}
                onClick={onCyclePlaybackRate}
                title="切换播放倍速"
              >
                <span>{playbackRate}x</span>
              </button>

              <button
                className={`full-action-btn ${sleepTimerLabel ? "active" : ""}`}
                onClick={onOpenSleepTimer}
                title="睡眠定时关闭"
              >
                <Moon size={16} />
                <span>{sleepTimerLabel || "定时"}</span>
              </button>

              {!isAndroidNativeAudio() && (
                <button
                  className={`full-action-btn ${floatingLyricsOpen ? "active" : ""}`}
                  onClick={onToggleFloatingLyrics}
                  title="桌面迷你浮窗歌词"
                >
                  <span>桌面词</span>
                </button>
              )}

              <button
                className="full-action-btn"
                onClick={onToggleQueue}
                title="查看当前播放队列"
              >
                <ListMusic size={18} />
                <span>队列 ({queueLength})</span>
              </button>
            </div>
          )}

          {/* High-Contrast Always-Visible Luminous Seek Bar */}
          <div className="full-progress-row">
            <span className="full-time-label">{formatDuration(effectiveTime)}</span>
            <input
              className="range-slider full-range-slider"
              type="range"
              min={0}
              max={effectiveDuration || 1}
              step={0.5}
              value={Math.min(effectiveTime, effectiveDuration || 1)}
              style={{ "--pct": `${seekPct}%` } as React.CSSProperties}
              onChange={(e) => handleEffectiveSeek(Number(e.target.value))}
            />
            <span className="full-time-label" style={{ textAlign: "right" }}>
              {formatDuration(effectiveDuration)}
            </span>
          </div>

          {/* Transport Controls */}
          <div className="full-controls-row">
            <button className="btn-icon full-ctrl-side" onClick={onCyclePlayMode} title={modeTitle}>
              {playMode === "shuffle" ? (
                <Shuffle size={20} />
              ) : playMode === "repeat-one" ? (
                <Repeat1 size={20} />
              ) : (
                <Repeat size={20} />
              )}
            </button>

            <button className="btn-icon full-ctrl-skip" onClick={onPrev} title="上一曲">
              <SkipBack size={26} />
            </button>

            <button
              className={`full-ctrl-play ${effectivePlaying ? "playing" : ""}`}
              onClick={handleToggleEffectivePlay}
              title={effectivePlaying ? "暂停" : "播放"}
            >
              {effectivePlaying ? (
                <Pause size={28} fill="currentColor" />
              ) : (
                <Play size={28} fill="currentColor" style={{ marginLeft: 3 }} />
              )}
            </button>

            <button className="btn-icon full-ctrl-skip" onClick={onNext} title="下一曲">
              <SkipForward size={26} />
            </button>

            <button className="btn-icon full-ctrl-side" onClick={onToggleQueue} title="播放队列">
              <ListMusic size={20} />
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
