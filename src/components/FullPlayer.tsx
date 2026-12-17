import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  BookMarked,
  BookOpen,
  Car,
  CheckCircle2,
  ChevronDown,
  Disc3,
  Download,
  FastForward,
  FileText,
  Film,
  Gauge,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Moon,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { getSoundEffectPreset, type SoundEffectId } from "../services/audioEffects";
import {
  getAudiobookDescription,
  guessMatchingTxtChapter,
  isAudiobookTrack,
  parseTxtBookChapters,
} from "../services/audiobookService";
import { useBackHandler } from "../services/backHandler";
import { isAndroidNativeAudio } from "../services/nativeCarAudio";
import { cleanSongKeyword, resolveTrackMvUrl } from "../services/pluginRuntime";
import {
  formatDuration,
  getTrackCoverUrl,
  readLocalTxtBook,
} from "../services/tauriApi";
import { isGestureIgnoredTarget } from "../services/touchGestures";
import { AmbientWaveCanvas } from "./AmbientWaveCanvas";
import { CoverImage } from "./CoverImage";
import { MarqueeText } from "./MarqueeText";
import type {
  AudiobookShelfEntry,
  DownloadProgressEvent,
  LyricLine,
  ParsedTxtChapter,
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
  queue: Track[];
  queueIndex: number;
  queueLength: number;
  bookShelfEntry?: AudiobookShelfEntry | null;
  soundEffect: SoundEffectId;
  sleepTimerLabel: string | null;
  floatingLyricsOpen: boolean;
  onTogglePlay: () => void;
  onPauseAudioForMv: () => void;
  onResumeAudioFromMv: (positionSec: number, shouldPlay: boolean) => void;
  onPrev: () => void;
  onNext: () => void;
  onSelectQueueIndex: (index: number) => void;
  onSeek: (time: number) => void;
  onCyclePlaybackRate: () => void;
  onCyclePlayMode: () => void;
  onToggleFavorite: (trackId: string) => void;
  onToggleBookShelf?: () => void;
  onCycleSkipIntro?: () => void;
  onImportBookTxt?: () => Promise<void>;
  onUpdateBookTxtChapter?: (chapterIdx: number) => void;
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
  queue,
  queueIndex,
  queueLength,
  bookShelfEntry,
  soundEffect,
  sleepTimerLabel,
  floatingLyricsOpen,
  onTogglePlay,
  onPauseAudioForMv,
  onResumeAudioFromMv,
  onPrev,
  onNext,
  onSelectQueueIndex,
  onSeek,
  onCyclePlaybackRate,
  onCyclePlayMode,
  onToggleFavorite,
  onToggleBookShelf,
  onCycleSkipIntro,
  onImportBookTxt,
  onUpdateBookTxtChapter,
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
  const [bookRightTab, setBookRightTab] = useState<"chapters" | "txt">("chapters");
  const [bookChaptersReversed, setBookChaptersReversed] = useState(false);
  const [txtChapters, setTxtChapters] = useState<ParsedTxtChapter[]>([]);
  const [txtChapterIdx, setTxtChapterIdx] = useState(0);
  const [txtLoading, setTxtLoading] = useState(false);
  const [txtFontSize, setTxtFontSize] = useState(16);
  const txtReaderRef = useRef<HTMLDivElement | null>(null);
  const [mvMode, setMvMode] = useState<boolean>(initialMvMode);
  const [mvLoading, setMvLoading] = useState(false);
  const [mvUrl, setMvUrl] = useState<string | null>(null);
  const [mvTitle, setMvTitle] = useState<string>("");
  const [mvError, setMvError] = useState<string | null>(null);
  const [mvPlaying, setMvPlaying] = useState(false);
  const [mvTime, setMvTime] = useState(0);
  const [mvDuration, setMvDuration] = useState(0);

  // Manual lyric re-match inline search & more-actions popover
  const [showLyricSearch, setShowLyricSearch] = useState(false);
  const [lyricQuery, setLyricQuery] = useState("");
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  // Touch gesture states (pull-down to collapse + vinyl swipe to skip + slide-in/out animation)
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const [pullY, setPullY] = useState(0);
  const pullStartRef = useRef<{
    x: number;
    y: number;
    locked: "none" | "pull" | "ignore";
  } | null>(null);
  const discSwipeRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const discSwipeConsumedRef = useRef(false);
  const lyricsSwipeRef = useRef<{ x: number; y: number; t: number } | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const isBook = isAudiobookTrack(track);
  const bookDescription = getAudiobookDescription(track) || bookShelfEntry?.description || "";
  const coverUrl = track ? getTrackCoverUrl(track, serverInfo) : null;
  const effectiveTime = mvMode && !isBook ? mvTime : currentTime;
  const effectiveDuration =
    mvMode && !isBook
      ? mvDuration > 0
        ? mvDuration
        : track?.duration || 0
      : duration > 0
      ? duration
      : track?.duration || 0;
  const effectivePlaying = mvMode && !isBook ? mvPlaying : isPlaying;
  const seekPct =
    effectiveDuration > 0 ? Math.min(100, (effectiveTime / effectiveDuration) * 100) : 0;
  const isDownloading = downloadState?.status === "downloading";
  const fxPreset = getSoundEffectPreset(soundEffect);

  // Never stay in MV mode when switching to an audiobook chapter
  useEffect(() => {
    if (isBook && mvMode) {
      setMvMode(false);
    }
  }, [isBook, mvMode]);

  // Load bound local TXT e-book whenever bookShelfEntry.txtPath changes
  useEffect(() => {
    const txtPath = bookShelfEntry?.txtPath;
    if (!isBook || !txtPath) {
      setTxtChapters([]);
      setTxtChapterIdx(0);
      return;
    }
    let cancelled = false;
    setTxtLoading(true);
    readLocalTxtBook(txtPath)
      .then((raw) => {
        if (cancelled) return;
        const parsed = parseTxtBookChapters(raw);
        setTxtChapters(parsed);
        const savedIdx = bookShelfEntry.txtChapterIdx;
        if (typeof savedIdx === "number" && savedIdx >= 0 && savedIdx < parsed.length) {
          setTxtChapterIdx(savedIdx);
        } else if (track) {
          setTxtChapterIdx(guessMatchingTxtChapter(parsed, track.title, Math.max(0, queueIndex)));
        } else {
          setTxtChapterIdx(0);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setTxtChapters([]);
          onNotify(`读取本地 TXT 失败: ${err instanceof Error ? err.message : String(err)}`);
        }
      })
      .finally(() => {
        if (!cancelled) setTxtLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isBook, bookShelfEntry?.txtPath]);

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
    if (closing) return;
    if (mvMode) {
      const vid = videoRef.current;
      const pos = vid ? vid.currentTime || 0 : mvTime;
      const wasPlaying = vid ? !vid.paused : mvPlaying;
      if (vid) vid.pause();
      setMvMode(false);
      setMvUrl(null);
      onResumeAudioFromMv(pos, wasPlaying);
    }
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      onClose();
    }, 235);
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

  // Android system Back gesture: close popover -> close lyric search -> exit MV -> collapse FullPlayer
  useBackHandler(
    showMoreMenu,
    () => {
      setShowMoreMenu(false);
      return true;
    },
    75
  );

  useBackHandler(
    true,
    () => {
      if (showLyricSearch) {
        setShowLyricSearch(false);
        return true;
      }
      if (mvMode) {
        exitMvBackToAudio();
        return true;
      }
      handleCloseFull();
      return true;
    },
    60
  );

  // Pull down anywhere (except mid-scrolled lyrics or sliders) to collapse FullPlayer
  const handleRootTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    if (isGestureIgnoredTarget(e.target)) {
      pullStartRef.current = null;
      return;
    }
    const targetEl = e.target instanceof Element ? e.target : null;
    const scrollBox = targetEl?.closest(".lyrics-box, .book-reader-scroll, .book-chapter-scroll");
    if (scrollBox && scrollBox.scrollTop > 2) {
      pullStartRef.current = null;
      return;
    }
    pullStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      locked: "none",
    };
  };

  const handleRootTouchMove = (e: React.TouchEvent) => {
    const st = pullStartRef.current;
    if (!st || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - st.x;
    const dy = e.touches[0].clientY - st.y;
    if (st.locked === "none") {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) {
        st.locked = "ignore";
        return;
      }
      if (dy > 16 && dy > Math.abs(dx) * 1.3) {
        st.locked = "pull";
      } else if (dy < -12) {
        st.locked = "ignore";
        return;
      }
    }
    if (st.locked === "pull") {
      setPullY(Math.max(0, Math.min(280, dy * 0.82)));
    }
  };

  const handleRootTouchEnd = () => {
    if (pullStartRef.current?.locked === "pull" && pullY >= 86) {
      pullStartRef.current = null;
      handleCloseFull();
      return;
    }
    setPullY(0);
    pullStartRef.current = null;
  };

  const handleDiscTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    discSwipeRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      t: Date.now(),
    };
    discSwipeConsumedRef.current = false;
  };

  const handleDiscTouchEnd = (e: React.TouchEvent) => {
    const st = discSwipeRef.current;
    discSwipeRef.current = null;
    if (!st || e.changedTouches.length !== 1 || Date.now() - st.t > 650) return;
    const dx = e.changedTouches[0].clientX - st.x;
    const dy = e.changedTouches[0].clientY - st.y;
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      discSwipeConsumedRef.current = true;
      window.setTimeout(() => {
        discSwipeConsumedRef.current = false;
      }, 280);
      if (dx < 0) onNext();
      else onPrev();
    }
  };

  const handleLyricsTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || isGestureIgnoredTarget(e.target)) return;
    lyricsSwipeRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      t: Date.now(),
    };
  };

  const handleLyricsTouchEnd = (e: React.TouchEvent) => {
    const st = lyricsSwipeRef.current;
    lyricsSwipeRef.current = null;
    if (!st || e.changedTouches.length !== 1 || Date.now() - st.t > 650) return;
    const dx = e.changedTouches[0].clientX - st.x;
    const dy = e.changedTouches[0].clientY - st.y;
    if (dx >= 68 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      setMobilePane("disc");
    }
  };

  return (
    <div
      className={`full-player ${closing ? "is-closing" : ""}`}
      onTouchStart={handleRootTouchStart}
      onTouchMove={handleRootTouchMove}
      onTouchEnd={handleRootTouchEnd}
      onTouchCancel={handleRootTouchEnd}
      style={
        !closing && pullY > 0
          ? {
              transform: `translateY(${pullY}px)`,
              opacity: Math.max(0.55, 1 - pullY / 420),
              transition: "none",
            }
          : undefined
      }
    >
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
      <AmbientWaveCanvas isPlaying={effectivePlaying} hidden={mvMode} />

      <div className="full-player-inner">
        {/* Top Bar */}
        <header className="full-player-header">
          <button className="btn-icon full-header-icon" onClick={handleCloseFull} title="收起播放页">
            <ChevronDown size={22} />
          </button>

          {/* Center Switcher: Music (听歌/歌词/MV) vs Audiobook (听书/章节/TXT原文) */}
          <div className="full-top-switcher">
            {isBook ? (
              <>
                <button
                  className={`full-switch-pill ${mobilePane === "disc" ? "active" : ""}`}
                  onClick={() => setMobilePane("disc")}
                >
                  <BookOpen size={14} />
                  <span>听书</span>
                </button>
                <button
                  className={`full-switch-pill ${
                    mobilePane === "lyrics" && bookRightTab === "chapters" ? "active" : ""
                  }`}
                  onClick={() => {
                    setBookRightTab("chapters");
                    setMobilePane("lyrics");
                  }}
                >
                  <ListMusic size={14} />
                  <span>章节</span>
                </button>
                <button
                  className={`full-switch-pill ${
                    mobilePane === "lyrics" && bookRightTab === "txt" ? "active" : ""
                  }`}
                  onClick={() => {
                    setBookRightTab("txt");
                    setMobilePane("lyrics");
                  }}
                >
                  <FileText size={14} />
                  <span>TXT</span>
                </button>
              </>
            ) : (
              <>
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
              </>
            )}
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

        {/* Center Stage: Audiobook Reader Stage OR MV Cinema OR Spinning Vinyl + Synced Lyrics */}
        {isBook ? (
          <div className={`full-player-body pane-${mobilePane}`}>
            {/* Left / 3D Book Cover + Quick Jump Stage */}
            <div className="full-disc-stage">
              <div
                className="book-cover-stage"
                onTouchStart={handleDiscTouchStart}
                onTouchEnd={handleDiscTouchEnd}
              >
                <div className={`book-cover-card ${isPlaying ? "alive" : ""}`}>
                  <div className="book-cover-spine" aria-hidden="true" />
                  <CoverImage src={coverUrl} variant="card" iconSize={54} />
                  <div className="book-cover-badge">
                    第 {Math.max(1, queueIndex + 1)} / {Math.max(1, queueLength)} 集
                  </div>
                </div>
              </div>

              <div className="full-track-meta">
                <MarqueeText
                  text={track ? track.title : "暂未播放有声书"}
                  className="full-track-title"
                />
                <div className="full-track-artist">
                  {track
                    ? `${track.album || "有声听书"} · ${track.artist}`
                    : "在听书广场挑选一本好书"}
                </div>

                <div className="book-quick-jump-row">
                  <button
                    type="button"
                    className="book-jump-pill"
                    onClick={() => handleEffectiveSeek(Math.max(0, effectiveTime - 15))}
                    title="后退 15 秒"
                  >
                    <RotateCcw size={14} />
                    <span>-15s</span>
                  </button>
                  <button
                    type="button"
                    className="book-jump-pill"
                    onClick={onCyclePlaybackRate}
                    title="切换听书倍速"
                  >
                    <span>{playbackRate}x 倍速</span>
                  </button>
                  <button
                    type="button"
                    className="book-jump-pill"
                    onClick={() =>
                      handleEffectiveSeek(
                        Math.min(effectiveDuration || effectiveTime + 30, effectiveTime + 30)
                      )
                    }
                    title="前进 30 秒"
                  >
                    <RotateCw size={14} />
                    <span>+30s</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right / Chapters Directory OR Local TXT Reader Stage */}
            <div
              className="full-lyrics-stage"
              onTouchStart={handleLyricsTouchStart}
              onTouchEnd={handleLyricsTouchEnd}
            >
              <div className="lyrics-toolbar">
                <button
                  type="button"
                  className={`lyrics-search-trigger full-desktop-only ${bookRightTab === "chapters" ? "active" : ""}`}
                  onClick={() => setBookRightTab("chapters")}
                >
                  <ListMusic size={13} />
                  <span>章节 ({queue.length})</span>
                </button>
                <button
                  type="button"
                  className={`lyrics-search-trigger full-desktop-only ${bookRightTab === "txt" ? "active" : ""}`}
                  onClick={() => setBookRightTab("txt")}
                >
                  <FileText size={13} />
                  <span>TXT 原文</span>
                </button>

                {bookRightTab === "chapters" ? (
                  <>
                    <span className="book-toolbar-count full-mobile-only">
                      共 {queue.length} 集
                    </span>
                    <button
                      type="button"
                      className="lyrics-search-trigger"
                      onClick={() => setBookChaptersReversed((v) => !v)}
                    >
                      <ArrowDownUp size={13} />
                      <span>{bookChaptersReversed ? "倒序" : "正序"}</span>
                    </button>
                  </>
                ) : (
                  <>
                    {txtChapters.length > 0 && (
                      <>
                        <button
                          type="button"
                          className="lyrics-search-trigger"
                          onClick={() => {
                            if (!track) return;
                            const guessed = guessMatchingTxtChapter(
                              txtChapters,
                              track.title,
                              Math.max(0, queueIndex)
                            );
                            setTxtChapterIdx(guessed);
                            onUpdateBookTxtChapter?.(guessed);
                            txtReaderRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          title="按当前音频集数自动定位对应 TXT 章节"
                        >
                          <span>对齐本集</span>
                        </button>
                        <button
                          type="button"
                          className="lyrics-search-trigger"
                          onClick={() => setTxtFontSize((s) => Math.max(13, s - 1))}
                        >
                          A-
                        </button>
                        <button
                          type="button"
                          className="lyrics-search-trigger"
                          onClick={() => setTxtFontSize((s) => Math.min(24, s + 1))}
                        >
                          A+
                        </button>
                      </>
                    )}
                    {onImportBookTxt && (
                      <button
                        type="button"
                        className="lyrics-search-trigger"
                        onClick={() => void onImportBookTxt()}
                      >
                        <FileText size={13} />
                        <span>{txtChapters.length > 0 ? "换书" : "导入 TXT"}</span>
                      </button>
                    )}
                  </>
                )}
              </div>

              {bookRightTab === "chapters" ? (
                <div className="book-chapter-scroll">
                  {(bookChaptersReversed ? [...queue].reverse() : queue).map((ch) => {
                    const realIdx = queue.findIndex((q) => q.id === ch.id);
                    const active = realIdx === queueIndex;
                    return (
                      <button
                        key={`${ch.id}-${realIdx}`}
                        type="button"
                        className={`book-full-chapter-item ${active ? "active" : ""}`}
                        onClick={() => onSelectQueueIndex(realIdx)}
                      >
                        <span className="book-full-chapter-num">
                          {active ? "▶" : realIdx + 1}
                        </span>
                        <span className="book-full-chapter-title">{ch.title}</span>
                        {ch.duration > 0 && (
                          <span className="book-full-chapter-dur">
                            {formatDuration(ch.duration)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="book-reader-wrap">
                  {txtLoading ? (
                    <div className="lyrics-empty">
                      <Loader2 size={26} className="spin" color="var(--accent)" />
                      <div>正在解析本地 TXT 电子书章节...</div>
                    </div>
                  ) : txtChapters.length > 0 ? (
                    <>
                      <select
                        className="book-txt-select"
                        value={txtChapterIdx}
                        onChange={(e) => {
                          const idx = Number(e.target.value);
                          setTxtChapterIdx(idx);
                          onUpdateBookTxtChapter?.(idx);
                          txtReaderRef.current?.scrollTo({ top: 0 });
                        }}
                      >
                        {txtChapters.map((c) => (
                          <option key={c.index} value={c.index}>
                            {c.title}
                          </option>
                        ))}
                      </select>

                      <div
                        ref={txtReaderRef}
                        className="book-reader-scroll"
                        style={{ fontSize: txtFontSize }}
                      >
                        <h4 className="book-reader-heading">
                          {txtChapters[txtChapterIdx]?.title}
                        </h4>
                        <div className="book-reader-content">
                          {txtChapters[txtChapterIdx]?.content}
                        </div>
                        <div className="book-reader-nav">
                          <button
                            type="button"
                            className="lyrics-search-trigger"
                            disabled={txtChapterIdx <= 0}
                            onClick={() => {
                              const prev = Math.max(0, txtChapterIdx - 1);
                              setTxtChapterIdx(prev);
                              onUpdateBookTxtChapter?.(prev);
                              txtReaderRef.current?.scrollTo({ top: 0 });
                            }}
                          >
                            上一章
                          </button>
                          <button
                            type="button"
                            className="lyrics-search-trigger"
                            disabled={txtChapterIdx >= txtChapters.length - 1}
                            onClick={() => {
                              const next = Math.min(txtChapters.length - 1, txtChapterIdx + 1);
                              setTxtChapterIdx(next);
                              onUpdateBookTxtChapter?.(next);
                              txtReaderRef.current?.scrollTo({ top: 0 });
                            }}
                          >
                            下一章
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="book-reader-scroll">
                      {bookDescription && (
                        <div className="book-shownotes-box">
                          <div className="book-shownotes-label">书籍 / 节目简介</div>
                          <div className="book-shownotes-text">{bookDescription}</div>
                        </div>
                      )}
                      <div className="lyrics-empty" style={{ paddingTop: 18 }}>
                        <FileText size={32} color="rgba(255,255,255,0.3)" />
                        <div>尚未关联本地 TXT 原文</div>
                        <div style={{ fontSize: 12, opacity: 0.72, maxWidth: 280 }}>
                          支持导入手机/电脑本地 .txt 电子书（自动兼容 UTF-8 / GBK 编码并智能分章），实现边听有声书边看原文
                        </div>
                        {onImportBookTxt && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ marginTop: 8 }}
                            onClick={() => void onImportBookTxt()}
                          >
                            <FileText size={15} /> 导入本地 .txt 原文
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : mvMode ? (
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
              <MarqueeText
                text={mvTitle || track?.title || "MV 播放"}
                className="full-track-title mv-track-title"
              />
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
                onTouchStart={handleDiscTouchStart}
                onTouchEnd={handleDiscTouchEnd}
                onClick={() => {
                  if (discSwipeConsumedRef.current) return;
                  setMobilePane((p) => (p === "disc" ? "lyrics" : "disc"));
                }}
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
                      <CoverImage src={coverUrl} variant="disc" iconSize={56} />
                    </div>
                    <div className="vinyl-spindle" />
                  </div>
                </div>
              </div>

              <div className="full-track-meta">
                <MarqueeText
                  text={track ? track.title : "暂未播放音乐"}
                  className="full-track-title"
                />
                <div className="full-track-artist">
                  {track
                    ? `${track.artist}${track.album ? ` · ${track.album}` : ""}`
                    : "挑选一首喜欢的歌开始播放"}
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
            <div
              className="full-lyrics-stage"
              onTouchStart={handleLyricsTouchStart}
              onTouchEnd={handleLyricsTouchEnd}
            >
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
              {isBook && onToggleBookShelf ? (
                <button
                  className={`full-action-btn ${bookShelfEntry ? "active" : ""}`}
                  onClick={onToggleBookShelf}
                  title={bookShelfEntry ? "已在我的书架（自动续听）" : "加入书架并记录断点"}
                >
                  <BookMarked size={17} />
                  <span>{bookShelfEntry ? "已在书架" : "加书架"}</span>
                </button>
              ) : (
                <button
                  className={`full-action-btn ${track.isFavorite ? "heart-active" : ""}`}
                  onClick={() => onToggleFavorite(track.id)}
                  title={track.isFavorite ? "取消收藏" : "收藏到我喜欢"}
                >
                  <Heart size={17} fill={track.isFavorite ? "currentColor" : "none"} />
                  <span>{track.isFavorite ? "已喜欢" : "喜欢"}</span>
                </button>
              )}

              <button
                className={`full-action-btn ${isOffline ? "active" : ""}`}
                disabled={isDownloading}
                onClick={() => onDownloadTrack(track)}
                title={isOffline ? "已离线保存本地" : "离线下载到本地"}
              >
                {isDownloading ? (
                  <Loader2 size={17} className="spin" />
                ) : isOffline ? (
                  <CheckCircle2 size={17} />
                ) : (
                  <Download size={17} />
                )}
                <span>
                  {isDownloading
                    ? `${downloadState?.percent || 0}%`
                    : isOffline
                    ? "已离线"
                    : "下载"}
                </span>
              </button>

              {isBook ? (
                <button
                  className={`full-action-btn ${sleepTimerLabel ? "active" : ""}`}
                  onClick={onOpenSleepTimer}
                  title="睡眠定时关闭"
                >
                  <Moon size={16} />
                  <span>{sleepTimerLabel || "定时"}</span>
                </button>
              ) : (
                <button
                  className={`full-action-btn ${mvMode ? "active" : ""}`}
                  onClick={() => {
                    if (mvMode) exitMvBackToAudio();
                    else setMvMode(true);
                  }}
                  title={mvMode ? "切回纯音频听歌模式" : "切换观看高清 MV"}
                >
                  <Film size={17} />
                  <span>{mvMode ? "切回听歌" : "看 MV"}</span>
                </button>
              )}

              {/* Compact More Menu (⋮) housing secondary controls: Sound FX, Speed, Skip Intro, Sleep Timer, etc. */}
              <div className="full-more-anchor">
                <button
                  type="button"
                  className={`full-action-btn full-more-trigger ${showMoreMenu ? "active" : ""}`}
                  onClick={() => setShowMoreMenu((v) => !v)}
                  title="更多播放设置（音效、倍速、定时等）"
                  aria-expanded={showMoreMenu}
                >
                  <MoreVertical size={17} />
                  {(soundEffect !== "off" ||
                    playbackRate !== 1 ||
                    (isBook && (bookShelfEntry?.skipIntroSec || 0) > 0) ||
                    (!isBook && Boolean(sleepTimerLabel))) && (
                    <span className="full-more-dot" aria-hidden="true" />
                  )}
                </button>

                {showMoreMenu && (
                  <>
                    <div
                      className="full-more-backdrop"
                      onClick={() => setShowMoreMenu(false)}
                    />
                    <div className="full-more-popover" role="menu">
                      <button
                        type="button"
                        className={`full-more-item ${soundEffect !== "off" ? "active" : ""}`}
                        onClick={() => {
                          setShowMoreMenu(false);
                          onOpenAudioEffect();
                        }}
                      >
                        <SlidersHorizontal size={16} />
                        <span className="full-more-label">音效调节</span>
                        <span className="full-more-val">{fxPreset.shortName}</span>
                      </button>

                      <button
                        type="button"
                        className={`full-more-item ${playbackRate !== 1 ? "active" : ""}`}
                        onClick={onCyclePlaybackRate}
                      >
                        <Gauge size={16} />
                        <span className="full-more-label">播放倍速</span>
                        <span className="full-more-val">{playbackRate}x</span>
                      </button>

                      {isBook && onCycleSkipIntro && (
                        <button
                          type="button"
                          className={`full-more-item ${(bookShelfEntry?.skipIntroSec || 0) > 0 ? "active" : ""}`}
                          onClick={onCycleSkipIntro}
                        >
                          <FastForward size={16} />
                          <span className="full-more-label">跳过片头</span>
                          <span className="full-more-val">
                            {(bookShelfEntry?.skipIntroSec || 0) > 0
                              ? `${bookShelfEntry?.skipIntroSec}s`
                              : "关闭"}
                          </span>
                        </button>
                      )}

                      {!isBook && (
                        <button
                          type="button"
                          className={`full-more-item ${sleepTimerLabel ? "active" : ""}`}
                          onClick={() => {
                            setShowMoreMenu(false);
                            onOpenSleepTimer();
                          }}
                        >
                          <Moon size={16} />
                          <span className="full-more-label">睡眠定时</span>
                          <span className="full-more-val">{sleepTimerLabel || "关闭"}</span>
                        </button>
                      )}

                      {!isBook && !isAndroidNativeAudio() && (
                        <button
                          type="button"
                          className={`full-more-item ${floatingLyricsOpen ? "active" : ""}`}
                          onClick={() => {
                            setShowMoreMenu(false);
                            onToggleFloatingLyrics();
                          }}
                        >
                          <Sparkles size={16} />
                          <span className="full-more-label">桌面迷你词</span>
                          <span className="full-more-val">
                            {floatingLyricsOpen ? "已开启" : "关闭"}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        className="full-more-item"
                        onClick={() => {
                          setShowMoreMenu(false);
                          onToggleQueue();
                        }}
                      >
                        <ListMusic size={16} />
                        <span className="full-more-label">
                          {isBook ? "章节列表" : "播放队列"}
                        </span>
                        <span className="full-more-val">{queueLength}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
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
