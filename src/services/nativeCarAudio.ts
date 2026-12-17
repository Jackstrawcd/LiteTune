export type BluetoothLyricMode = "off" | "title" | "artist";

export interface AndroidCarBridge {
  playUrl: (
    url: string,
    title: string,
    artist: string,
    album: string,
    coverUrl: string,
    durationMs: number
  ) => void;
  pause: () => void;
  resume: () => void;
  seekTo: (positionMs: number) => void;
  setVolume: (vol: number) => void;
  setBluetoothLyricMode: (mode: string) => void;
  updateBluetoothLyric: (lyricLine: string) => void;
  setAudioEffect?: (effectId: string) => void;
  setPlaybackSpeed?: (speed: number) => void;
  queueNextUrl?: (
    url: string,
    title: string,
    artist: string,
    album: string,
    coverUrl: string,
    durationMs: number,
    trackId: string
  ) => void;
  clearQueuedNext?: () => void;
  setStatusBarLyricEnabled?: (enabled: boolean) => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
  isWifiConnected?: () => boolean;
  setKeepScreenOn?: (enabled: boolean) => void;
  setSystemTheme?: (bgHex: string, isLight: boolean) => void;
  moveToBackground?: () => void;
  setShakeDetectorEnabled?: (enabled: boolean) => void;
  triggerHaptic?: () => void;
}

export interface NativeAudioCallbacks {
  onState: (state: {
    isPlaying: boolean;
    positionSec: number;
    durationSec: number;
  }) => void;
  onEnded: () => void;
  onAutoAdvanced?: (trackId: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onError: (message: string) => void;
}

declare global {
  interface Window {
    LiteTuneAndroid?: AndroidCarBridge;
    __litetuneNativeEvent?: (type: string, payloadJson?: string) => void;
  }
}

export function getAndroidBridge(): AndroidCarBridge | null {
  return typeof window !== "undefined" && window.LiteTuneAndroid
    ? window.LiteTuneAndroid
    : null;
}

export function isAndroidNativeAudio(): boolean {
  return getAndroidBridge() !== null;
}

export function registerNativeAudioListener(callbacks: NativeAudioCallbacks): () => void {
  window.__litetuneNativeEvent = (type: string, payloadJson?: string) => {
    let payload: Record<string, unknown> = {};
    if (payloadJson) {
      try {
        payload = JSON.parse(payloadJson);
      } catch {
        payload = {};
      }
    }

    switch (type) {
      case "state":
        callbacks.onState({
          isPlaying: Boolean(payload.isPlaying),
          positionSec: Number(payload.positionSec || 0),
          durationSec: Number(payload.durationSec || 0),
        });
        break;
      case "ended":
        callbacks.onEnded();
        break;
      case "auto_advanced":
        if (typeof payload.trackId === "string" && payload.trackId) {
          callbacks.onAutoAdvanced?.(payload.trackId);
        }
        break;
      case "next":
        callbacks.onNext();
        break;
      case "prev":
        callbacks.onPrev();
        break;
      case "error":
        callbacks.onError(String(payload.message || "原生播放器发生错误"));
        break;
      case "shake":
        window.dispatchEvent(new CustomEvent("litetune:shake"));
        break;
    }
  };

  return () => {
    delete window.__litetuneNativeEvent;
  };
}
