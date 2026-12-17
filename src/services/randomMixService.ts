import { isBlockedDefaultPlugin } from "../plugins/builtins";
import {
  fetchPluginRecommendSheets,
  fetchPluginSheetTags,
  fetchPluginSheetTracks,
  fetchPluginTopListDetail,
  fetchPluginTopLists,
  isPluginMediaCooledDown,
  type LoadedPlugin,
} from "./pluginRuntime";
import type { SheetItem, SheetTag, TopListItem, Track } from "../types/music";

export type RandomMixMood = "all" | "drive" | "retro" | "chill" | "pop";
export type RandomMixStyle = "blend" | "single";

export interface RandomMixMoodOption {
  id: RandomMixMood;
  label: string;
  hint: string;
  keywords: string[];
}

export const RANDOM_MIX_MOODS: RandomMixMoodOption[] = [
  {
    id: "all",
    label: "全网盲盒",
    hint: "不设限，跨榜单与歌单随机碰撞",
    keywords: [],
  },
  {
    id: "drive",
    label: "开车提神",
    hint: "车载热歌、DJ电音、节奏动感",
    keywords: ["开车", "车载", "dj", "电音", "高速", "提神", "燃", "运动", "舞曲", "欧美"],
  },
  {
    id: "retro",
    label: "经典怀旧",
    hint: "80/90老歌、粤语港乐、华语天王",
    keywords: ["经典", "怀旧", "老歌", "粤语", "80", "90", "周杰伦", "陈奕迅", "林俊杰", "天王", "许嵩"],
  },
  {
    id: "chill",
    label: "深夜治愈",
    hint: "民谣治愈、钢琴纯音乐、古风轻享",
    keywords: ["民谣", "治愈", "轻音乐", "钢琴", "纯音乐", "古风", "国风", "lofi", "乐器", "深夜", "舒缓"],
  },
  {
    id: "pop",
    label: "热门流行",
    hint: "实时热榜、华语新歌、高人气翻唱",
    keywords: ["热榜", "流行", "热歌", "新歌", "翻唱", "原创", "mv", "抖音", "日韩", "动漫", "现场", "live"],
  },
];

export interface RandomMixSourceBadge {
  title: string;
  pluginName: string;
  kind: "chart" | "sheet";
  pickedCount: number;
}

export interface RandomMixResult {
  id: string;
  title: string;
  subtitle: string;
  mood: RandomMixMood;
  style: RandomMixStyle;
  tracks: Track[];
  sources: RandomMixSourceBadge[];
  collageCovers: string[];
  createdAt: number;
}

interface CatalogEntry {
  topLists: TopListItem[];
  sheetTags: SheetTag[];
  fetchedAt: number;
}

type CandidateItem =
  | {
      key: string;
      kind: "chart";
      plugin: LoadedPlugin;
      chart: TopListItem;
      label: string;
    }
  | {
      key: string;
      kind: "sheet-tag";
      plugin: LoadedPlugin;
      tag: SheetTag;
      label: string;
    };

const CATALOG_TTL_MS = 15 * 60 * 1000;
const catalogCache = new Map<string, CatalogEntry>();
const recentSourceKeys: string[] = [];
const MAX_RECENT_KEYS = 10;

function shuffleArray<T>(input: T[]): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function recordRecentKey(key: string): void {
  const idx = recentSourceKeys.indexOf(key);
  if (idx >= 0) recentSourceKeys.splice(idx, 1);
  recentSourceKeys.push(key);
  while (recentSourceKeys.length > MAX_RECENT_KEYS) {
    recentSourceKeys.shift();
  }
}

function matchesMood(label: string, mood: RandomMixMood): boolean {
  if (mood === "all") return true;
  const spec = RANDOM_MIX_MOODS.find((m) => m.id === mood);
  if (!spec || spec.keywords.length === 0) return true;
  const lower = label.toLowerCase();
  return spec.keywords.some((kw) => lower.includes(kw.toLowerCase()));
}

async function getPluginCatalog(plugin: LoadedPlugin): Promise<CatalogEntry> {
  const now = Date.now();
  const cached = catalogCache.get(plugin.record.id);
  if (cached && now - cached.fetchedAt < CATALOG_TTL_MS) {
    return cached;
  }

  const [listsRes, tagsRes] = await Promise.allSettled([
    plugin.capabilities.topLists ? fetchPluginTopLists(plugin) : Promise.resolve([]),
    plugin.capabilities.sheets ? fetchPluginSheetTags(plugin) : Promise.resolve([]),
  ]);

  const topLists: TopListItem[] = [];
  if (listsRes.status === "fulfilled") {
    for (const g of listsRes.value) {
      if (Array.isArray(g.data)) {
        topLists.push(...g.data);
      }
    }
  }

  const sheetTags: SheetTag[] =
    tagsRes.status === "fulfilled" && Array.isArray(tagsRes.value) ? tagsRes.value : [];

  const entry: CatalogEntry = { topLists, sheetTags, fetchedAt: now };
  if (topLists.length > 0 || sheetTags.length > 0) {
    catalogCache.set(plugin.record.id, entry);
  }
  return entry;
}

async function fetchCandidateTracks(
  candidate: CandidateItem,
  favoriteIds: Set<string>
): Promise<{
  sourceTitle: string;
  pluginName: string;
  kind: "chart" | "sheet";
  cover?: string;
  tracks: Track[];
}> {
  if (candidate.kind === "chart") {
    // For searchable scene charts, sometimes pick page 1 or 2 for variety
    const rawKind = (candidate.chart.raw as Record<string, unknown> | undefined)?.kind;
    const page = rawKind === "search" ? (Math.random() < 0.65 ? 1 : 2) : 1;
    let res = await fetchPluginTopListDetail(candidate.plugin, candidate.chart, page, favoriteIds);
    if (res.items.length === 0 && page > 1) {
      res = await fetchPluginTopListDetail(candidate.plugin, candidate.chart, 1, favoriteIds);
    }
    return {
      sourceTitle: candidate.chart.title,
      pluginName: candidate.plugin.record.name,
      kind: "chart",
      cover: candidate.chart.coverImg,
      tracks: res.items,
    };
  }

  // Sheet tag -> fetch a random page of sheets, pick one random sheet, then fetch its tracks
  const sheetPage = Math.random() < 0.7 ? 1 : 2;
  let sheetsRes = await fetchPluginRecommendSheets(candidate.plugin, candidate.tag, sheetPage);
  if (sheetsRes.items.length === 0 && sheetPage > 1) {
    sheetsRes = await fetchPluginRecommendSheets(candidate.plugin, candidate.tag, 1);
  }
  if (sheetsRes.items.length === 0) {
    return {
      sourceTitle: candidate.tag.title,
      pluginName: candidate.plugin.record.name,
      kind: "sheet",
      tracks: [],
    };
  }

  // Pick a random sheet among top results (preferring ones not recently picked)
  const shuffledSheets = shuffleArray(sheetsRes.items);
  const pickedSheet: SheetItem =
    shuffledSheets.find((s) => !recentSourceKeys.includes(`sheet:${candidate.plugin.record.id}:${s.id}`)) ||
    shuffledSheets[0];

  recordRecentKey(`sheet:${candidate.plugin.record.id}:${pickedSheet.id}`);
  const tracksRes = await fetchPluginSheetTracks(candidate.plugin, pickedSheet, 1, favoriteIds);
  return {
    sourceTitle: pickedSheet.title || candidate.tag.title,
    pluginName: candidate.plugin.record.name,
    kind: "sheet",
    cover: pickedSheet.coverImg,
    tracks: tracksRes.items,
  };
}

function buildMixTitle(
  mood: RandomMixMood,
  style: RandomMixStyle,
  sources: RandomMixSourceBadge[]
): { title: string; subtitle: string } {
  const moodObj = RANDOM_MIX_MOODS.find((m) => m.id === mood) || RANDOM_MIX_MOODS[0];
  if (style === "single" && sources.length === 1) {
    return {
      title: sources[0].title,
      subtitle: `摇一摇盲盒 · 来自「${sources[0].pluginName}」的随机整单`,
    };
  }

  const blendTitlesByMood: Record<RandomMixMood, string[]> = {
    all: ["随心拼盘 · 跨单灵感混搭", "今日盲盒 · 随机精选电台", "随心漫游 · 多单碰撞精选"],
    drive: ["车载盲盒 · 驾驶提神拼盘", "公路电台 · 开车随心混搭", "高速节奏 · 随心燃曲拼盘"],
    retro: ["时光盲盒 · 经典怀旧混搭", "老歌电台 · 岁月金曲拼盘", "记忆回声 · 经典随心精选"],
    chill: ["夜色盲盒 · 治愈轻享拼盘", "慢听电台 · 舒缓人声混搭", "微风随心 · 治愈私藏精选"],
    pop: ["热歌盲盒 · 流行前沿拼盘", "榜单混搭 · 热门好歌随心听", "此刻热播 · 流行灵感拼盘"],
  };
  const titles = blendTitlesByMood[mood] || blendTitlesByMood.all;
  const title = titles[Math.floor(Math.random() * titles.length)];
  const names = sources.map((s) => s.title).join(" + ");
  return {
    title,
    subtitle: `${moodObj.label} · 融合 ${sources.length} 份歌单：${names}`,
  };
}

function normalizeTrackFingerprint(t: Track): string {
  return `${t.title.trim().toLowerCase()}|${t.artist.trim().toLowerCase()}`;
}

export async function generateRandomMix(
  plugins: LoadedPlugin[],
  favoriteIds: Set<string>,
  options: {
    mood: RandomMixMood;
    style: RandomMixStyle;
    excludeTrackIds?: Set<string>;
  }
): Promise<RandomMixResult> {
  const enabled = plugins.filter(
    (p) =>
      p.record.enabled &&
      !isBlockedDefaultPlugin(p.record.name, p.record.sourceUrl, p.record.id) &&
      (p.capabilities.topLists || p.capabilities.sheets)
  );
  if (enabled.length === 0) {
    throw new Error("请先在「音源插件」中启用至少一个支持榜单或歌单的音源");
  }

  // Load catalogs across enabled plugins in parallel
  const catalogs = await Promise.all(
    enabled.map(async (plugin) => ({
      plugin,
      catalog: await getPluginCatalog(plugin),
    }))
  );

  // Build candidate pool
  const allCandidates: CandidateItem[] = [];
  for (const { plugin, catalog } of catalogs) {
    for (const chart of catalog.topLists) {
      allCandidates.push({
        key: `chart:${plugin.record.id}:${chart.id}`,
        kind: "chart",
        plugin,
        chart,
        label: `${chart.title} ${chart.description || ""}`,
      });
    }
    for (const tag of catalog.sheetTags) {
      allCandidates.push({
        key: `tag:${plugin.record.id}:${tag.id}`,
        kind: "sheet-tag",
        plugin,
        tag,
        label: tag.title,
      });
    }
  }

  if (allCandidates.length === 0) {
    throw new Error("当前已启用音源未能拉取到可用榜单或歌单分类，请稍后重试");
  }

  // Filter by mood (fallback gracefully to all candidates if none match)
  const moodMatched = allCandidates.filter((c) => matchesMood(c.label, options.mood));
  const workingPool = moodMatched.length > 0 ? moodMatched : allCandidates;

  // Prioritize reliable direct-playable sources (e.g. built-in Bilibili) & non-cooled-down plugins
  // while still allowing healthy community charts/sheets to blend in!
  const isReliableCandidate = (c: CandidateItem) =>
    c.plugin.record.id === "builtin_bilibili_music" ||
    !isPluginMediaCooledDown(c.plugin.record.id);

  const freshReliable = shuffleArray(
    workingPool.filter((c) => !recentSourceKeys.includes(c.key) && isReliableCandidate(c))
  );
  const freshOthers = shuffleArray(
    workingPool.filter((c) => !recentSourceKeys.includes(c.key) && !isReliableCandidate(c))
  );
  const staleAll = shuffleArray(workingPool.filter((c) => recentSourceKeys.includes(c.key)));
  const orderedPool = [...freshReliable, ...freshOthers, ...staleAll];

  // Pick more candidates than strictly needed so failed sources gracefully fall back
  const targetSourceCount = options.style === "single" ? 1 : Math.min(3, Math.max(2, orderedPool.length));
  const fetchCount = options.style === "single" ? Math.min(2, orderedPool.length) : Math.min(4, orderedPool.length);

  // Encourage diversity AND guarantee high playability by anchoring with built-in direct source when available
  const selectedCandidates: CandidateItem[] = [];
  const biliCandidates = orderedPool.filter((c) => c.plugin.record.id === "builtin_bilibili_music");
  if (options.style === "blend") {
    const biliChart = biliCandidates.find((c) => c.kind === "chart");
    const biliTag = biliCandidates.find((c) => c.kind === "sheet-tag");
    if (biliChart) selectedCandidates.push(biliChart);
    if (biliTag) selectedCandidates.push(biliTag);
    const otherSource = orderedPool.find(
      (c) =>
        c.plugin.record.id !== "builtin_bilibili_music" &&
        !selectedCandidates.some((s) => s.key === c.key)
    );
    if (otherSource) selectedCandidates.push(otherSource);
    for (const item of orderedPool) {
      if (selectedCandidates.length >= fetchCount) break;
      if (!selectedCandidates.some((s) => s.key === item.key)) {
        selectedCandidates.push(item);
      }
    }
  } else {
    // In single-sheet blind-box mode, prefer built-in Bilibili ~70% of the time for instant playback reliability
    const preferBili = biliCandidates.length > 0 && Math.random() < 0.7;
    if (preferBili) {
      selectedCandidates.push(biliCandidates[0]);
    }
    for (const item of orderedPool) {
      if (selectedCandidates.length >= fetchCount) break;
      if (!selectedCandidates.some((s) => s.key === item.key)) {
        selectedCandidates.push(item);
      }
    }
  }

  const settled = await Promise.allSettled(
    selectedCandidates.map(async (cand) => {
      const res = await fetchCandidateTracks(cand, favoriteIds);
      return { cand, ...res };
    })
  );

  const successful = settled
    .filter(
      (
        r
      ): r is PromiseFulfilledResult<{
        cand: CandidateItem;
        sourceTitle: string;
        pluginName: string;
        kind: "chart" | "sheet";
        cover?: string;
        tracks: Track[];
      }> => r.status === "fulfilled" && r.value.tracks.length > 0
    )
    .map((r) => r.value)
    .slice(0, targetSourceCount);

  if (successful.length === 0) {
    throw new Error("这次没摇到可播歌单，再摇一次试试吧");
  }

  for (const s of successful) {
    recordRecentKey(s.cand.key);
  }

  const targetTracks = options.style === "single" ? 32 : 28;
  const excludeIds = options.excludeTrackIds || new Set<string>();
  const seenIds = new Set<string>();
  const seenFingerprints = new Set<string>();

  // Prepare shuffled queues per source, prioritizing tracks not in the previous mix
  const sourceBuckets = successful.map((s) => {
    const notPrev = shuffleArray(s.tracks.filter((t) => !excludeIds.has(t.id)));
    const prev = shuffleArray(s.tracks.filter((t) => excludeIds.has(t.id)));
    return {
      meta: s,
      queue: [...notPrev, ...prev],
      pickedCount: 0,
    };
  });

  // Round-robin interleave so every blended playlist contributes fairly
  const mergedTracks: Track[] = [];
  let madeProgress = true;
  while (mergedTracks.length < targetTracks && madeProgress) {
    madeProgress = false;
    for (const bucket of sourceBuckets) {
      if (mergedTracks.length >= targetTracks) break;
      while (bucket.queue.length > 0) {
        const next = bucket.queue.shift()!;
        const fp = normalizeTrackFingerprint(next);
        if (seenIds.has(next.id) || seenFingerprints.has(fp)) continue;
        seenIds.add(next.id);
        seenFingerprints.add(fp);
        mergedTracks.push(next);
        bucket.pickedCount += 1;
        madeProgress = true;
        break;
      }
    }
  }

  if (mergedTracks.length === 0) {
    throw new Error("摇出的歌单曲目为空，再摇一次试试吧");
  }

  const sources: RandomMixSourceBadge[] = sourceBuckets
    .filter((b) => b.pickedCount > 0)
    .map((b) => ({
      title: b.meta.sourceTitle,
      pluginName: b.meta.pluginName,
      kind: b.meta.kind,
      pickedCount: b.pickedCount,
    }));

  // Collect up to 4 distinct cover URLs for the collage
  const collageCovers: string[] = [];
  const pushCover = (url?: string | null) => {
    if (!url || collageCovers.includes(url) || collageCovers.length >= 4) return;
    collageCovers.push(url);
  };
  for (const b of sourceBuckets) pushCover(b.meta.cover);
  for (const t of mergedTracks) pushCover(t.coverUrl);

  const { title, subtitle } = buildMixTitle(options.mood, options.style, sources);

  return {
    id: `mix-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    subtitle,
    mood: options.mood,
    style: options.style,
    tracks: mergedTracks,
    sources,
    collageCovers,
    createdAt: Date.now(),
  };
}
