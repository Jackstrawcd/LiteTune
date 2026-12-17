import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dices,
  Disc3,
  Download,
  Film,
  Flame,
  Heart,
  History,
  ListMusic,
  ListPlus,
  ListStart,
  Loader2,
  MoreHorizontal,
  Play,
  Plug,
  Plus,
  Search,
  Shuffle,
  X,
} from "lucide-react";
import {
  fetchPluginRecommendSheets,
  fetchPluginSheetTags,
  fetchPluginSheetTracks,
  fetchPluginTopListDetail,
  fetchPluginTopLists,
  searchAcrossPluginsPaged,
  type LoadedPlugin,
} from "../services/pluginRuntime";
import { formatDuration } from "../services/tauriApi";
import { useBackHandler } from "../services/backHandler";
import {
  createSwipeStart,
  detectSwipeEnd,
  type SwipeTracker,
} from "../services/touchGestures";
import { CoverImage } from "./CoverImage";
import { ShakeRadioPanel } from "./ShakeRadioPanel";
import { ActionSheetModal } from "./TrackActionSheet";
import type {
  DownloadProgressEvent,
  Playlist,
  SheetItem,
  SheetTag,
  TopListGroup,
  TopListItem,
  Track,
} from "../types/music";

interface DiscoverViewProps {
  plugins: LoadedPlugin[];
  playlists: Playlist[];
  favoriteIds: Set<string>;
  downloadedIds: Set<string>;
  activeDownloads: Record<string, DownloadProgressEvent>;
  currentTrackId: string | null;
  searchHistory: string[];
  onPlayTrackList: (list: Track[], startIndex: number, shuffle?: boolean) => void;
  onPlayTrackMv: (list: Track[], startIndex: number) => void;
  onPlayNextTrack: (track: Track) => void;
  onSaveSearchHistory: (term: string) => void;
  onRemoveSearchHistory: (term: string) => void;
  onClearSearchHistory: () => void;
  onToggleFavoriteTrack: (track: Track) => Promise<void>;
  onDownloadTrack: (track: Track) => Promise<void>;
  onDownloadBatch: (label: string, tracks: Track[]) => Promise<void>;
  onAddOnlineTrackToPlaylist: (playlistId: string, track: Track) => Promise<void>;
  onSaveTracksAsPlaylist: (name: string, description: string, tracks: Track[]) => Promise<void>;
  onCreatePlaylist: (name: string) => Promise<void>;
  onOpenPluginsTab: () => void;
  onNotify: (msg: string) => void;
}

export const DiscoverView: React.FC<DiscoverViewProps> = React.memo(({
  plugins,
  playlists,
  favoriteIds,
  downloadedIds,
  activeDownloads,
  currentTrackId,
  searchHistory,
  onPlayTrackList,
  onPlayTrackMv,
  onPlayNextTrack,
  onSaveSearchHistory,
  onRemoveSearchHistory,
  onClearSearchHistory,
  onToggleFavoriteTrack,
  onDownloadTrack,
  onDownloadBatch,
  onAddOnlineTrackToPlaylist,
  onSaveTracksAsPlaylist,
  onCreatePlaylist,
  onOpenPluginsTab,
  onNotify,
}) => {
  const enabledPlugins = plugins.filter((p) => p.record.enabled);
  const topListPlugins = enabledPlugins.filter((p) => p.capabilities.topLists);
  const sheetPlugins = enabledPlugins.filter((p) => p.capabilities.sheets);

  // Browse mode: topLists vs recommendSheets vs shake random mix
  const [browseMode, setBrowseMode] = useState<"toplists" | "sheets" | "shake">("toplists");
  const [shakeMounted, setShakeMounted] = useState(false);

  // Search state (paginated)
  const [keyword, setKeyword] = useState("");
  const [lastSearchKeyword, setLastSearchKeyword] = useState("");
  const [lastSearchSource, setLastSearchSource] = useState<string>("all");
  const [searchSource, setSearchSource] = useState<string>("all");
  const [searchResults, setSearchResults] = useState<Track[] | null>(null);
  const [searchPage, setSearchPage] = useState(1);
  const [searchIsEnd, setSearchIsEnd] = useState(true);
  const [searching, setSearching] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);

  // Top lists state
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [topListGroups, setTopListGroups] = useState<TopListGroup[]>([]);
  const [loadingLists, setLoadingLists] = useState(false);

  // Recommend sheets state (paginated)
  const [selectedSheetSourceId, setSelectedSheetSourceId] = useState<string>("");
  const [sheetTags, setSheetTags] = useState<SheetTag[]>([]);
  const [activeSheetTag, setActiveSheetTag] = useState<{
    sourceId: string;
    tag: SheetTag;
  } | null>(null);
  const [sheets, setSheets] = useState<SheetItem[]>([]);
  const [sheetsPage, setSheetsPage] = useState(1);
  const [sheetsIsEnd, setSheetsIsEnd] = useState(true);
  const [loadingSheets, setLoadingSheets] = useState(false);
  const [loadingMoreSheets, setLoadingMoreSheets] = useState(false);
  const [tagsExpanded, setTagsExpanded] = useState(false);

  // Opened chart or sheet track detail (paginated)
  const [activeDetail, setActiveDetail] = useState<{
    kind: "chart" | "sheet";
    plugin: LoadedPlugin;
    title: string;
    sourceLabel: string;
    tracks: Track[];
    page: number;
    isEnd: boolean;
    chartItem?: TopListItem;
    sheetItem?: SheetItem;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingMoreDetail, setLoadingMoreDetail] = useState(false);

  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const swipeBackRef = useRef<SwipeTracker | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Mobile dedicated search page + page transition direction
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [navDir, setNavDir] = useState<"none" | "push" | "pop">("none");

  const closeDetailAnimated = useCallback(() => {
    setNavDir("pop");
    setActiveDetail(null);
  }, []);

  const closeSearchAnimated = useCallback(() => {
    setNavDir("pop");
    setSearchResults(null);
    setMobileSearchOpen(false);
  }, []);

  const openMobileSearch = useCallback(() => {
    setNavDir("push");
    setMobileSearchOpen(true);
    window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 120);
  }, []);

  // Add-to-playlist modal & mobile action drawers
  const [addModalTrack, setAddModalTrack] = useState<Track | null>(null);
  const [showNewPlaylist, setShowNewPlaylist] = useState(false);
  const [newPlName, setNewPlName] = useState("");
  const [sheetActionTarget, setSheetActionTarget] = useState<{
    list: Track[];
    index: number;
    track: Track;
  } | null>(null);
  const [showDetailMoreSheet, setShowDetailMoreSheet] = useState(false);

  // Android system Back gesture: close dialogs -> collapse tags -> back from detail/search
  useBackHandler(
    Boolean(addModalTrack || showNewPlaylist),
    () => {
      if (showNewPlaylist) {
        setShowNewPlaylist(false);
        return true;
      }
      if (addModalTrack) {
        setAddModalTrack(null);
        return true;
      }
      return false;
    },
    90
  );

  useBackHandler(
    tagsExpanded,
    () => {
      setTagsExpanded(false);
      return true;
    },
    55
  );

  useBackHandler(
    activeDetail !== null || searchResults !== null || mobileSearchOpen,
    () => {
      if (activeDetail !== null) {
        closeDetailAnimated();
        return true;
      }
      if (searchResults !== null || mobileSearchOpen) {
        closeSearchAnimated();
        return true;
      }
      return false;
    },
    50
  );

  const handleDetailTouchStart = (e: React.TouchEvent) => {
    if (activeDetail === null && searchResults === null && !mobileSearchOpen) {
      swipeBackRef.current = null;
      return;
    }
    swipeBackRef.current = createSwipeStart(e);
  };

  const handleDetailTouchEnd = (e: React.TouchEvent) => {
    const dir = detectSwipeEnd(swipeBackRef.current, e, { minDx: 72 });
    swipeBackRef.current = null;
    if (dir !== "right") return;
    if (activeDetail !== null) {
      closeDetailAnimated();
    } else if (searchResults !== null || mobileSearchOpen) {
      closeSearchAnimated();
    }
  };

  useEffect(() => {
    if (topListPlugins.length > 0 && !topListPlugins.some((p) => p.record.id === selectedSourceId)) {
      setSelectedSourceId(topListPlugins[0].record.id);
    }
  }, [topListPlugins, selectedSourceId]);

  useEffect(() => {
    if (sheetPlugins.length > 0 && !sheetPlugins.some((p) => p.record.id === selectedSheetSourceId)) {
      setSelectedSheetSourceId(sheetPlugins[0].record.id);
    }
  }, [sheetPlugins, selectedSheetSourceId]);

  // Load Top Lists for selected source
  useEffect(() => {
    if (browseMode !== "toplists") return;
    const target = topListPlugins.find((p) => p.record.id === selectedSourceId);
    if (!target) {
      setTopListGroups([]);
      return;
    }
    let cancelled = false;
    setLoadingLists(true);
    fetchPluginTopLists(target)
      .then((groups) => {
        if (!cancelled) setTopListGroups(groups);
      })
      .catch((err) => {
        if (!cancelled) {
          setTopListGroups([]);
          onNotify(`加载榜单失败: ${err}`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLists(false);
      });
    return () => {
      cancelled = true;
    };
  }, [browseMode, selectedSourceId, plugins]);

  // Load Recommend Sheet Tags for selected sheet source
  useEffect(() => {
    if (browseMode !== "sheets") return;
    const target = sheetPlugins.find((p) => p.record.id === selectedSheetSourceId);
    if (!target) {
      setSheetTags([]);
      setActiveSheetTag(null);
      setSheets([]);
      return;
    }
    let cancelled = false;
    setLoadingSheets(true);
    setSheetTags([]);
    setActiveSheetTag(null);
    setSheets([]);
    fetchPluginSheetTags(target)
      .then((tags) => {
        if (!cancelled) {
          setSheetTags(tags);
          setActiveSheetTag(tags[0] ? { sourceId: target.record.id, tag: tags[0] } : null);
        }
      })
      .catch((err) => {
        if (!cancelled) onNotify(`加载歌单分类失败: ${err}`);
      })
      .finally(() => {
        if (!cancelled) setLoadingSheets(false);
      });
    return () => {
      cancelled = true;
    };
  }, [browseMode, selectedSheetSourceId, plugins]);

  // Load Recommend Sheets when tag changes (strictly matched to owning sourceId)
  useEffect(() => {
    if (
      browseMode !== "sheets" ||
      !activeSheetTag ||
      activeSheetTag.sourceId !== selectedSheetSourceId
    ) {
      return;
    }
    const target = sheetPlugins.find((p) => p.record.id === selectedSheetSourceId);
    if (!target) return;
    let cancelled = false;
    setLoadingSheets(true);
    setSheetsPage(1);
    setSheetsIsEnd(true);
    fetchPluginRecommendSheets(target, activeSheetTag.tag, 1)
      .then((res) => {
        if (!cancelled) {
          setSheets(res.items);
          setSheetsPage(1);
          setSheetsIsEnd(res.isEnd);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSheets([]);
          setSheetsIsEnd(true);
          onNotify(`加载推荐歌单失败: ${err}`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSheets(false);
      });
    return () => {
      cancelled = true;
    };
  }, [browseMode, selectedSheetSourceId, activeSheetTag]);

  const handleLoadMoreSheets = useCallback(async () => {
    if (
      loadingMoreSheets ||
      sheetsIsEnd ||
      !activeSheetTag ||
      activeSheetTag.sourceId !== selectedSheetSourceId
    ) {
      return;
    }
    const target = sheetPlugins.find((p) => p.record.id === selectedSheetSourceId);
    if (!target) return;
    const nextPage = sheetsPage + 1;
    setLoadingMoreSheets(true);
    try {
      const res = await fetchPluginRecommendSheets(target, activeSheetTag.tag, nextPage);
      setSheets((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        const fresh = res.items.filter((s) => !seen.has(s.id));
        if (fresh.length === 0) {
          setSheetsIsEnd(true);
          return prev;
        }
        setSheetsPage(nextPage);
        setSheetsIsEnd(res.isEnd);
        return [...prev, ...fresh];
      });
    } catch (err) {
      onNotify(`加载更多歌单失败: ${err}`);
    } finally {
      setLoadingMoreSheets(false);
    }
  }, [
    loadingMoreSheets,
    sheetsIsEnd,
    activeSheetTag,
    sheetPlugins,
    selectedSheetSourceId,
    sheetsPage,
    onNotify,
  ]);

  const executeSearch = async (queryText: string) => {
    const q = queryText.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setKeyword(q);
    onSaveSearchHistory(q);
    setSearching(true);
    setActiveDetail(null);
    setLastSearchKeyword(q);
    setLastSearchSource(searchSource);
    try {
      const res = await searchAcrossPluginsPaged(plugins, q, 1, searchSource, favoriteIds);
      setSearchResults(res.items);
      setSearchPage(1);
      setSearchIsEnd(res.isEnd);
      if (res.items.length === 0) {
        onNotify("未搜索到相关歌曲，可尝试切换或添加更多音源插件");
      }
    } catch (err) {
      onNotify(`搜索失败: ${err}`);
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await executeSearch(keyword);
  };

  const handleLoadMoreSearch = useCallback(async () => {
    if (loadingMoreSearch || searchIsEnd || !lastSearchKeyword) return;
    const nextPage = searchPage + 1;
    setLoadingMoreSearch(true);
    try {
      const res = await searchAcrossPluginsPaged(
        plugins,
        lastSearchKeyword,
        nextPage,
        lastSearchSource,
        favoriteIds
      );
      setSearchResults((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.map((t) => t.id));
        const fresh = res.items.filter((t) => !seen.has(t.id));
        if (fresh.length === 0) {
          setSearchIsEnd(true);
          return prev;
        }
        setSearchPage(nextPage);
        setSearchIsEnd(res.isEnd);
        return [...prev, ...fresh];
      });
    } catch (err) {
      onNotify(`加载更多搜索结果失败: ${err}`);
    } finally {
      setLoadingMoreSearch(false);
    }
  }, [
    loadingMoreSearch,
    searchIsEnd,
    lastSearchKeyword,
    searchPage,
    plugins,
    lastSearchSource,
    favoriteIds,
    onNotify,
  ]);

  const handleOpenChart = async (plugin: LoadedPlugin, item: TopListItem) => {
    setLoadingDetail(true);
    try {
      const res = await fetchPluginTopListDetail(plugin, item, 1, favoriteIds);
      setActiveDetail({
        kind: "chart",
        plugin,
        title: item.title,
        sourceLabel: `来源：${plugin.record.name}`,
        tracks: res.items,
        page: 1,
        isEnd: res.isEnd,
        chartItem: item,
      });
      scrollAreaRef.current?.scrollTo({ top: 0 });
    } catch (err) {
      onNotify(`获取榜单歌曲失败: ${err}`);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleOpenSheet = async (plugin: LoadedPlugin, sheet: SheetItem) => {
    setLoadingDetail(true);
    try {
      const res = await fetchPluginSheetTracks(plugin, sheet, 1, favoriteIds);
      setActiveDetail({
        kind: "sheet",
        plugin,
        title: sheet.title,
        sourceLabel: `歌单来源：${plugin.record.name}${sheet.artist ? ` · ${sheet.artist}` : ""}`,
        tracks: res.items,
        page: 1,
        isEnd: res.isEnd,
        sheetItem: sheet,
      });
      scrollAreaRef.current?.scrollTo({ top: 0 });
    } catch (err) {
      onNotify(`获取歌单曲目失败: ${err}`);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleLoadMoreDetail = useCallback(async () => {
    if (!activeDetail || loadingMoreDetail || activeDetail.isEnd) return;
    const nextPage = activeDetail.page + 1;
    setLoadingMoreDetail(true);
    try {
      const res =
        activeDetail.kind === "chart" && activeDetail.chartItem
          ? await fetchPluginTopListDetail(
              activeDetail.plugin,
              activeDetail.chartItem,
              nextPage,
              favoriteIds
            )
          : activeDetail.sheetItem
          ? await fetchPluginSheetTracks(
              activeDetail.plugin,
              activeDetail.sheetItem,
              nextPage,
              favoriteIds
            )
          : { items: [], isEnd: true };

      setActiveDetail((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.tracks.map((t) => t.id));
        const fresh = res.items.filter((t) => !seen.has(t.id));
        if (fresh.length === 0) {
          return { ...prev, isEnd: true };
        }
        return {
          ...prev,
          tracks: [...prev.tracks, ...fresh],
          page: nextPage,
          isEnd: res.isEnd,
        };
      });
    } catch (err) {
      onNotify(`加载更多曲目失败: ${err}`);
    } finally {
      setLoadingMoreDetail(false);
    }
  }, [activeDetail, loadingMoreDetail, favoriteIds, onNotify]);

  // Auto-load next page smoothly when scrolling near the bottom of the list
  const handleScrollAreaScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceToBottom > 200) return;

      if (searchResults !== null) {
        if (!searchIsEnd && !loadingMoreSearch && !searching) {
          void handleLoadMoreSearch();
        }
      } else if (activeDetail) {
        if (!activeDetail.isEnd && !loadingMoreDetail && !loadingDetail) {
          void handleLoadMoreDetail();
        }
      } else if (browseMode === "sheets") {
        if (!sheetsIsEnd && !loadingMoreSheets && !loadingSheets && sheets.length > 0) {
          void handleLoadMoreSheets();
        }
      }
    },
    [
      searchResults,
      searchIsEnd,
      loadingMoreSearch,
      searching,
      handleLoadMoreSearch,
      activeDetail,
      loadingMoreDetail,
      loadingDetail,
      handleLoadMoreDetail,
      browseMode,
      sheetsIsEnd,
      loadingMoreSheets,
      loadingSheets,
      sheets.length,
      handleLoadMoreSheets,
    ]
  );

  const handleSaveCurrentDetail = async () => {
    if (!activeDetail || activeDetail.tracks.length === 0) return;
    await onSaveTracksAsPlaylist(
      activeDetail.title,
      `来自 ${activeDetail.plugin.record.name}`,
      activeDetail.tracks
    );
  };

  const renderLoadMoreFooter = (
    count: number,
    unit: string,
    page: number,
    isEnd: boolean,
    loadingMore: boolean,
    onLoadMore: () => void
  ) => (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        padding: "18px 0 8px",
        gap: 10,
      }}
    >
      {!isEnd ? (
        <button
          className="btn btn-secondary"
          disabled={loadingMore}
          onClick={onLoadMore}
          style={{ minWidth: 210, justifyContent: "center" }}
        >
          {loadingMore ? (
            <>
              <Loader2 size={15} className="spin" /> 正在加载第 {page + 1} 页...
            </>
          ) : (
            <>
              <ChevronDown size={15} /> 加载更多{unit}（已加载 {count}）
            </>
          )}
        </button>
      ) : count > 0 ? (
        <span style={{ color: "var(--text-muted)", fontSize: 12 }}>
          已加载全部 {count} {unit}
        </span>
      ) : null}
    </div>
  );

  const renderTrackRows = (list: Track[]) => (
    <div className="track-list">
      {list.map((track, idx) => {
        const isCurrent = track.id === currentTrackId;
        const isFav = favoriteIds.has(track.id) || track.isFavorite;
        const isOffline = Boolean(track.localPath) || downloadedIds.has(track.id);
        const dlState = activeDownloads[track.id];
        const isDownloading = dlState?.status === "downloading";
        const isDirectMv =
          track.sourceId === "builtin_bilibili_music" ||
          /\bmv\b/i.test(track.title) ||
          /bilibili/i.test(track.sourceId || "");

        return (
          <div
            key={`${track.id}-${idx}`}
            className={`track-row ${isCurrent ? "playing" : ""}`}
            onClick={() => onPlayTrackList(list, idx, false)}
          >
            <div className="track-index">{isCurrent ? "▶" : idx + 1}</div>
            <div className="track-cover">
              <CoverImage src={track.coverUrl} variant="track" iconSize={16} />
            </div>
            <div className="track-main">
              <div className="track-title">
                <span className="track-title-text">{track.title}</span>
                <button
                  type="button"
                  className={`mv-badge-btn ${isDirectMv ? "direct" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayTrackMv(list, idx);
                  }}
                  title={isDirectMv ? "一键观看本曲高清 MV" : "搜索并播放本曲 MV"}
                >
                  <Film size={10} />
                  <span>MV</span>
                </button>
                <span className="format-pill mobile-hide">{track.format}</span>
                {isOffline && <span className="cap-chip mobile-hide">已离线</span>}
              </div>
              <div className="track-artist">{track.artist}</div>
            </div>
            <div className="track-album">{track.album || "在线音源"}</div>
            <div className="track-duration">
              {track.duration > 0 ? formatDuration(track.duration) : "全曲"}
            </div>
            <div className="track-actions" onClick={(e) => e.stopPropagation()}>
              <div className="desktop-row-actions">
                <button
                  className="btn-icon"
                  onClick={() => onPlayNextTrack(track)}
                  title="下一首播放（插队）"
                >
                  <ListStart size={15} />
                </button>
                <button
                  className={`btn-icon ${isOffline ? "active" : ""}`}
                  disabled={isDownloading}
                  onClick={() => onDownloadTrack(track)}
                  title={
                    isOffline
                      ? "已离线缓存"
                      : isDownloading
                      ? `下载中 ${dlState?.percent || 0}%`
                      : "下载到本地离线播放"
                  }
                >
                  {isDownloading ? (
                    <Loader2 size={15} className="spin" />
                  ) : isOffline ? (
                    <CheckCircle2 size={15} />
                  ) : (
                    <Download size={15} />
                  )}
                </button>
                <button
                  className={`btn-icon ${isFav ? "heart-active" : ""}`}
                  onClick={() => onToggleFavoriteTrack(track)}
                  title="收藏"
                >
                  <Heart size={15} fill={isFav ? "currentColor" : "none"} />
                </button>
                <button
                  className="btn-icon"
                  onClick={() => setAddModalTrack(track)}
                  title="添加到本地歌单"
                >
                  <ListPlus size={15} />
                </button>
              </div>
              <button
                className="btn-icon mobile-more-btn"
                onClick={() => setSheetActionTarget({ list, index: idx, track })}
                title="更多操作"
              >
                <MoreHorizontal size={18} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );

  const isMobileSearchMode = mobileSearchOpen || searchResults !== null;

  return (
    <>
      <div className="page-header discover-page-header">
        <div className="page-title-wrap">
          {mobileSearchOpen ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                className="btn-icon mobile-search-back"
                onClick={closeSearchAnimated}
                title="返回发现"
              >
                <ArrowLeft size={18} />
              </button>
              <h1>搜索音乐与合集</h1>
            </div>
          ) : (
            <>
              <h1>发现 · 榜单与歌单</h1>
              <div className="page-subtitle mobile-hide">
                已启用 {enabledPlugins.length} 个音源 · 全曲播放与离线下载，可随时在「音源插件」订阅更多 GitHub 源
              </div>
            </>
          )}
        </div>
        <div className="header-actions">
          {!mobileSearchOpen && (
            <button
              type="button"
              className="btn btn-secondary mobile-icon-btn mobile-search-trigger"
              onClick={openMobileSearch}
              title="搜索歌曲、歌手或合集"
            >
              <Search size={15} />
              <span>搜索</span>
            </button>
          )}
          <button
            className="btn btn-secondary mobile-icon-btn"
            onClick={onOpenPluginsTab}
            title={`管理音源插件 (${enabledPlugins.length})`}
          >
            <Plug size={15} />
            <span className="mobile-hide-label">管理音源插件</span>
            <span>({enabledPlugins.length})</span>
          </button>
        </div>
      </div>

      {/* Multi-Source Search Bar (always visible on desktop; opens as dedicated search page on mobile) */}
      <form
        className={`toolbar discover-search-bar ${isMobileSearchMode ? "mobile-search-active page-anim-push" : "mobile-search-hidden"}`}
        onSubmit={handleSearch}
      >
        <div className="search-box discover-search-input">
          <Search size={15} color="#666e82" />
          <input
            ref={searchInputRef}
            placeholder="搜索歌名、歌手、合集..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          {keyword && (
            <button
              type="button"
              className="btn-icon"
              style={{ width: 22, height: 22 }}
              onClick={() => {
                setKeyword("");
                setSearchResults(null);
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="discover-search-controls">
          <select
            className="select-input"
            value={searchSource}
            onChange={(e) => setSearchSource(e.target.value)}
          >
            <option value="all">全部音源</option>
            {enabledPlugins
              .filter((p) => p.capabilities.search)
              .map((p) => (
                <option key={p.record.id} value={p.record.id}>
                  {p.record.name}
                </option>
              ))}
          </select>

          <button type="submit" className="btn btn-primary" disabled={searching}>
            {searching ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
            <span>搜索</span>
          </button>
        </div>
      </form>

      {/* Recent Search History Chips */}
      {searchHistory.length > 0 && searchResults === null && !activeDetail && (
        <div className={`search-history-bar ${mobileSearchOpen ? "mobile-search-active" : "mobile-search-hidden"}`}>
          <span className="search-history-label">
            <History size={12} /> 最近搜索
          </span>
          <div className="search-history-chips">
            {searchHistory.map((term) => (
              <span key={term} className="search-history-chip">
                <button
                  type="button"
                  className="search-history-text"
                  onClick={() => executeSearch(term)}
                >
                  {term}
                </button>
                <button
                  type="button"
                  className="search-history-del"
                  onClick={() => onRemoveSearchHistory(term)}
                  title="删除记录"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
          <button
            type="button"
            className="search-history-clear"
            onClick={onClearSearchHistory}
          >
            清空
          </button>
        </div>
      )}

      <div
        className="scroll-area"
        ref={scrollAreaRef}
        onScroll={handleScrollAreaScroll}
        onTouchStart={handleDetailTouchStart}
        onTouchEnd={handleDetailTouchEnd}
      >
        {/* Mobile Dedicated Search Landing (before typing a query) */}
        {mobileSearchOpen && searchResults === null ? (
          <div key="mobile-search-empty" className="empty-state page-anim-push" style={{ paddingTop: 44 }}>
            <Search size={42} color="#556074" />
            <h3>聚合搜索全网已启用音源</h3>
            <p>输入歌名、歌手或合集关键词，或点击上方最近搜索记录快速直达。</p>
          </div>
        ) : searchResults !== null ? (
          <div key="search-results" className="page-anim-push">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 12,
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button
                  className="btn btn-secondary"
                  onClick={closeSearchAnimated}
                >
                  <ArrowLeft size={14} /> 返回发现
                </button>
                <span style={{ color: "var(--text-muted)", fontSize: 13 }}>
                  「{lastSearchKeyword || keyword}」已加载 {searchResults.length} 首结果
                  {!searchIsEnd ? " · 下滑可加载更多" : ""}
                </span>
              </div>
              {searchResults.length > 0 && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    className="btn btn-primary"
                    onClick={() => onPlayTrackList(searchResults, 0, false)}
                  >
                    <Play size={14} fill="currentColor" /> 播放全部
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() =>
                      onSaveTracksAsPlaylist(
                        `搜索：${lastSearchKeyword || keyword}`,
                        "由多源聚合搜索生成",
                        searchResults
                      )
                    }
                  >
                    <BookmarkPlus size={14} /> 存为本地歌单
                  </button>
                </div>
              )}
            </div>

            {searchResults.length === 0 ? (
              <div className="empty-state">
                <Search size={40} color="#556074" />
                <h3>没有找到匹配曲目</h3>
                <p>你可以在「音源插件」中订阅 GitHub plugins.json 仓库，接入更多免费音源。</p>
              </div>
            ) : (
              <>
                {renderTrackRows(searchResults)}
                {renderLoadMoreFooter(
                  searchResults.length,
                  "首曲目",
                  searchPage,
                  searchIsEnd,
                  loadingMoreSearch,
                  handleLoadMoreSearch
                )}
              </>
            )}
          </div>
        ) : activeDetail ? (
          /* Chart or Sheet Detail Mode */
          <div key={`detail-${activeDetail.title}`} className="page-anim-push">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 16,
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div>
                <button
                  className="btn btn-secondary"
                  style={{ marginBottom: 8, padding: "5px 10px" }}
                  onClick={closeDetailAnimated}
                >
                  <ArrowLeft size={14} /> 返回列表
                </button>
                <h2 style={{ margin: 0, fontSize: 20 }}>{activeDetail.title}</h2>
                <div className="page-subtitle">
                  {activeDetail.sourceLabel} · 已加载 {activeDetail.tracks.length} 首
                  {!activeDetail.isEnd ? "（下滑可继续分页加载）" : ""}
                </div>
              </div>
              <div className="header-actions">
                {activeDetail.tracks.length > 0 && (
                  <>
                    <button
                      className="btn btn-primary"
                      onClick={() => onPlayTrackList(activeDetail.tracks, 0, false)}
                    >
                      <Play size={15} fill="currentColor" /> 播放全部
                    </button>
                    <button
                      className="btn btn-secondary"
                      onClick={() =>
                        onPlayTrackList(
                          activeDetail.tracks,
                          Math.floor(Math.random() * activeDetail.tracks.length),
                          true
                        )
                      }
                    >
                      <Shuffle size={15} />
                      <span className="mobile-hide-label">随机播放</span>
                    </button>
                    <button
                      className="btn btn-secondary mobile-hide"
                      onClick={handleSaveCurrentDetail}
                    >
                      <BookmarkPlus size={15} /> 一键存为本地歌单
                    </button>
                    <button
                      className="btn btn-secondary mobile-hide"
                      onClick={() =>
                        onDownloadBatch(activeDetail.title, activeDetail.tracks)
                      }
                    >
                      <Download size={15} /> 离线下载整单
                    </button>
                    <button
                      className="btn btn-secondary mobile-more-btn"
                      onClick={() => setShowDetailMoreSheet(true)}
                      title="更多歌单操作"
                    >
                      <MoreHorizontal size={16} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {renderTrackRows(activeDetail.tracks)}
            {renderLoadMoreFooter(
              activeDetail.tracks.length,
              "首曲目",
              activeDetail.page,
              activeDetail.isEnd,
              loadingMoreDetail,
              handleLoadMoreDetail
            )}
          </div>
        ) : (
          /* Discovery Home: Top Lists + Recommend Sheets Tabs */
          <div key="discover-home" className={navDir === "pop" ? "page-anim-pop" : undefined}>
            <div className="discover-nav-panel">
              <div className="discover-mode-row">
                <div className="discover-segment" role="tablist">
                  <button
                    className={`discover-segment-btn ${browseMode === "toplists" ? "active" : ""}`}
                    onClick={() => {
                      setBrowseMode("toplists");
                      setTagsExpanded(false);
                    }}
                  >
                    <Flame size={15} /> 热门榜单
                  </button>
                  <button
                    className={`discover-segment-btn ${browseMode === "sheets" ? "active" : ""}`}
                    onClick={() => setBrowseMode("sheets")}
                  >
                    <Disc3 size={15} /> 歌单广场
                  </button>
                  <button
                    className={`discover-segment-btn shake-tab-btn ${browseMode === "shake" ? "active" : ""}`}
                    onClick={() => {
                      setBrowseMode("shake");
                      setShakeMounted(true);
                      setTagsExpanded(false);
                    }}
                  >
                    <Dices size={15} /> 随心听
                  </button>
                </div>
              </div>

              {/* Tier 2: Source Underline Tab Bar */}
              {browseMode === "toplists" && topListPlugins.length > 0 && (
                <div className="source-tabs-wrap">
                  <span className="source-tabs-label">
                    <Plug size={12} /> 音源
                  </span>
                  <div className="source-tabs">
                    {topListPlugins.map((p) => (
                      <button
                        key={p.record.id}
                        className={`source-tab ${selectedSourceId === p.record.id ? "active" : ""}`}
                        onClick={() => setSelectedSourceId(p.record.id)}
                      >
                        {p.record.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {browseMode === "sheets" && sheetPlugins.length > 0 && (
                <>
                  <div className="source-tabs-wrap">
                    <span className="source-tabs-label">
                      <Plug size={12} /> 音源
                    </span>
                    <div className="source-tabs">
                      {sheetPlugins.map((p) => (
                        <button
                          key={p.record.id}
                          className={`source-tab ${selectedSheetSourceId === p.record.id ? "active" : ""}`}
                          onClick={() => {
                            setSelectedSheetSourceId(p.record.id);
                            setTagsExpanded(false);
                          }}
                        >
                          {p.record.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Tier 3: Category Tag Strip (single-line horizontal scroll + expandable drawer) */}
                  {sheetTags.length > 0 && (
                    <>
                      <div className="tag-bar">
                        <span className="tag-bar-label">分类</span>
                        <div className="tag-strip">
                          {sheetTags.map((tag) => (
                            <button
                              key={tag.id}
                              className={`tag-chip ${activeSheetTag?.tag.id === tag.id ? "active" : ""}`}
                              onClick={() =>
                                setActiveSheetTag({ sourceId: selectedSheetSourceId, tag })
                              }
                            >
                              {tag.title}
                            </button>
                          ))}
                        </div>
                        {sheetTags.length > 5 && (
                          <button
                            className="tag-expand-btn"
                            onClick={() => setTagsExpanded((v) => !v)}
                            title={tagsExpanded ? "收起全部分类" : "展开全部分类"}
                          >
                            {tagsExpanded ? (
                              <>
                                收起 <ChevronUp size={13} />
                              </>
                            ) : (
                              <>
                                全部 ({sheetTags.length}) <ChevronDown size={13} />
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      {tagsExpanded && (
                        <div className="tag-drawer">
                          {sheetTags.map((tag) => (
                            <button
                              key={tag.id}
                              className={`tag-chip ${activeSheetTag?.tag.id === tag.id ? "active" : ""}`}
                              onClick={() => {
                                setActiveSheetTag({ sourceId: selectedSheetSourceId, tag });
                                setTagsExpanded(false);
                              }}
                            >
                              {tag.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>

            {shakeMounted && (
              <div style={{ display: browseMode === "shake" ? "block" : "none" }}>
                <ShakeRadioPanel
                  plugins={plugins}
                  favoriteIds={favoriteIds}
                  isActive={browseMode === "shake" && !activeDetail && !isMobileSearchMode}
                  renderTrackRows={renderTrackRows}
                  onPlayTrackList={onPlayTrackList}
                  onSaveTracksAsPlaylist={onSaveTracksAsPlaylist}
                  onDownloadBatch={onDownloadBatch}
                  onOpenPluginsTab={onOpenPluginsTab}
                  onNotify={onNotify}
                />
              </div>
            )}

            {browseMode === "shake" ? null : loadingDetail ? (
              <div className="empty-state">
                <Loader2 size={32} className="spin" color="#3ddc97" />
                <p>正在抓取完整曲目列表...</p>
              </div>
            ) : browseMode === "toplists" ? (
              topListPlugins.length === 0 ? (
                <div className="empty-state">
                  <Flame size={44} color="#3ddc97" />
                  <h3>暂无支持榜单的已启用音源</h3>
                  <p>请前往「音源插件」启用内置全曲音源，或订阅 GitHub MusicFree plugins.json 仓库。</p>
                  <button className="btn btn-primary" onClick={onOpenPluginsTab}>
                    前往音源插件中心
                  </button>
                </div>
              ) : loadingLists ? (
                <div className="empty-state">
                  <Loader2 size={32} className="spin" color="#3ddc97" />
                  <p>正在加载榜单...</p>
                </div>
              ) : (
                topListGroups.map((group, gi) => {
                  const currentPlugin = topListPlugins.find(
                    (p) => p.record.id === selectedSourceId
                  )!;
                  return (
                    <div key={`${group.title}-${gi}`} style={{ marginBottom: 24 }}>
                      <h3 style={{ margin: "10px 0 12px", fontSize: 15, color: "var(--text-muted)" }}>
                        {group.title}
                      </h3>
                      <div className="playlist-grid">
                        {group.data.map((item) => (
                          <div
                            key={item.id}
                            className="playlist-card"
                            onClick={() => handleOpenChart(currentPlugin, item)}
                          >
                            <div className="playlist-card-icon">
                              <Flame size={22} />
                            </div>
                            <div className="playlist-card-title">{item.title}</div>
                            <div className="playlist-card-meta">
                              {item.description || `来自 ${currentPlugin.record.name}`}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })
              )
            ) : sheetPlugins.length === 0 ? (
              <div className="empty-state">
                <Disc3 size={44} color="#3ddc97" />
                <h3>暂无支持「推荐歌单」的已启用音源</h3>
                <p>启用内置「B站音乐 · 免费全曲」或订阅更多 MusicFree 插件即可浏览海量歌单。</p>
                <button className="btn btn-primary" onClick={onOpenPluginsTab}>
                  前往音源插件中心
                </button>
              </div>
            ) : loadingSheets ? (
              <div className="empty-state">
                <Loader2 size={32} className="spin" color="#3ddc97" />
                <p>正在加载推荐歌单...</p>
              </div>
            ) : (
              <>
                <div className="playlist-grid">
                  {sheets.map((sheet) => {
                    const currentPlugin = sheetPlugins.find(
                      (p) => p.record.id === selectedSheetSourceId
                    )!;
                    return (
                      <div
                        key={sheet.id}
                        className="playlist-card"
                        onClick={() => handleOpenSheet(currentPlugin, sheet)}
                      >
                        <div className="sheet-card-cover">
                          <CoverImage src={sheet.coverImg} variant="card" iconSize={28} />
                        </div>
                        <div className="playlist-card-title">{sheet.title}</div>
                        <div className="playlist-card-meta">
                          {sheet.description || sheet.artist || currentPlugin.record.name}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {renderLoadMoreFooter(
                  sheets.length,
                  "个歌单",
                  sheetsPage,
                  sheetsIsEnd,
                  loadingMoreSheets,
                  handleLoadMoreSheets
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Mobile Track Action Drawer */}
      {sheetActionTarget && (() => {
        const { list, index, track } = sheetActionTarget;
        const isFav = favoriteIds.has(track.id) || track.isFavorite;
        const isOffline = Boolean(track.localPath) || downloadedIds.has(track.id);
        const dlState = activeDownloads[track.id];
        const isDownloading = dlState?.status === "downloading";
        return (
          <ActionSheetModal
            title={track.title}
            subtitle={track.artist}
            onClose={() => setSheetActionTarget(null)}
            items={[
              {
                id: "next",
                label: "下一首播放（插队）",
                icon: <ListStart size={17} />,
                onClick: () => onPlayNextTrack(track),
              },
              {
                id: "mv",
                label: "观看高清 MV",
                icon: <Film size={17} />,
                onClick: () => onPlayTrackMv(list, index),
              },
              {
                id: "fav",
                label: isFav ? "取消收藏" : "收藏到我喜欢的",
                icon: <Heart size={17} fill={isFav ? "currentColor" : "none"} />,
                active: isFav,
                onClick: () => {
                  void onToggleFavoriteTrack(track);
                },
              },
              {
                id: "download",
                label: isOffline
                  ? "已离线缓存"
                  : isDownloading
                  ? `正在下载 (${dlState?.percent || 0}%)`
                  : "下载到本地离线播放",
                icon: isOffline ? <CheckCircle2 size={17} /> : <Download size={17} />,
                active: isOffline,
                disabled: isDownloading,
                onClick: () => {
                  void onDownloadTrack(track);
                },
              },
              {
                id: "add-pl",
                label: "添加到本地歌单",
                icon: <ListPlus size={17} />,
                onClick: () => setAddModalTrack(track),
              },
            ]}
          />
        );
      })()}

      {/* Mobile Chart/Sheet Detail Extra Actions Drawer */}
      {showDetailMoreSheet && activeDetail && (
        <ActionSheetModal
          title={activeDetail.title}
          subtitle={`${activeDetail.sourceLabel} · ${activeDetail.tracks.length} 首`}
          onClose={() => setShowDetailMoreSheet(false)}
          items={[
            {
              id: "save-pl",
              label: "一键存为本地歌单",
              icon: <BookmarkPlus size={17} />,
              onClick: () => {
                void handleSaveCurrentDetail();
              },
            },
            {
              id: "dl-all",
              label: "离线下载整单",
              icon: <Download size={17} />,
              onClick: () => {
                void onDownloadBatch(activeDetail.title, activeDetail.tracks);
              },
            },
          ]}
        />
      )}

      {/* Add Online Track to Local Playlist Modal */}
      {addModalTrack && (
        <div className="modal-backdrop" onClick={() => setAddModalTrack(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>添加到本地歌单 · {addModalTrack.title}</h3>
            {playlists.length === 0 ? (
              <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                暂无本地歌单，点击下方新建一个。
              </div>
            ) : (
              playlists.map((pl) => (
                <button
                  key={pl.id}
                  className="nav-item"
                  onClick={async () => {
                    await onAddOnlineTrackToPlaylist(pl.id, addModalTrack);
                    setAddModalTrack(null);
                  }}
                >
                  <ListMusic size={16} />
                  <span>{pl.name}</span>
                  <span className="nav-badge">{pl.trackCount} 首</span>
                </button>
              ))
            )}
            <div className="modal-actions">
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setAddModalTrack(null);
                  setShowNewPlaylist(true);
                }}
              >
                <Plus size={14} /> 新建歌单
              </button>
              <button className="btn btn-secondary" onClick={() => setAddModalTrack(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {showNewPlaylist && (
        <div className="modal-backdrop" onClick={() => setShowNewPlaylist(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newPlName.trim()) return;
              await onCreatePlaylist(newPlName.trim());
              setNewPlName("");
              setShowNewPlaylist(false);
            }}
          >
            <h3>新建歌单</h3>
            <input
              className="text-input"
              placeholder="输入歌单名称..."
              value={newPlName}
              onChange={(e) => setNewPlName(e.target.value)}
              autoFocus
            />
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowNewPlaylist(false)}
              >
                取消
              </button>
              <button type="submit" className="btn btn-primary">
                创建
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
});
