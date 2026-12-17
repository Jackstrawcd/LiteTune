import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowLeft,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Download,
  FileText,
  Headphones,
  Loader2,
  Play,
  Plus,
  Rss,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  AUDIOBOOK_CATEGORIES,
  AUDIOBOOK_SOURCES,
  fetchAudiobookChapters,
  fetchRssAudiobook,
  searchAudiobooks,
} from "../services/audiobookService";
import { useBackHandler } from "../services/backHandler";
import { formatDuration } from "../services/tauriApi";
import {
  createSwipeStart,
  detectSwipeEnd,
  type SwipeTracker,
} from "../services/touchGestures";
import type {
  AudiobookItem,
  AudiobookRssFeed,
  AudiobookShelfEntry,
  AudiobookSourceId,
  DownloadProgressEvent,
  Track,
} from "../types/music";
import { CoverImage } from "./CoverImage";

interface AudiobooksViewProps {
  shelf: AudiobookShelfEntry[];
  rssFeeds: AudiobookRssFeed[];
  currentTrackId: string | null;
  downloadedIds: Set<string>;
  activeDownloads: Record<string, DownloadProgressEvent>;
  onPlayBookChapters: (
    book: AudiobookItem,
    chapters: Track[],
    startIndex: number,
    resumeSec?: number
  ) => void;
  onToggleShelf: (book: AudiobookItem) => void;
  onRemoveFromShelf: (bookId: string) => void;
  onImportTxtForBook: (book: AudiobookItem) => Promise<void>;
  onAddRssFeed: (feed: AudiobookRssFeed) => void;
  onDeleteRssFeed: (feedId: string) => void;
  onDownloadTrack: (track: Track) => Promise<void>;
  onDownloadBatch: (label: string, tracks: Track[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const AudiobooksView: React.FC<AudiobooksViewProps> = React.memo(
  ({
    shelf,
    rssFeeds,
    currentTrackId,
    downloadedIds,
    activeDownloads,
    onPlayBookChapters,
    onToggleShelf,
    onRemoveFromShelf,
    onImportTxtForBook,
    onAddRssFeed,
    onDeleteRssFeed,
    onDownloadTrack,
    onDownloadBatch,
    onNotify,
  }) => {
    const [mode, setMode] = useState<"plaza" | "shelf" | "rss">("plaza");
    const [sourceId, setSourceId] =
      useState<Exclude<AudiobookSourceId, "audiobook_rss">>("audiobook_bilibili");
    const [categoryId, setCategoryId] = useState<string>(AUDIOBOOK_CATEGORIES[0].id);

    // Plaza books state
    const [books, setBooks] = useState<AudiobookItem[]>([]);
    const [page, setPage] = useState(1);
    const [isEnd, setIsEnd] = useState(true);
    const [loadingBooks, setLoadingBooks] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);

    // Search state
    const [keyword, setKeyword] = useState("");
    const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
    const [searchResults, setSearchResults] = useState<AudiobookItem[] | null>(null);
    const [searchPage, setSearchPage] = useState(1);
    const [searchIsEnd, setSearchIsEnd] = useState(true);
    const [searching, setSearching] = useState(false);
    const searchInputRef = useRef<HTMLInputElement | null>(null);

    // RSS input
    const [rssUrlInput, setRssUrlInput] = useState("");
    const [addingRss, setAddingRss] = useState(false);

    // Opened Book Detail
    const [activeBook, setActiveBook] = useState<{
      book: AudiobookItem;
      chapters: Track[];
      description: string;
      page: number;
      isEnd: boolean;
      reversed: boolean;
    } | null>(null);
    const [loadingDetail, setLoadingDetail] = useState(false);
    const [loadingMoreChapters, setLoadingMoreChapters] = useState(false);

    const [navDir, setNavDir] = useState<"none" | "push" | "pop">("none");
    const swipeBackRef = useRef<SwipeTracker | null>(null);

    const activeCategory =
      AUDIOBOOK_CATEGORIES.find((c) => c.id === categoryId) || AUDIOBOOK_CATEGORIES[0];

    // Load category books when source or category changes
    useEffect(() => {
      if (mode !== "plaza") return;
      let cancelled = false;
      const query =
        sourceId === "audiobook_ximalaya"
          ? activeCategory.xmQuery
          : activeCategory.biliQuery;
      setLoadingBooks(true);
      searchAudiobooks(sourceId, query, 1)
        .then((res) => {
          if (cancelled) return;
          setBooks(res.items);
          setPage(1);
          setIsEnd(res.isEnd);
        })
        .catch((err) => {
          if (!cancelled) {
            setBooks([]);
            onNotify(`加载听书分类失败: ${err instanceof Error ? err.message : String(err)}`);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingBooks(false);
        });
      return () => {
        cancelled = true;
      };
    }, [mode, sourceId, activeCategory.id, activeCategory.biliQuery, activeCategory.xmQuery, onNotify]);

    const handleLoadMoreBooks = async () => {
      if (loadingMore || isEnd) return;
      const nextPage = page + 1;
      const query =
        sourceId === "audiobook_ximalaya"
          ? activeCategory.xmQuery
          : activeCategory.biliQuery;
      setLoadingMore(true);
      try {
        const res = await searchAudiobooks(sourceId, query, nextPage);
        setBooks((prev) => {
          const seen = new Set(prev.map((b) => b.id));
          return [...prev, ...res.items.filter((b) => !seen.has(b.id))];
        });
        setPage(nextPage);
        setIsEnd(res.isEnd);
      } catch (err) {
        onNotify(`加载更多失败: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setLoadingMore(false);
      }
    };

    const executeSearch = async (rawKw?: string) => {
      const q = (rawKw ?? keyword).trim();
      if (!q) return;
      setKeyword(q);
      setNavDir("push");
      setActiveBook(null);
      setSearching(true);
      try {
        const res = await searchAudiobooks(sourceId, q, 1);
        setSearchResults(res.items);
        setSearchPage(1);
        setSearchIsEnd(res.isEnd);
      } catch (err) {
        onNotify(`搜索听书失败: ${err instanceof Error ? err.message : String(err)}`);
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    };

    const handleSearchSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      void executeSearch();
    };

    const handleLoadMoreSearch = async () => {
      if (searching || searchIsEnd || !keyword.trim()) return;
      const nextPage = searchPage + 1;
      setSearching(true);
      try {
        const res = await searchAudiobooks(sourceId, keyword.trim(), nextPage);
        setSearchResults((prev) => {
          const list = prev || [];
          const seen = new Set(list.map((b) => b.id));
          return [...list, ...res.items.filter((b) => !seen.has(b.id))];
        });
        setSearchPage(nextPage);
        setSearchIsEnd(res.isEnd);
      } catch (err) {
        onNotify(`翻页搜索失败: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setSearching(false);
      }
    };

    const openBookDetail = useCallback(
      async (book: AudiobookItem, autoResume?: { chapterIndex: number; positionSec: number }) => {
        setNavDir("push");
        setLoadingDetail(true);
        try {
          const res = await fetchAudiobookChapters(book, 1);
          const detail = {
            book: {
              ...book,
              chapterCount: res.chapters.length || book.chapterCount,
              description: res.description || book.description,
            },
            chapters: res.chapters,
            description: res.description || book.description || "",
            page: 1,
            isEnd: res.isEnd,
            reversed: false,
          };
          setActiveBook(detail);
          if (autoResume && res.chapters.length > 0) {
            const idx = Math.max(0, Math.min(res.chapters.length - 1, autoResume.chapterIndex));
            onPlayBookChapters(detail.book, res.chapters, idx, autoResume.positionSec);
          }
        } catch (err) {
          onNotify(`打开有声书失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setLoadingDetail(false);
        }
      },
      [onNotify, onPlayBookChapters]
    );

    const handleLoadMoreChapters = async () => {
      if (!activeBook || activeBook.isEnd || loadingMoreChapters) return;
      const nextPage = activeBook.page + 1;
      setLoadingMoreChapters(true);
      try {
        const res = await fetchAudiobookChapters(activeBook.book, nextPage);
        setActiveBook((prev) => {
          if (!prev) return null;
          const seen = new Set(prev.chapters.map((c) => c.id));
          return {
            ...prev,
            chapters: [...prev.chapters, ...res.chapters.filter((c) => !seen.has(c.id))],
            page: nextPage,
            isEnd: res.isEnd,
          };
        });
      } catch (err) {
        onNotify(`加载更多章节失败: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setLoadingMoreChapters(false);
      }
    };

    const handleAddRssSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!rssUrlInput.trim() || addingRss) return;
      setAddingRss(true);
      try {
        const res = await fetchRssAudiobook(rssUrlInput.trim());
        onAddRssFeed(res.feed);
        setRssUrlInput("");
        onNotify(`已订阅 RSS 节目：${res.feed.title}（${res.chapters.length} 期）`);
        setNavDir("push");
        setActiveBook({
          book: res.book,
          chapters: res.chapters,
          description: res.book.description || "",
          page: 1,
          isEnd: true,
          reversed: false,
        });
      } catch (err) {
        onNotify(`订阅 RSS 失败: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setAddingRss(false);
      }
    };

    const closeDetail = useCallback(() => {
      setNavDir("pop");
      setActiveBook(null);
    }, []);

    const closeSearch = useCallback(() => {
      setNavDir("pop");
      setSearchResults(null);
      setMobileSearchOpen(false);
    }, []);

    const openMobileSearch = () => {
      setNavDir("push");
      setMobileSearchOpen(true);
      window.setTimeout(() => searchInputRef.current?.focus(), 120);
    };

    useBackHandler(
      activeBook !== null || searchResults !== null || mobileSearchOpen,
      () => {
        if (activeBook !== null) {
          closeDetail();
          return true;
        }
        if (searchResults !== null || mobileSearchOpen) {
          closeSearch();
          return true;
        }
        return false;
      },
      50
    );

    const handleSwipeStart = (e: React.TouchEvent) => {
      if (activeBook === null && searchResults === null && !mobileSearchOpen) {
        swipeBackRef.current = null;
        return;
      }
      swipeBackRef.current = createSwipeStart(e);
    };

    const handleSwipeEnd = (e: React.TouchEvent) => {
      const dir = detectSwipeEnd(swipeBackRef.current, e, { minDx: 72 });
      swipeBackRef.current = null;
      if (dir !== "right") return;
      if (activeBook !== null) closeDetail();
      else if (searchResults !== null || mobileSearchOpen) closeSearch();
    };

    const shelfMap = new Map(shelf.map((s) => [s.id, s]));
    const isMobileSearchMode = mobileSearchOpen || searchResults !== null;

    const renderBookGrid = (list: AudiobookItem[]) => (
      <div className="playlist-grid">
        {list.map((book) => {
          const inShelf = shelfMap.has(book.id);
          return (
            <div
              key={book.id}
              className="playlist-card audiobook-card"
              onClick={() => void openBookDetail(book)}
            >
              <div className="sheet-card-cover">
                <CoverImage src={book.coverUrl} variant="card" iconSize={30} />
                {inShelf && <span className="book-shelf-badge">书架</span>}
              </div>
              <div className="playlist-card-title">{book.title}</div>
              <div className="playlist-card-meta">
                {book.author}
                {book.chapterCount
                  ? ` · ${book.chapterCount} 集`
                  : book.duration
                  ? ` · ${formatDuration(book.duration)}`
                  : ""}
              </div>
            </div>
          );
        })}
      </div>
    );

    return (
      <>
        <div className="page-header discover-page-header">
          <div className="page-title-wrap">
            {mobileSearchOpen ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className="btn-icon mobile-search-back"
                  onClick={closeSearch}
                  title="返回听书"
                >
                  <ArrowLeft size={18} />
                </button>
                <h1>搜索有声书</h1>
              </div>
            ) : (
              <>
                <h1>有声听书 · 名著与小说</h1>
                <div className="page-subtitle mobile-hide">
                  独立听书空间 · 自动记忆章节断点、专属倍速、跳过片头与本地 TXT 边听边看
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
                title="搜索有声书"
              >
                <Search size={15} />
                <span>搜书</span>
              </button>
            )}
          </div>
        </div>

        {/* Search Bar (inline on desktop; dedicated search page on mobile) */}
        <form
          className={`toolbar discover-search-bar ${
            isMobileSearchMode ? "mobile-search-active page-anim-push" : "mobile-search-hidden"
          }`}
          onSubmit={handleSearchSubmit}
        >
          <div className="search-box discover-search-input">
            <Search size={15} color="#666e82" />
            <input
              ref={searchInputRef}
              placeholder="搜书名、名著、评书、小说、主播..."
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
              value={sourceId}
              onChange={(e) =>
                setSourceId(e.target.value as Exclude<AudiobookSourceId, "audiobook_rss">)
              }
            >
              {AUDIOBOOK_SOURCES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button type="submit" className="btn btn-primary" disabled={searching}>
              {searching ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
              <span>搜书</span>
            </button>
          </div>
        </form>

        <div
          className="scroll-area"
          onTouchStart={handleSwipeStart}
          onTouchEnd={handleSwipeEnd}
        >
          {loadingDetail ? (
            <div className="empty-state">
              <Loader2 size={34} className="spin" color="var(--accent)" />
              <h3>正在加载书籍章节目录...</h3>
            </div>
          ) : activeBook ? (
            /* Book Detail + Chapters View */
            <div key={`book-${activeBook.book.id}`} className="page-anim-push">
              <button
                className="btn btn-secondary"
                style={{ marginBottom: 12, padding: "5px 10px" }}
                onClick={closeDetail}
              >
                <ArrowLeft size={14} /> 返回列表
              </button>

              {(() => {
                const shelfEntry = shelfMap.get(activeBook.book.id);
                const orderedChapters = activeBook.reversed
                  ? [...activeBook.chapters].reverse()
                  : activeBook.chapters;
                const resumeIdx = shelfEntry
                  ? Math.max(
                      0,
                      Math.min(activeBook.chapters.length - 1, shelfEntry.lastChapterIndex)
                    )
                  : 0;
                const next10Undownloaded = activeBook.chapters
                  .slice(resumeIdx, resumeIdx + 10)
                  .filter((c) => !c.localPath && !downloadedIds.has(c.id));

                return (
                  <>
                    <div className="book-hero-card">
                      <div className="book-hero-cover">
                        <CoverImage src={activeBook.book.coverUrl} variant="card" iconSize={36} />
                      </div>
                      <div className="book-hero-info">
                        <h2 className="book-hero-title">{activeBook.book.title}</h2>
                        <div className="book-hero-meta">
                          <span>主播：{activeBook.book.author}</span>
                          <span>·</span>
                          <span>共 {activeBook.chapters.length} 集</span>
                          {shelfEntry?.txtPath && (
                            <span className="cap-chip">已绑定 TXT 原文</span>
                          )}
                        </div>
                        {activeBook.description && (
                          <div className="book-hero-desc">{activeBook.description}</div>
                        )}
                        {shelfEntry && shelfEntry.lastChapterTitle && (
                          <div className="book-resume-hint">
                            上次听到：第 {shelfEntry.lastChapterIndex + 1} 集 ·{" "}
                            {formatDuration(shelfEntry.lastPositionSec)}
                          </div>
                        )}
                        <div className="header-actions" style={{ marginTop: 8 }}>
                          {activeBook.chapters.length > 0 && (
                            <button
                              className="btn btn-primary"
                              onClick={() =>
                                onPlayBookChapters(
                                  activeBook.book,
                                  activeBook.chapters,
                                  resumeIdx,
                                  shelfEntry?.lastPositionSec || 0
                                )
                              }
                            >
                              <Play size={15} fill="currentColor" />
                              {shelfEntry && shelfEntry.lastPositionSec > 5
                                ? `续听第 ${resumeIdx + 1} 集`
                                : "开始收听"}
                            </button>
                          )}
                          <button
                            className={`btn ${shelfEntry ? "btn-primary" : "btn-secondary"}`}
                            onClick={() => onToggleShelf(activeBook.book)}
                          >
                            <BookMarked size={15} />
                            <span>{shelfEntry ? "已在书架" : "加入书架"}</span>
                          </button>
                          <button
                            className="btn btn-secondary"
                            onClick={() => void onImportTxtForBook(activeBook.book)}
                            title="导入本地 .txt 电子书原文，播放页可边听边看"
                          >
                            <FileText size={15} />
                            <span>{shelfEntry?.txtPath ? "更换 TXT" : "导入 TXT 原文"}</span>
                          </button>
                          {next10Undownloaded.length > 0 && (
                            <button
                              className="btn btn-secondary"
                              onClick={() =>
                                void onDownloadBatch(
                                  `${activeBook.book.title} (后续${next10Undownloaded.length}集)`,
                                  next10Undownloaded
                                )
                              }
                            >
                              <Download size={15} />
                              <span>缓存后续 {next10Undownloaded.length} 集</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="book-chapters-toolbar">
                      <strong>章节目录 ({activeBook.chapters.length})</strong>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        onClick={() =>
                          setActiveBook((prev) =>
                            prev ? { ...prev, reversed: !prev.reversed } : null
                          )
                        }
                      >
                        <ArrowDownUp size={13} />
                        <span>{activeBook.reversed ? "当前：倒序" : "当前：正序"}</span>
                      </button>
                    </div>

                    <div className="track-list">
                      {orderedChapters.map((ch) => {
                        const realIdx = activeBook.chapters.findIndex((c) => c.id === ch.id);
                        const isCurrent = ch.id === currentTrackId;
                        const isOffline = Boolean(ch.localPath) || downloadedIds.has(ch.id);
                        const dlState = activeDownloads[ch.id];
                        const isDownloading = dlState?.status === "downloading";

                        return (
                          <div
                            key={ch.id}
                            className={`track-row book-chapter-row ${isCurrent ? "playing" : ""}`}
                            onClick={() =>
                              onPlayBookChapters(
                                activeBook.book,
                                activeBook.chapters,
                                realIdx >= 0 ? realIdx : 0,
                                0
                              )
                            }
                          >
                            <div className="track-index">
                              {isCurrent ? "▶" : realIdx + 1}
                            </div>
                            <div className="track-main">
                              <div className="track-title">
                                <span className="track-title-text">{ch.title}</span>
                                {isOffline && <span className="cap-chip">已离线</span>}
                              </div>
                              <div className="track-artist">
                                {ch.duration > 0 ? formatDuration(ch.duration) : "在线章节"}
                              </div>
                            </div>
                            <div className="track-actions" onClick={(e) => e.stopPropagation()}>
                              <button
                                className={`btn-icon ${isOffline ? "active" : ""}`}
                                disabled={isDownloading}
                                onClick={() => void onDownloadTrack(ch)}
                                title={
                                  isOffline
                                    ? "已离线"
                                    : isDownloading
                                    ? `下载中 ${dlState?.percent || 0}%`
                                    : "离线下载本集"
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
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {!activeBook.isEnd && (
                      <div style={{ display: "flex", justifyContent: "center", padding: "16px 0" }}>
                        <button
                          className="btn btn-secondary"
                          disabled={loadingMoreChapters}
                          onClick={handleLoadMoreChapters}
                        >
                          {loadingMoreChapters ? (
                            <Loader2 size={15} className="spin" />
                          ) : (
                            <ChevronDown size={15} />
                          )}
                          <span>加载更多章节</span>
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          ) : mobileSearchOpen && searchResults === null ? (
            <div key="ab-search-empty" className="empty-state page-anim-push" style={{ paddingTop: 44 }}>
              <Headphones size={42} color="#556074" />
              <h3>搜索免费有声书、名著与评书</h3>
              <p>例如：三国演义、红楼梦、明朝那些事儿、三体、单田芳评书、凡人修仙传</p>
            </div>
          ) : searchResults !== null ? (
            <div key="ab-search-res" className="page-anim-push">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 14,
                  flexWrap: "wrap",
                }}
              >
                <button className="btn btn-secondary" onClick={closeSearch}>
                  <ArrowLeft size={14} /> 返回听书
                </button>
                <span style={{ fontSize: 13, color: "var(--text-muted)" }}>
                  「{keyword}」找到 {searchResults.length} 本有声书
                </span>
              </div>
              {searchResults.length === 0 ? (
                <div className="empty-state">
                  <BookOpen size={40} color="#556074" />
                  <h3>暂未找到相关有声书</h3>
                  <p>可切换上方音源（B 站有声书 / 喜马拉雅免费）或简化书名重试。</p>
                </div>
              ) : (
                <>
                  {renderBookGrid(searchResults)}
                  {!searchIsEnd && (
                    <div style={{ display: "flex", justifyContent: "center", padding: "16px 0" }}>
                      <button
                        className="btn btn-secondary"
                        disabled={searching}
                        onClick={handleLoadMoreSearch}
                      >
                        {searching ? (
                          <Loader2 size={15} className="spin" />
                        ) : (
                          <ChevronDown size={15} />
                        )}
                        <span>加载更多书目</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            /* Main Audiobook Hub: Plaza / Shelf / RSS */
            <div key="ab-home" className={navDir === "pop" ? "page-anim-pop" : undefined}>
              <div className="discover-nav-panel">
                <div className="discover-mode-row">
                  <div className="discover-segment" role="tablist">
                    <button
                      className={`discover-segment-btn ${mode === "plaza" ? "active" : ""}`}
                      onClick={() => setMode("plaza")}
                    >
                      <Headphones size={15} /> 听书广场
                    </button>
                    <button
                      className={`discover-segment-btn ${mode === "shelf" ? "active" : ""}`}
                      onClick={() => setMode("shelf")}
                    >
                      <BookMarked size={15} /> 书架 ({shelf.length})
                    </button>
                    <button
                      className={`discover-segment-btn ${mode === "rss" ? "active" : ""}`}
                      onClick={() => setMode("rss")}
                    >
                      <Rss size={15} /> RSS
                    </button>
                  </div>
                </div>

                {mode === "plaza" && (
                  <>
                    <div className="source-tabs">
                      <span className="source-tabs-label">听书源</span>
                      {AUDIOBOOK_SOURCES.map((s) => (
                        <button
                          key={s.id}
                          className={`source-tab ${sourceId === s.id ? "active" : ""}`}
                          onClick={() => setSourceId(s.id)}
                        >
                          {s.name}
                        </button>
                      ))}
                    </div>

                    <div className="tag-bar">
                      <span className="tag-bar-label">分类</span>
                      <div className="tag-strip">
                        {AUDIOBOOK_CATEGORIES.map((cat) => (
                          <button
                            key={cat.id}
                            className={`tag-chip ${categoryId === cat.id ? "active" : ""}`}
                            onClick={() => setCategoryId(cat.id)}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {mode === "plaza" ? (
                loadingBooks ? (
                  <div className="empty-state">
                    <Loader2 size={32} className="spin" color="var(--accent)" />
                    <h3>正在加载「{activeCategory.label}」有声书...</h3>
                  </div>
                ) : books.length === 0 ? (
                  <div className="empty-state">
                    <BookOpen size={42} color="#556074" />
                    <h3>暂无数据</h3>
                    <p>可切换到另一个听书源或使用搜索框查找具体书名。</p>
                  </div>
                ) : (
                  <>
                    {renderBookGrid(books)}
                    {!isEnd && (
                      <div style={{ display: "flex", justifyContent: "center", padding: "16px 0" }}>
                        <button
                          className="btn btn-secondary"
                          disabled={loadingMore}
                          onClick={handleLoadMoreBooks}
                        >
                          {loadingMore ? (
                            <Loader2 size={15} className="spin" />
                          ) : (
                            <ChevronDown size={15} />
                          )}
                          <span>加载更多有声书</span>
                        </button>
                      </div>
                    )}
                  </>
                )
              ) : mode === "shelf" ? (
                shelf.length === 0 ? (
                  <div className="empty-state">
                    <BookMarked size={44} color="#556074" />
                    <h3>书架还是空的</h3>
                    <p>在「听书广场」或搜书结果中打开任意一本书，点击「加入书架」即可自动记录听书进度与绑定本地 TXT 原文。</p>
                    <button className="btn btn-primary" onClick={() => setMode("plaza")}>
                      <Headphones size={15} /> 去听书广场逛逛
                    </button>
                  </div>
                ) : (
                  <div className="plugin-list">
                    {shelf.map((entry) => {
                      const item: AudiobookItem = {
                        id: entry.id,
                        sourceId: entry.sourceId,
                        externalId: entry.externalId,
                        title: entry.title,
                        author: entry.author,
                        coverUrl: entry.coverUrl,
                        description: entry.description,
                        chapterCount: entry.chapterCount,
                      };
                      return (
                        <div
                          key={entry.id}
                          className="plugin-row book-shelf-row"
                          onClick={() => void openBookDetail(item)}
                          style={{ cursor: "pointer" }}
                        >
                          <div className="book-shelf-thumb">
                            <CoverImage src={entry.coverUrl} variant="track" iconSize={20} />
                          </div>
                          <div className="track-main plugin-row-info">
                            <div className="track-title">
                              <span className="track-title-text">{entry.title}</span>
                              {entry.txtPath && <span className="cap-chip">TXT</span>}
                            </div>
                            <div className="track-artist">
                              {entry.author} · 已听到第 {entry.lastChapterIndex + 1} 集
                              {entry.lastPositionSec > 0
                                ? ` (${formatDuration(entry.lastPositionSec)})`
                                : ""}
                            </div>
                          </div>
                          <div
                            className="plugin-row-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              className="btn btn-primary"
                              style={{ padding: "6px 12px", fontSize: 12 }}
                              onClick={() =>
                                void openBookDetail(item, {
                                  chapterIndex: entry.lastChapterIndex,
                                  positionSec: entry.lastPositionSec,
                                })
                              }
                            >
                              <Play size={13} fill="currentColor" /> 续听
                            </button>
                            <button
                              className="btn-icon"
                              onClick={() => onRemoveFromShelf(entry.id)}
                              title="移出书架"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                /* RSS Subscription Tab */
                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                  <section className="panel-card">
                    <div className="panel-header">
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <Rss size={17} color="var(--accent)" />
                        <h3>订阅公开播客 / 有声书 RSS 源</h3>
                      </div>
                      <span className="panel-hint">
                        支持任意标准 Podcast RSS XML 链接，开放无广告永不失效
                      </span>
                    </div>
                    <form className="inline-form" onSubmit={handleAddRssSubmit}>
                      <input
                        className="text-input plugin-input-url"
                        placeholder="粘贴 RSS 订阅链接，例如 https://.../feed.xml"
                        value={rssUrlInput}
                        onChange={(e) => setRssUrlInput(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={addingRss || !rssUrlInput.trim()}
                      >
                        {addingRss ? (
                          <Loader2 size={15} className="spin" />
                        ) : (
                          <Plus size={15} />
                        )}
                        添加订阅
                      </button>
                    </form>
                  </section>

                  {rssFeeds.length === 0 ? (
                    <div className="empty-state" style={{ paddingTop: 28 }}>
                      <Rss size={38} color="#556074" />
                      <h3>还没有添加 RSS 订阅</h3>
                      <p>粘贴你常听的读书播客、历史人文电台或自建有声书 RSS 链接即可直接收听。</p>
                    </div>
                  ) : (
                    <div className="plugin-list">
                      {rssFeeds.map((feed) => {
                        const asBook: AudiobookItem = {
                          id: feed.id,
                          sourceId: "audiobook_rss",
                          externalId: feed.url,
                          title: feed.title,
                          author: feed.author,
                          coverUrl: feed.coverUrl,
                          description: feed.description,
                        };
                        return (
                          <div
                            key={feed.id}
                            className="plugin-row"
                            style={{ cursor: "pointer" }}
                            onClick={() => void openBookDetail(asBook)}
                          >
                            <div className="book-shelf-thumb">
                              <CoverImage src={feed.coverUrl} variant="track" iconSize={18} />
                            </div>
                            <div className="track-main plugin-row-info">
                              <div className="track-title">
                                <span className="track-title-text">{feed.title}</span>
                              </div>
                              <div className="track-artist">{feed.url}</div>
                            </div>
                            <div
                              className="plugin-row-actions"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                className="btn btn-secondary"
                                style={{ padding: "5px 10px", fontSize: 12 }}
                                onClick={() => void openBookDetail(asBook)}
                              >
                                打开节目
                              </button>
                              <button
                                className="btn-icon"
                                onClick={() => onDeleteRssFeed(feed.id)}
                                title="移除 RSS 订阅"
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </>
    );
  }
);
