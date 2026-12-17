import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Dices,
  Disc3,
  Download,
  Flame,
  Layers,
  Loader2,
  MoreHorizontal,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Smartphone,
  Sparkles,
  Volume2,
} from "lucide-react";
import type { LoadedPlugin } from "../services/pluginRuntime";
import { getAndroidBridge } from "../services/nativeCarAudio";
import {
  generateRandomMix,
  RANDOM_MIX_MOODS,
  type RandomMixMood,
  type RandomMixResult,
  type RandomMixStyle,
} from "../services/randomMixService";
import type { Track } from "../types/music";
import { CoverImage } from "./CoverImage";
import { ActionSheetModal } from "./TrackActionSheet";

interface ShakeRadioPanelProps {
  plugins: LoadedPlugin[];
  favoriteIds: Set<string>;
  isActive: boolean;
  renderTrackRows: (list: Track[]) => React.ReactNode;
  onPlayTrackList: (list: Track[], startIndex: number, shuffle?: boolean) => void;
  onSaveTracksAsPlaylist: (name: string, description: string, tracks: Track[]) => Promise<void>;
  onDownloadBatch: (label: string, tracks: Track[]) => Promise<void>;
  onOpenPluginsTab: () => void;
  onNotify: (msg: string) => void;
}

const AUTOPLAY_KEY = "litetune_shake_autoplay";
const SENSOR_KEY = "litetune_shake_sensor";
const MAX_HISTORY = 5;

export const ShakeRadioPanel: React.FC<ShakeRadioPanelProps> = ({
  plugins,
  favoriteIds,
  isActive,
  renderTrackRows,
  onPlayTrackList,
  onSaveTracksAsPlaylist,
  onDownloadBatch,
  onOpenPluginsTab,
  onNotify,
}) => {
  const usablePlugins = plugins.filter(
    (p) => p.record.enabled && (p.capabilities.topLists || p.capabilities.sheets)
  );
  const isAndroid = Boolean(getAndroidBridge());

  const [mood, setMood] = useState<RandomMixMood>("all");
  const [style, setStyle] = useState<RandomMixStyle>("blend");
  const [autoPlay, setAutoPlay] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTOPLAY_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [sensorEnabled, setSensorEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SENSOR_KEY) !== "0";
    } catch {
      return true;
    }
  });

  const [currentMix, setCurrentMix] = useState<RandomMixResult | null>(null);
  const [mixHistory, setMixHistory] = useState<RandomMixResult[]>([]);
  const [shaking, setShaking] = useState(false);
  const [shakeBurstId, setShakeBurstId] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showMoreSheet, setShowMoreSheet] = useState(false);

  const shakingRef = useRef(false);
  const currentMixRef = useRef<RandomMixResult | null>(null);
  const autoPlayRef = useRef(autoPlay);
  const moodRef = useRef(mood);
  const styleRef = useRef(style);
  const hasAutoRolledRef = useRef(false);

  useEffect(() => {
    currentMixRef.current = currentMix;
  }, [currentMix]);

  useEffect(() => {
    autoPlayRef.current = autoPlay;
    try {
      localStorage.setItem(AUTOPLAY_KEY, autoPlay ? "1" : "0");
    } catch {}
  }, [autoPlay]);

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);

  useEffect(() => {
    styleRef.current = style;
  }, [style]);

  useEffect(() => {
    try {
      localStorage.setItem(SENSOR_KEY, sensorEnabled ? "1" : "0");
    } catch {}
  }, [sensorEnabled]);

  const triggerHaptic = useCallback(() => {
    try {
      const bridge = getAndroidBridge();
      if (bridge?.triggerHaptic) {
        bridge.triggerHaptic();
      } else if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([30, 25, 30]);
      }
    } catch {}
  }, []);

  const performShake = useCallback(
    async (opts?: {
      overrideMood?: RandomMixMood;
      overrideStyle?: RandomMixStyle;
      silentHaptic?: boolean;
      forceAutoPlay?: boolean;
    }) => {
      if (shakingRef.current) return;
      if (usablePlugins.length === 0) {
        setErrorMsg("请先在「音源插件」启用支持榜单或歌单的音源");
        return;
      }

      const targetMood = opts?.overrideMood ?? moodRef.current;
      const targetStyle = opts?.overrideStyle ?? styleRef.current;

      shakingRef.current = true;
      setShaking(true);
      setErrorMsg(null);
      setShakeBurstId((v) => v + 1);
      if (!opts?.silentHaptic) {
        triggerHaptic();
      }

      const startAt = Date.now();
      try {
        const excludeIds = new Set(
          (currentMixRef.current?.tracks || []).map((t) => t.id)
        );
        const result = await generateRandomMix(plugins, favoriteIds, {
          mood: targetMood,
          style: targetStyle,
          excludeTrackIds: excludeIds,
        });

        // Keep at least 420ms animation so the WeChat-like shake feels tactile & satisfying
        const elapsed = Date.now() - startAt;
        if (elapsed < 420) {
          await new Promise((r) => window.setTimeout(r, 420 - elapsed));
        }

        const prev = currentMixRef.current;
        if (prev) {
          setMixHistory((hist) => [prev, ...hist].slice(0, MAX_HISTORY));
        }
        setCurrentMix(result);

        if (opts?.forceAutoPlay || autoPlayRef.current) {
          onPlayTrackList(result.tracks, 0, true);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        onNotify(msg);
      } finally {
        shakingRef.current = false;
        setShaking(false);
      }
    },
    [usablePlugins.length, plugins, favoriteIds, triggerHaptic, onPlayTrackList, onNotify]
  );

  // Auto-roll once on first visit so user lands directly on a fresh mix
  useEffect(() => {
    if (!isActive || hasAutoRolledRef.current || currentMix || usablePlugins.length === 0) return;
    hasAutoRolledRef.current = true;
    void performShake({ silentHaptic: true });
  }, [isActive, currentMix, usablePlugins.length, performShake]);

  // Android native accelerometer shake sensor (ONLY active while on Shake tab!)
  useEffect(() => {
    const bridge = getAndroidBridge();
    if (!bridge?.setShakeDetectorEnabled) return;
    const shouldListen = isActive && sensorEnabled;
    bridge.setShakeDetectorEnabled(shouldListen);
    return () => {
      bridge.setShakeDetectorEnabled?.(false);
    };
  }, [isActive, sensorEnabled]);

  // Subscribe to native Android shake event
  useEffect(() => {
    if (!isActive || !sensorEnabled) return;
    const onNativeShake = () => {
      void performShake({ silentHaptic: true });
    };
    window.addEventListener("litetune:shake", onNativeShake);
    return () => {
      window.removeEventListener("litetune:shake", onNativeShake);
    };
  }, [isActive, sensorEnabled, performShake]);

  // WebView / mobile browser DeviceMotion fallback (when not using Android native bridge)
  useEffect(() => {
    if (!isActive || !sensorEnabled || isAndroid) return;
    if (typeof window === "undefined" || !("DeviceMotionEvent" in window)) return;

    let lastPeak = 0;
    let peaks = 0;
    let lastTrigger = 0;

    const handleMotion = (e: DeviceMotionEvent) => {
      const acc = e.accelerationIncludingGravity;
      if (!acc) return;
      const x = acc.x || 0;
      const y = acc.y || 0;
      const z = acc.z || 0;
      const gForce = Math.sqrt(x * x + y * y + z * z) / 9.81;
      const now = Date.now();
      if (gForce > 2.25) {
        if (now - lastPeak <= 550) {
          peaks += 1;
        } else {
          peaks = 1;
        }
        lastPeak = now;
        if (peaks >= 2 && now - lastTrigger >= 1400) {
          peaks = 0;
          lastTrigger = now;
          void performShake();
        }
      }
    };

    window.addEventListener("devicemotion", handleMotion);
    return () => {
      window.removeEventListener("devicemotion", handleMotion);
    };
  }, [isActive, sensorEnabled, isAndroid, performShake]);

  // Desktop Spacebar shortcut to shake (when not typing in any input)
  useEffect(() => {
    if (!isActive || isAndroid) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button") return;
      e.preventDefault();
      void performShake();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isActive, isAndroid, performShake]);

  const handleRestorePrevious = () => {
    if (mixHistory.length === 0) return;
    const [prev, ...rest] = mixHistory;
    setMixHistory(rest);
    setCurrentMix(prev);
    onNotify(`已切回上一批：${prev.title}`);
  };

  const handleSaveMixAsPlaylist = async () => {
    if (!currentMix || currentMix.tracks.length === 0) return;
    const dateTag = new Date().toLocaleDateString("zh-CN", {
      month: "numeric",
      day: "numeric",
    });
    const name = `${currentMix.title} (${dateTag})`;
    await onSaveTracksAsPlaylist(name, currentMix.subtitle, currentMix.tracks);
  };

  if (usablePlugins.length === 0) {
    return (
      <div className="empty-state">
        <Dices size={44} color="#3ddc97" />
        <h3>暂无可用于随心听的已启用音源</h3>
        <p>请前往「音源插件」启用内置「B站音乐 · 免费全曲」或订阅更多 MusicFree 插件。</p>
        <button className="btn btn-primary" onClick={onOpenPluginsTab}>
          前往音源插件中心
        </button>
      </div>
    );
  }

  return (
    <div className="shake-radio-wrap">
      {/* WeChat-style Shake Hero Stage */}
      <div className={`shake-hero ${shaking ? "is-shaking" : ""}`}>
        <div className="shake-hero-top">
          <div className="shake-stage-left">
            <button
              type="button"
              className={`shake-orb-btn ${shaking ? "shaking" : ""}`}
              onClick={() => void performShake()}
              disabled={shaking}
              title="点击摇一摇，换一批随机歌单"
            >
              {/* Expanding radar ripples */}
              <span key={`r1-${shakeBurstId}`} className="shake-ripple shake-ripple-1" />
              <span key={`r2-${shakeBurstId}`} className="shake-ripple shake-ripple-2" />
              <span className="shake-orb-ring" />
              <span className="shake-orb-core">
                <span className="shake-split-top" />
                <span className="shake-split-bottom" />
                {shaking ? (
                  <Loader2 size={28} className="spin" />
                ) : (
                  <Dices size={28} className="shake-dice-icon" />
                )}
              </span>
            </button>

            <div className="shake-hero-copy">
              <div className="shake-hero-title-row">
                <h2>随心听 · 摇一摇</h2>
                <span className="shake-badge-live">
                  <Sparkles size={11} />
                  {style === "blend" ? "多单拼盘" : "随机盲盒"}
                </span>
              </div>
              <p className="shake-hero-hint">
                {shaking
                  ? "正在从多个歌单与榜单中为你摇寻灵感..."
                  : isAndroid
                  ? sensorEnabled
                    ? "晃动手机或轻点圆盘，不满意随时再摇换一批"
                    : "轻点左侧圆盘或「换一批」，随机拼出专属歌单"
                  : "点击圆盘或按空格键摇一摇，不满意随时再换一批"}
              </p>
              <div className="shake-hero-cta-row">
                <button
                  type="button"
                  className="btn btn-primary shake-main-btn"
                  disabled={shaking}
                  onClick={() => void performShake()}
                >
                  <RefreshCw size={15} className={shaking ? "spin" : ""} />
                  <span>{shaking ? "正在摇歌单..." : currentMix ? "摇一摇 · 换一批" : "立即摇一摇"}</span>
                </button>
                {currentMix && currentMix.tracks.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => onPlayTrackList(currentMix.tracks, 0, true)}
                  >
                    <Play size={14} fill="currentColor" />
                    <span>播放这批</span>
                  </button>
                )}
                {mixHistory.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary shake-undo-btn"
                    onClick={handleRestorePrevious}
                    title={`返回上一批（可回溯 ${mixHistory.length} 批）`}
                  >
                    <RotateCcw size={14} />
                    <span className="mobile-hide-label">上一批</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Mood & Mix Controls Bar */}
        <div className="shake-controls-bar">
          <div className="shake-mood-strip" role="group" aria-label="随心听风格">
            {RANDOM_MIX_MOODS.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`shake-mood-chip ${mood === m.id ? "active" : ""}`}
                disabled={shaking}
                onClick={() => {
                  setMood(m.id);
                  void performShake({ overrideMood: m.id });
                }}
                title={m.hint}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="shake-toggles-row">
            <div className="shake-style-switch" role="group" aria-label="拼盘模式">
              <button
                type="button"
                className={`shake-mini-pill ${style === "blend" ? "active" : ""}`}
                disabled={shaking}
                onClick={() => {
                  if (style === "blend") return;
                  setStyle("blend");
                  void performShake({ overrideStyle: "blend" });
                }}
                title="从 2~3 个不同榜单/歌单中抽取曲目混搭"
              >
                <Layers size={12} /> 多单混搭
              </button>
              <button
                type="button"
                className={`shake-mini-pill ${style === "single" ? "active" : ""}`}
                disabled={shaking}
                onClick={() => {
                  if (style === "single") return;
                  setStyle("single");
                  void performShake({ overrideStyle: "single" });
                }}
                title="随机抽取一整份完整榜单或歌单"
              >
                <Disc3 size={12} /> 单单盲盒
              </button>
            </div>

            <button
              type="button"
              className={`shake-toggle-chip ${autoPlay ? "active" : ""}`}
              onClick={() => setAutoPlay((v) => !v)}
              title="开启后，每次摇出新歌单自动立即开播"
            >
              <Volume2 size={12} />
              <span>摇完即播</span>
            </button>

            {isAndroid && (
              <button
                type="button"
                className={`shake-toggle-chip ${sensorEnabled ? "active" : ""}`}
                onClick={() => setSensorEnabled((v) => !v)}
                title="开启或关闭手机摇晃体感检测"
              >
                <Smartphone size={12} />
                <span>{sensorEnabled ? "摇晃体感开" : "摇晃体感关"}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Shaken Mix Result */}
      {errorMsg && !currentMix ? (
        <div className="empty-state" style={{ paddingTop: 28 }}>
          <Dices size={36} color="#556074" />
          <h3>这次没摇到合适的歌单</h3>
          <p>{errorMsg}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void performShake()}
          >
            <RefreshCw size={14} /> 再摇一次
          </button>
        </div>
      ) : currentMix ? (
        <div key={currentMix.id} className="shake-result-section">
          <div className="shake-result-card">
            <div className="shake-collage-wrap">
              {currentMix.collageCovers.length >= 4 ? (
                <div className="shake-collage-grid">
                  {currentMix.collageCovers.slice(0, 4).map((url, idx) => (
                    <div key={`${url}-${idx}`} className="shake-collage-cell">
                      <CoverImage src={url} variant="track" iconSize={16} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="shake-collage-single">
                  <CoverImage
                    src={currentMix.collageCovers[0]}
                    variant="card"
                    iconSize={26}
                  />
                </div>
              )}
            </div>

            <div className="shake-result-meta">
              <div className="shake-result-title">{currentMix.title}</div>
              <div className="shake-source-chips">
                {currentMix.sources.map((src, idx) => (
                  <span key={`${src.title}-${idx}`} className="shake-source-chip">
                    {src.kind === "chart" ? <Flame size={11} /> : <Disc3 size={11} />}
                    <span className="shake-source-chip-text">{src.title}</span>
                    <span className="shake-source-chip-count">{src.pickedCount}首</span>
                  </span>
                ))}
              </div>
              <div className="shake-result-sub">
                共 {currentMix.tracks.length} 首精选曲目 · 点击任意曲目试听，或再摇一次换口味
              </div>
            </div>

            <div className="shake-result-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onPlayTrackList(currentMix.tracks, 0, false)}
              >
                <Play size={14} fill="currentColor" />
                <span>顺序播</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  onPlayTrackList(
                    currentMix.tracks,
                    Math.floor(Math.random() * currentMix.tracks.length),
                    true
                  )
                }
              >
                <Shuffle size={14} />
                <span className="mobile-hide-label">随机播</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary mobile-hide"
                onClick={() => void handleSaveMixAsPlaylist()}
              >
                <BookmarkPlus size={14} /> 存为歌单
              </button>
              <button
                type="button"
                className="btn btn-secondary mobile-hide"
                onClick={() => void onDownloadBatch(currentMix.title, currentMix.tracks)}
              >
                <Download size={14} /> 离线整批
              </button>
              <button
                type="button"
                className="btn btn-secondary mobile-more-btn"
                onClick={() => setShowMoreSheet(true)}
                title="更多歌单操作"
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
          </div>

          {renderTrackRows(currentMix.tracks)}
        </div>
      ) : (
        <div className="empty-state" style={{ paddingTop: 32 }}>
          <Loader2 size={30} className="spin" color="#3ddc97" />
          <p>正在为你准备第一批随心听歌单...</p>
        </div>
      )}

      {showMoreSheet && currentMix && (
        <ActionSheetModal
          title={currentMix.title}
          subtitle={`共 ${currentMix.tracks.length} 首 · 随心听拼盘`}
          onClose={() => setShowMoreSheet(false)}
          items={[
            {
              id: "shake-again",
              label: "不满意，再摇一批新歌单",
              icon: <RefreshCw size={17} />,
              onClick: () => {
                void performShake();
              },
            },
            {
              id: "save-pl",
              label: "把这批存为本地歌单",
              icon: <BookmarkPlus size={17} />,
              onClick: () => {
                void handleSaveMixAsPlaylist();
              },
            },
            {
              id: "dl-all",
              label: "离线下载这批曲目",
              icon: <Download size={17} />,
              onClick: () => {
                void onDownloadBatch(currentMix.title, currentMix.tracks);
              },
            },
          ]}
        />
      )}
    </div>
  );
};
