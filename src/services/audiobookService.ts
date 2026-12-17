import { api, normalizeRemoteImageUrl } from "./tauriApi";
import type {
  AudiobookItem,
  AudiobookRssFeed,
  AudiobookSourceId,
  MediaSourceResult,
  ParsedTxtChapter,
  Track,
} from "../types/music";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const BILI_HEADERS: Record<string, string> = {
  "User-Agent": UA,
  Referer: "https://www.bilibili.com/",
};

const XM_HEADERS: Record<string, string> = {
  "User-Agent": UA,
  Referer: "https://www.ximalaya.com/",
  Accept: "application/json, text/plain, */*",
};

export interface AudiobookCategory {
  id: string;
  label: string;
  biliQuery: string;
  xmQuery: string;
}

export const AUDIOBOOK_CATEGORIES: AudiobookCategory[] = [
  { id: "classics", label: "经典名著", biliQuery: "四大名著 有声书 全集", xmQuery: "四大名著 全本" },
  { id: "novels", label: "有声小说", biliQuery: "有声小说 全集 合集", xmQuery: "有声小说 免费" },
  { id: "pingshu", label: "评书相声", biliQuery: "单田芳 评书 全集", xmQuery: "单田芳 评书" },
  { id: "history", label: "历史人文", biliQuery: "明朝那些事儿 历史 有声书", xmQuery: "中国历史 讲坛" },
  { id: "mystery", label: "悬疑推理", biliQuery: "悬疑 推理 有声小说 全集", xmQuery: "悬疑推理 有声小说" },
  { id: "scifi", label: "科幻奇幻", biliQuery: "三体 科幻 有声书 广播剧", xmQuery: "科幻 有声小说" },
  { id: "biography", label: "人物传记", biliQuery: "人物传记 名人传记 有声书", xmQuery: "人物传记" },
  { id: "bedtime", label: "睡前故事", biliQuery: "睡前 听书 文学 朗读", xmQuery: "睡前 故事 电台" },
];

export const AUDIOBOOK_SOURCES: Array<{
  id: Exclude<AudiobookSourceId, "audiobook_rss">;
  name: string;
  badge: string;
}> = [
  { id: "audiobook_bilibili", name: "B 站有声书", badge: "分集全本" },
  { id: "audiobook_ximalaya", name: "喜马拉雅 · 免费", badge: "公开专辑" },
];

export function isAudiobookTrack(track: Track | null | undefined): boolean {
  if (!track) return false;
  if (track.sourceId && track.sourceId.startsWith("audiobook_")) return true;
  if (track.id && track.id.startsWith("ab_")) return true;
  return false;
}

export function getAudiobookBookId(track: Track | null | undefined): string | null {
  if (!track || !isAudiobookTrack(track)) return null;
  const rawBookId = track.rawItem?.bookId;
  if (typeof rawBookId === "string" && rawBookId) return rawBookId;
  // Format: ab_<sourceShort>_<externalId>__<chapterPart>
  const idx = track.id.indexOf("__");
  if (idx > 0) return track.id.slice(0, idx);
  return track.id;
}

export function getAudiobookDescription(track: Track | null | undefined): string {
  const d = track?.rawItem?.description;
  return typeof d === "string" ? d : "";
}

// ---- Helpers ----

let cachedBiliBuvid = "";
const streamCache = new Map<string, { url: string; headers?: Record<string, string>; ts: number }>();

async function getBiliCookie(): Promise<string> {
  if (cachedBiliBuvid) return `buvid3=${cachedBiliBuvid}`;
  try {
    const res = await api.httpRequest({
      url: "https://api.bilibili.com/x/frontend/finger/spi",
      headers: BILI_HEADERS,
      timeoutMs: 8000,
    });
    const parsed = JSON.parse(res.data || "{}");
    const b3 = parsed?.data?.b_3;
    if (typeof b3 === "string" && b3) {
      cachedBiliBuvid = b3;
      return `buvid3=${b3}`;
    }
  } catch {
    // ignore
  }
  return "";
}

function stripHtml(raw: string): string {
  return String(raw || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function parseDurationStr(d: unknown): number {
  if (typeof d === "number" && Number.isFinite(d)) return Math.max(0, d);
  const str = String(d || "").trim();
  if (!str) return 0;
  if (/^\d+(\.\d+)?$/.test(str)) return Number(str);
  const parts = str.split(":").map(Number);
  if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
  if (parts.length === 3) {
    return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  }
  return 0;
}

function hashShort(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// ---- Source 1: Bilibili Audiobooks ----

export async function searchBiliAudiobooks(
  keyword: string,
  page = 1
): Promise<{ items: AudiobookItem[]; isEnd: boolean }> {
  const cookie = await getBiliCookie();
  const headers = cookie ? { ...BILI_HEADERS, Cookie: cookie } : BILI_HEADERS;
  const curPage = Math.max(1, page);
  const res = await api.httpRequest({
    url: "https://api.bilibili.com/x/web-interface/search/type",
    headers,
    params: {
      search_type: "video",
      keyword: keyword.trim(),
      order: "totalrank",
      page: String(curPage),
      page_size: "24",
    },
    timeoutMs: 12000,
  });
  const json = JSON.parse(res.data || "{}");
  const list: Array<Record<string, unknown>> = json?.data?.result || [];
  const numPages = Number(json?.data?.numPages || 0);

  const items: AudiobookItem[] = list
    .filter((it) => it && typeof it.bvid === "string" && it.bvid)
    .map((it) => {
      const bvid = String(it.bvid);
      const dur = parseDurationStr(it.duration);
      return {
        id: `ab_bili_${bvid}`,
        sourceId: "audiobook_bilibili",
        externalId: bvid,
        title: stripHtml(String(it.title || "未命名有声书")),
        author: stripHtml(String(it.author || "B站主播")),
        coverUrl: normalizeRemoteImageUrl(String(it.pic || "")) || undefined,
        description: stripHtml(String(it.description || "")) || undefined,
        duration: dur,
      };
    });

  const isEnd = items.length === 0 || (numPages > 0 && curPage >= Math.min(numPages, 15));
  return { items, isEnd };
}

export async function fetchBiliBookChapters(
  book: AudiobookItem
): Promise<{ chapters: Track[]; description: string; isEnd: boolean }> {
  const cookie = await getBiliCookie();
  const headers = cookie ? { ...BILI_HEADERS, Cookie: cookie } : BILI_HEADERS;
  const res = await api.httpRequest({
    url: "https://api.bilibili.com/x/web-interface/view",
    headers,
    params: { bvid: book.externalId },
    timeoutMs: 12000,
  });
  const json = JSON.parse(res.data || "{}");
  const data = json?.data;
  if (!data) {
    throw new Error(json?.message || "无法获取该书章节信息");
  }

  const cover = normalizeRemoteImageUrl(data.pic || book.coverUrl || "") || null;
  const author = stripHtml(data.owner?.name || book.author || "B站主播");
  const desc = stripHtml(data.desc || book.description || "");
  const pages: Array<Record<string, unknown>> = Array.isArray(data.pages) ? data.pages : [];
  const now = Date.now();

  if (pages.length > 0) {
    const chapters: Track[] = pages.map((p, idx) => {
      const cid = String(p.cid || "");
      const partName = stripHtml(String(p.part || "")) || `第 ${idx + 1} 集`;
      const displayTitle =
        pages.length === 1
          ? book.title
          : /^\s*(第|\d+[.\s、_-])/.test(partName)
          ? partName
          : `${idx + 1}. ${partName}`;
      return {
        id: `${book.id}__p${idx + 1}_${cid}`,
        title: displayTitle,
        artist: author,
        album: book.title,
        duration: Number(p.duration || 0),
        format: "m4a",
        sourceType: "online",
        sourceId: "audiobook_bilibili",
        sourceTrackId: `bili:${book.externalId}:${cid}`,
        coverUrl: cover,
        isFavorite: false,
        playCount: 0,
        addedAt: now,
        rawItem: {
          bookId: book.id,
          bookTitle: book.title,
          description: desc,
          chapterIndex: idx,
          chapterCount: pages.length,
        },
      };
    });
    return { chapters, description: desc, isEnd: true };
  }

  // Fallback single-part video
  const cid = String(data.cid || "");
  return {
    chapters: [
      {
        id: `${book.id}__p1_${cid}`,
        title: book.title,
        artist: author,
        album: book.title,
        duration: Number(data.duration || book.duration || 0),
        format: "m4a",
        sourceType: "online",
        sourceId: "audiobook_bilibili",
        sourceTrackId: `bili:${book.externalId}:${cid}`,
        coverUrl: cover,
        isFavorite: false,
        playCount: 0,
        addedAt: now,
        rawItem: {
          bookId: book.id,
          bookTitle: book.title,
          description: desc,
          chapterIndex: 0,
          chapterCount: 1,
        },
      },
    ],
    description: desc,
    isEnd: true,
  };
}

async function resolveBiliAudiobookStream(sourceTrackId: string): Promise<MediaSourceResult> {
  const cached = streamCache.get(sourceTrackId);
  if (cached && Date.now() - cached.ts < 18 * 60 * 1000) {
    return { url: cached.url, headers: cached.headers, resolvedBy: "B站有声书" };
  }
  const parts = sourceTrackId.split(":");
  const bvid = parts[1];
  let cid = parts[2] || "";
  const cookie = await getBiliCookie();
  const headers = cookie ? { ...BILI_HEADERS, Cookie: cookie } : BILI_HEADERS;

  if (!cid && bvid) {
    const viewRes = await api.httpRequest({
      url: "https://api.bilibili.com/x/web-interface/view",
      headers,
      params: { bvid },
      timeoutMs: 10000,
    });
    const viewJson = JSON.parse(viewRes.data || "{}");
    cid = String(viewJson?.data?.cid || viewJson?.data?.pages?.[0]?.cid || "");
  }
  if (!bvid || !cid) {
    throw new Error("章节标识无效");
  }

  const playRes = await api.httpRequest({
    url: "https://api.bilibili.com/x/player/playurl",
    headers,
    params: {
      bvid,
      cid,
      fnval: "16",
      qn: "64",
    },
    timeoutMs: 12000,
  });
  const playJson = JSON.parse(playRes.data || "{}");
  const dashAudios: Array<Record<string, unknown>> = playJson?.data?.dash?.audio || [];
  let url = "";
  if (dashAudios.length > 0) {
    dashAudios.sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0));
    url = String(dashAudios[0].baseUrl || dashAudios[0].base_url || "");
  }
  if (!url && Array.isArray(playJson?.data?.durl) && playJson.data.durl[0]?.url) {
    url = String(playJson.data.durl[0].url);
  }
  if (!url) {
    throw new Error(playJson?.message || "未获取到 B 站有声书音频流");
  }

  const streamHeaders = { ...BILI_HEADERS };
  streamCache.set(sourceTrackId, { url, headers: streamHeaders, ts: Date.now() });
  return { url, headers: streamHeaders, resolvedBy: "B站有声书" };
}

// ---- Source 2: Ximalaya Public Free Albums ----

export async function searchXimalayaAudiobooks(
  keyword: string,
  page = 1
): Promise<{ items: AudiobookItem[]; isEnd: boolean }> {
  const curPage = Math.max(1, page);
  const res = await api.httpRequest({
    url: "https://www.ximalaya.com/revision/search/main",
    headers: XM_HEADERS,
    params: {
      core: "album",
      kw: keyword.trim(),
      page: String(curPage),
      rows: "20",
      paidFilter: "false",
      spellchecker: "true",
    },
    timeoutMs: 12000,
  });
  const json = JSON.parse(res.data || "{}");
  const docs: Array<Record<string, unknown>> = json?.data?.album?.docs || [];
  const totalPage = Number(json?.data?.album?.totalPage || 1);

  const items: AudiobookItem[] = docs
    .filter((d) => d && d.albumId && !d.isPaid)
    .map((d) => {
      const albumId = String(d.albumId);
      const rawCover = String(d.coverPath || d.cover_path || "");
      return {
        id: `ab_xm_${albumId}`,
        sourceId: "audiobook_ximalaya",
        externalId: albumId,
        title: stripHtml(String(d.title || "未命名专辑")),
        author: stripHtml(String(d.nickname || "喜马拉雅主播")),
        coverUrl: normalizeRemoteImageUrl(rawCover) || undefined,
        description: stripHtml(String(d.intro || "")) || undefined,
        chapterCount: Number(d.tracks || d.trackCount || 0) || undefined,
      };
    });

  return {
    items,
    isEnd: items.length === 0 || curPage >= Math.min(totalPage, 15),
  };
}

export async function fetchXimalayaBookChapters(
  book: AudiobookItem,
  page = 1
): Promise<{ chapters: Track[]; description: string; isEnd: boolean }> {
  const curPage = Math.max(1, page);
  const pageSize = 30;
  const res = await api.httpRequest({
    url: "https://www.ximalaya.com/revision/album/v1/getTracksList",
    headers: XM_HEADERS,
    params: {
      albumId: book.externalId,
      pageNum: String(curPage),
      pageSize: String(pageSize),
      sort: "0",
    },
    timeoutMs: 12000,
  });
  const json = JSON.parse(res.data || "{}");
  const data = json?.data || {};
  const tracksList: Array<Record<string, unknown>> = data.tracks || [];
  const totalCount = Number(data.trackTotalCount || 0);
  const now = Date.now();

  const freeTracks = tracksList.filter((t) => t && t.trackId && !t.isPaid);
  const chapters: Track[] = freeTracks.map((t, idx) => {
    const tid = String(t.trackId);
    const globalIdx = (curPage - 1) * pageSize + idx;
    return {
      id: `${book.id}__t${tid}`,
      title: stripHtml(String(t.title || `第 ${globalIdx + 1} 集`)),
      artist: book.author || "喜马拉雅主播",
      album: book.title,
      duration: Number(t.duration || 0),
      format: "m4a",
      sourceType: "online",
      sourceId: "audiobook_ximalaya",
      sourceTrackId: `xm:${tid}`,
      coverUrl: normalizeRemoteImageUrl(book.coverUrl || "") || null,
      isFavorite: false,
      playCount: 0,
      addedAt: now,
      rawItem: {
        bookId: book.id,
        bookTitle: book.title,
        description: book.description || "",
        chapterIndex: globalIdx,
        chapterCount: totalCount || undefined,
      },
    };
  });

  const isEnd =
    tracksList.length < pageSize ||
    (totalCount > 0 && curPage * pageSize >= totalCount);
  return {
    chapters,
    description: book.description || "",
    isEnd,
  };
}

async function resolveXimalayaAudioStream(sourceTrackId: string): Promise<MediaSourceResult> {
  const cached = streamCache.get(sourceTrackId);
  if (cached && Date.now() - cached.ts < 18 * 60 * 1000) {
    return { url: cached.url, headers: cached.headers, resolvedBy: "喜马拉雅免费源" };
  }
  const tid = sourceTrackId.replace(/^xm:/, "").trim();
  if (!tid) throw new Error("喜马拉雅章节 ID 无效");

  const res = await api.httpRequest({
    url: "https://www.ximalaya.com/revision/play/v1/audio",
    headers: XM_HEADERS,
    params: { id: tid, ptype: "1" },
    timeoutMs: 12000,
  });
  const json = JSON.parse(res.data || "{}");
  const src = json?.data?.src;
  if (typeof src !== "string" || !src) {
    throw new Error("该章节为 VIP 付费内容或暂不可播放");
  }
  const normalizedUrl = src.startsWith("//") ? `https:${src}` : src;
  const streamHeaders = { "User-Agent": UA, Referer: "https://www.ximalaya.com/" };
  streamCache.set(sourceTrackId, { url: normalizedUrl, headers: streamHeaders, ts: Date.now() });
  return { url: normalizedUrl, headers: streamHeaders, resolvedBy: "喜马拉雅免费源" };
}

// ---- Source 3: Open Podcast / Audiobook RSS Feeds ----

function firstTagText(parent: Element, tags: string[]): string {
  for (const tag of tags) {
    const el = parent.getElementsByTagName(tag)[0];
    if (el && el.textContent) {
      return el.textContent.trim();
    }
  }
  return "";
}

export async function fetchRssAudiobook(
  rssUrl: string
): Promise<{ feed: AudiobookRssFeed; book: AudiobookItem; chapters: Track[] }> {
  const cleanUrl = rssUrl.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error("请输入以 http:// 或 https:// 开头的有效 RSS 订阅链接");
  }
  const res = await api.httpRequest({
    url: cleanUrl,
    headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, */*" },
    timeoutMs: 15000,
  });
  if (res.status < 200 || res.status >= 400 || !res.data) {
    throw new Error(`RSS 请求失败 (HTTP ${res.status})`);
  }

  const doc = new DOMParser().parseFromString(res.data, "text/xml");
  const channel = doc.getElementsByTagName("channel")[0];
  if (!channel) {
    throw new Error("未解析到有效的 RSS <channel> 内容");
  }

  const title = stripHtml(firstTagText(channel, ["title"])) || "RSS 有声节目";
  const author =
    stripHtml(firstTagText(channel, ["itunes:author", "author", "managingEditor"])) || "播客主播";
  const description = stripHtml(firstTagText(channel, ["description", "itunes:summary"]));

  let coverUrl = "";
  const itunesImg = channel.getElementsByTagName("itunes:image")[0];
  if (itunesImg?.getAttribute("href")) {
    coverUrl = itunesImg.getAttribute("href") || "";
  } else {
    const imgNode = channel.getElementsByTagName("image")[0];
    if (imgNode) {
      coverUrl = firstTagText(imgNode, ["url"]);
    }
  }
  const normCover = normalizeRemoteImageUrl(coverUrl) || undefined;

  const bookId = `ab_rss_${hashShort(cleanUrl)}`;
  const itemNodes = Array.from(channel.getElementsByTagName("item"));
  const now = Date.now();

  const chapters: Track[] = [];
  itemNodes.forEach((node, idx) => {
    const enc = node.getElementsByTagName("enclosure")[0];
    const audioUrl = enc?.getAttribute("url") || "";
    if (!audioUrl) return;
    const epTitle = stripHtml(firstTagText(node, ["title"])) || `第 ${idx + 1} 期`;
    const epDesc = stripHtml(firstTagText(node, ["description", "itunes:summary", "content:encoded"]));
    const epDur = parseDurationStr(firstTagText(node, ["itunes:duration"]));
    const epImg =
      normalizeRemoteImageUrl(
        node.getElementsByTagName("itunes:image")[0]?.getAttribute("href") || ""
      ) ||
      normCover ||
      null;

    chapters.push({
      id: `${bookId}__ep${idx}_${hashShort(audioUrl)}`,
      title: epTitle,
      artist: author,
      album: title,
      duration: epDur,
      format: "mp3",
      sourceType: "online",
      sourceId: "audiobook_rss",
      sourceTrackId: `rss:${audioUrl}`,
      coverUrl: epImg,
      isFavorite: false,
      playCount: 0,
      addedAt: now,
      rawItem: {
        bookId,
        bookTitle: title,
        description: epDesc || description,
        chapterIndex: idx,
        chapterCount: itemNodes.length,
      },
    });
  });

  if (chapters.length === 0) {
    throw new Error("该 RSS 源中未找到可播放的音频 <enclosure> 条目");
  }

  const book: AudiobookItem = {
    id: bookId,
    sourceId: "audiobook_rss",
    externalId: cleanUrl,
    title,
    author,
    coverUrl: normCover,
    description,
    chapterCount: chapters.length,
  };

  const feed: AudiobookRssFeed = {
    id: bookId,
    title,
    url: cleanUrl,
    author,
    coverUrl: normCover,
    description,
    addedAt: now,
  };

  return { feed, book, chapters };
}

// ---- Unified Dispatchers ----

export async function searchAudiobooks(
  sourceId: Exclude<AudiobookSourceId, "audiobook_rss">,
  keyword: string,
  page = 1
): Promise<{ items: AudiobookItem[]; isEnd: boolean }> {
  if (sourceId === "audiobook_ximalaya") {
    return searchXimalayaAudiobooks(keyword, page);
  }
  return searchBiliAudiobooks(keyword, page);
}

export async function fetchAudiobookChapters(
  book: AudiobookItem,
  page = 1
): Promise<{ chapters: Track[]; description: string; isEnd: boolean }> {
  if (book.sourceId === "audiobook_ximalaya") {
    return fetchXimalayaBookChapters(book, page);
  }
  if (book.sourceId === "audiobook_rss") {
    const res = await fetchRssAudiobook(book.externalId);
    return { chapters: res.chapters, description: res.book.description || "", isEnd: true };
  }
  return fetchBiliBookChapters(book);
}

export async function resolveAudiobookMediaSource(track: Track): Promise<MediaSourceResult> {
  const key = track.sourceTrackId || "";
  if (key.startsWith("bili:") || track.sourceId === "audiobook_bilibili") {
    return resolveBiliAudiobookStream(key);
  }
  if (key.startsWith("xm:") || track.sourceId === "audiobook_ximalaya") {
    return resolveXimalayaAudioStream(key);
  }
  if (key.startsWith("rss:") || track.sourceId === "audiobook_rss") {
    const directUrl = key.replace(/^rss:/, "").trim();
    if (!directUrl) throw new Error("RSS 音频直链无效");
    return {
      url: directUrl,
      headers: { "User-Agent": UA },
      resolvedBy: "RSS 播客源",
    };
  }
  throw new Error("不支持的有声书源类型");
}

// ---- Local TXT E-Book Chapter Parser ----

const CHAPTER_HEADING_RE =
  /^\s*(?:第[零一二三四五六七八九十百千万两0-9]{1,8}[章回节卷集部篇][^\n]{0,42}|(?:楔子|序章|序言|引言|前言|番外|尾声|终章|后记)[^\n]{0,30}|Chapter\s+\d+[^\n]{0,42})\s*$/i;

export function parseTxtBookChapters(rawText: string): ParsedTxtChapter[] {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const chapters: ParsedTxtChapter[] = [];

  let currentTitle = "正文开始";
  let buf: string[] = [];

  const flush = () => {
    const body = buf.join("\n").trim();
    if (body.length > 0) {
      chapters.push({
        index: chapters.length,
        title: currentTitle,
        content: body,
      });
    }
    buf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0 && trimmed.length <= 54 && CHAPTER_HEADING_RE.test(trimmed)) {
      flush();
      currentTitle = trimmed;
    } else {
      buf.push(line);
    }
  }
  flush();

  // If no headings were detected and text is long, split neatly into ~4000-char readable chunks
  if (chapters.length <= 1 && normalized.trim().length > 5000) {
    const text = normalized.trim();
    const chunked: ParsedTxtChapter[] = [];
    const CHUNK_SIZE = 4200;
    let pos = 0;
    while (pos < text.length) {
      let end = Math.min(text.length, pos + CHUNK_SIZE);
      if (end < text.length) {
        const nl = text.indexOf("\n", end - 250);
        if (nl > pos + 1000 && nl < end + 300) {
          end = nl + 1;
        }
      }
      chunked.push({
        index: chunked.length,
        title: `第 ${chunked.length + 1} 节`,
        content: text.slice(pos, end).trim(),
      });
      pos = end;
    }
    return chunked;
  }

  return chapters;
}

function chineseNumToInt(str: string): number | null {
  if (/^\d+$/.test(str)) return Number(str);
  const map: Record<string, number> = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  let total = 0;
  let current = 0;
  for (const ch of str) {
    if (ch in map) {
      current = map[ch];
    } else if (ch === "十") {
      total += (current || 1) * 10;
      current = 0;
    } else if (ch === "百") {
      total += (current || 1) * 100;
      current = 0;
    } else if (ch === "千") {
      total += (current || 1) * 1000;
      current = 0;
    } else {
      return null;
    }
  }
  total += current;
  return total > 0 ? total : null;
}

export function guessMatchingTxtChapter(
  chapters: ParsedTxtChapter[],
  audioTitle: string,
  audioIndex: number
): number {
  if (chapters.length === 0) return 0;
  // 1. Try matching explicit chapter number from audio title (e.g. "第12集" / "第十二回" / "012")
  const m = audioTitle.match(/第([零一二三四五六七八九十百千万两0-9]+)[章回节集话讲]/);
  const num = m ? chineseNumToInt(m[1]) : null;
  if (num !== null) {
    const exact = chapters.findIndex((c) => {
      const cm = c.title.match(/第([零一二三四五六七八九十百千万两0-9]+)[章回节卷集]/);
      return cm ? chineseNumToInt(cm[1]) === num : false;
    });
    if (exact >= 0) return exact;
    if (num - 1 >= 0 && num - 1 < chapters.length) return num - 1;
  }
  // 2. Fallback to same 0-based index
  return Math.max(0, Math.min(chapters.length - 1, audioIndex));
}
