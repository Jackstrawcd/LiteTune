export type SourceType = "local" | "downloaded" | "online";

export type PlayMode = "sequence" | "shuffle" | "repeat-one";

export type NavTab =
  | "library"
  | "favorites"
  | "recent"
  | "playlists"
  | "downloads"
  | "discover"
  | "audiobooks"
  | "plugins";

export type SleepTimerMode = "off" | "15" | "30" | "45" | "60" | "after-track";

export interface DownloadStorageStats {
  fileCount: number;
  totalBytes: number;
  coverCacheBytes: number;
}

export interface FloatingLyricPayload {
  title: string;
  artist: string;
  line: string;
  nextLine: string;
  isPlaying: boolean;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  format: string;
  bitrate?: number | null;
  sourceType: SourceType;
  localPath?: string | null;
  sourceId?: string | null;
  sourceTrackId?: string | null;
  coverPath?: string | null;
  coverUrl?: string | null;
  lyricPath?: string | null;
  isFavorite: boolean;
  playCount: number;
  addedAt: number;
  /** Optional raw MusicFree item payload kept in memory for getMediaSource/getLyric */
  rawItem?: Record<string, unknown>;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  coverPath?: string | null;
  isSystem: boolean;
  trackCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ScanResult {
  scannedFiles: number;
  addedOrUpdated: number;
  failedFiles: number;
  folder: string;
}

export interface ScanProgressEvent {
  phase: "collecting" | "scanning" | "saving" | "done" | string;
  processed: number;
  total: number;
  added: number;
  failed: number;
  currentFile: string;
  done: boolean;
}

export interface BackgroundTaskState {
  title: string;
  subtitle: string;
  processed: number;
  total: number;
  indeterminate: boolean;
  currentItem: string;
  minimized: boolean;
}

export interface ServerInfo {
  baseUrl: string;
  token: string;
}

export interface ImportPlaylistResult {
  playlist: Playlist;
  matchedLocal: number;
  importedTotal: number;
}

export interface LyricLine {
  time: number;
  text: string;
}

export interface HttpRequestPayload {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  params?: Record<string, string>;
  body?: string;
  responseType?: "text" | "json" | "base64";
  timeoutMs?: number;
}

export interface HttpResponsePayload {
  status: number;
  headers: Record<string, string>;
  data: string;
  finalUrl: string;
}

export interface PluginSubscription {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  lastUpdated: number;
}

export interface PluginRecord {
  id: string;
  name: string;
  version: string;
  author: string;
  sourceUrl?: string | null;
  subscriptionId?: string | null;
  code: string;
  enabled: boolean;
  priority: number;
  updatedAt: number;
}

export interface PluginCapabilities {
  search: boolean;
  topLists: boolean;
  sheets: boolean;
  lyric: boolean;
  importSheet: boolean;
}

export interface TopListItem {
  id: string;
  title: string;
  description?: string;
  coverImg?: string;
  raw: Record<string, unknown>;
}

export interface TopListGroup {
  title: string;
  data: TopListItem[];
}

export interface SheetTag {
  id: string;
  title: string;
  raw: Record<string, unknown>;
}

export interface SheetItem {
  id: string;
  title: string;
  artist?: string;
  description?: string;
  coverImg?: string;
  playCount?: number;
  raw: Record<string, unknown>;
}

export interface MediaSourceResult {
  url: string;
  headers?: Record<string, string>;
  userAgent?: string;
  resolvedBy?: string;
}

export interface DownloadProgressEvent {
  trackId: string;
  title: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  status: "downloading" | "done" | "error" | string;
  error?: string | null;
  savedPath?: string | null;
}

export interface ParsedSongEntry {
  rawLine: string;
  title: string;
  artist: string;
}

export interface MatchResultItem {
  entry: ParsedSongEntry;
  selected: boolean;
  matchedTrack: Track | null;
  candidates: Track[];
  matchSource: "local" | "online" | "none";
}

export type AudiobookSourceId =
  | "audiobook_bilibili"
  | "audiobook_ximalaya"
  | "audiobook_rss";

export interface AudiobookItem {
  id: string;
  sourceId: AudiobookSourceId;
  title: string;
  author: string;
  coverUrl?: string;
  description?: string;
  chapterCount?: number;
  duration?: number;
  /** Source-specific identifier (bvid / albumId / rssUrl) */
  externalId: string;
}

export interface AudiobookShelfEntry {
  id: string;
  sourceId: AudiobookSourceId;
  externalId: string;
  title: string;
  author: string;
  coverUrl?: string;
  description?: string;
  chapterCount?: number;
  lastChapterIndex: number;
  lastChapterTitle: string;
  lastPositionSec: number;
  skipIntroSec: number;
  txtPath?: string;
  txtChapterIdx?: number;
  updatedAt: number;
}

export interface AudiobookRssFeed {
  id: string;
  title: string;
  url: string;
  author: string;
  coverUrl?: string;
  description?: string;
  addedAt: number;
}

export interface ParsedTxtChapter {
  index: number;
  title: string;
  content: string;
}
