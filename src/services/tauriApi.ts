import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  DownloadStorageStats,
  FloatingLyricPayload,
  HttpRequestPayload,
  HttpResponsePayload,
  ImportPlaylistResult,
  LyricLine,
  Playlist,
  PluginRecord,
  PluginSubscription,
  ScanResult,
  ServerInfo,
  Track,
} from "../types/music";

export const api = {
  getServerInfo: () => invoke<ServerInfo>("get_server_info"),

  httpRequest: (payload: HttpRequestPayload) =>
    invoke<HttpResponsePayload>("http_request", { payload }),

  readTextFile: (filePath: string) =>
    invoke<string>("read_text_file", { filePath }),

  readFileBytesBase64: (filePath: string, maxBytes?: number) =>
    invoke<string>("read_file_bytes_base64", {
      filePath,
      maxBytes: maxBytes ?? null,
    }),

  scanLocalFolder: (folder: string) =>
    invoke<ScanResult>("scan_local_folder", { folder }),

  importLocalFiles: (files: string[]) =>
    invoke<ScanResult>("import_local_files", { files }),

  upsertTrack: (track: Track) => {
    const { rawItem: _omit, ...clean } = track;
    return invoke<Track>("upsert_track", { track: clean });
  },

  saveTracksAsPlaylist: (name: string, description: string, tracks: Track[]) =>
    invoke<Playlist>("save_tracks_as_playlist", {
      name,
      description,
      tracks: tracks.map(({ rawItem: _omit, ...clean }) => clean),
    }),

  getTracks: (favoritesOnly = false, query?: string) =>
    invoke<Track[]>("get_tracks", {
      favoritesOnly,
      query: query?.trim() || null,
    }),

  toggleFavorite: (trackId: string) =>
    invoke<boolean>("toggle_favorite", { trackId }),

  toggleFavoriteTrack: (track: Track) => {
    const { rawItem: _omit, ...clean } = track;
    return invoke<boolean>("toggle_favorite_track", { track: clean });
  },

  recordPlay: (trackId: string) => invoke<void>("record_play", { trackId }),

  recordPlayTrack: (track: Track) => {
    const { rawItem: _omit, ...clean } = track;
    return invoke<void>("record_play_track", { track: clean });
  },

  getRecentTracks: (limit = 100) =>
    invoke<Track[]>("get_recent_tracks", { limit }),

  getMostPlayedTracks: (limit = 100) =>
    invoke<Track[]>("get_most_played_tracks", { limit }),

  clearRecentHistory: () => invoke<void>("clear_recent_history"),

  deleteTrack: (trackId: string) => invoke<void>("delete_track", { trackId }),

  getPlaylists: () => invoke<Playlist[]>("get_playlists"),

  createPlaylist: (name: string, description = "") =>
    invoke<Playlist>("create_playlist", { name, description }),

  renamePlaylist: (playlistId: string, name: string) =>
    invoke<void>("rename_playlist", { playlistId, name }),

  deletePlaylist: (playlistId: string) =>
    invoke<void>("delete_playlist", { playlistId }),

  getPlaylistTracks: (playlistId: string) =>
    invoke<Track[]>("get_playlist_tracks", { playlistId }),

  addTrackToPlaylist: (playlistId: string, trackId: string) =>
    invoke<void>("add_track_to_playlist", { playlistId, trackId }),

  removeTrackFromPlaylist: (playlistId: string, trackId: string) =>
    invoke<void>("remove_track_from_playlist", { playlistId, trackId }),

  exportPlaylistFile: (
    playlistId: string,
    targetPath: string,
    format: "json" | "m3u"
  ) =>
    invoke<string>("export_playlist_file", {
      playlistId,
      targetPath,
      format,
    }),

  importPlaylistFile: (filePath: string) =>
    invoke<ImportPlaylistResult>("import_playlist_file", { filePath }),

  getSetting: (key: string) => invoke<string | null>("get_setting", { key }),

  setSetting: (key: string, value: string) =>
    invoke<void>("set_setting", { key, value }),

  saveCustomBackground: (base64Data: string, ext: string) =>
    invoke<string>("save_custom_background", { base64Data, ext }),

  clearCustomBackground: () => invoke<void>("clear_custom_background"),

  // Plugin Subscriptions & Plugins
  getPluginSubscriptions: () =>
    invoke<PluginSubscription[]>("get_plugin_subscriptions"),

  addPluginSubscription: (name: string, url: string) =>
    invoke<PluginSubscription>("add_plugin_subscription", { name, url }),

  touchSubscriptionUpdated: (subscriptionId: string) =>
    invoke<void>("touch_subscription_updated", { subscriptionId }),

  deletePluginSubscription: (subscriptionId: string) =>
    invoke<void>("delete_plugin_subscription", { subscriptionId }),

  getPlugins: () => invoke<PluginRecord[]>("get_plugins"),

  upsertPlugin: (plugin: PluginRecord) =>
    invoke<void>("upsert_plugin", { plugin }),

  setPluginEnabled: (pluginId: string, enabled: boolean) =>
    invoke<void>("set_plugin_enabled", { pluginId, enabled }),

  setPluginPriority: (pluginId: string, priority: number) =>
    invoke<void>("set_plugin_priority", { pluginId, priority }),

  deletePlugin: (pluginId: string) =>
    invoke<void>("delete_plugin", { pluginId }),

  // Offline Download Manager
  getDownloadDir: () => invoke<string>("get_download_dir"),

  setDownloadDir: (folder: string) =>
    invoke<string>("set_download_dir", { folder }),

  downloadTrackAudio: (
    track: Track,
    audioUrl: string,
    headers?: Record<string, string>,
    lyricText?: string | null
  ) => {
    const { rawItem: _omit, ...clean } = track;
    return invoke<Track>("download_track_audio", {
      track: clean,
      audioUrl,
      headers: headers && Object.keys(headers).length > 0 ? headers : null,
      lyricText: lyricText || null,
    });
  },

  getDownloadedTracks: () => invoke<Track[]>("get_downloaded_tracks"),

  removeDownloadedFile: (trackId: string, deleteDiskFile = true) =>
    invoke<void>("remove_downloaded_file", { trackId, deleteDiskFile }),

  getDownloadStorageStats: () =>
    invoke<DownloadStorageStats>("get_download_storage_stats"),

  clearImageCache: () => invoke<number>("clear_image_cache"),

  clearAllDownloads: () => invoke<number>("clear_all_downloads"),

  // Desktop Floating Mini-Lyrics Window
  toggleFloatingLyrics: () => invoke<boolean>("toggle_floating_lyrics"),

  isFloatingLyricsOpen: () => invoke<boolean>("is_floating_lyrics_open"),

  emitFloatingLyricState: (payload: FloatingLyricPayload) =>
    invoke<void>("emit_floating_lyric_state", { payload }),

  sendFloatingLyricCmd: (cmd: "toggle-play" | "prev" | "next") =>
    invoke<void>("send_floating_lyric_cmd", { cmd }),
};

export async function pickDownloadFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "选择离线音频下载目录",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickMusicFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "选择本地音乐文件夹",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickMusicFiles(): Promise<string[]> {
  const selected = await open({
    directory: false,
    multiple: true,
    title: "选择本地音频文件",
    filters: [
      {
        name: "音频文件",
        extensions: ["mp3", "flac", "m4a", "wav", "ogg", "aac", "opus"],
      },
    ],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickPluginFile(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: "选择 MusicFree 规范音源插件 (.js)",
    filters: [
      {
        name: "JS 音源插件",
        extensions: ["js"],
      },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickPlaylistImportFile(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: "导入本地歌单文件 (JSON / M3U)",
    filters: [
      {
        name: "歌单文件",
        extensions: ["json", "m3u", "m3u8"],
      },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickTxtBookFile(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: "选择本地 TXT 电子书 / 文本原文",
    filters: [
      {
        name: "TXT 文本书籍",
        extensions: ["txt"],
      },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

/**
 * Reads a local .txt e-book with automatic UTF-8 / UTF-16 / GB18030 (GBK) Chinese encoding detection.
 */
export async function readLocalTxtBook(filePath: string): Promise<string> {
  const b64 = await api.readFileBytesBase64(filePath, 20 * 1024 * 1024);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  // BOM detection first
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  // Strict UTF-8 first; fall back seamlessly to GB18030 (covers GBK / GB2312 Chinese novels)
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

export async function pickPlaylistExportPath(
  defaultName: string,
  format: "json" | "m3u"
): Promise<string | null> {
  const selected = await save({
    title: "导出歌单",
    defaultPath: `${defaultName}.${format}`,
    filters: [
      {
        name: format === "json" ? "LiteTune JSON 歌单" : "M3U 歌单",
        extensions: [format],
      },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export function getTrackStreamUrl(
  track: Track,
  serverInfo: ServerInfo | null
): string | null {
  if (!serverInfo) return null;
  if (track.localPath) {
    return `${serverInfo.baseUrl}/stream/local/${encodeURIComponent(
      track.id
    )}?token=${encodeURIComponent(serverInfo.token)}`;
  }
  return null;
}

export function buildRemoteProxyUrl(
  remoteUrl: string,
  headers: Record<string, string> | undefined,
  serverInfo: ServerInfo,
  durationSec = 0
): string {
  const params = new URLSearchParams();
  params.set("url", remoteUrl);
  params.set("token", serverInfo.token);
  if (headers && Object.keys(headers).length > 0) {
    const jsonStr = JSON.stringify(headers);
    const bytes = new TextEncoder().encode(jsonStr);
    let bin = "";
    bytes.forEach((b) => {
      bin += String.fromCharCode(b);
    });
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    params.set("headers", b64);
  }
  const isAndroid =
    typeof window !== "undefined" &&
    Boolean((window as unknown as { LiteTuneAndroid?: unknown }).LiteTuneAndroid);
  const isAppleWebKit =
    typeof navigator !== "undefined" &&
    /Macintosh|Mac OS X|iPhone|iPad/i.test(navigator.userAgent);
  const isDashM4s = /\.m4s(\?|$)/i.test(remoteUrl);
  // On macOS WKWebView (Apple AVFoundation):
  // - Long DASH fMP4 mixes (>= 15 min, 100MB-600MB) use on-the-fly byte-range HLS (.m3u8)
  //   so AVFoundation starts in <0.3s without scanning the whole file.
  // - Windows (WebView2 Chromium) & Android (ExoPlayer) parse .m4s sidx natively over /stream/remote!
  if (!isAndroid && isAppleWebKit && isDashM4s && durationSec >= 900) {
    return `${serverInfo.baseUrl}/hls/remote.m3u8?${params.toString()}`;
  }
  return `${serverInfo.baseUrl}/stream/remote?${params.toString()}`;
}

export function getCustomBgUrl(
  serverInfo: ServerInfo | null,
  version: string
): string | null {
  if (!serverInfo || !version) return null;
  return `${serverInfo.baseUrl}/bg?token=${encodeURIComponent(
    serverInfo.token
  )}&v=${encodeURIComponent(version)}`;
}

let activeServerInfoCache: ServerInfo | null = null;

export function setCachedServerInfo(info: ServerInfo | null): void {
  activeServerInfoCache = info;
}

const HTTP_ONLY_IMAGE_HOST_RE = /^http:\/\/[^/]*\b(kuwo\.cn|kwcdn\.kuwo\.cn|sycdn\.kuwo\.cn|htqyy\.com)\b/i;

export function normalizeRemoteImageUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (
    trimmed.startsWith("http://") &&
    !trimmed.startsWith("http://127.0.0.1") &&
    !trimmed.startsWith("http://localhost") &&
    !HTTP_ONLY_IMAGE_HOST_RE.test(trimmed)
  ) {
    return `https://${trimmed.slice(7)}`;
  }
  return trimmed;
}

/**
 * Routes remote HTTP(S) cover images through the local Rust disk-cached image proxy (`/img-cache`)
 * so covers load instantaneously from disk on revisit and respect automatic LRU size caps.
 * Preserves original `http://` schemes for Rust-side fetch (avoids breaking HTTP-only CDNs like KuWo).
 */
export function getCachedImageUrl(
  url?: string | null,
  serverInfoOverride?: ServerInfo | null
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const rawRemote = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  const info = serverInfoOverride ?? activeServerInfoCache;
  if (!info) return normalizeRemoteImageUrl(rawRemote);
  if (
    rawRemote.startsWith("http://127.0.0.1") ||
    rawRemote.startsWith("http://localhost") ||
    rawRemote.startsWith("data:") ||
    rawRemote.startsWith("blob:")
  ) {
    return rawRemote;
  }
  if (rawRemote.startsWith("https://") || rawRemote.startsWith("http://")) {
    return `${info.baseUrl}/img-cache?url=${encodeURIComponent(
      rawRemote
    )}&token=${encodeURIComponent(info.token)}`;
  }
  return normalizeRemoteImageUrl(rawRemote);
}

export function getTrackCoverUrl(
  track: Track,
  serverInfo: ServerInfo | null
): string | null {
  if (track.coverPath && serverInfo) {
    return `${serverInfo.baseUrl}/cover/${encodeURIComponent(
      track.id
    )}?token=${encodeURIComponent(serverInfo.token)}`;
  }
  return getCachedImageUrl(track.coverUrl, serverInfo);
}

export async function fetchTrackLyrics(
  track: Track,
  serverInfo: ServerInfo | null
): Promise<LyricLine[]> {
  if (!serverInfo || !track.lyricPath) return [];
  try {
    const res = await fetch(
      `${serverInfo.baseUrl}/lyric/${encodeURIComponent(
        track.id
      )}?token=${encodeURIComponent(serverInfo.token)}`
    );
    if (!res.ok) return [];
    const text = await res.text();
    return parseLrc(text);
  } catch {
    return [];
  }
}

export function parseLrc(raw: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const timeRegex = /\[(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of raw.split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(timeRegex)];
    if (matches.length === 0) continue;
    const text = rawLine.replace(timeRegex, "").trim();
    if (!text) continue;

    for (const m of matches) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const msRaw = m[3] || "0";
      const ms = Number(msRaw.padEnd(3, "0").slice(0, 3));
      lines.push({
        time: min * 60 + sec + ms / 1000,
        text,
      });
    }
  }

  return lines.sort((a, b) => a.time - b.time);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
