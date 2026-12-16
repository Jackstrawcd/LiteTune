import { searchAcrossPlugins, type LoadedPlugin } from "./pluginRuntime";
import type { MatchResultItem, ParsedSongEntry, Track } from "../types/music";

function normalize(str: string): string {
  return str
    .toLowerCase()
    .replace(/[\s()（）【】[\]《》\-_·.,!?'":;]+/g, "");
}

function cleanField(raw: string): string {
  return raw
    .replace(/\s*[\(（\[【][^\)）\]】]*(live|伴奏|纯音乐|翻唱|dj|remix|flac|sq|hq|vip)[^\)）\]】]*[\)）\]】]/gi, "")
    .trim();
}

export function parseSongListText(
  rawText: string,
  order: "title-artist" | "artist-title" = "title-artist"
): ParsedSongEntry[] {
  const entries: ParsedSongEntry[] = [];
  const seen = new Set<string>();

  for (const line of rawText.split(/\r?\n/)) {
    let trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Strip leading numbering like "1. ", "01、", "1) ", "[1] "
    trimmed = trimmed.replace(/^(\[?\d+\]?\s*[.、:：)\]]\s*)/, "").trim();
    if (!trimmed) continue;

    // Split by " - ", " — ", " – ", or tab
    let title = trimmed;
    let artist = "";

    const tabParts = trimmed.split("\t").map((s) => s.trim()).filter(Boolean);
    if (tabParts.length >= 2) {
      if (order === "title-artist") {
        title = tabParts[0];
        artist = tabParts[1];
      } else {
        artist = tabParts[0];
        title = tabParts[1];
      }
    } else {
      const dashMatch = trimmed.match(/^(.+?)\s+[-—–]\s+(.+)$/);
      if (dashMatch) {
        const left = dashMatch[1].trim();
        const right = dashMatch[2].trim();
        if (order === "title-artist") {
          title = left;
          artist = right;
        } else {
          artist = left;
          title = right;
        }
      } else if (trimmed.includes("-")) {
        const idx = trimmed.indexOf("-");
        const left = trimmed.slice(0, idx).trim();
        const right = trimmed.slice(idx + 1).trim();
        if (left && right) {
          if (order === "title-artist") {
            title = left;
            artist = right;
          } else {
            artist = left;
            title = right;
          }
        }
      }
    }

    title = cleanField(title);
    artist = cleanField(artist);
    if (!title) continue;

    const dedupeKey = `${normalize(title)}::${normalize(artist)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    entries.push({ rawLine: trimmed, title, artist });
  }

  return entries;
}

function scoreCandidate(entry: ParsedSongEntry, candidate: Track): number {
  const et = normalize(entry.title);
  const ct = normalize(candidate.title);
  const ea = normalize(entry.artist);
  const ca = normalize(candidate.artist);

  let score = 0;
  if (et && ct) {
    if (et === ct) score += 65;
    else if (ct.includes(et) || et.includes(ct)) score += 38;
  }
  if (ea && ca) {
    if (ea === ca) score += 40;
    else if (ca.includes(ea) || ea.includes(ca)) score += 26;
  } else if (!ea) {
    // No artist provided — title match carries full weight
    score += score >= 60 ? 25 : 10;
  }
  if (candidate.localPath) score += 8; // Slight preference for local/offline files
  return score;
}

export async function matchSongsAcrossSources(
  entries: ParsedSongEntry[],
  localTracks: Track[],
  plugins: LoadedPlugin[],
  favoriteIds: Set<string>,
  onProgress?: (info: { processed: number; total: number; currentTitle: string }) => void
): Promise<MatchResultItem[]> {
  const results: MatchResultItem[] = new Array(entries.length);
  const concurrency = 4;
  let nextIdx = 0;
  let completed = 0;

  async function worker() {
    while (nextIdx < entries.length) {
      const idx = nextIdx++;
      const entry = entries[idx];

      // 1. Check local library first (instant zero-network match!)
      let bestLocal: Track | null = null;
      let bestLocalScore = 0;
      for (const lt of localTracks) {
        const s = scoreCandidate(entry, lt);
        if (s > bestLocalScore) {
          bestLocalScore = s;
          bestLocal = lt;
        }
      }

      if (bestLocal && bestLocalScore >= 85) {
        results[idx] = {
          entry,
          selected: true,
          matchedTrack: bestLocal,
          candidates: [bestLocal],
          matchSource: "local",
        };
      } else {
        // 2. Search across enabled MusicFree plugins
        const keyword = entry.artist ? `${entry.title} ${entry.artist}` : entry.title;
        let onlineCandidates: Track[] = [];
        try {
          onlineCandidates = await searchAcrossPlugins(
            plugins,
            keyword,
            1,
            "all",
            favoriteIds
          );
        } catch {
          onlineCandidates = [];
        }

        const combined: Track[] = bestLocal && bestLocalScore >= 50
          ? [bestLocal, ...onlineCandidates]
          : onlineCandidates;

        combined.sort((a, b) => scoreCandidate(entry, b) - scoreCandidate(entry, a));
        const topCandidates = combined.slice(0, 5);
        const top = topCandidates[0] || null;
        const topScore = top ? scoreCandidate(entry, top) : 0;

        if (top && topScore >= 35) {
          results[idx] = {
            entry,
            selected: true,
            matchedTrack: top,
            candidates: topCandidates,
            matchSource: top.localPath ? "local" : "online",
          };
        } else {
          results[idx] = {
            entry,
            selected: false,
            matchedTrack: null,
            candidates: topCandidates,
            matchSource: "none",
          };
        }
      }

      completed++;
      onProgress?.({
        processed: completed,
        total: entries.length,
        currentTitle: entry.artist ? `${entry.title} - ${entry.artist}` : entry.title,
      });
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, entries.length)) },
    () => worker()
  );
  await Promise.all(workers);

  return results;
}
