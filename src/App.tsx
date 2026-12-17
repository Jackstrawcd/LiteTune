import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  BookmarkPlus,
  BookOpen,
  Car,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  Heart,
  Info,
  ListMusic,
  Music2,
  Palette,
  Plug,
  Trash2,
  User,
  X,
} from "lucide-react";
import pkg from "../package.json";
import { AboutModal } from "./components/AboutModal";
import { AudiobooksView } from "./components/AudiobooksView";
import { AudioEffectModal } from "./components/AudioEffectModal";
import { DiscoverView } from "./components/DiscoverView";
import { DownloadsView } from "./components/DownloadsView";
import { DrivingMode } from "./components/DrivingMode";
import { FullPlayer } from "./components/FullPlayer";
import { ImportWizardModal } from "./components/ImportWizardModal";
import { LibraryView } from "./components/LibraryView";
import { MineSubNav, type MineSubTab } from "./components/MineSubNav";
import { PlayerBar } from "./components/PlayerBar";
import { PluginsView, type PluginHealthStatus } from "./components/PluginsView";
import { ProgressModal } from "./components/ProgressModal";
import { formatCountdown, SleepTimerModal } from "./components/SleepTimerModal";
import { ThemeModal, type CustomBgConfig } from "./components/ThemeModal";
import { getThemeSpec, isValidThemeId, type ThemeId } from "./themes";
import {
  applyWebAudioEffect,
  getSoundEffectPreset,
  isValidSoundEffectId,
  resumeWebAudioIfActive,
  SOUND_EFFECTS,
  teardownWebAudioGraph,
  unlockWebAudioOnGesture,
  type SoundEffectId,
} from "./services/audioEffects";
import {
  DEFAULT_DOMESTIC_SUBSCRIPTIONS,
  getBuiltinPlugins,
  isBlockedDefaultPlugin,
  OBSOLETE_SUBSCRIPTION_PATTERNS,
} from "./plugins/builtins";
import {
  fetchRawLyricText,
  installSinglePluginFromCode,
  installSinglePluginFromUrl,
  loadPluginsFromRecords,
  markPluginMediaFailed,
  resolveRawMediaSource,
  resolveTrackAudio,
  resolveTrackLyrics,
  syncPluginSubscription,
  type LoadedPlugin,
} from "./services/pluginRuntime";
import {
  getAndroidBridge,
  registerNativeAudioListener,
  type BluetoothLyricMode,
} from "./services/nativeCarAudio";
import { useBackHandler } from "./services/backHandler";
import {
  createSwipeStart,
  detectSwipeEnd,
  type SwipeTracker,
} from "./services/touchGestures";
import {
  api,
  formatDuration,
  getCustomBgUrl,
  getTrackCoverUrl,
  pickDownloadFolder,
  pickMusicFiles,
  pickMusicFolder,
  pickPlaylistExportPath,
  pickPlaylistImportFile,
  pickPluginFile,
  pickTxtBookFile,
  setCachedServerInfo,
} from "./services/tauriApi";
import {
  getAudiobookBookId,
  isAudiobookTrack,
} from "./services/audiobookService";
import type {
  AudiobookItem,
  AudiobookRssFeed,
  AudiobookShelfEntry,
  BackgroundTaskState,
  DownloadProgressEvent,
  DownloadStorageStats,
  LyricLine,
  NavTab,
  PlayMode,
  Playlist,
  PluginRecord,
  PluginSubscription,
  ScanProgressEvent,
  ServerInfo,
  SleepTimerMode,
  Track,
} from "./types/music";

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

export default function App() {
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>("discover");
  const [lastMineTab, setLastMineTab] = useState<MineSubTab>("favorites");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [recentTracks, setRecentTracks] = useState<Track[]>([]);
  const [mostPlayedTracks, setMostPlayedTracks] = useState<Track[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<Track[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  const [isScanning, setIsScanning] = useState(false);

  // Offline Downloads state
  const [downloadDir, setDownloadDir] = useState("");
  const [downloadedTracks, setDownloadedTracks] = useState<Track[]>([]);
  const [downloadStorageStats, setDownloadStorageStats] = useState<DownloadStorageStats | null>(null);
  const [wifiOnlyDownload, setWifiOnlyDownload] = useState(false);
  const [activeDownloads, setActiveDownloads] = useState<
    Record<string, DownloadProgressEvent>
  >({});

  const downloadedIds = useMemo(
    () => new Set(downloadedTracks.map((t) => t.id)),
    [downloadedTracks]
  );

  // Background progress modal state (folder scan / file import / GitHub sync / batch download)
  const [bgTask, setBgTask] = useState<BackgroundTaskState | null>(null);

  // Plugin & Subscription state
  const [pluginRecords, setPluginRecords] = useState<PluginRecord[]>([]);
  const [pluginHealth, setPluginHealth] = useState<Record<string, PluginHealthStatus>>({});
  const [subscriptions, setSubscriptions] = useState<PluginSubscription[]>([]);
  const [ghMirror, setGhMirror] = useState("");

  const loadedPlugins: LoadedPlugin[] = useMemo(
    () => loadPluginsFromRecords(pluginRecords),
    [pluginRecords]
  );

  // Playback state
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [playMode, setPlayMode] = useState<PlayMode>("sequence");
  const [btLyricMode, setBtLyricMode] = useState<BluetoothLyricMode>("off");
  const [statusBarLyric, setStatusBarLyric] = useState(false);
  const [batteryKeepAliveOk, setBatteryKeepAliveOk] = useState(false);
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricOffsets, setLyricOffsets] = useState<Record<string, number>>({});
  const [autoOnlineLyrics, setAutoOnlineLyrics] = useState(true);
  const [sleepMode, setSleepMode] = useState<SleepTimerMode>("off");
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);
  const [floatingLyricsOpen, setFloatingLyricsOpen] = useState(false);

  // Overlays & toast
  const [showFullPlayer, setShowFullPlayer] = useState(false);
  const [openFullInMvMode, setOpenFullInMvMode] = useState(false);
  const [showDrivingMode, setShowDrivingMode] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [showImportWizard, setShowImportWizard] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showAudioEffectModal, setShowAudioEffectModal] = useState(false);
  const [showSleepTimerModal, setShowSleepTimerModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [themeId, setThemeId] = useState<ThemeId>("emerald");
  const [customBg, setCustomBg] = useState<CustomBgConfig>({
    version: "",
    opacity: 0.48,
    blur: 4,
    surfaceAlpha: 0.76,
  });
  const [soundEffect, setSoundEffect] = useState<SoundEffectId>("off");
  const [isCurrentHlsStream, setIsCurrentHlsStream] = useState(false);
  const [audiobookShelf, setAudiobookShelf] = useState<AudiobookShelfEntry[]>([]);
  const [audiobookRssFeeds, setAudiobookRssFeeds] = useState<AudiobookRssFeed[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const musicPlaybackRateRef = useRef<number>(1.0);
  const bookPlaybackRateRef = useRef<number>(1.25);
  const lastAudioModeWasBookRef = useRef<boolean | null>(null);
  const lastShelfSaveAtRef = useRef<number>(0);
  const audiobookShelfRef = useRef<AudiobookShelfEntry[]>([]);
  audiobookShelfRef.current = audiobookShelf;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingAudioTransferRef = useRef<{
    src: string;
    time: number;
    shouldPlay: boolean;
  } | null>(null);
  const dspStallTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const playRequestIdRef = useRef(0);
  const mvActiveRef = useRef(false);
  const loadedAudioTrackIdRef = useRef<string | null>(null);
  const restoredStartSecRef = useRef(0);
  const longBookmarksRef = useRef<Record<string, number>>({});
  const lastSessionSaveAtRef = useRef(0);
  const lastBookmarkSaveAtRef = useRef(0);
  const sleepModeRef = useRef<SleepTimerMode>("off");
  const trayHandlersRef = useRef<{
    togglePlay: () => void;
    prev: () => void;
    next: () => void;
  }>({ togglePlay: () => {}, prev: () => {}, next: () => {} });
  const consecutiveErrorsRef = useRef(0);
  const autoSkipTimerRef = useRef<number | null>(null);
  const fallbackRetriedTrackIdRef = useRef<string | null>(null);
  const lastResolvedByFallbackRef = useRef<boolean>(false);
  const lastTimeUpdateRef = useRef(0);
  const lastBtLyricRef = useRef("");
  const selectedPlaylistIdRef = useRef<string | null>(null);
  const queueRef = useRef<Track[]>([]);
  const pluginRecordsRef = useRef<PluginRecord[]>([]);
  const loadedPluginsRef = useRef<LoadedPlugin[]>([]);
  const subscriptionsRef = useRef<PluginSubscription[]>([]);
  const ghMirrorRef = useRef("");

  selectedPlaylistIdRef.current = selectedPlaylist?.id ?? null;
  queueRef.current = queue;
  pluginRecordsRef.current = pluginRecords;
  loadedPluginsRef.current = loadedPlugins;
  subscriptionsRef.current = subscriptions;
  ghMirrorRef.current = ghMirror;
  sleepModeRef.current = sleepMode;

  const currentTrack =
    queueIndex >= 0 && queueIndex < queue.length ? queue[queueIndex] : null;
  const currentLyricOffset = currentTrack ? lyricOffsets[currentTrack.id] || 0 : 0;
  const sleepTimerLabel =
    sleepMode === "off"
      ? null
      : sleepMode === "after-track"
      ? "播完本曲"
      : formatCountdown(sleepRemainingSec);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const applyTheme = useCallback((id: ThemeId) => {
    const spec = getThemeSpec(id);
    document.documentElement.dataset.theme = spec.id;
    try {
      getAndroidBridge()?.setSystemTheme?.(spec.bgHex, spec.isLight);
    } catch {
      // ignore
    }
  }, []);

  const handleSelectTheme = useCallback(
    async (id: ThemeId) => {
      setThemeId(id);
      applyTheme(id);
      await api.setSetting("app_theme", id).catch(() => {});
      notify(`已切换皮肤：${getThemeSpec(id).name}`);
    },
    [applyTheme, notify]
  );

  const handleUploadBackground = useCallback(
    async (base64Data: string, ext: string) => {
      const ver = await api.saveCustomBackground(base64Data, ext);
      setCustomBg((prev) => ({ ...prev, version: ver }));
      notify("自定义背景图已应用");
    },
    [notify]
  );

  const handleClearBackground = useCallback(async () => {
    await api.clearCustomBackground();
    setCustomBg((prev) => ({ ...prev, version: "" }));
    notify("已恢复纯色主题背景");
  }, [notify]);

  const handleChangeBgConfig = useCallback(
    (patch: Partial<Omit<CustomBgConfig, "version">>) => {
      setCustomBg((prev) => {
        const next = { ...prev, ...patch };
        if (patch.opacity !== undefined) {
          api.setSetting("custom_bg_opacity", String(next.opacity)).catch(() => {});
        }
        if (patch.blur !== undefined) {
          api.setSetting("custom_bg_blur", String(next.blur)).catch(() => {});
        }
        if (patch.surfaceAlpha !== undefined) {
          api.setSetting("custom_bg_surface_alpha", String(next.surfaceAlpha)).catch(() => {});
        }
        return next;
      });
    },
    []
  );

  // Never attach Web Audio CORS graph to HLS (.m3u8) streams on macOS WKWebView
  // (Apple WebKit's MediaElementAudioSourceNode outputs silence on HLS).
  const useWebAudioDsp = !getAndroidBridge() && soundEffect !== "off" && !isCurrentHlsStream;

  const applySoundEffect = useCallback((id: SoundEffectId) => {
    const android = getAndroidBridge();
    if (android?.setAudioEffect) {
      android.setAudioEffect(id);
    } else if (id === "off") {
      teardownWebAudioGraph();
    }
  }, []);

  const handleSelectSoundEffect = useCallback(
    async (id: SoundEffectId) => {
      unlockWebAudioOnGesture();
      const android = getAndroidBridge();
      if (!android && audioRef.current?.src && !isCurrentHlsStream) {
        const wasDsp = soundEffect !== "off";
        const willDsp = id !== "off";
        if (wasDsp !== willDsp) {
          // Capture current playback state before switching between direct & CORS-DSP <audio>
          pendingAudioTransferRef.current = {
            src: audioRef.current.src,
            time: audioRef.current.currentTime || 0,
            shouldPlay: !audioRef.current.paused,
          };
          audioRef.current.pause();
          if (!willDsp) {
            teardownWebAudioGraph();
          }
        }
      }
      setSoundEffect(id);
      if (android?.setAudioEffect) {
        android.setAudioEffect(id);
      } else if (!isCurrentHlsStream && id !== "off" && soundEffect !== "off") {
        // Already in DSP mode: update filters live with zero reload
        applyWebAudioEffect(audioRef.current, id);
      }
      await api.setSetting("audio_effect", id).catch(() => {});
      notify(
        !android && isCurrentHlsStream && id !== "off"
          ? `已记住音效「${getSoundEffectPreset(id).name}」（超长合集直通播放，切回普通歌曲自动生效）`
          : `音效已切换：${getSoundEffectPreset(id).name}`
      );
    },
    [soundEffect, isCurrentHlsStream, notify]
  );

  // Seamlessly restore playback & attach Web Audio DSP when switching between direct & DSP <audio>
  useEffect(() => {
    if (getAndroidBridge()) return;
    const audio = audioRef.current;
    if (!audio) return;

    if (!useWebAudioDsp) {
      teardownWebAudioGraph();
    }

    const transfer = pendingAudioTransferRef.current;
    if (!transfer) return;
    pendingAudioTransferRef.current = null;

    audio.src = transfer.src;
    audio.volume = volume;
    audio.playbackRate = playbackRate;
    if (useWebAudioDsp) {
      applyWebAudioEffect(audio, soundEffect);
    }
    const restoreTime = transfer.time;
    const onMeta = () => {
      if (restoreTime > 0 && Number.isFinite(audio.duration) && restoreTime < audio.duration) {
        audio.currentTime = restoreTime;
      }
    };
    audio.addEventListener("loadedmetadata", onMeta, { once: true });
    if (transfer.shouldPlay) {
      audio.play().catch(() => {});
    }
  }, [useWebAudioDsp]);

  const handleCycleSoundEffect = useCallback(() => {
    const idx = SOUND_EFFECTS.findIndex((s) => s.id === soundEffect);
    const next = SOUND_EFFECTS[(idx + 1) % SOUND_EFFECTS.length];
    void handleSelectSoundEffect(next.id);
  }, [soundEffect, handleSelectSoundEffect]);

  // Debounce local library search input for silky-smooth typing
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchQuery), 160);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  // Listen to Rust background scan-progress events
  useEffect(() => {
    let unlistenScan: (() => void) | null = null;
    let unlistenDl: (() => void) | null = null;

    listen<ScanProgressEvent>("scan-progress", (event) => {
      const p = event.payload;
      if (p.done) {
        setBgTask(null);
        return;
      }
      setBgTask((prev) => ({
        title: prev?.title || "正在扫描本地音频",
        subtitle:
          p.phase === "collecting"
            ? "后台线程正在遍历目录..."
            : `已解析 ${p.added} 首${p.failed > 0 ? ` · 跳过 ${p.failed} 个` : ""}`,
        processed: p.processed,
        total: p.total,
        indeterminate: p.phase === "collecting" || p.total === 0,
        currentItem: p.currentFile ? `正在读取：${p.currentFile}` : "",
        minimized: prev?.minimized ?? false,
      }));
    })
      .then((fn) => {
        unlistenScan = fn;
      })
      .catch(() => {});

    listen<DownloadProgressEvent>("download-progress", (event) => {
      const d = event.payload;
      setActiveDownloads((prev) => {
        if (d.status === "done" || d.status === "error") {
          const next = { ...prev };
          delete next[d.trackId];
          return next;
        }
        return { ...prev, [d.trackId]: d };
      });
    })
      .then((fn) => {
        unlistenDl = fn;
      })
      .catch(() => {});

    return () => {
      unlistenScan?.();
      unlistenDl?.();
    };
  }, []);

  const refreshFavoriteIds = useCallback(async () => {
    try {
      const favs = await api.getTracks(true);
      setFavoriteIds(new Set(favs.map((t) => t.id)));
    } catch {
      // ignore
    }
  }, []);

  const refreshDownloads = useCallback(async () => {
    try {
      const [dir, list, stats] = await Promise.all([
        api.getDownloadDir(),
        api.getDownloadedTracks(),
        api.getDownloadStorageStats().catch(() => null),
      ]);
      setDownloadDir(dir);
      setDownloadedTracks(list);
      if (stats) setDownloadStorageStats(stats);
    } catch {
      // ignore
    }
  }, []);

  const refreshRecentHistory = useCallback(async () => {
    try {
      const [recent, top] = await Promise.all([
        api.getRecentTracks(100),
        api.getMostPlayedTracks(100),
      ]);
      setRecentTracks(recent);
      setMostPlayedTracks(top);
    } catch {
      // ignore
    }
  }, []);

  const refreshTracks = useCallback(async () => {
    try {
      const list = await api.getTracks(activeTab === "favorites", debouncedQuery);
      setTracks(list);
      if (activeTab === "favorites" && !debouncedQuery.trim()) {
        setFavoriteIds(new Set(list.map((t) => t.id)));
      }
    } catch (e) {
      notify(`加载曲库失败: ${e}`);
    }
  }, [activeTab, debouncedQuery, notify]);

  const refreshPlaylists = useCallback(async () => {
    try {
      const list = await api.getPlaylists();
      setPlaylists(list);
      const currentPlId = selectedPlaylistIdRef.current;
      if (currentPlId) {
        const refreshed = list.find((p) => p.id === currentPlId) || null;
        setSelectedPlaylist(refreshed);
        if (refreshed) {
          const pTracks = await api.getPlaylistTracks(refreshed.id);
          setPlaylistTracks(pTracks);
        }
      }
    } catch (e) {
      notify(`加载歌单失败: ${e}`);
    }
  }, [notify]);

  const refreshPluginsAndSubs = useCallback(async () => {
    try {
      const [recs, subs] = await Promise.all([
        api.getPlugins(),
        api.getPluginSubscriptions(),
      ]);
      setPluginRecords(recs);
      setSubscriptions(subs);
    } catch (e) {
      notify(`加载插件失败: ${e}`);
    }
  }, [notify]);

  // Initial app boot
  useEffect(() => {
    (async () => {
      try {
        const info = await api.getServerInfo();
        setCachedServerInfo(info);
        setServerInfo(info);
      } catch (e) {
        notify(`初始化本地音频代理失败: ${e}`);
      }

      try {
        const savedTheme = await api.getSetting("app_theme");
        if (isValidThemeId(savedTheme)) {
          setThemeId(savedTheme);
          applyTheme(savedTheme);
        } else {
          applyTheme("emerald");
        }
        const [bgVer, bgOp, bgBlur, bgAlpha] = await Promise.all([
          api.getSetting("custom_bg_version"),
          api.getSetting("custom_bg_opacity"),
          api.getSetting("custom_bg_blur"),
          api.getSetting("custom_bg_surface_alpha"),
        ]);
        setCustomBg({
          version: bgVer || "",
          opacity: bgOp ? Math.min(0.95, Math.max(0.1, Number(bgOp) || 0.48)) : 0.48,
          blur: bgBlur ? Math.min(24, Math.max(0, Number(bgBlur) || 4)) : 4,
          surfaceAlpha: bgAlpha
            ? Math.min(0.94, Math.max(0.44, Number(bgAlpha) || 0.76))
            : 0.76,
        });
        const savedFx = await api.getSetting("audio_effect");
        if (isValidSoundEffectId(savedFx)) {
          setSoundEffect(savedFx);
          if (savedFx !== "off") {
            applySoundEffect(savedFx);
          }
        }
        const mirror = (await api.getSetting("github_mirror")) || "";
        setGhMirror(mirror);
        const savedBtLyric = (await api.getSetting("bt_lyric_mode")) as BluetoothLyricMode | null;
        if (savedBtLyric === "title" || savedBtLyric === "artist" || savedBtLyric === "off") {
          setBtLyricMode(savedBtLyric);
          getAndroidBridge()?.setBluetoothLyricMode(savedBtLyric);
        }
        const savedOnlineLrc = await api.getSetting("auto_online_lyrics");
        if (savedOnlineLrc === "0") {
          setAutoOnlineLyrics(false);
        }
        const savedStatusBarLrc = await api.getSetting("status_bar_lyric");
        if (savedStatusBarLrc === "1") {
          setStatusBarLyric(true);
          getAndroidBridge()?.setStatusBarLyricEnabled?.(true);
        }
        if (getAndroidBridge()?.isIgnoringBatteryOptimizations) {
          setBatteryKeepAliveOk(Boolean(getAndroidBridge()?.isIgnoringBatteryOptimizations?.()));
        }
        const [
          savedVol,
          savedMode,
          savedRate,
          savedBookRate,
          savedWifiOnly,
          savedHistoryJson,
          savedOffsetsJson,
          savedBookmarksJson,
          savedSessionJson,
          savedShelfJson,
          savedRssJson,
        ] = await Promise.all([
          api.getSetting("player_volume"),
          api.getSetting("player_mode"),
          api.getSetting("playback_rate"),
          api.getSetting("audiobook_playback_rate"),
          api.getSetting("wifi_only_download"),
          api.getSetting("search_history"),
          api.getSetting("lyric_offsets"),
          api.getSetting("long_track_bookmarks"),
          api.getSetting("last_playback_session"),
          api.getSetting("audiobook_shelf"),
          api.getSetting("audiobook_rss_feeds"),
        ]);
        if (savedVol !== null) {
          const v = Number(savedVol);
          if (Number.isFinite(v) && v >= 0 && v <= 1) {
            setVolume(v);
            getAndroidBridge()?.setVolume(v);
          }
        }
        if (savedMode === "sequence" || savedMode === "shuffle" || savedMode === "repeat-one") {
          setPlayMode(savedMode);
        }
        if (savedRate !== null) {
          const r = Number(savedRate);
          if (Number.isFinite(r) && r >= 0.5 && r <= 2.5) {
            musicPlaybackRateRef.current = r;
            setPlaybackRate(r);
            getAndroidBridge()?.setPlaybackSpeed?.(r);
          }
        }
        if (savedBookRate !== null) {
          const br = Number(savedBookRate);
          if (Number.isFinite(br) && br >= 0.5 && br <= 2.5) {
            bookPlaybackRateRef.current = br;
          }
        }
        if (savedShelfJson) {
          try {
            const arr = JSON.parse(savedShelfJson);
            if (Array.isArray(arr)) {
              setAudiobookShelf((arr as AudiobookShelfEntry[]).slice(0, 50));
            }
          } catch {
            // ignore
          }
        }
        if (savedRssJson) {
          try {
            const arr = JSON.parse(savedRssJson);
            if (Array.isArray(arr)) {
              setAudiobookRssFeeds((arr as AudiobookRssFeed[]).slice(0, 30));
            }
          } catch {
            // ignore
          }
        }
        if (savedWifiOnly === "1") {
          setWifiOnlyDownload(true);
        }
        if (savedHistoryJson) {
          try {
            const arr = JSON.parse(savedHistoryJson);
            if (Array.isArray(arr)) {
              setSearchHistory(arr.filter((x) => typeof x === "string").slice(0, 12));
            }
          } catch {
            // ignore
          }
        }
        if (savedOffsetsJson) {
          try {
            const obj = JSON.parse(savedOffsetsJson);
            if (obj && typeof obj === "object") {
              const entries = Object.entries(obj as Record<string, number>).slice(-60);
              setLyricOffsets(Object.fromEntries(entries));
            }
          } catch {
            // ignore
          }
        }
        if (savedBookmarksJson) {
          try {
            const obj = JSON.parse(savedBookmarksJson);
            if (obj && typeof obj === "object") {
              const entries = Object.entries(obj as Record<string, number>).slice(-30);
              longBookmarksRef.current = Object.fromEntries(entries);
            }
          } catch {
            // ignore
          }
        }
        if (savedSessionJson) {
          try {
            const sess = JSON.parse(savedSessionJson) as {
              queue?: Track[];
              index?: number;
              time?: number;
            };
            if (Array.isArray(sess.queue) && sess.queue.length > 0) {
              const idx = Math.max(
                0,
                Math.min(sess.queue.length - 1, Number(sess.index || 0))
              );
              const t = Math.max(0, Number(sess.time || 0));
              setQueue(sess.queue);
              setQueueIndex(idx);
              setCurrentTime(t);
              lastTimeUpdateRef.current = t;
              setDuration(sess.queue[idx]?.duration || 0);
              restoredStartSecRef.current = t;
            }
          } catch {
            // ignore
          }
        }
        api.isFloatingLyricsOpen().then(setFloatingLyricsOpen).catch(() => {});
        const seededV3 = await api.getSetting("builtins_seeded_v3");
        const existingPluginsOnBoot = await api.getPlugins();
        const existingById = new Map(existingPluginsOnBoot.map((p) => [p.id, p]));
        if (!seededV3) {
          await api.deletePlugin("builtin_itunes_cn").catch(() => {});
          for (const bp of getBuiltinPlugins()) {
            await api.upsertPlugin(bp);
          }
          await api.setSetting("builtins_seeded_v3", "1");
        } else {
          // Auto-upgrade built-in plugins whenever their version is bumped (preserving user toggle/priority)
          for (const bp of getBuiltinPlugins()) {
            const cur = existingById.get(bp.id);
            if (cur && cur.version !== bp.version) {
              await api.upsertPlugin({
                ...bp,
                enabled: cur.enabled,
                priority: cur.priority,
              });
            }
          }
        }

        // One-time cleanup: remove unusable/login-only/VPN-only plugins (Udio, 猫耳FM, 蓝奏云, Audiomack, Archive, etc.)
        const cleanedUnusable = await api.getSetting("cleanup_unusable_plugins_v2");
        if (!cleanedUnusable) {
          const allRecs = await api.getPlugins();
          for (const rec of allRecs) {
            if (isBlockedDefaultPlugin(rec.name, rec.sourceUrl, rec.id)) {
              await api.deletePlugin(rec.id).catch(() => {});
            }
          }
          const allSubs = await api.getPluginSubscriptions();
          for (const s of allSubs) {
            if (OBSOLETE_SUBSCRIPTION_PATTERNS.some((re) => re.test(s.url))) {
              await api.deletePluginSubscription(s.id).catch(() => {});
            }
          }
          await api.setSetting("cleanup_unusable_plugins_v2", "1");
        }

        const subsSeeded = await api.getSetting("default_subs_seeded_v1");
        if (!subsSeeded) {
          const autoSyncSubs: PluginSubscription[] = [];
          for (const spec of DEFAULT_DOMESTIC_SUBSCRIPTIONS) {
            try {
              const saved = await api.addPluginSubscription(spec.name, spec.url);
              if (spec.autoSyncOnBoot) {
                autoSyncSubs.push(saved);
              }
            } catch {
              // ignore duplicate/db errors
            }
          }
          await api.setSetting("default_subs_seeded_v1", "1");

          // Non-blocking background sync of default domestic direct-access plugins.json
          if (autoSyncSubs.length > 0) {
            (async () => {
              setBgTask({
                title: "后台同步国内默认音源订阅",
                subtitle: "免 VPN 直连拉取社区音源插件...",
                processed: 0,
                total: autoSyncSubs.length,
                indeterminate: true,
                currentItem: autoSyncSubs[0].name,
                minimized: true,
              });
              let installedTotal = 0;
              try {
                let latestPlugins = await api.getPlugins();
                for (const sub of autoSyncSubs) {
                  try {
                    const res = await syncPluginSubscription(
                      sub,
                      latestPlugins,
                      mirror,
                      ({ processed, total, currentName }) => {
                        setBgTask((prev) => ({
                          title: `同步 ${sub.name}`,
                          subtitle: "后台安装中，可随时点开查看",
                          processed,
                          total,
                          indeterminate: false,
                          currentItem: currentName,
                          minimized: prev?.minimized ?? true,
                        }));
                      }
                    );
                    installedTotal += res.installed + res.updated;
                    latestPlugins = await api.getPlugins();
                  } catch {
                    // continue next default sub
                  }
                }
                await refreshPluginsAndSubs();
                if (installedTotal > 0) {
                  notify(`默认国内音源订阅同步完成：已接入 ${installedTotal} 个音源插件`);
                }
              } finally {
                setBgTask(null);
              }
            })();
          }
        }
      } catch {
        // ignore seed errors
      }

      await Promise.all([
        refreshPlaylists(),
        refreshPluginsAndSubs(),
        refreshFavoriteIds(),
        refreshDownloads(),
        refreshRecentHistory(),
      ]);
    })();
  }, []);

  useEffect(() => {
    if (activeTab === "library" || activeTab === "favorites") {
      refreshTracks();
    } else if (activeTab === "downloads") {
      refreshDownloads();
    } else if (activeTab === "recent") {
      refreshRecentHistory();
    }
  }, [activeTab, debouncedQuery, refreshTracks, refreshDownloads, refreshRecentHistory]);

  const handleSelectPlaylist = useCallback(async (pl: Playlist | null) => {
    setSelectedPlaylist(pl);
    if (pl) {
      const list = await api.getPlaylistTracks(pl.id);
      setPlaylistTracks(list);
    } else {
      setPlaylistTracks([]);
    }
  }, []);

  const playAtIndex = useCallback(
    async (
      list: Track[],
      index: number,
      overrideMode?: PlayMode,
      isAutoSkip = false,
      opts?: {
        startInMv?: boolean;
        startAtSec?: number;
        autoPlay?: boolean;
        skipPrimaryPlugin?: boolean;
      }
    ) => {
      if (list.length === 0) {
        notify("当前列表为空");
        return;
      }
      if (!serverInfo) {
        notify("音频引擎尚未就绪");
        return;
      }

      // Unlock AudioContext synchronously inside user click gesture before any async await
      unlockWebAudioOnGesture();

      if (autoSkipTimerRef.current) {
        window.clearTimeout(autoSkipTimerRef.current);
        autoSkipTimerRef.current = null;
      }
      if (!isAutoSkip) {
        consecutiveErrorsRef.current = 0;
      }
      if (!opts?.skipPrimaryPlugin) {
        fallbackRetriedTrackIdRef.current = null;
      }

      const safeIndex = ((index % list.length) + list.length) % list.length;
      const target = list[safeIndex];
      const reqId = ++playRequestIdRef.current;

      if (overrideMode) {
        setPlayMode(overrideMode);
        api.setSetting("player_mode", overrideMode).catch(() => {});
      }
      setQueue(list);
      setQueueIndex(safeIndex);

      const recordHistory = () => {
        api
          .recordPlayTrack(target)
          .then(() => refreshRecentHistory())
          .catch(() => {});
      };

      // If launching straight into MV or switching tracks while in MV cinema mode,
      // let FullPlayer's <video> handle playback without starting background audio.
      if (opts?.startInMv || mvActiveRef.current) {
        mvActiveRef.current = true;
        const androidBridge = getAndroidBridge();
        if (androidBridge) {
          androidBridge.pause();
        } else {
          audioRef.current?.pause();
        }
        setIsPlaying(false);
        setCurrentTime(0);
        lastTimeUpdateRef.current = 0;
        setDuration(target.duration || 0);
        recordHistory();
        if (opts?.startInMv) {
          setOpenFullInMvMode(true);
          setShowFullPlayer(true);
        }
        return;
      }

      const shouldAutoPlay = opts?.autoPlay ?? true;
      let startAtSec = opts?.startAtSec ?? 0;
      let resumedFromBookmark = false;
      if (opts?.startAtSec === undefined && target.duration >= 600) {
        const savedPos = longBookmarksRef.current[target.id] || 0;
        if (savedPos >= 15 && savedPos < target.duration - 20) {
          startAtSec = savedPos;
          resumedFromBookmark = true;
        }
      }
      restoredStartSecRef.current = 0;
      setCurrentTime(startAtSec);
      lastTimeUpdateRef.current = startAtSec;

      const scheduleAutoSkip = (reason: string) => {
        if (reqId !== playRequestIdRef.current) return;
        const maxSkips = Math.min(6, list.length - 1);
        if (list.length > 1 && consecutiveErrorsRef.current < maxSkips) {
          consecutiveErrorsRef.current += 1;
          notify(`「${target.title}」无法播放，自动跳过下一曲...`);
          autoSkipTimerRef.current = window.setTimeout(() => {
            if (reqId !== playRequestIdRef.current) return;
            const nextIdx =
              playMode === "shuffle" && list.length > 1
                ? (safeIndex + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length
                : safeIndex + 1;
            playAtIndex(list, nextIdx, undefined, true);
          }, 420);
        } else {
          notify(`播放失败：${reason}`);
        }
      };

      if (!target.localPath) {
        notify(`正在解析音源：${target.title}...`);
      }

      try {
        const resolved = await resolveTrackAudio(
          target,
          loadedPluginsRef.current,
          serverInfo,
          "standard",
          { skipPrimaryPlugin: Boolean(opts?.skipPrimaryPlugin) }
        );
        if (reqId !== playRequestIdRef.current || mvActiveRef.current) return;

        lastResolvedByFallbackRef.current = Boolean(
          opts?.skipPrimaryPlugin ||
            resolved.resolvedBy?.includes("跨源匹配") ||
            target.localPath ||
            isAudiobookTrack(target)
        );

        const androidBridge = getAndroidBridge();
        if (androidBridge) {
          loadedAudioTrackIdRef.current = target.id;
          const cover = getTrackCoverUrl(target, serverInfo) || "";
          androidBridge.playUrl(
            resolved.url,
            target.title,
            target.artist,
            target.album || "LiteTune",
            cover,
            Math.round((target.duration || 0) * 1000)
          );
          androidBridge.setVolume(volume);
          androidBridge.setPlaybackSpeed?.(playbackRate);
          if (startAtSec > 0) {
            androidBridge.seekTo(Math.round(startAtSec * 1000));
          }
          if (!shouldAutoPlay) {
            androidBridge.pause();
          }
          setIsPlaying(shouldAutoPlay);
          recordHistory();
          if (resumedFromBookmark) {
            notify(`长合集已从 ${formatDuration(startAtSec)} 自动续播`);
          } else if (resolved.resolvedBy && resolved.resolvedBy !== "本地音频") {
            notify(`正在播放 · ${resolved.resolvedBy}`);
          }
          return;
        }

        const nextIsHls = resolved.url.includes("/hls/");
        const nextNeedsDsp = soundEffect !== "off" && !nextIsHls;
        if (nextNeedsDsp !== useWebAudioDsp) {
          loadedAudioTrackIdRef.current = target.id;
          // Need to remount <audio> between direct (no CORS) and DSP (CORS) modes
          pendingAudioTransferRef.current = {
            src: resolved.url,
            time: startAtSec,
            shouldPlay: shouldAutoPlay,
          };
          if (!nextNeedsDsp) {
            teardownWebAudioGraph();
          }
          audioRef.current?.pause();
          setIsCurrentHlsStream(nextIsHls);
          setIsPlaying(shouldAutoPlay);
          recordHistory();
          if (resumedFromBookmark) {
            notify(`长合集已从 ${formatDuration(startAtSec)} 自动续播`);
          } else if (resolved.resolvedBy && resolved.resolvedBy !== "本地音频") {
            notify(`正在播放 · ${resolved.resolvedBy}`);
          }
          return;
        }
        if (nextIsHls !== isCurrentHlsStream) {
          setIsCurrentHlsStream(nextIsHls);
        }

        const audio = audioRef.current;
        if (audio) {
          loadedAudioTrackIdRef.current = target.id;
          if (dspStallTimerRef.current) {
            window.clearTimeout(dspStallTimerRef.current);
            dspStallTimerRef.current = null;
          }
          audio.src = resolved.url;
          audio.volume = volume;
          audio.playbackRate = playbackRate;
          if (startAtSec > 0) {
            const onMetaSeek = () => {
              if (Number.isFinite(audio.duration) && startAtSec < audio.duration) {
                audio.currentTime = startAtSec;
              }
            };
            audio.addEventListener("loadedmetadata", onMetaSeek, { once: true });
          }
          if (nextNeedsDsp) {
            applyWebAudioEffect(audio, soundEffect);
            // Start stall guard BEFORE awaiting audio.play(), because a stalled play() promise never settles!
            const watchReqId = reqId;
            const watchUrl = resolved.url;
            dspStallTimerRef.current = window.setTimeout(() => {
              const curAudio = audioRef.current;
              if (
                watchReqId === playRequestIdRef.current &&
                curAudio &&
                curAudio.readyState < 2 &&
                curAudio.currentTime === 0
              ) {
                pendingAudioTransferRef.current = {
                  src: watchUrl,
                  time: startAtSec,
                  shouldPlay: shouldAutoPlay,
                };
                teardownWebAudioGraph();
                setSoundEffect("off");
                api.setSetting("audio_effect", "off").catch(() => {});
                notify("当前音频流已自动切回直通模式以确保流畅播放");
              }
            }, 5000);
          }
          if (shouldAutoPlay) {
            await audio.play();
            setIsPlaying(true);
          } else {
            audio.pause();
            setIsPlaying(false);
          }
          recordHistory();
          if (resumedFromBookmark) {
            notify(`长合集已从 ${formatDuration(startAtSec)} 自动续播`);
          } else if (resolved.resolvedBy && resolved.resolvedBy !== "本地音频") {
            notify(`正在播放 · ${resolved.resolvedBy}`);
          }
        }
      } catch (err) {
        if (reqId !== playRequestIdRef.current) return;
        scheduleAutoSkip(err instanceof Error ? err.message : String(err));
      }
    },
    [
      serverInfo,
      volume,
      playbackRate,
      playMode,
      soundEffect,
      useWebAudioDsp,
      isCurrentHlsStream,
      refreshRecentHistory,
      notify,
    ]
  );

  const handlePlayTrackList = useCallback(
    (list: Track[], idx: number, shuffle?: boolean) => {
      mvActiveRef.current = false;
      setOpenFullInMvMode(false);
      playAtIndex(list, idx, shuffle ? "shuffle" : undefined);
    },
    [playAtIndex]
  );

  const handlePlayTrackMv = useCallback(
    (list: Track[], idx: number) => {
      playAtIndex(list, idx, undefined, false, { startInMv: true });
    },
    [playAtIndex]
  );

  const handlePauseAudioForMv = useCallback(() => {
    mvActiveRef.current = true;
    playRequestIdRef.current += 1;
    const bridge = getAndroidBridge();
    if (bridge) {
      bridge.pause();
    } else if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
  }, []);

  const handleResumeAudioFromMv = useCallback(
    (positionSec: number, shouldPlay: boolean) => {
      mvActiveRef.current = false;
      setOpenFullInMvMode(false);
      const q = queueRef.current;
      const track = queueIndex >= 0 && queueIndex < q.length ? q[queueIndex] : null;
      if (!track) return;

      if (loadedAudioTrackIdRef.current === track.id) {
        const bridge = getAndroidBridge();
        if (bridge) {
          bridge.seekTo(Math.round(positionSec * 1000));
          if (shouldPlay) bridge.resume();
          else bridge.pause();
          lastTimeUpdateRef.current = positionSec;
          setCurrentTime(positionSec);
          setIsPlaying(shouldPlay);
          return;
        }
        const audio = audioRef.current;
        if (audio) {
          unlockWebAudioOnGesture();
          if (Number.isFinite(audio.duration) && positionSec < audio.duration) {
            audio.currentTime = positionSec;
          }
          lastTimeUpdateRef.current = positionSec;
          setCurrentTime(positionSec);
          if (shouldPlay) {
            audio.play().then(() => setIsPlaying(true)).catch(() => {});
          } else {
            audio.pause();
            setIsPlaying(false);
          }
          return;
        }
      }

      // Audio element doesn't have this track loaded yet (e.g., launched directly into MV or skipped in MV)
      playAtIndex(q, queueIndex, undefined, false, {
        startAtSec: positionSec,
        autoPlay: shouldPlay,
      });
    },
    [queueIndex, playAtIndex]
  );

  const handleNext = useCallback(() => {
    const q = queueRef.current;
    if (q.length === 0) return;
    if (playMode === "repeat-one" && !mvActiveRef.current) {
      const bridge = getAndroidBridge();
      if (bridge) {
        bridge.seekTo(0);
        bridge.resume();
      } else if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
      }
      return;
    }
    if (playMode === "shuffle" && q.length > 1) {
      let nextIdx = Math.floor(Math.random() * q.length);
      if (nextIdx === queueIndex) {
        nextIdx = (queueIndex + 1) % q.length;
      }
      playAtIndex(q, nextIdx);
      return;
    }
    const nextIdx = (queueIndex + 1) % q.length;
    const nextTrack = q[nextIdx];
    const nextBookId = getAudiobookBookId(nextTrack);
    const skipSec = nextBookId
      ? audiobookShelfRef.current.find((b) => b.id === nextBookId)?.skipIntroSec || 0
      : 0;
    playAtIndex(q, nextIdx, undefined, false, skipSec > 0 ? { startAtSec: skipSec } : undefined);
  }, [queueIndex, playMode, playAtIndex]);

  const handlePrev = useCallback(() => {
    const q = queueRef.current;
    if (q.length === 0) return;
    if (currentTime > 4) {
      const bridge = getAndroidBridge();
      if (bridge) {
        bridge.seekTo(0);
      } else if (audioRef.current) {
        audioRef.current.currentTime = 0;
      }
      return;
    }
    playAtIndex(q, queueIndex - 1);
  }, [queueIndex, currentTime, playAtIndex]);

  const handleTrackEnded = useCallback(() => {
    if (sleepModeRef.current === "after-track") {
      setSleepMode("off");
      setSleepRemainingSec(0);
      const bridge = getAndroidBridge();
      if (bridge) bridge.pause();
      else audioRef.current?.pause();
      setIsPlaying(false);
      notify("当前曲目已播完，睡眠定时已自动暂停播放");
      return;
    }
    handleNext();
  }, [handleNext, notify]);

  const handleTogglePlay = useCallback(() => {
    if (!currentTrack) {
      if (tracks.length > 0) {
        playAtIndex(tracks, 0);
      } else {
        notify("请先导入本地音乐或去「发现与榜单」搜索播放");
      }
      return;
    }
    // Cold-start resume from persisted SQLite session
    if (loadedAudioTrackIdRef.current !== currentTrack.id) {
      playAtIndex(queueRef.current, queueIndex, undefined, false, {
        startAtSec: restoredStartSecRef.current,
        autoPlay: true,
      });
      return;
    }
    const bridge = getAndroidBridge();
    if (bridge) {
      if (isPlaying) {
        bridge.pause();
        setIsPlaying(false);
      } else {
        bridge.resume();
        setIsPlaying(true);
      }
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    unlockWebAudioOnGesture();
    if (audio.paused) {
      audio.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }, [currentTrack, queueIndex, isPlaying, tracks, playAtIndex, notify]);

  const handleSeek = useCallback((time: number) => {
    const bridge = getAndroidBridge();
    if (bridge) {
      bridge.seekTo(Math.round(time * 1000));
      lastTimeUpdateRef.current = time;
      setCurrentTime(time);
      return;
    }
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      lastTimeUpdateRef.current = time;
      setCurrentTime(time);
    }
  }, []);

  const handleVolumeChange = useCallback((vol: number) => {
    setVolume(vol);
    api.setSetting("player_volume", String(vol)).catch(() => {});
    const bridge = getAndroidBridge();
    if (bridge) {
      bridge.setVolume(vol);
    }
    if (audioRef.current) {
      audioRef.current.volume = vol;
    }
  }, []);

  const handleCyclePlaybackRate = useCallback(() => {
    const idx = PLAYBACK_RATES.indexOf(playbackRate as (typeof PLAYBACK_RATES)[number]);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    const inBook = isAudiobookTrack(currentTrack);
    setPlaybackRate(next);
    if (inBook) {
      bookPlaybackRateRef.current = next;
      api.setSetting("audiobook_playback_rate", String(next)).catch(() => {});
    } else {
      musicPlaybackRateRef.current = next;
      api.setSetting("playback_rate", String(next)).catch(() => {});
    }
    const bridge = getAndroidBridge();
    if (bridge?.setPlaybackSpeed) {
      bridge.setPlaybackSpeed(next);
    }
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
    notify(`${inBook ? "听书" : "播放"}倍速已切换为 ${next}x`);
  }, [playbackRate, currentTrack, notify]);

  // Auto-switch between independent Music speed and Audiobook speed
  useEffect(() => {
    if (!currentTrack) return;
    const isBook = isAudiobookTrack(currentTrack);
    if (lastAudioModeWasBookRef.current === isBook) return;
    lastAudioModeWasBookRef.current = isBook;
    const targetRate = isBook ? bookPlaybackRateRef.current : musicPlaybackRateRef.current;
    setPlaybackRate(targetRate);
    const bridge = getAndroidBridge();
    if (bridge?.setPlaybackSpeed) {
      bridge.setPlaybackSpeed(targetRate);
    }
    if (audioRef.current) {
      audioRef.current.playbackRate = targetRate;
    }
  }, [currentTrack?.id]);

  // Keep Audiobook Bookshelf chapter progress updated automatically
  const persistAudiobookShelf = useCallback((next: AudiobookShelfEntry[]) => {
    const bounded = next.slice(0, 50);
    setAudiobookShelf(bounded);
    api.setSetting("audiobook_shelf", JSON.stringify(bounded)).catch(() => {});
  }, []);

  const currentBookId = getAudiobookBookId(currentTrack);
  const currentBookShelfEntry = useMemo(
    () => (currentBookId ? audiobookShelf.find((b) => b.id === currentBookId) || null : null),
    [currentBookId, audiobookShelf]
  );

  useEffect(() => {
    if (!currentTrack || !currentBookId || !currentBookShelfEntry) return;
    const now = Date.now();
    const chapterChanged = currentBookShelfEntry.lastChapterIndex !== queueIndex;
    const shouldPersist =
      chapterChanged || !isPlaying || now - lastShelfSaveAtRef.current >= 5000;
    if (!shouldPersist) return;
    lastShelfSaveAtRef.current = now;
    const posSec = Math.floor(currentTime);
    setAudiobookShelf((prev) => {
      const idx = prev.findIndex((b) => b.id === currentBookId);
      if (idx < 0) return prev;
      const cur = prev[idx];
      if (
        cur.lastChapterIndex === queueIndex &&
        Math.abs(cur.lastPositionSec - posSec) < 3 &&
        !chapterChanged
      ) {
        return prev;
      }
      const updated: AudiobookShelfEntry = {
        ...cur,
        lastChapterIndex: Math.max(0, queueIndex),
        lastChapterTitle: currentTrack.title,
        lastPositionSec: posSec,
        chapterCount: queue.length || cur.chapterCount,
        updatedAt: now,
      };
      const next = [updated, ...prev.filter((_, i) => i !== idx)].slice(0, 50);
      api.setSetting("audiobook_shelf", JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, [currentTrack?.id, currentBookId, currentBookShelfEntry?.id, queueIndex, queue.length, currentTime, isPlaying]);

  const handlePlayBookChapters = useCallback(
    (book: AudiobookItem, chapters: Track[], startIndex: number, resumeSec = 0) => {
      if (chapters.length === 0) return;
      const safeIdx = Math.max(0, Math.min(chapters.length - 1, startIndex));
      const existing = audiobookShelfRef.current.find((b) => b.id === book.id);
      const effectiveStartSec =
        resumeSec > 2 ? resumeSec : existing?.skipIntroSec || 0;

      // Keep shelf progress fresh if already on shelf
      if (existing) {
        const updated: AudiobookShelfEntry = {
          ...existing,
          title: book.title,
          author: book.author,
          coverUrl: book.coverUrl || existing.coverUrl,
          description: book.description || existing.description,
          chapterCount: chapters.length,
          lastChapterIndex: safeIdx,
          lastChapterTitle: chapters[safeIdx]?.title || existing.lastChapterTitle,
          lastPositionSec: Math.floor(effectiveStartSec),
          updatedAt: Date.now(),
        };
        persistAudiobookShelf([
          updated,
          ...audiobookShelfRef.current.filter((b) => b.id !== book.id),
        ]);
      }

      // Audiobooks should play sequentially by default so chapters never jump randomly
      if (playMode === "shuffle") {
        setPlayMode("sequence");
      }
      playAtIndex(chapters, safeIdx, undefined, false, {
        startAtSec: effectiveStartSec,
        autoPlay: true,
      });
    },
    [playMode, playAtIndex, persistAudiobookShelf]
  );

  const handleToggleBookShelf = useCallback(
    (book: AudiobookItem) => {
      const exists = audiobookShelfRef.current.some((b) => b.id === book.id);
      if (exists) {
        persistAudiobookShelf(audiobookShelfRef.current.filter((b) => b.id !== book.id));
        notify(`已将《${book.title}》移出书架`);
      } else {
        const entry: AudiobookShelfEntry = {
          id: book.id,
          sourceId: book.sourceId,
          externalId: book.externalId,
          title: book.title,
          author: book.author,
          coverUrl: book.coverUrl,
          description: book.description,
          chapterCount: book.chapterCount,
          lastChapterIndex: 0,
          lastChapterTitle: "",
          lastPositionSec: 0,
          skipIntroSec: 0,
          updatedAt: Date.now(),
        };
        persistAudiobookShelf([entry, ...audiobookShelfRef.current]);
        notify(`已将《${book.title}》加入书架，将自动记忆续听断点`);
      }
    },
    [persistAudiobookShelf, notify]
  );

  const handleRemoveBookFromShelf = useCallback(
    (bookId: string) => {
      persistAudiobookShelf(audiobookShelfRef.current.filter((b) => b.id !== bookId));
      notify("已从书架移除");
    },
    [persistAudiobookShelf, notify]
  );

  const ensureCurrentBookOnShelf = useCallback((): AudiobookShelfEntry | null => {
    if (!currentTrack || !currentBookId) return null;
    const existing = audiobookShelfRef.current.find((b) => b.id === currentBookId);
    if (existing) return existing;
    const src = (currentTrack.sourceId || "audiobook_bilibili") as AudiobookShelfEntry["sourceId"];
    const extId =
      currentTrack.sourceTrackId?.startsWith("bili:")
        ? currentTrack.sourceTrackId.split(":")[1] || ""
        : currentTrack.sourceTrackId?.startsWith("xm:")
        ? currentBookId.replace(/^ab_xm_/, "")
        : currentTrack.sourceTrackId?.replace(/^rss:/, "") || "";
    const created: AudiobookShelfEntry = {
      id: currentBookId,
      sourceId: src,
      externalId: extId,
      title: currentTrack.album || currentTrack.title,
      author: currentTrack.artist || "主播",
      coverUrl: currentTrack.coverUrl || undefined,
      chapterCount: queueRef.current.length || 1,
      lastChapterIndex: Math.max(0, queueIndex),
      lastChapterTitle: currentTrack.title,
      lastPositionSec: Math.floor(currentTime),
      skipIntroSec: 0,
      updatedAt: Date.now(),
    };
    persistAudiobookShelf([created, ...audiobookShelfRef.current]);
    return created;
  }, [currentTrack, currentBookId, queueIndex, currentTime, persistAudiobookShelf]);

  const handleToggleCurrentBookShelf = useCallback(() => {
    if (!currentTrack || !currentBookId) return;
    const existing = audiobookShelfRef.current.find((b) => b.id === currentBookId);
    if (existing) {
      persistAudiobookShelf(audiobookShelfRef.current.filter((b) => b.id !== currentBookId));
      notify(`已将《${existing.title}》移出书架`);
    } else {
      const created = ensureCurrentBookOnShelf();
      if (created) notify(`已将《${created.title}》加入书架`);
    }
  }, [currentTrack, currentBookId, ensureCurrentBookOnShelf, persistAudiobookShelf, notify]);

  const handleCycleCurrentBookSkipIntro = useCallback(() => {
    const entry = ensureCurrentBookOnShelf();
    if (!entry) return;
    const steps = [0, 15, 30, 60];
    const nextVal = steps[(steps.indexOf(entry.skipIntroSec || 0) + 1) % steps.length];
    const updated: AudiobookShelfEntry = { ...entry, skipIntroSec: nextVal, updatedAt: Date.now() };
    persistAudiobookShelf([
      updated,
      ...audiobookShelfRef.current.filter((b) => b.id !== entry.id),
    ]);
    notify(nextVal > 0 ? `已设置本书记忆跳过片头 ${nextVal} 秒` : "已关闭跳过片头");
  }, [ensureCurrentBookOnShelf, persistAudiobookShelf, notify]);

  const handleImportTxtForBook = useCallback(
    async (book: AudiobookItem) => {
      const filePath = await pickTxtBookFile();
      if (!filePath) return;
      const existing = audiobookShelfRef.current.find((b) => b.id === book.id);
      const updated: AudiobookShelfEntry = existing
        ? { ...existing, txtPath: filePath, updatedAt: Date.now() }
        : {
            id: book.id,
            sourceId: book.sourceId,
            externalId: book.externalId,
            title: book.title,
            author: book.author,
            coverUrl: book.coverUrl,
            description: book.description,
            chapterCount: book.chapterCount,
            lastChapterIndex: 0,
            lastChapterTitle: "",
            lastPositionSec: 0,
            skipIntroSec: 0,
            txtPath: filePath,
            updatedAt: Date.now(),
          };
      persistAudiobookShelf([
        updated,
        ...audiobookShelfRef.current.filter((b) => b.id !== book.id),
      ]);
      notify(`已为《${book.title}》绑定本地 TXT 原文，打开播放页即可边听边看`);
    },
    [persistAudiobookShelf, notify]
  );

  const handleImportTxtForCurrentBook = useCallback(async () => {
    const entry = ensureCurrentBookOnShelf();
    if (!entry) return;
    const filePath = await pickTxtBookFile();
    if (!filePath) return;
    const updated: AudiobookShelfEntry = { ...entry, txtPath: filePath, updatedAt: Date.now() };
    persistAudiobookShelf([
      updated,
      ...audiobookShelfRef.current.filter((b) => b.id !== entry.id),
    ]);
    notify(`已导入本地 TXT 原文并绑定至《${entry.title}》`);
  }, [ensureCurrentBookOnShelf, persistAudiobookShelf, notify]);

  const handleUpdateCurrentBookTxtChapter = useCallback(
    (chapterIdx: number) => {
      if (!currentBookId) return;
      const existing = audiobookShelfRef.current.find((b) => b.id === currentBookId);
      if (!existing) return;
      const updated: AudiobookShelfEntry = { ...existing, txtChapterIdx: chapterIdx };
      persistAudiobookShelf([
        updated,
        ...audiobookShelfRef.current.filter((b) => b.id !== existing.id),
      ]);
    },
    [currentBookId, persistAudiobookShelf]
  );

  const handleAddRssFeed = useCallback((feed: AudiobookRssFeed) => {
    setAudiobookRssFeeds((prev) => {
      const next = [feed, ...prev.filter((f) => f.id !== feed.id)].slice(0, 30);
      api.setSetting("audiobook_rss_feeds", JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const handleDeleteRssFeed = useCallback(
    (feedId: string) => {
      setAudiobookRssFeeds((prev) => {
        const next = prev.filter((f) => f.id !== feedId);
        api.setSetting("audiobook_rss_feeds", JSON.stringify(next)).catch(() => {});
        return next;
      });
      notify("已移除该 RSS 订阅");
    },
    [notify]
  );

  const handleAdjustLyricOffset = useCallback(
    (delta: number | "reset") => {
      if (!currentTrack) return;
      setLyricOffsets((prev) => {
        const cur = prev[currentTrack.id] || 0;
        const nextVal = delta === "reset" ? 0 : Math.round((cur + delta) * 10) / 10;
        const next = { ...prev };
        if (nextVal === 0) {
          delete next[currentTrack.id];
        } else {
          next[currentTrack.id] = Math.max(-30, Math.min(30, nextVal));
        }
        // Keep map bounded
        const keys = Object.keys(next);
        if (keys.length > 200) {
          delete next[keys[0]];
        }
        api.setSetting("lyric_offsets", JSON.stringify(next)).catch(() => {});
        return next;
      });
    },
    [currentTrack]
  );

  const handleSelectSleepMode = useCallback(
    (mode: SleepTimerMode) => {
      setSleepMode(mode);
      if (mode === "off") {
        setSleepRemainingSec(0);
        notify("已关闭睡眠定时");
      } else if (mode === "after-track") {
        setSleepRemainingSec(0);
        notify("已设睡眠定时：播完当前曲目后自动暂停");
      } else {
        const mins = Number(mode);
        setSleepRemainingSec(mins * 60);
        notify(`已设睡眠定时：${mins} 分钟后自动暂停`);
      }
    },
    [notify]
  );

  const handlePlayNextTrack = useCallback(
    (track: Track) => {
      const q = queueRef.current;
      if (q.length === 0 || queueIndex < 0) {
        playAtIndex([track], 0);
        return;
      }
      const nextQueue = [...q];
      const existingAfterIdx = nextQueue.findIndex(
        (t, i) => i > queueIndex && t.id === track.id
      );
      if (existingAfterIdx >= 0) {
        nextQueue.splice(existingAfterIdx, 1);
      }
      nextQueue.splice(queueIndex + 1, 0, track);
      setQueue(nextQueue);
      notify(`已将「${track.title}」加入下一首播放`);
    },
    [queueIndex, playAtIndex, notify]
  );

  const handleRemoveFromQueue = useCallback(
    (idx: number) => {
      const q = queueRef.current;
      if (idx < 0 || idx >= q.length) return;
      const nextQueue = q.filter((_, i) => i !== idx);
      if (nextQueue.length === 0) {
        const bridge = getAndroidBridge();
        if (bridge) bridge.pause();
        else audioRef.current?.pause();
        setIsPlaying(false);
        setQueue([]);
        setQueueIndex(-1);
        loadedAudioTrackIdRef.current = null;
        return;
      }
      setQueue(nextQueue);
      if (idx < queueIndex) {
        setQueueIndex(queueIndex - 1);
      } else if (idx === queueIndex) {
        const nextIdx = Math.min(idx, nextQueue.length - 1);
        playAtIndex(nextQueue, nextIdx);
      }
    },
    [queueIndex, playAtIndex]
  );

  const handleClearQueue = useCallback(() => {
    const bridge = getAndroidBridge();
    if (bridge) bridge.pause();
    else audioRef.current?.pause();
    setIsPlaying(false);
    setQueue([]);
    setQueueIndex(-1);
    setCurrentTime(0);
    setDuration(0);
    loadedAudioTrackIdRef.current = null;
    api.setSetting("last_playback_session", "").catch(() => {});
    notify("已清空当前播放队列");
  }, [notify]);

  const handleToggleFloatingLyrics = useCallback(async () => {
    try {
      const opened = await api.toggleFloatingLyrics();
      setFloatingLyricsOpen(opened);
      notify(opened ? "桌面迷你歌词已开启（可拖动位置）" : "已关闭桌面迷你歌词");
    } catch (e) {
      notify(`切换迷你歌词失败: ${e}`);
    }
  }, [notify]);

  const handleCycleBtLyricMode = useCallback(async () => {
    const next: BluetoothLyricMode =
      btLyricMode === "off" ? "title" : btLyricMode === "title" ? "artist" : "off";
    setBtLyricMode(next);
    lastBtLyricRef.current = "";
    getAndroidBridge()?.setBluetoothLyricMode(next);
    await api.setSetting("bt_lyric_mode", next).catch(() => {});
    notify(
      next === "title"
        ? "车机蓝牙歌词已开启（写入歌名栏）"
        : next === "artist"
        ? "车机蓝牙歌词已开启（写入歌手栏）"
        : "已关闭车机蓝牙歌词透传"
    );
  }, [btLyricMode, notify]);

  const triggerRuntimeAutoSkip = useCallback(
    (reason: string) => {
      const q = queueRef.current;
      const reqId = playRequestIdRef.current;

      // If an online third-party plugin returned a broken/expired URL at runtime,
      // cool down that plugin and immediately retry the SAME track via cross-source fallback (Bilibili)!
      if (
        currentTrack &&
        !currentTrack.localPath &&
        !isAudiobookTrack(currentTrack) &&
        currentTrack.sourceId &&
        currentTrack.sourceId !== "builtin_bilibili_music" &&
        !lastResolvedByFallbackRef.current &&
        fallbackRetriedTrackIdRef.current !== currentTrack.id &&
        q[queueIndex]?.id === currentTrack.id
      ) {
        markPluginMediaFailed(currentTrack.sourceId);
        fallbackRetriedTrackIdRef.current = currentTrack.id;
        notify(`「${currentTrack.title}」原音源失效，自动切换全曲兜底源...`);
        void playAtIndex(q, queueIndex, undefined, true, { skipPrimaryPlugin: true });
        return;
      }

      const maxSkips = Math.min(6, q.length - 1);
      if (q.length > 1 && consecutiveErrorsRef.current < maxSkips) {
        consecutiveErrorsRef.current += 1;
        const name = currentTrack?.title || "当前曲目";
        notify(`「${name}」播放异常 (${reason})，自动跳过下一曲...`);
        if (autoSkipTimerRef.current) window.clearTimeout(autoSkipTimerRef.current);
        autoSkipTimerRef.current = window.setTimeout(() => {
          if (reqId !== playRequestIdRef.current) return;
          const nextIdx =
            playMode === "shuffle" && q.length > 1
              ? (queueIndex + 1 + Math.floor(Math.random() * (q.length - 1))) % q.length
              : queueIndex + 1;
          playAtIndex(q, nextIdx, undefined, true);
        }, 420);
      } else {
        notify(`音频播放失败 (${reason})，请检查网络或切换音源`);
      }
    },
    [currentTrack, playMode, queueIndex, playAtIndex, notify]
  );

  // Register Android Native Media3 ForegroundService event listener
  useEffect(() => {
    return registerNativeAudioListener({
      onState: ({ isPlaying: playing, positionSec, durationSec }) => {
        if (playing) consecutiveErrorsRef.current = 0;
        setIsPlaying(playing);
        setCurrentTime(positionSec);
        if (durationSec > 0) setDuration(durationSec);
      },
      onEnded: () => handleTrackEnded(),
      onAutoAdvanced: (trackId) => {
        const q = queueRef.current;
        const idx = q.findIndex((t) => t.id === trackId);
        if (idx >= 0) {
          loadedAudioTrackIdRef.current = trackId;
          setQueueIndex(idx);
          setCurrentTime(0);
          lastTimeUpdateRef.current = 0;
          setDuration(q[idx].duration || 0);
          api
            .recordPlayTrack(q[idx])
            .then(() => refreshRecentHistory())
            .catch(() => {});
        }
      },
      onNext: () => handleNext(),
      onPrev: () => handlePrev(),
      onError: (msg) => {
        setIsPlaying(false);
        triggerRuntimeAutoSkip(msg);
      },
    });
  }, [handleTrackEnded, handleNext, handlePrev, triggerRuntimeAutoSkip, refreshRecentHistory]);

  // Refresh Android battery keep-alive badge when returning from system settings
  useEffect(() => {
    const bridge = getAndroidBridge();
    if (!bridge?.isIgnoringBatteryOptimizations) return;
    const check = () => {
      setBatteryKeepAliveOk(Boolean(bridge.isIgnoringBatteryOptimizations?.()));
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  // Android Native Gapless Preload: pre-resolve next track URL into ExoPlayer queue
  // so lock-screen / screen-off background playback seamlessly advances even if WebView freezes!
  useEffect(() => {
    const bridge = getAndroidBridge();
    if (!bridge?.queueNextUrl || !serverInfo) return;
    if (
      !currentTrack ||
      queue.length <= 1 ||
      playMode === "repeat-one" ||
      sleepMode === "after-track" ||
      !isPlaying
    ) {
      bridge.clearQueuedNext?.();
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const q = queueRef.current;
      if (cancelled || q.length <= 1) return;
      const nextIdx =
        playMode === "shuffle"
          ? (queueIndex + 1 + Math.floor(Math.random() * (q.length - 1))) % q.length
          : (queueIndex + 1) % q.length;
      const nextTrack = q[nextIdx];
      if (!nextTrack) return;
      try {
        const resolved = await resolveTrackAudio(
          nextTrack,
          loadedPluginsRef.current,
          serverInfo
        );
        if (cancelled) return;
        const cover = getTrackCoverUrl(nextTrack, serverInfo) || "";
        bridge.queueNextUrl?.(
          resolved.url,
          nextTrack.title,
          nextTrack.artist,
          nextTrack.album || "LiteTune",
          cover,
          Math.round((nextTrack.duration || 0) * 1000),
          nextTrack.id
        );
      } catch {
        // fallback to normal JS onEnded skip if preload fails
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [currentTrack?.id, queue.length, queueIndex, playMode, sleepMode, isPlaying, serverInfo]);

  const handleToggleStatusBarLyric = useCallback(
    async (enabled: boolean) => {
      setStatusBarLyric(enabled);
      lastBtLyricRef.current = "";
      getAndroidBridge()?.setStatusBarLyricEnabled?.(enabled);
      await api.setSetting("status_bar_lyric", enabled ? "1" : "0").catch(() => {});
      notify(
        enabled
          ? "已开启标准状态栏歌词透传（支持 Flyme / 兼容状态栏歌词的系统或模块）"
          : "已关闭状态栏歌词透传"
      );
    },
    [notify]
  );

  const handleRequestBatteryKeepAlive = useCallback(() => {
    const bridge = getAndroidBridge();
    if (!bridge?.requestIgnoreBatteryOptimizations) return;
    if (bridge.isIgnoringBatteryOptimizations?.()) {
      setBatteryKeepAliveOk(true);
      notify("后台播放保活已开启（系统已忽略 LiteTune 电池优化）");
      return;
    }
    bridge.requestIgnoreBatteryOptimizations();
    notify("请在系统弹窗中允许「忽略电池优化」，以保证息屏长期后台播放");
  }, [notify]);

  // Keep desktop tray & floating lyrics action handlers fresh
  trayHandlersRef.current = {
    togglePlay: handleTogglePlay,
    prev: handlePrev,
    next: handleNext,
  };

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<string>("tray-action", (event) => {
      if (event.payload === "toggle-play") trayHandlersRef.current.togglePlay();
      else if (event.payload === "prev") trayHandlersRef.current.prev();
      else if (event.payload === "next") trayHandlersRef.current.next();
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // Sleep Timer 1-second countdown
  useEffect(() => {
    if (sleepMode === "off" || sleepMode === "after-track") return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          setSleepMode("off");
          const bridge = getAndroidBridge();
          if (bridge) bridge.pause();
          else audioRef.current?.pause();
          setIsPlaying(false);
          notify("睡眠定时已到达，已自动暂停播放");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepMode, notify]);

  // Persist last playback session & long-track (>= 10 min) resume bookmarks
  useEffect(() => {
    if (queue.length === 0 || queueIndex < 0) return;
    const now = Date.now();
    const shouldSaveSession = !isPlaying || now - lastSessionSaveAtRef.current >= 5000;
    if (shouldSaveSession) {
      lastSessionSaveAtRef.current = now;
      const compactQueue = queue.slice(0, 100).map(({ rawItem: _omit, ...clean }) => clean);
      const boundedIdx = Math.min(queueIndex, compactQueue.length - 1);
      api
        .setSetting(
          "last_playback_session",
          JSON.stringify({
            queue: compactQueue,
            index: boundedIdx,
            time: Math.floor(currentTime),
          })
        )
        .catch(() => {});
    }

    const cur = queue[queueIndex];
    const totalDur = duration > 0 ? duration : cur?.duration || 0;
    if (cur && totalDur >= 600 && (!isPlaying || now - lastBookmarkSaveAtRef.current >= 6000)) {
      lastBookmarkSaveAtRef.current = now;
      if (currentTime > totalDur - 15) {
        if (longBookmarksRef.current[cur.id] !== undefined) {
          delete longBookmarksRef.current[cur.id];
          api
            .setSetting("long_track_bookmarks", JSON.stringify(longBookmarksRef.current))
            .catch(() => {});
        }
      } else if (currentTime >= 15) {
        // Re-insert so the most recently listened bookmark stays at the tail (LRU cap = 30)
        delete longBookmarksRef.current[cur.id];
        longBookmarksRef.current[cur.id] = Math.floor(currentTime);
        const keys = Object.keys(longBookmarksRef.current);
        while (keys.length > 30) {
          const oldest = keys.shift();
          if (oldest) delete longBookmarksRef.current[oldest];
        }
        api
          .setSetting("long_track_bookmarks", JSON.stringify(longBookmarksRef.current))
          .catch(() => {});
      }
    }
  }, [queue, queueIndex, currentTime, duration, isPlaying]);

  // Push live LRC lyric line to Android Car Bluetooth AVRCP metadata & Desktop Floating Lyrics
  useEffect(() => {
    let activeIdx = -1;
    const synced = currentTime + currentLyricOffset;
    for (let i = 0; i < lyrics.length; i++) {
      if (lyrics[i].time <= synced + 0.25) activeIdx = i;
      else break;
    }
    const activeLine = activeIdx >= 0 ? lyrics[activeIdx]?.text || "" : "";
    const nextLine =
      activeIdx >= 0 && activeIdx + 1 < lyrics.length ? lyrics[activeIdx + 1]?.text || "" : "";

    if ((btLyricMode !== "off" || statusBarLyric) && isPlaying) {
      const bridge = getAndroidBridge();
      if (bridge && activeLine && activeLine !== lastBtLyricRef.current) {
        lastBtLyricRef.current = activeLine;
        bridge.updateBluetoothLyric(activeLine);
      }
    }

    if (floatingLyricsOpen) {
      api
        .emitFloatingLyricState({
          title: currentTrack?.title || "LiteTune",
          artist: currentTrack?.artist || "",
          line: activeLine || (currentTrack ? currentTrack.title : "等待播放歌曲..."),
          nextLine,
          isPlaying,
        })
        .catch(() => {});
    }
  }, [
    btLyricMode,
    statusBarLyric,
    floatingLyricsOpen,
    currentTrack,
    lyrics,
    currentTime,
    currentLyricOffset,
    isPlaying,
  ]);

  const handleCyclePlayMode = useCallback(() => {
    setPlayMode((prev) => {
      const next =
        prev === "sequence"
          ? "shuffle"
          : prev === "shuffle"
          ? "repeat-one"
          : "sequence";
      api.setSetting("player_mode", next).catch(() => {});
      return next;
    });
  }, []);

  // Load lyrics (local .lrc + optional smart online match)
  useEffect(() => {
    if (!currentTrack) {
      setLyrics([]);
      setLyricsLoading(false);
      return;
    }
    let cancelled = false;
    setLyricsLoading(true);
    resolveTrackLyrics(currentTrack, loadedPlugins, serverInfo, {
      allowOnlineMatch: autoOnlineLyrics,
    })
      .then((lrc) => {
        if (!cancelled) setLyrics(lrc);
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, loadedPlugins, serverInfo, autoOnlineLyrics]);

  const handleToggleAutoOnlineLyrics = useCallback(
    async (enabled: boolean) => {
      setAutoOnlineLyrics(enabled);
      await api.setSetting("auto_online_lyrics", enabled ? "1" : "0").catch(() => {});
      notify(enabled ? "已开启智能在线歌词匹配" : "已关闭在线歌词匹配（仅读本地 .lrc）");
    },
    [notify]
  );

  const handleManualMatchLyrics = useCallback(
    async (keyword: string) => {
      if (!currentTrack) return;
      setLyricsLoading(true);
      try {
        const matched = await resolveTrackLyrics(
          currentTrack,
          loadedPluginsRef.current,
          serverInfo,
          { allowOnlineMatch: true, customKeyword: keyword }
        );
        setLyrics(matched);
        if (matched.length > 0) {
          notify(`已匹配到 ${matched.length} 行滚动歌词`);
        } else {
          notify("未找到对应歌词，可尝试仅输入简洁歌名或歌手");
        }
      } finally {
        setLyricsLoading(false);
      }
    },
    [currentTrack, serverInfo, notify]
  );

  // Update OS MediaSession metadata & hardware keys
  useEffect(() => {
    if (!currentTrack) return;
    if ("mediaSession" in navigator) {
      const cover = getTrackCoverUrl(currentTrack, serverInfo);
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album || "LiteTune",
        artwork: cover ? [{ src: cover, sizes: "512x512" }] : [],
      });
      navigator.mediaSession.setActionHandler("play", () => handleTogglePlay());
      navigator.mediaSession.setActionHandler("pause", () => handleTogglePlay());
      navigator.mediaSession.setActionHandler("previoustrack", () => handlePrev());
      navigator.mediaSession.setActionHandler("nexttrack", () => handleNext());
    }
  }, [currentTrack, serverInfo, handleTogglePlay, handlePrev, handleNext]);

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.code === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if ((e.metaKey || e.ctrlKey) && e.code === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleTogglePlay, handleNext, handlePrev]);

  // Android system Back gesture hierarchy: Modals -> Queue -> (Driving/FullPlayer/Detail) -> Root Tab -> Double-back to background
  const lastRootBackRef = useRef<number>(0);
  const queueSwipeRef = useRef<SwipeTracker | null>(null);

  useBackHandler(
    showAudioEffectModal ||
      showThemeModal ||
      showSleepTimerModal ||
      showAboutModal ||
      showImportWizard,
    () => {
      if (showAudioEffectModal) setShowAudioEffectModal(false);
      else if (showThemeModal) setShowThemeModal(false);
      else if (showSleepTimerModal) setShowSleepTimerModal(false);
      else if (showAboutModal) setShowAboutModal(false);
      else if (showImportWizard) setShowImportWizard(false);
      return true;
    },
    90
  );

  useBackHandler(
    showQueue,
    () => {
      setShowQueue(false);
      return true;
    },
    80
  );

  useBackHandler(
    true,
    () => {
      if (activeTab !== "discover") {
        setActiveTab("discover");
        return true;
      }
      const now = Date.now();
      if (now - lastRootBackRef.current < 2000) {
        lastRootBackRef.current = 0;
        const bridge = getAndroidBridge();
        if (bridge?.moveToBackground) {
          bridge.moveToBackground();
          return true;
        }
        return false;
      }
      lastRootBackRef.current = now;
      notify("再返回一次切入后台继续播放");
      return true;
    },
    10
  );

  // ---- Offline Download Handlers ----

  const downloadOneInternal = useCallback(async (track: Track): Promise<Track> => {
    if (track.localPath) return track;
    const resolved = await resolveRawMediaSource(track, loadedPluginsRef.current);
    const lrc = await fetchRawLyricText(track, loadedPluginsRef.current);
    const saved = await api.downloadTrackAudio(track, resolved.url, resolved.headers, lrc);
    // Patch localPath in memory lists immediately
    setTracks((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
    setPlaylistTracks((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
    setQueue((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
    return saved;
  }, []);

  const isDownloadBlockedByWifiSetting = useCallback((): boolean => {
    if (!wifiOnlyDownload) return false;
    const bridge = getAndroidBridge();
    if (bridge?.isWifiConnected) {
      return !bridge.isWifiConnected();
    }
    const navConn = (
      navigator as Navigator & { connection?: { type?: string } }
    ).connection;
    if (navConn?.type === "cellular") return true;
    return false;
  }, [wifiOnlyDownload]);

  const handleToggleWifiOnlyDownload = useCallback(
    (enabled: boolean) => {
      setWifiOnlyDownload(enabled);
      api.setSetting("wifi_only_download", enabled ? "1" : "0").catch(() => {});
      notify(enabled ? "已开启：仅 Wi-Fi 环境下允许在线下载" : "已关闭仅 Wi-Fi 下载限制");
    },
    [notify]
  );

  // Keep Android status bar & navigation bar matched to dark FullPlayer / DrivingMode (eliminates white bars on Light theme!)
  useEffect(() => {
    const android = getAndroidBridge();
    if (!android?.setSystemTheme) return;
    if (showDrivingMode) {
      android.setSystemTheme("#000000", false);
    } else if (showFullPlayer) {
      android.setSystemTheme("#070a10", false);
    } else {
      const spec = getThemeSpec(themeId);
      android.setSystemTheme(spec.bgHex, Boolean(spec.isLight));
    }
  }, [showFullPlayer, showDrivingMode, themeId]);

  useEffect(() => {
    if (showAboutModal) {
      api.getDownloadStorageStats().then(setDownloadStorageStats).catch(() => {});
    }
  }, [showAboutModal]);

  const handleClearImageCache = useCallback(async () => {
    try {
      const freed = await api.clearImageCache();
      await refreshDownloads();
      const label =
        freed >= 1024 * 1024
          ? `${(freed / (1024 * 1024)).toFixed(1)} MB`
          : freed >= 1024
          ? `${Math.round(freed / 1024)} KB`
          : `${freed} B`;
      notify(freed > 0 ? `已清理本地图片缓存，释放 ${label}` : "本地图片缓存已为空");
    } catch (e) {
      notify(`清理图片缓存失败: ${e}`);
    }
  }, [refreshDownloads, notify]);

  const handleClearAllDownloads = useCallback(async () => {
    try {
      const removed = await api.clearAllDownloads();
      await Promise.all([refreshDownloads(), refreshTracks(), refreshPlaylists()]);
      notify(`已清空 ${removed} 首离线缓存文件`);
    } catch (e) {
      notify(`清空缓存失败: ${e}`);
    }
  }, [refreshDownloads, refreshTracks, refreshPlaylists, notify]);

  const handleSaveSearchHistory = useCallback((term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setSearchHistory((prev) => {
      const next = [clean, ...prev.filter((x) => x !== clean)].slice(0, 12);
      api.setSetting("search_history", JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const handleRemoveSearchHistory = useCallback((term: string) => {
    setSearchHistory((prev) => {
      const next = prev.filter((x) => x !== term);
      api.setSetting("search_history", JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const handleClearSearchHistory = useCallback(() => {
    setSearchHistory([]);
    api.setSetting("search_history", "[]").catch(() => {});
  }, []);

  const handleClearRecentHistory = useCallback(async () => {
    try {
      await api.clearRecentHistory();
      await refreshRecentHistory();
      notify("已清空最近播放记录");
    } catch (e) {
      notify(`清空失败: ${e}`);
    }
  }, [refreshRecentHistory, notify]);

  const handleRenamePlaylist = useCallback(
    async (playlistId: string, name: string) => {
      try {
        await api.renamePlaylist(playlistId, name);
        await refreshPlaylists();
        notify(`歌单已重命名为「${name}」`);
      } catch (e) {
        notify(`重命名失败: ${e}`);
      }
    },
    [refreshPlaylists, notify]
  );

  const handleDownloadTrack = useCallback(
    async (track: Track) => {
      if (track.localPath) {
        notify(`「${track.title}」已在本地离线可用`);
        return;
      }
      if (isDownloadBlockedByWifiSetting()) {
        notify("已开启「仅 Wi-Fi 下载」，当前为移动网络，已暂停下载");
        return;
      }
      notify(`开始离线下载：${track.title}`);
      try {
        await downloadOneInternal(track);
        await refreshDownloads();
        notify(`离线下载完成：${track.title}`);
      } catch (e) {
        notify(`下载失败 (${track.title}): ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [isDownloadBlockedByWifiSetting, downloadOneInternal, refreshDownloads, notify]
  );

  const handleDownloadBatch = useCallback(
    async (label: string, list: Track[]) => {
      if (isDownloadBlockedByWifiSetting()) {
        notify("已开启「仅 Wi-Fi 下载」，当前为移动网络，已暂停批量下载");
        return;
      }
      const pending = list.filter((t) => !t.localPath);
      if (pending.length === 0) {
        notify("该列表所有曲目均已在本地离线可用");
        return;
      }
      let completed = 0;
      let okCount = 0;
      let failCount = 0;
      let nextIdx = 0;
      const concurrency = 3;

      setBgTask({
        title: `离线下载：${label}`,
        subtitle: `后台并发下载中（共 ${pending.length} 首）`,
        processed: 0,
        total: pending.length,
        indeterminate: false,
        currentItem: pending[0]?.title || "",
        minimized: false,
      });

      const worker = async () => {
        while (nextIdx < pending.length) {
          const item = pending[nextIdx++];
          try {
            await downloadOneInternal(item);
            okCount++;
          } catch {
            failCount++;
          }
          completed++;
          setBgTask((prev) => ({
            title: `离线下载：${label}`,
            subtitle: `成功 ${okCount} 首${failCount ? ` · 失败 ${failCount} 首` : ""}`,
            processed: completed,
            total: pending.length,
            indeterminate: false,
            currentItem: `已完成：${item.title}`,
            minimized: prev?.minimized ?? false,
          }));
        }
      };

      try {
        await Promise.all(
          Array.from({ length: Math.min(concurrency, pending.length) }, () => worker())
        );
        await Promise.all([refreshDownloads(), refreshPlaylists(), refreshTracks()]);
        notify(
          `离线下载完成：成功 ${okCount} 首${failCount ? `，失败 ${failCount} 首` : ""}`
        );
      } finally {
        setBgTask(null);
      }
    },
    [isDownloadBlockedByWifiSetting, downloadOneInternal, refreshDownloads, refreshPlaylists, refreshTracks, notify]
  );

  const handleChangeDownloadDir = useCallback(async () => {
    const folder = await pickDownloadFolder();
    if (!folder) return;
    try {
      const updated = await api.setDownloadDir(folder);
      setDownloadDir(updated);
      notify(`下载目录已设为：${updated}`);
    } catch (e) {
      notify(`设置目录失败: ${e}`);
    }
  }, [notify]);

  const handleRemoveDownloaded = useCallback(
    async (trackId: string) => {
      try {
        await api.removeDownloadedFile(trackId, true);
        await Promise.all([refreshDownloads(), refreshTracks(), refreshPlaylists()]);
        notify("已清除离线缓存文件");
      } catch (e) {
        notify(`删除缓存失败: ${e}`);
      }
    },
    [refreshDownloads, refreshTracks, refreshPlaylists, notify]
  );

  // ---- Local Scan & Import Handlers ----

  const handleScanFolder = useCallback(async () => {
    const folder = await pickMusicFolder();
    if (!folder) return;
    setIsScanning(true);
    setBgTask({
      title: "正在扫描音乐文件夹",
      subtitle: "后台线程正在统计音频文件...",
      processed: 0,
      total: 0,
      indeterminate: true,
      currentItem: folder,
      minimized: false,
    });
    try {
      const res = await api.scanLocalFolder(folder);
      notify(`扫描完成：新增/更新 ${res.addedOrUpdated} 首歌曲`);
      await refreshTracks();
    } catch (e) {
      notify(`扫描失败: ${e}`);
    } finally {
      setIsScanning(false);
      setBgTask(null);
    }
  }, [notify, refreshTracks]);

  const handleImportFiles = useCallback(async () => {
    const files = await pickMusicFiles();
    if (files.length === 0) return;
    setIsScanning(true);
    setBgTask({
      title: "正在导入音频文件",
      subtitle: `共选择 ${files.length} 个文件`,
      processed: 0,
      total: files.length,
      indeterminate: false,
      currentItem: "",
      minimized: false,
    });
    try {
      const res = await api.importLocalFiles(files);
      notify(`导入完成：${res.addedOrUpdated} 首歌曲`);
      await refreshTracks();
    } catch (e) {
      notify(`导入失败: ${e}`);
    } finally {
      setIsScanning(false);
      setBgTask(null);
    }
  }, [notify, refreshTracks]);

  const syncFavoriteState = useCallback(
    (trackId: string, isFav: boolean) => {
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        if (isFav) next.add(trackId);
        else next.delete(trackId);
        return next;
      });
      setTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, isFavorite: isFav } : t))
      );
      setPlaylistTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, isFavorite: isFav } : t))
      );
      setDownloadedTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, isFavorite: isFav } : t))
      );
      setQueue((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, isFavorite: isFav } : t))
      );
      if (activeTab === "favorites" && !isFav) {
        setTracks((prev) => prev.filter((t) => t.id !== trackId));
      }
    },
    [activeTab]
  );

  const handleToggleFavorite = useCallback(
    async (trackId: string) => {
      const inQueue = queueRef.current.find((t) => t.id === trackId);
      try {
        const isFav = inQueue
          ? await api.toggleFavoriteTrack(inQueue)
          : await api.toggleFavorite(trackId);
        syncFavoriteState(trackId, isFav);
        notify(isFav ? "已添加到我喜欢的音乐" : "已取消收藏");
      } catch (e) {
        notify(`操作失败: ${e}`);
      }
    },
    [syncFavoriteState, notify]
  );

  const handleToggleFavoriteTrack = useCallback(
    async (track: Track) => {
      try {
        const isFav = await api.toggleFavoriteTrack(track);
        syncFavoriteState(track.id, isFav);
        notify(isFav ? `已收藏「${track.title}」` : "已取消收藏");
      } catch (e) {
        notify(`操作失败: ${e}`);
      }
    },
    [syncFavoriteState, notify]
  );

  const handleDeleteTrack = useCallback(
    async (trackId: string) => {
      await api.deleteTrack(trackId);
      setTracks((prev) => prev.filter((t) => t.id !== trackId));
      notify("已从曲库移除（不会删除本地源文件）");
    },
    [notify]
  );

  const handleCreatePlaylist = useCallback(
    async (name: string) => {
      await api.createPlaylist(name);
      await refreshPlaylists();
      notify(`已创建歌单「${name}」`);
    },
    [refreshPlaylists, notify]
  );

  const handleDeletePlaylist = useCallback(
    async (playlistId: string) => {
      await api.deletePlaylist(playlistId);
      await refreshPlaylists();
      notify("歌单已删除");
    },
    [refreshPlaylists, notify]
  );

  const handleAddTrackToPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      await api.addTrackToPlaylist(playlistId, trackId);
      await refreshPlaylists();
      notify("已添加到歌单");
    },
    [refreshPlaylists, notify]
  );

  const handleAddOnlineTrackToPlaylist = useCallback(
    async (playlistId: string, track: Track) => {
      await api.upsertTrack(track);
      await api.addTrackToPlaylist(playlistId, track.id);
      await refreshPlaylists();
      notify(`已将「${track.title}」加入本地歌单`);
    },
    [refreshPlaylists, notify]
  );

  const handleSaveTracksAsPlaylist = useCallback(
    async (name: string, description: string, list: Track[]) => {
      try {
        const pl = await api.saveTracksAsPlaylist(name, description, list);
        await refreshPlaylists();
        notify(`已将 ${pl.trackCount} 首歌曲保存为本地歌单「${pl.name}」`);
      } catch (e) {
        notify(`保存歌单失败: ${e}`);
      }
    },
    [refreshPlaylists, notify]
  );

  const handleConfirmExternalImport = useCallback(
    async (name: string, list: Track[], autoDownload: boolean) => {
      try {
        const pl = await api.saveTracksAsPlaylist(name, "外部歌单跨源匹配导入", list);
        await refreshPlaylists();
        notify(`已导入歌单「${pl.name}」（共 ${pl.trackCount} 首）`);
        if (autoDownload) {
          handleDownloadBatch(pl.name, list);
        }
      } catch (e) {
        notify(`保存导入歌单失败: ${e}`);
      }
    },
    [refreshPlaylists, handleDownloadBatch, notify]
  );

  const handleRemoveTrackFromPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      await api.removeTrackFromPlaylist(playlistId, trackId);
      await refreshPlaylists();
      notify("已从歌单移除");
    },
    [refreshPlaylists, notify]
  );

  const handleExportPlaylist = useCallback(
    async (playlist: Playlist, format: "json" | "m3u") => {
      const targetPath = await pickPlaylistExportPath(playlist.name, format);
      if (!targetPath) return;
      try {
        await api.exportPlaylistFile(playlist.id, targetPath, format);
        notify(`歌单已导出为 ${format.toUpperCase()}`);
      } catch (e) {
        notify(`导出失败: ${e}`);
      }
    },
    [notify]
  );

  const handleImportPlaylist = useCallback(async () => {
    const filePath = await pickPlaylistImportFile();
    if (!filePath) return;
    setBgTask({
      title: "正在导入歌单文件",
      subtitle: "后台解析歌单并匹配本地音频...",
      processed: 0,
      total: 0,
      indeterminate: true,
      currentItem: filePath,
      minimized: false,
    });
    try {
      const res = await api.importPlaylistFile(filePath);
      await refreshPlaylists();
      await refreshTracks();
      notify(
        `已导入歌单「${res.playlist.name}」（共 ${res.importedTotal} 首，匹配本地 ${res.matchedLocal} 首）`
      );
    } catch (e) {
      notify(`导入失败: ${e}`);
    } finally {
      setBgTask(null);
    }
  }, [refreshPlaylists, refreshTracks, notify]);

  // ---- Plugin & Subscription Handlers ----

  const handleSaveGhMirror = useCallback(
    async (prefix: string) => {
      setGhMirror(prefix);
      await api.setSetting("github_mirror", prefix);
      notify(prefix ? `已保存 GitHub 加速前缀：${prefix}` : "已切换为 GitHub 直连");
    },
    [notify]
  );

  const handleAddSubscription = useCallback(
    async (name: string, url: string) => {
      setBgTask({
        title: `正在同步订阅：${name}`,
        subtitle: "拉取 GitHub plugins.json 清单...",
        processed: 0,
        total: 0,
        indeterminate: true,
        currentItem: url,
        minimized: false,
      });
      try {
        const sub = await api.addPluginSubscription(name, url);
        const res = await syncPluginSubscription(
          sub,
          pluginRecordsRef.current,
          ghMirrorRef.current,
          ({ processed, total, currentName }) => {
            setBgTask((prev) => ({
              title: `正在同步订阅：${name}`,
              subtitle: "下载并校验 MusicFree 音源插件...",
              processed,
              total,
              indeterminate: false,
              currentItem: currentName,
              minimized: prev?.minimized ?? false,
            }));
          }
        );
        await refreshPluginsAndSubs();
        notify(
          `订阅同步完成：新增 ${res.installed}、更新 ${res.updated}${
            res.failed ? `、失败 ${res.failed}` : ""
          }`
        );
      } catch (e) {
        notify(`订阅失败: ${e instanceof Error ? e.message : String(e)}`);
        await refreshPluginsAndSubs();
      } finally {
        setBgTask(null);
      }
    },
    [refreshPluginsAndSubs, notify]
  );

  const handleSyncSubscription = useCallback(
    async (sub: PluginSubscription) => {
      setBgTask({
        title: `正在更新订阅：${sub.name}`,
        subtitle: "检查插件版本号与最新规则...",
        processed: 0,
        total: 0,
        indeterminate: true,
        currentItem: sub.url,
        minimized: false,
      });
      try {
        const res = await syncPluginSubscription(
          sub,
          pluginRecordsRef.current,
          ghMirrorRef.current,
          ({ processed, total, currentName }) => {
            setBgTask((prev) => ({
              title: `正在更新订阅：${sub.name}`,
              subtitle: "比对版本并热更新音源...",
              processed,
              total,
              indeterminate: false,
              currentItem: currentName,
              minimized: prev?.minimized ?? false,
            }));
          }
        );
        await refreshPluginsAndSubs();
        notify(
          `「${sub.name}」已更新：新增 ${res.installed}、更新 ${res.updated}${
            res.failed ? `、失败 ${res.failed}` : ""
          }`
        );
      } catch (e) {
        notify(`更新失败: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBgTask(null);
      }
    },
    [refreshPluginsAndSubs, notify]
  );

  const handleSyncAllSubscriptions = useCallback(async () => {
    const subs = subscriptionsRef.current;
    let totalNew = 0;
    let totalUpd = 0;
    let totalFail = 0;
    setBgTask({
      title: "正在更新全部 GitHub 订阅",
      subtitle: `共 ${subs.length} 个订阅源`,
      processed: 0,
      total: subs.length,
      indeterminate: false,
      currentItem: "",
      minimized: false,
    });
    try {
      for (let i = 0; i < subs.length; i++) {
        const sub = subs[i];
        setBgTask((prev) => ({
          title: "正在更新全部 GitHub 订阅",
          subtitle: `正在同步：${sub.name}`,
          processed: i + 1,
          total: subs.length,
          indeterminate: false,
          currentItem: sub.url,
          minimized: prev?.minimized ?? false,
        }));
        try {
          const res = await syncPluginSubscription(
            sub,
            pluginRecordsRef.current,
            ghMirrorRef.current
          );
          totalNew += res.installed;
          totalUpd += res.updated;
          totalFail += res.failed;
        } catch {
          totalFail++;
        }
      }
      await refreshPluginsAndSubs();
      notify(
        `全部订阅检查完毕：新增 ${totalNew}、更新 ${totalUpd}${
          totalFail ? `、失败 ${totalFail}` : ""
        }`
      );
    } finally {
      setBgTask(null);
    }
  }, [refreshPluginsAndSubs, notify]);

  const handleDeleteSubscription = useCallback(
    async (subId: string) => {
      await api.deletePluginSubscription(subId);
      await refreshPluginsAndSubs();
      notify("已移除订阅链接");
    },
    [refreshPluginsAndSubs, notify]
  );

  const handleImportLocalPlugin = useCallback(async () => {
    const filePath = await pickPluginFile();
    if (!filePath) return;
    try {
      const code = await api.readTextFile(filePath);
      const saved = await installSinglePluginFromCode(code);
      await refreshPluginsAndSubs();
      notify(`已导入音源插件「${saved.name}」v${saved.version}`);
    } catch (e) {
      notify(`导入插件失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [refreshPluginsAndSubs, notify]);

  const handleInstallPluginUrl = useCallback(
    async (url: string) => {
      try {
        const saved = await installSinglePluginFromUrl(url, ghMirrorRef.current);
        await refreshPluginsAndSubs();
        notify(`已安装音源插件「${saved.name}」v${saved.version}`);
      } catch (e) {
        notify(`安装失败: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [refreshPluginsAndSubs, notify]
  );

  const handleRestoreBuiltins = useCallback(async () => {
    for (const bp of getBuiltinPlugins()) {
      await api.upsertPlugin(bp);
    }
    const existing = await api.getPlugins();
    for (const rec of existing) {
      if (isBlockedDefaultPlugin(rec.name, rec.sourceUrl, rec.id)) {
        await api.deletePlugin(rec.id).catch(() => {});
      }
    }
    for (const spec of DEFAULT_DOMESTIC_SUBSCRIPTIONS) {
      await api.addPluginSubscription(spec.name, spec.url).catch(() => {});
    }
    await refreshPluginsAndSubs();
    notify("已恢复内置全曲源与默认国内订阅源");
  }, [refreshPluginsAndSubs, notify]);

  const handleTogglePlugin = useCallback(
    async (pluginId: string, enabled: boolean) => {
      await api.setPluginEnabled(pluginId, enabled);
      await refreshPluginsAndSubs();
    },
    [refreshPluginsAndSubs]
  );

  const handleMovePriority = useCallback(
    async (pluginId: string, direction: "up" | "down") => {
      const recs = pluginRecordsRef.current;
      const idx = recs.findIndex((p) => p.id === pluginId);
      if (idx < 0) return;
      const swapIdx = direction === "up" ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= recs.length) return;

      const reordered = [...recs];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(swapIdx, 0, moved);

      for (let i = 0; i < reordered.length; i++) {
        await api.setPluginPriority(reordered[i].id, (i + 1) * 10);
      }
      await refreshPluginsAndSubs();
    },
    [refreshPluginsAndSubs]
  );

  const handleTestPlugin = useCallback(
    async (plugin: LoadedPlugin) => {
      try {
        if (plugin.capabilities.search) {
          const res = await plugin.instance.search!("周杰伦", 1, "music");
          const count = res?.data?.length || 0;
          if (count > 0) {
            setPluginHealth((prev) => ({
              ...prev,
              [plugin.record.id]: { ok: true, message: `可用 (${count}首)` },
            }));
            notify(`「${plugin.record.name}」连通正常，测试搜索返回 ${count} 条结果`);
          } else {
            setPluginHealth((prev) => ({
              ...prev,
              [plugin.record.id]: { ok: false, message: "无结果/可能失效" },
            }));
            notify(`「${plugin.record.name}」未返回搜索结果，可能已失效或需配置`);
          }
        } else if (plugin.capabilities.topLists) {
          const groups = await plugin.instance.getTopLists!();
          const count = groups?.length || 0;
          setPluginHealth((prev) => ({
            ...prev,
            [plugin.record.id]: {
              ok: count > 0,
              message: count > 0 ? `可用 (${count}榜)` : "无榜单",
            },
          }));
          notify(`「${plugin.record.name}」获取到 ${count} 个榜单分组`);
        } else {
          setPluginHealth((prev) => ({
            ...prev,
            [plugin.record.id]: { ok: true, message: "已加载" },
          }));
          notify(`「${plugin.record.name}」已成功加载`);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setPluginHealth((prev) => ({
          ...prev,
          [plugin.record.id]: { ok: false, message: msg.slice(0, 28) },
        }));
        notify(`「${plugin.record.name}」测试失败: ${msg}`);
      }
    },
    [notify]
  );

  const handleBatchTestPlugins = useCallback(async () => {
    const list = loadedPluginsRef.current;
    if (list.length === 0) return;
    let done = 0;
    let okCount = 0;
    let failCount = 0;
    let nextIdx = 0;
    const concurrency = 5;

    setBgTask({
      title: "正在批量检测音源可用性",
      subtitle: `共 ${list.length} 个已安装音源`,
      processed: 0,
      total: list.length,
      indeterminate: false,
      currentItem: "",
      minimized: false,
    });

    const worker = async () => {
      while (nextIdx < list.length) {
        const p = list[nextIdx++];
        let status: PluginHealthStatus = { ok: false, message: "无搜索能力" };
        try {
          if (p.capabilities.search) {
            const res = await Promise.race([
              p.instance.search!("周杰伦", 1, "music"),
              new Promise<never>((_, rej) =>
                window.setTimeout(() => rej(new Error("请求超时")), 9000)
              ),
            ]);
            const count = res?.data?.length || 0;
            status =
              count > 0
                ? { ok: true, message: `可用 (${count}首)` }
                : { ok: false, message: "返回空结果" };
          } else if (p.capabilities.topLists) {
            const groups = await p.instance.getTopLists!();
            status =
              (groups?.length || 0) > 0
                ? { ok: true, message: `可用 (${groups.length}榜)` }
                : { ok: false, message: "榜单为空" };
          } else {
            status = { ok: true, message: "功能插件" };
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          status = { ok: false, message: msg.slice(0, 26) };
        }

        if (status.ok) okCount++;
        else failCount++;
        done++;

        setPluginHealth((prev) => ({ ...prev, [p.record.id]: status }));
        setBgTask((prev) => ({
          title: "正在批量检测音源可用性",
          subtitle: `可用 ${okCount} 个 · 失效 ${failCount} 个`,
          processed: done,
          total: list.length,
          indeterminate: false,
          currentItem: `已检测：${p.record.name}`,
          minimized: prev?.minimized ?? false,
        }));
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(concurrency, list.length) }, () => worker())
      );
      notify(`检测完成：可用 ${okCount} 个，失效 ${failCount} 个（可一键禁用失效源）`);
    } finally {
      setBgTask(null);
    }
  }, [notify]);

  const handleDisableFailedPlugins = useCallback(async () => {
    let disabledCount = 0;
    for (const [id, st] of Object.entries(pluginHealth)) {
      if (!st.ok) {
        await api.setPluginEnabled(id, false);
        disabledCount++;
      }
    }
    await refreshPluginsAndSubs();
    notify(`已禁用 ${disabledCount} 个失效音源`);
  }, [pluginHealth, refreshPluginsAndSubs, notify]);

  const handleDeleteFailedPlugins = useCallback(async () => {
    let deletedCount = 0;
    for (const [id, st] of Object.entries(pluginHealth)) {
      if (!st.ok && !id.startsWith("builtin_")) {
        await api.deletePlugin(id);
        deletedCount++;
      }
    }
    setPluginHealth((prev) => {
      const next: Record<string, PluginHealthStatus> = {};
      for (const [id, st] of Object.entries(prev)) {
        if (st.ok || id.startsWith("builtin_")) next[id] = st;
      }
      return next;
    });
    await refreshPluginsAndSubs();
    notify(`已清理删除 ${deletedCount} 个失效音源`);
  }, [pluginHealth, refreshPluginsAndSubs, notify]);

  const handleDeletePlugin = useCallback(
    async (pluginId: string) => {
      await api.deletePlugin(pluginId);
      await refreshPluginsAndSubs();
      notify("已删除音源插件");
    },
    [refreshPluginsAndSubs, notify]
  );

  const handleOpenPluginsTab = useCallback(() => setActiveTab("plugins"), []);
  const handleOpenImportWizard = useCallback(() => setShowImportWizard(true), []);

  // Driving Mode Quick Actions
  const handleQuickPlayFavorites = useCallback(async () => {
    const favs = await api.getTracks(true);
    if (favs.length === 0) {
      notify("还没有收藏歌曲");
      return;
    }
    playAtIndex(favs, 0);
  }, [playAtIndex, notify]);

  const handleQuickPlayAllShuffle = useCallback(async () => {
    const all = await api.getTracks(false);
    if (all.length === 0) {
      notify("本地曲库为空");
      return;
    }
    playAtIndex(all, Math.floor(Math.random() * all.length), "shuffle");
  }, [playAtIndex, notify]);

  const handleQuickPlayPlaylist = useCallback(
    async (playlistId: string) => {
      const list = await api.getPlaylistTracks(playlistId);
      if (list.length === 0) {
        notify("该歌单为空");
        return;
      }
      playAtIndex(list, 0);
    },
    [playAtIndex, notify]
  );

  const enabledPluginCount = pluginRecords.filter((p) => p.enabled).length;
  const activeDownloadCount = Object.values(activeDownloads).filter(
    (d) => d.status === "downloading"
  ).length;
  const isMineTab =
    activeTab === "favorites" ||
    activeTab === "recent" ||
    activeTab === "library" ||
    activeTab === "playlists" ||
    activeTab === "downloads" ||
    activeTab === "plugins";
  const selectMineSubTab = useCallback((sub: MineSubTab) => {
    setLastMineTab(sub);
    setActiveTab(sub);
    if (sub !== "playlists") {
      setSelectedPlaylist(null);
    }
  }, []);

  const customBgUrl = useMemo(
    () => getCustomBgUrl(serverInfo, customBg.version),
    [serverInfo, customBg.version]
  );

  return (
    <div
      className={`app-shell ${customBgUrl ? "has-custom-bg" : ""}`}
      style={
        customBgUrl
          ? ({
              "--bg-surface-alpha": String(customBg.surfaceAlpha),
              "--bg-panel-alpha": String(Math.min(0.94, customBg.surfaceAlpha + 0.08)),
            } as React.CSSProperties)
          : undefined
      }
    >
      {customBgUrl && (
        <div
          className="app-bg-layer"
          style={{
            backgroundImage: `url(${customBgUrl})`,
            opacity: customBg.opacity,
            filter: customBg.blur > 0 ? `blur(${customBg.blur}px)` : "none",
          }}
          aria-hidden="true"
        />
      )}
      <audio
        key={useWebAudioDsp ? "dsp" : "direct"}
        ref={audioRef}
        crossOrigin={useWebAudioDsp ? "anonymous" : undefined}
        onTimeUpdate={() => {
          const t = audioRef.current?.currentTime || 0;
          if (t > 0 && dspStallTimerRef.current) {
            window.clearTimeout(dspStallTimerRef.current);
            dspStallTimerRef.current = null;
          }
          if (Math.abs(t - lastTimeUpdateRef.current) >= 0.25 || t === 0) {
            lastTimeUpdateRef.current = t;
            setCurrentTime(t);
          }
        }}
        onLoadedMetadata={() => {
          if (dspStallTimerRef.current) {
            window.clearTimeout(dspStallTimerRef.current);
            dspStallTimerRef.current = null;
          }
          setDuration(audioRef.current?.duration || 0);
        }}
        onEnded={handleTrackEnded}
        onPlay={() => {
          if (useWebAudioDsp) {
            resumeWebAudioIfActive(audioRef.current);
          }
          setIsPlaying(true);
        }}
        onPlaying={() => {
          consecutiveErrorsRef.current = 0;
          setIsPlaying(true);
        }}
        onPause={() => setIsPlaying(false)}
        onError={() => {
          const code = audioRef.current?.error?.code;
          if (currentTrack) {
            setIsPlaying(false);
            triggerRuntimeAutoSkip(`code ${code || "?"}`);
          }
        }}
      />

      {/* Desktop Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark brand-mark-img">
            <img src="/app-icon.png" alt="LiteTune音乐" className="brand-logo-img" />
          </div>
          <span className="brand-name">LiteTune音乐</span>
          <span className="brand-tag">无广告</span>
        </div>

        <div className="nav-section-label">在线发现</div>
        <button
          className={`nav-item ${activeTab === "discover" ? "active" : ""}`}
          onClick={() => setActiveTab("discover")}
        >
          <Compass size={17} />
          <span>发现与榜单</span>
        </button>
        <button
          className={`nav-item ${activeTab === "audiobooks" ? "active" : ""}`}
          onClick={() => setActiveTab("audiobooks")}
        >
          <BookOpen size={17} />
          <span>有声听书</span>
          {audiobookShelf.length > 0 && (
            <span className="nav-badge">{audiobookShelf.length}</span>
          )}
        </button>
        <button
          className={`nav-item ${activeTab === "plugins" ? "active" : ""}`}
          onClick={() => selectMineSubTab("plugins")}
        >
          <Plug size={17} />
          <span>音源插件</span>
          <span className="nav-badge">{enabledPluginCount}</span>
        </button>

        <div className="nav-section-label">我的音乐</div>
        <button
          className={`nav-item ${activeTab === "favorites" ? "active" : ""}`}
          onClick={() => selectMineSubTab("favorites")}
        >
          <Heart size={17} />
          <span>我喜欢的</span>
          <span className="nav-badge">{favoriteIds.size}</span>
        </button>
        <button
          className={`nav-item ${activeTab === "recent" ? "active" : ""}`}
          onClick={() => selectMineSubTab("recent")}
        >
          <Clock size={17} />
          <span>最近播放</span>
          <span className="nav-badge">{recentTracks.length}</span>
        </button>
        <button
          className={`nav-item ${activeTab === "library" ? "active" : ""}`}
          onClick={() => selectMineSubTab("library")}
        >
          <Music2 size={17} />
          <span>本地曲库</span>
        </button>
        <button
          className={`nav-item ${activeTab === "playlists" ? "active" : ""}`}
          onClick={() => selectMineSubTab("playlists")}
        >
          <ListMusic size={17} />
          <span>我的歌单</span>
          <span className="nav-badge">{playlists.length}</span>
        </button>
        <button
          className={`nav-item ${activeTab === "downloads" ? "active" : ""}`}
          onClick={() => selectMineSubTab("downloads")}
        >
          <Download size={17} />
          <span>离线下载</span>
          <span className="nav-badge">
            {activeDownloadCount > 0 ? `${activeDownloadCount}↓` : downloadedTracks.length}
          </span>
        </button>

        <div className="sidebar-footer">
          <button
            className="nav-item"
            style={{ width: "100%", marginBottom: 4 }}
            onClick={() => setShowThemeModal(true)}
          >
            <Palette size={17} />
            <span>个性皮肤</span>
            <span className="nav-badge">{getThemeSpec(themeId).name}</span>
          </button>
          <button
            className="nav-item"
            style={{ width: "100%", marginBottom: 6 }}
            onClick={() => setShowAboutModal(true)}
          >
            <Info size={17} />
            <span>关于 LiteTune</span>
            <span className="nav-badge">v{pkg.version}</span>
          </button>
          <button
            className="drive-entry-btn"
            onClick={() => setShowDrivingMode(true)}
          >
            <Car size={18} />
            <span>极简驾驶模式</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">
        {isMineTab && (
          <MineSubNav
            activeSubTab={activeTab as MineSubTab}
            favoritesCount={favoriteIds.size}
            recentCount={recentTracks.length}
            playlistsCount={playlists.length}
            downloadsCount={downloadedTracks.length}
            activeDownloadCount={activeDownloadCount}
            pluginsCount={enabledPluginCount}
            currentThemeName={getThemeSpec(themeId).name}
            batteryKeepAliveOk={batteryKeepAliveOk}
            onSelectSubTab={selectMineSubTab}
            onOpenThemeModal={() => setShowThemeModal(true)}
            onOpenAboutModal={() => setShowAboutModal(true)}
            onRequestBatteryKeepAlive={handleRequestBatteryKeepAlive}
          />
        )}
        {activeTab === "discover" ? (
          <DiscoverView
            plugins={loadedPlugins}
            playlists={playlists}
            favoriteIds={favoriteIds}
            downloadedIds={downloadedIds}
            activeDownloads={activeDownloads}
            currentTrackId={currentTrack?.id || null}
            searchHistory={searchHistory}
            onPlayTrackList={handlePlayTrackList}
            onPlayTrackMv={handlePlayTrackMv}
            onPlayNextTrack={handlePlayNextTrack}
            onSaveSearchHistory={handleSaveSearchHistory}
            onRemoveSearchHistory={handleRemoveSearchHistory}
            onClearSearchHistory={handleClearSearchHistory}
            onToggleFavoriteTrack={handleToggleFavoriteTrack}
            onDownloadTrack={handleDownloadTrack}
            onDownloadBatch={handleDownloadBatch}
            onAddOnlineTrackToPlaylist={handleAddOnlineTrackToPlaylist}
            onSaveTracksAsPlaylist={handleSaveTracksAsPlaylist}
            onCreatePlaylist={handleCreatePlaylist}
            onOpenPluginsTab={handleOpenPluginsTab}
            onNotify={notify}
          />
        ) : activeTab === "audiobooks" ? (
          <AudiobooksView
            shelf={audiobookShelf}
            rssFeeds={audiobookRssFeeds}
            currentTrackId={currentTrack?.id || null}
            downloadedIds={downloadedIds}
            activeDownloads={activeDownloads}
            onPlayBookChapters={handlePlayBookChapters}
            onToggleShelf={handleToggleBookShelf}
            onRemoveFromShelf={handleRemoveBookFromShelf}
            onImportTxtForBook={handleImportTxtForBook}
            onAddRssFeed={handleAddRssFeed}
            onDeleteRssFeed={handleDeleteRssFeed}
            onDownloadTrack={handleDownloadTrack}
            onDownloadBatch={handleDownloadBatch}
            onNotify={notify}
          />
        ) : activeTab === "plugins" ? (
          <PluginsView
            subscriptions={subscriptions}
            plugins={loadedPlugins}
            pluginHealth={pluginHealth}
            ghMirror={ghMirror}
            onSaveGhMirror={handleSaveGhMirror}
            onAddSubscription={handleAddSubscription}
            onSyncSubscription={handleSyncSubscription}
            onSyncAllSubscriptions={handleSyncAllSubscriptions}
            onDeleteSubscription={handleDeleteSubscription}
            onImportLocalPlugin={handleImportLocalPlugin}
            onInstallPluginUrl={handleInstallPluginUrl}
            onRestoreBuiltins={handleRestoreBuiltins}
            onBatchTestPlugins={handleBatchTestPlugins}
            onDisableFailedPlugins={handleDisableFailedPlugins}
            onDeleteFailedPlugins={handleDeleteFailedPlugins}
            onTogglePlugin={handleTogglePlugin}
            onMovePriority={handleMovePriority}
            onTestPlugin={handleTestPlugin}
            onDeletePlugin={handleDeletePlugin}
          />
        ) : activeTab === "downloads" ? (
          <DownloadsView
            downloadDir={downloadDir}
            storageStats={downloadStorageStats}
            wifiOnlyDownload={wifiOnlyDownload}
            activeDownloads={activeDownloads}
            downloadedTracks={downloadedTracks}
            currentTrackId={currentTrack?.id || null}
            serverInfo={serverInfo}
            onChangeDownloadDir={handleChangeDownloadDir}
            onToggleWifiOnlyDownload={handleToggleWifiOnlyDownload}
            onClearImageCache={handleClearImageCache}
            onClearAllDownloads={handleClearAllDownloads}
            onPlayTrackList={handlePlayTrackList}
            onToggleFavorite={handleToggleFavorite}
            onRemoveDownloaded={handleRemoveDownloaded}
          />
        ) : (
          <LibraryView
            tab={activeTab}
            tracks={tracks}
            recentTracks={recentTracks}
            mostPlayedTracks={mostPlayedTracks}
            playlists={playlists}
            selectedPlaylist={selectedPlaylist}
            playlistTracks={playlistTracks}
            currentTrackId={currentTrack?.id || null}
            serverInfo={serverInfo}
            searchQuery={searchQuery}
            isScanning={isScanning}
            downloadedIds={downloadedIds}
            activeDownloads={activeDownloads}
            onSearchChange={setSearchQuery}
            onScanFolder={handleScanFolder}
            onImportFiles={handleImportFiles}
            onPlayTrackList={handlePlayTrackList}
            onPlayTrackMv={handlePlayTrackMv}
            onPlayNextTrack={handlePlayNextTrack}
            onToggleFavorite={handleToggleFavorite}
            onDownloadTrack={handleDownloadTrack}
            onDownloadBatch={handleDownloadBatch}
            onDeleteTrack={handleDeleteTrack}
            onClearRecentHistory={handleClearRecentHistory}
            onSelectPlaylist={handleSelectPlaylist}
            onCreatePlaylist={handleCreatePlaylist}
            onRenamePlaylist={handleRenamePlaylist}
            onDeletePlaylist={handleDeletePlaylist}
            onAddTrackToPlaylist={handleAddTrackToPlaylist}
            onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
            onExportPlaylist={handleExportPlaylist}
            onImportPlaylist={handleImportPlaylist}
            onOpenImportWizard={handleOpenImportWizard}
          />
        )}
      </main>

      {/* Bottom Player Bar */}
      <PlayerBar
        track={currentTrack}
        serverInfo={serverInfo}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        playbackRate={playbackRate}
        playMode={playMode}
        queueLength={queue.length}
        soundEffect={soundEffect}
        sleepTimerLabel={sleepTimerLabel}
        floatingLyricsOpen={floatingLyricsOpen}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onVolumeChange={handleVolumeChange}
        onCyclePlaybackRate={handleCyclePlaybackRate}
        onCyclePlayMode={handleCyclePlayMode}
        onToggleFavorite={handleToggleFavorite}
        onOpenAudioEffect={() => setShowAudioEffectModal(true)}
        onOpenSleepTimer={() => setShowSleepTimerModal(true)}
        onToggleFloatingLyrics={handleToggleFloatingLyrics}
        onOpenFullPlayer={() => setShowFullPlayer(true)}
        onOpenDrivingMode={() => setShowDrivingMode(true)}
        onToggleQueue={() => setShowQueue((s) => !s)}
      />

      {/* Mobile Bottom Nav: 4 crisp top-level destinations */}
      <nav className="mobile-nav">
        <button
          className={activeTab === "discover" ? "active" : ""}
          onClick={() => setActiveTab("discover")}
        >
          <Compass size={19} />
          <span>发现</span>
        </button>
        <button
          className={activeTab === "audiobooks" ? "active" : ""}
          onClick={() => setActiveTab("audiobooks")}
        >
          <BookOpen size={19} />
          <span>听书</span>
        </button>
        <button
          className={isMineTab ? "active" : ""}
          onClick={() => setActiveTab(lastMineTab)}
        >
          <User size={19} />
          <span>我的</span>
        </button>
        <button onClick={() => setShowDrivingMode(true)}>
          <Car size={19} />
          <span>驾驶</span>
        </button>
      </nav>

      {/* Play Queue Drawer */}
      {showQueue && (
        <aside
          className="queue-drawer"
          onTouchStart={(e) => {
            queueSwipeRef.current = createSwipeStart(e);
          }}
          onTouchEnd={(e) => {
            const dir = detectSwipeEnd(queueSwipeRef.current, e, { minDx: 64 });
            queueSwipeRef.current = null;
            if (dir === "right") setShowQueue(false);
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "14px 16px",
              borderBottom: "1px solid var(--border)",
              gap: 8,
            }}
          >
            <strong>播放队列 ({queue.length})</strong>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {queue.length > 0 && (
                <>
                  <button
                    className="btn-icon"
                    title="将当前队列保存为本地歌单"
                    onClick={() => {
                      const label = `队列歌单 ${new Date().toLocaleDateString()}`;
                      void handleSaveTracksAsPlaylist(label, "由当前播放队列保存", queue);
                    }}
                  >
                    <BookmarkPlus size={16} />
                  </button>
                  <button
                    className="btn-icon"
                    title="清空播放队列"
                    onClick={handleClearQueue}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              )}
              <button className="btn-icon" onClick={() => setShowQueue(false)}>
                <X size={18} />
              </button>
            </div>
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: 10 }}>
            {queue.length === 0 ? (
              <div style={{ color: "var(--text-subtle)", padding: 20, textAlign: "center" }}>
                播放队列为空
              </div>
            ) : (
              queue.map((t, i) => (
                <div
                  key={`${t.id}-${i}`}
                  className={`nav-item queue-row-item ${i === queueIndex ? "active" : ""}`}
                  onClick={() => playAtIndex(queue, i)}
                >
                  <div className="track-main" style={{ flex: 1, minWidth: 0 }}>
                    <div className="track-title">{t.title}</div>
                    <div className="track-artist">{t.artist}</div>
                  </div>
                  <button
                    className="btn-icon queue-row-del"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveFromQueue(i);
                    }}
                    title="从队列移除"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Full Screen Player */}
      {showFullPlayer && (
        <FullPlayer
          track={currentTrack}
          serverInfo={serverInfo}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          volume={volume}
          playbackRate={playbackRate}
          playMode={playMode}
          lyrics={lyrics}
          lyricsLoading={lyricsLoading}
          lyricOffset={currentLyricOffset}
          autoOnlineLyrics={autoOnlineLyrics}
          statusBarLyric={statusBarLyric}
          initialMvMode={openFullInMvMode}
          isOffline={
            Boolean(currentTrack?.localPath) ||
            (currentTrack ? downloadedIds.has(currentTrack.id) : false)
          }
          downloadState={currentTrack ? activeDownloads[currentTrack.id] : undefined}
          queue={queue}
          queueIndex={queueIndex}
          queueLength={queue.length}
          bookShelfEntry={currentBookShelfEntry}
          soundEffect={soundEffect}
          sleepTimerLabel={sleepTimerLabel}
          floatingLyricsOpen={floatingLyricsOpen}
          onTogglePlay={handleTogglePlay}
          onPauseAudioForMv={handlePauseAudioForMv}
          onResumeAudioFromMv={handleResumeAudioFromMv}
          onPrev={handlePrev}
          onNext={handleNext}
          onSelectQueueIndex={(idx) => playAtIndex(queue, idx)}
          onSeek={handleSeek}
          onCyclePlaybackRate={handleCyclePlaybackRate}
          onCyclePlayMode={handleCyclePlayMode}
          onToggleFavorite={handleToggleFavorite}
          onToggleBookShelf={handleToggleCurrentBookShelf}
          onCycleSkipIntro={handleCycleCurrentBookSkipIntro}
          onImportBookTxt={handleImportTxtForCurrentBook}
          onUpdateBookTxtChapter={handleUpdateCurrentBookTxtChapter}
          onDownloadTrack={handleDownloadTrack}
          onToggleAutoOnlineLyrics={handleToggleAutoOnlineLyrics}
          onToggleStatusBarLyric={handleToggleStatusBarLyric}
          onAdjustLyricOffset={handleAdjustLyricOffset}
          onManualMatchLyrics={handleManualMatchLyrics}
          onOpenAudioEffect={() => setShowAudioEffectModal(true)}
          onOpenSleepTimer={() => setShowSleepTimerModal(true)}
          onToggleFloatingLyrics={handleToggleFloatingLyrics}
          onToggleQueue={() => setShowQueue((s) => !s)}
          onOpenDrivingMode={() => {
            setOpenFullInMvMode(false);
            setShowFullPlayer(false);
            setShowDrivingMode(true);
          }}
          onNotify={notify}
          onClose={() => {
            setOpenFullInMvMode(false);
            setShowFullPlayer(false);
          }}
        />
      )}

      {/* AMOLED Driving Mode */}
      {showDrivingMode && (
        <DrivingMode
          track={currentTrack}
          isPlaying={isPlaying}
          playMode={playMode}
          btLyricMode={btLyricMode}
          soundEffect={soundEffect}
          currentTime={currentTime}
          duration={duration}
          lyricOffset={currentLyricOffset}
          playbackRate={playbackRate}
          queueIndex={queueIndex}
          queueLength={queue.length}
          sleepTimerLabel={sleepTimerLabel}
          lyrics={lyrics}
          playlists={playlists}
          onTogglePlay={handleTogglePlay}
          onPrev={handlePrev}
          onNext={handleNext}
          onSeek={handleSeek}
          onToggleFavorite={handleToggleFavorite}
          onCyclePlaybackRate={handleCyclePlaybackRate}
          onCyclePlayMode={handleCyclePlayMode}
          onCycleBtLyricMode={handleCycleBtLyricMode}
          onCycleSoundEffect={handleCycleSoundEffect}
          onOpenSleepTimer={() => setShowSleepTimerModal(true)}
          onQuickPlayFavorites={handleQuickPlayFavorites}
          onQuickPlayAll={handleQuickPlayAllShuffle}
          onQuickPlayPlaylist={handleQuickPlayPlaylist}
          onClose={() => setShowDrivingMode(false)}
        />
      )}

      {/* Sleep Timer Modal */}
      {showSleepTimerModal && (
        <SleepTimerModal
          mode={sleepMode}
          remainingSec={sleepRemainingSec}
          onSelectMode={handleSelectSleepMode}
          onClose={() => setShowSleepTimerModal(false)}
        />
      )}

      {/* About & Version Modal */}
      {showAboutModal && (
        <AboutModal
          imageCacheBytes={downloadStorageStats?.coverCacheBytes || 0}
          onClearImageCache={handleClearImageCache}
          onClose={() => setShowAboutModal(false)}
        />
      )}

      {/* External Playlist Cross-Source Import Wizard */}
      {showImportWizard && (
        <ImportWizardModal
          plugins={loadedPlugins}
          favoriteIds={favoriteIds}
          onConfirmImport={handleConfirmExternalImport}
          onClose={() => setShowImportWizard(false)}
          onNotify={notify}
        />
      )}

      {/* Theme / Skin Picker Modal */}
      {showThemeModal && (
        <ThemeModal
          currentTheme={themeId}
          bgConfig={customBg}
          bgPreviewUrl={customBgUrl}
          onSelectTheme={handleSelectTheme}
          onUploadBackground={handleUploadBackground}
          onClearBackground={handleClearBackground}
          onChangeBgConfig={handleChangeBgConfig}
          onClose={() => setShowThemeModal(false)}
        />
      )}

      {/* Audio DSP / Sound Effects Modal */}
      {showAudioEffectModal && (
        <AudioEffectModal
          currentEffect={soundEffect}
          onSelectEffect={handleSelectSoundEffect}
          onClose={() => setShowAudioEffectModal(false)}
        />
      )}

      {/* Non-blocking Background Progress Modal / Floating Pill */}
      <ProgressModal
        task={bgTask}
        onToggleMinimize={() =>
          setBgTask((prev) => (prev ? { ...prev, minimized: !prev.minimized } : null))
        }
      />

      {toast && (
        <div
          className={`toast ${
            /失败|错误|出错|不可用|异常|无法|拦截|TypeError|Error/i.test(toast)
              ? "toast-error"
              : "toast-success"
          }`}
          role="status"
          onClick={() => setToast(null)}
        >
          <span className="toast-icon">
            {/失败|错误|出错|不可用|异常|无法|拦截|TypeError|Error/i.test(toast) ? (
              <AlertCircle size={16} />
            ) : (
              <CheckCircle2 size={16} />
            )}
          </span>
          <span className="toast-text">{toast}</span>
          <button
            type="button"
            className="toast-close"
            onClick={(e) => {
              e.stopPropagation();
              setToast(null);
            }}
            aria-label="关闭提示"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
