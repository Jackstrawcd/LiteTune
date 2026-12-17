import type { PluginRecord } from "../types/music";

/**
 * Built-in full-length open/public music plugins written in standard MusicFree
 * `IPluginDefine` CommonJS format. Every track resolves to full-length audio (no 30s previews).
 */

const BILIBILI_FULL_MUSIC_CODE = `
const axios = require("axios");

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const BASE_HEADERS = {
  "User-Agent": UA,
  "Referer": "https://www.bilibili.com/",
};

let cachedBuvid = "";
const mediaUrlCache = new Map();

async function getCookieHeader() {
  if (cachedBuvid) return "buvid3=" + cachedBuvid;
  try {
    const res = await axios.get("https://api.bilibili.com/x/frontend/finger/spi", {
      headers: BASE_HEADERS,
    });
    const b3 = res.data && res.data.data && res.data.data.b_3;
    if (b3) {
      cachedBuvid = b3;
      return "buvid3=" + b3;
    }
  } catch (e) {}
  return "";
}

function cleanTitle(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function normalizePic(pic) {
  if (!pic) return "";
  if (pic.startsWith("//")) return "https:" + pic;
  if (pic.startsWith("http://")) return pic.replace("http://", "https://");
  return pic;
}

function parseDurationStr(d) {
  if (typeof d === "number") return d;
  const parts = String(d || "0").split(":").map(Number);
  if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
  if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  return Number(d) || 0;
}

async function searchMusicVideos(keyword, page, order, pageSize) {
  const cookie = await getCookieHeader();
  const headers = Object.assign({}, BASE_HEADERS, cookie ? { Cookie: cookie } : {});
  const curPage = Math.max(1, Number(page || 1));
  const size = Math.min(50, Math.max(20, Number(pageSize || 36)));
  const res = await axios.get("https://api.bilibili.com/x/web-interface/search/type", {
    headers,
    params: {
      search_type: "video",
      keyword: keyword,
      tids: "3",
      order: order || "totalrank",
      page: String(curPage),
      page_size: String(size),
    },
  });
  const payload = (res.data && res.data.data) || {};
  const list = payload.result || [];
  const numPages = Number(payload.numPages || 0);
  const items = list
    .filter((it) => it && it.bvid)
    .map((it) => ({
      id: it.bvid,
      bvid: it.bvid,
      aid: it.aid,
      title: cleanTitle(it.title),
      artist: cleanTitle(it.author || "B站音乐人"),
      album: it.typename || "B站音乐",
      duration: parseDurationStr(it.duration),
      artwork: normalizePic(it.pic),
    }));
  const isEnd =
    items.length === 0 ||
    (numPages > 0 ? curPage >= Math.min(numPages, 25) : items.length < Math.floor(size * 0.6)) ||
    curPage >= 25;
  return { items, isEnd };
}

module.exports = {
  platform: "B站音乐 · 免费全曲",
  version: "2.2.0",
  author: "LiteTune 内置全曲源",
  supportedSearchType: ["music"],

  async search(query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    const res = await searchMusicVideos(query, page || 1, "totalrank", 40);
    return {
      isEnd: res.isEnd,
      data: res.items,
    };
  },

  async getTopLists() {
    return [
      {
        title: "B站音乐区实时热榜（完整全曲 Top 100）",
        data: [
          { id: "rank-3", title: "音乐区综合热榜", description: "全站最热音乐完整音频 Top 100", kind: "rank", rid: 3 },
          { id: "rank-31", title: "热门翻唱榜", description: "高人气翻唱完整版 Top 100", kind: "rank", rid: 31 },
          { id: "rank-28", title: "原创音乐热榜", description: "最新热门原创全曲 Top 100", kind: "rank", rid: 28 },
          { id: "rank-29", title: "音乐现场 Live 榜", description: "演唱会与高质量现场版 Top 100", kind: "rank", rid: 29 },
          { id: "rank-193", title: "MV 热播榜", description: "热门官方 MV 完整音轨 Top 100", kind: "rank", rid: 193 },
          { id: "rank-59", title: "乐器演奏榜", description: "钢琴/吉他/古风器乐纯享 Top 100", kind: "rank", rid: 59 },
          { id: "rank-130", title: "音乐综合精选榜", description: "热门歌单、电台与混音 Top 100", kind: "rank", rid: 130 },
        ],
      },
      {
        title: "开车与场景热歌精选（支持无限翻页加载）",
        data: [
          { id: "scene-car", title: "开车必听 · 车载热歌", description: "驾驶通勤高燃流行金曲", kind: "search", query: "车载音乐 热门歌曲 完整版", order: "click" },
          { id: "scene-cn-pop", title: "华语流行热歌精选", description: "高人气华语流行单曲", kind: "search", query: "华语流行 热歌 无损", order: "click" },
          { id: "scene-new", title: "新歌热歌速递", description: "近期热门刷屏新歌全曲", kind: "search", query: "热门新歌 流行歌曲 完整版", order: "pubdate" },
          { id: "scene-canto", title: "粤语经典怀旧金曲", description: "经典港乐高音质全曲", kind: "search", query: "粤语经典歌曲 完整版", order: "click" },
          { id: "scene-retro", title: "80/90后经典怀旧老歌", description: "一代人的青春回忆金曲", kind: "search", query: "80后 90后 经典老歌 完整版", order: "click" },
          { id: "scene-west", title: "欧美流行热歌榜", description: "全球热播欧美金曲全曲", kind: "search", query: "欧美流行热歌 完整版", order: "click" },
          { id: "scene-dj", title: "高速提神 · 车载 DJ 电音", description: "节奏感强、适合高速驾驶", kind: "search", query: "车载DJ 劲爆 电音", order: "click" },
          { id: "scene-folk", title: "深夜民谣与治愈情歌", description: "夜间驾驶舒缓人声", kind: "search", query: "民谣 治愈歌曲 完整版", order: "click" },
          { id: "scene-jay", title: "华语天王经典现场合集", description: "周杰伦/陈奕迅/林俊杰经典", kind: "search", query: "周杰伦 林俊杰 陈奕迅 完整版", order: "click" },
          { id: "scene-guofeng", title: "古风国风音乐精选", description: "国风戏腔与古风人声", kind: "search", query: "古风歌曲 国风音乐 完整版", order: "click" },
          { id: "scene-jpkr", title: "日韩流行与动漫热歌", description: "日语/韩语/ACG 热门全曲", kind: "search", query: "日语 热门歌曲 完整版", order: "click" },
          { id: "scene-lofi", title: "轻音乐 · 钢琴与 Lo-Fi", description: "无干扰纯音乐歌单", kind: "search", query: "纯音乐 钢琴 LoFi 轻音乐", order: "click" },
        ],
      },
    ];
  },

  async getTopListDetail(topListItem, page) {
    if (topListItem.kind === "rank") {
      const res = await axios.get("https://api.bilibili.com/x/web-interface/ranking/v2", {
        headers: BASE_HEADERS,
        params: { rid: String(topListItem.rid || 3), type: "all" },
      });
      const list = (res.data && res.data.data && res.data.data.list) || [];
      const musicList = list
        .filter((it) => it && it.bvid && (it.duration || 0) >= 45)
        .map((it) => ({
          id: it.bvid,
          bvid: it.bvid,
          cid: it.cid,
          title: cleanTitle(it.title),
          artist: cleanTitle((it.owner && it.owner.name) || "B站音乐人"),
          album: it.tname || "B站热榜",
          duration: Number(it.duration || 0),
          artwork: normalizePic(it.pic),
        }));
      return { isEnd: true, topListItem, musicList };
    }

    const res = await searchMusicVideos(
      topListItem.query || "华语热歌",
      page || 1,
      topListItem.order || "click",
      40
    );
    return { isEnd: res.isEnd, topListItem, musicList: res.items };
  },

  async getRecommendSheetTags() {
    return {
      pinned: [
        { id: "开车歌单", title: "开车热歌" },
        { id: "华语热歌合集", title: "华语流行" },
        { id: "80后90后经典老歌合集", title: "怀旧老歌" },
        { id: "粤语经典歌单", title: "粤语经典" },
        { id: "欧美热歌歌单", title: "欧美金曲" },
        { id: "周杰伦歌曲合集", title: "周杰伦" },
        { id: "陈奕迅歌曲合集", title: "陈奕迅" },
        { id: "林俊杰歌曲合集", title: "林俊杰" },
        { id: "邓紫棋歌曲合集", title: "邓紫棋" },
        { id: "薛之谦歌曲合集", title: "薛之谦" },
        { id: "许嵩歌曲合集", title: "许嵩" },
        { id: "抖音热歌歌单", title: "热歌合集" },
        { id: "车载DJ串烧", title: "车载DJ" },
        { id: "民谣歌单", title: "民谣治愈" },
        { id: "古风音乐合集", title: "古风国风" },
        { id: "纯音乐歌单", title: "纯音乐" },
        { id: "日韩热门歌曲合集", title: "日韩流行" },
        { id: "动漫音乐合集", title: "ACG动漫" },
      ],
      data: [],
    };
  },

  async getRecommendSheetsByTag(tag, page) {
    const kw = (tag && (tag.id || tag.title)) || "华语热歌合集";
    const res = await searchMusicVideos(kw, page || 1, "stow", 36);
    return {
      isEnd: res.isEnd,
      data: res.items.map((it) => ({
        id: it.bvid,
        bvid: it.bvid,
        title: it.title,
        artist: it.artist,
        artwork: it.artwork,
        description: "UP主：" + it.artist + "（点击展开合集分P或相似电台）",
      })),
    };
  },

  async getMusicSheetInfo(sheetItem) {
    const bvid = sheetItem.bvid || sheetItem.id;
    const res = await axios.get("https://api.bilibili.com/x/web-interface/view", {
      headers: BASE_HEADERS,
      params: { bvid },
    });
    const info = res.data && res.data.data;
    if (!info) return { isEnd: true, musicList: [] };

    const cover = normalizePic(info.pic);
    const author = cleanTitle((info.owner && info.owner.name) || sheetItem.artist || "B站音乐人");
    const pages = Array.isArray(info.pages) ? info.pages : [];

    // Multi-part video -> expand every part into an individual track!
    if (pages.length > 1) {
      return {
        isEnd: true,
        musicList: pages.map((p) => ({
          id: bvid + "_p" + p.cid,
          bvid,
          cid: p.cid,
          title: cleanTitle(p.part || info.title),
          artist: author,
          album: cleanTitle(info.title),
          duration: Number(p.duration || 0),
          artwork: cover,
        })),
      };
    }

    // If part of a UGC season/collection, expand the whole collection!
    const season = info.ugc_season;
    if (season && Array.isArray(season.sections) && season.sections.length > 0) {
      const eps = [];
      for (const sec of season.sections) {
        if (Array.isArray(sec.episodes)) {
          for (const ep of sec.episodes) {
            eps.push({
              id: (ep.bvid || bvid) + "_" + (ep.cid || ""),
              bvid: ep.bvid || bvid,
              cid: ep.cid,
              title: cleanTitle(ep.title || (ep.arc && ep.arc.title) || info.title),
              artist: author,
              album: cleanTitle(season.title || info.title),
              duration: Number((ep.arc && ep.arc.duration) || (ep.page && ep.page.duration) || 0),
              artwork: normalizePic((ep.arc && ep.arc.pic) || cover),
            });
          }
        }
      }
      if (eps.length > 0) {
        return { isEnd: true, musicList: eps };
      }
    }

    // Single track video -> also fetch related music recommendations for a full playable list
    const baseTrack = {
      id: bvid,
      bvid,
      cid: info.cid,
      title: cleanTitle(info.title),
      artist: author,
      album: info.tname || "B站音乐",
      duration: Number(info.duration || 0),
      artwork: cover,
    };
    try {
      const rel = await axios.get("https://api.bilibili.com/x/web-interface/archive/related", {
        headers: BASE_HEADERS,
        params: { bvid },
      });
      const relList = (rel.data && rel.data.data) || [];
      const extra = relList
        .filter((r) => r && r.bvid && (r.duration || 0) >= 60)
        .map((r) => ({
          id: r.bvid,
          bvid: r.bvid,
          cid: r.cid,
          title: cleanTitle(r.title),
          artist: cleanTitle((r.owner && r.owner.name) || "B站音乐人"),
          album: r.tname || "相似推荐",
          duration: Number(r.duration || 0),
          artwork: normalizePic(r.pic),
        }));
      return { isEnd: true, musicList: [baseTrack].concat(extra) };
    } catch (e) {
      return { isEnd: true, musicList: [baseTrack] };
    }
  },

  async getMediaSource(musicItem) {
    const bvid = musicItem.bvid || String(musicItem.id || "").split("_")[0];
    const cacheKey = bvid + "_" + (musicItem.cid || "");
    const cached = mediaUrlCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 15 * 60 * 1000) {
      return cached.val;
    }

    let cid = musicItem.cid;
    if (!cid) {
      const viewRes = await axios.get("https://api.bilibili.com/x/web-interface/view", {
        headers: BASE_HEADERS,
        params: { bvid },
      });
      cid = viewRes.data && viewRes.data.data && viewRes.data.data.cid;
    }
    if (!cid) throw new Error("未获取到 B站音频 cid");

    const playRes = await axios.get("https://api.bilibili.com/x/player/playurl", {
      headers: BASE_HEADERS,
      params: {
        bvid,
        cid: String(cid),
        fnval: "16",
        qn: "80",
      },
    });
    const dash = playRes.data && playRes.data.data && playRes.data.data.dash;
    const audios = (dash && dash.audio) || [];
    if (audios.length > 0) {
      audios.sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
      const best = audios[0];
      const candidates = []
        .concat(best.backupUrl || [])
        .concat(best.backup_url || [])
        .concat([best.baseUrl, best.base_url])
        .filter(Boolean);
      // Prefer official UPOS CDN nodes over P2P mcdn nodes (mcdn often rejects Range/HEAD)
      const url =
        candidates.find((u) => u.includes("upos-")) ||
        candidates.find((u) => !u.includes("mcdn.bilivideo")) ||
        candidates[0];
      if (url) {
        const val = { url, headers: BASE_HEADERS };
        mediaUrlCache.set(cacheKey, { ts: Date.now(), val });
        return val;
      }
    }
    const durl = playRes.data && playRes.data.data && playRes.data.data.durl;
    if (Array.isArray(durl) && durl[0] && durl[0].url) {
      const val = { url: durl[0].url, headers: BASE_HEADERS };
      mediaUrlCache.set(cacheKey, { ts: Date.now(), val });
      return val;
    }
    throw new Error("未找到可播放的 B站音频流");
  },
};
`;

export interface DefaultSubscriptionSpec {
  name: string;
  url: string;
  autoSyncOnBoot: boolean;
}

/**
 * Verified domestic direct-access (no VPN needed) MusicFree plugins.json subscriptions.
 */
export const DEFAULT_DOMESTIC_SUBSCRIPTIONS: DefaultSubscriptionSpec[] = [
  {
    name: "Keep-Alive 综合音源（网易/酷我/酷狗热榜与歌词 · CDN 直连）",
    url: "https://fastly.jsdelivr.net/gh/Huibq/keep-alive/Music_Free/myPlugins.json",
    autoSyncOnBoot: true,
  },
  {
    name: "MusicFree 官方 Gitee 源（歌词等辅助插件 · 直连）",
    url: "https://gitee.com/maotoumao/MusicFreePlugins/raw/master/plugins.json",
    autoSyncOnBoot: false,
  },
];

/**
 * Known login-only, VPN-only, Cloudflare-blocked, dead, or duplicate community plugins
 * that should be excluded from default subscription syncs and cleaned up automatically.
 */
const BLOCKED_DEFAULT_PLUGIN_REGEX =
  /蓝奏云|lanzou|audiomack|\budio\b|猫耳|maoer|阿里云盘|aliyundrive|aliyun|webdav|navidrome|alist|youtube|internet\s*archive|歌曲宝|gequbao|快手|kuaishou|音悦台|yinyuetai|小秋|小蜜|5sing|千千|suno|喜马拉雅|蜻蜓|懒人听书|音乐磁场|hifini|myfreemp3|2t58|夸克|百度网盘|pikpak|spotify|soundcloud|deezer|tidal/i;

const DUPLICATE_BILIBILI_REGEX = /^(bilibili|哔哩哔哩|b站|b站音频|b站音乐)$/i;

export function isBlockedDefaultPlugin(
  name?: string | null,
  url?: string | null,
  pluginId?: string | null
): boolean {
  if (pluginId === "builtin_bilibili_music") return false;
  if (pluginId === "builtin_archive_org") return true;
  const n = (name || "").trim();
  const u = (url || "").trim();
  if (n && (BLOCKED_DEFAULT_PLUGIN_REGEX.test(n) || DUPLICATE_BILIBILI_REGEX.test(n))) {
    return true;
  }
  if (
    u &&
    (BLOCKED_DEFAULT_PLUGIN_REGEX.test(u) || /\/(bilibili|bili)(\/|\.js|$)/i.test(u))
  ) {
    return true;
  }
  return false;
}

export const OBSOLETE_SUBSCRIPTION_PATTERNS = [
  /musicfreepluginshub\.2020818\.xyz/i,
  /gitee\.com\/.*alist/i,
];

export function getBuiltinPlugins(): PluginRecord[] {
  const now = Date.now();
  return [
    {
      id: "builtin_bilibili_music",
      name: "B站音乐 · 免费全曲",
      version: "2.2.0",
      author: "LiteTune 内置全曲源",
      sourceUrl: null,
      subscriptionId: null,
      code: BILIBILI_FULL_MUSIC_CODE.trim(),
      enabled: true,
      priority: 5,
      updatedAt: now,
    },
  ];
}
