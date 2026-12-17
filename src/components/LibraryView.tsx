import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  FileAudio,
  Film,
  Flame,
  FolderPlus,
  Heart,
  ListMusic,
  ListPlus,
  ListStart,
  Loader2,
  MoreHorizontal,
  Music2,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { formatDuration, getTrackCoverUrl } from "../services/tauriApi";
import { useBackHandler } from "../services/backHandler";
import {
  createSwipeStart,
  detectSwipeEnd,
  type SwipeTracker,
} from "../services/touchGestures";
import { CoverImage } from "./CoverImage";
import { ActionSheetModal } from "./TrackActionSheet";
import type {
  DownloadProgressEvent,
  NavTab,
  Playlist,
  ServerInfo,
  Track,
} from "../types/music";

type SortBy = "default" | "title" | "plays" | "duration";

interface LibraryViewProps {
  tab: Extract<NavTab, "library" | "favorites" | "recent" | "playlists">;
  tracks: Track[];
  recentTracks: Track[];
  mostPlayedTracks: Track[];
  playlists: Playlist[];
  selectedPlaylist: Playlist | null;
  playlistTracks: Track[];
  currentTrackId: string | null;
  serverInfo: ServerInfo | null;
  searchQuery: string;
  isScanning: boolean;
  downloadedIds: Set<string>;
  activeDownloads: Record<string, DownloadProgressEvent>;
  onSearchChange: (q: string) => void;
  onScanFolder: () => void;
  onImportFiles: () => void;
  onPlayTrackList: (list: Track[], startIndex: number, shuffle?: boolean) => void;
  onPlayTrackMv: (list: Track[], startIndex: number) => void;
  onPlayNextTrack: (track: Track) => void;
  onToggleFavorite: (trackId: string) => void;
  onDownloadTrack: (track: Track) => Promise<void>;
  onDownloadBatch: (label: string, tracks: Track[]) => Promise<void>;
  onDeleteTrack: (trackId: string) => void;
  onClearRecentHistory: () => Promise<void>;
  onSelectPlaylist: (pl: Playlist | null) => void;
  onCreatePlaylist: (name: string) => Promise<void>;
  onRenamePlaylist: (playlistId: string, name: string) => Promise<void>;
  onDeletePlaylist: (playlistId: string) => Promise<void>;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onExportPlaylist: (playlist: Playlist, format: "json" | "m3u") => Promise<void>;
  onImportPlaylist: () => Promise<void>;
  onOpenImportWizard: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = React.memo(({
  tab,
  tracks,
  recentTracks,
  mostPlayedTracks,
  playlists,
  selectedPlaylist,
  playlistTracks,
  currentTrackId,
  serverInfo,
  searchQuery,
  isScanning,
  downloadedIds,
  activeDownloads,
  onSearchChange,
  onScanFolder,
  onImportFiles,
  onPlayTrackList,
  onPlayTrackMv,
  onPlayNextTrack,
  onToggleFavorite,
  onDownloadTrack,
  onDownloadBatch,
  onDeleteTrack,
  onClearRecentHistory,
  onSelectPlaylist,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onAddTrackToPlaylist,
  onRemoveTrackFromPlaylist,
  onExportPlaylist,
  onImportPlaylist,
  onOpenImportWizard,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [renameTarget, setRenameTarget] = useState<Playlist | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [addModalTrack, setAddModalTrack] = useState<Track | null>(null);
  const [sheetTrackCtx, setSheetTrackCtx] = useState<{
    list: Track[];
    index: number;
    track: Track;
    inPlaylistId?: string;
  } | null>(null);
  const [showPlaylistMoreSheet, setShowPlaylistMoreSheet] = useState(false);
  const [headerMoreSheet, setHeaderMoreSheet] = useState<"playlists" | "library" | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<"all" | "local" | "online">("all");
  const [recentMode, setRecentMode] = useState<"recent" | "top">("recent");
  const [sortBy, setSortBy] = useState<SortBy>("default");
  const [playlistNavDir, setPlaylistNavDir] = useState<"none" | "push" | "pop">("none");
  const swipeBackRef = useRef<SwipeTracker | null>(null);

  // Android system Back gesture: close library modals -> exit playlist detail
  useBackHandler(
    Boolean(showCreateModal || renameTarget || addModalTrack),
    () => {
      if (showCreateModal) {
        setShowCreateModal(false);
        return true;
      }
      if (renameTarget) {
        setRenameTarget(null);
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
    tab === "playlists" && selectedPlaylist !== null,
    () => {
      setPlaylistNavDir("pop");
      onSelectPlaylist(null);
      return true;
    },
    50
  );

  const handlePlaylistDetailTouchStart = (e: React.TouchEvent) => {
    swipeBackRef.current = createSwipeStart(e);
  };

  const handlePlaylistDetailTouchEnd = (e: React.TouchEvent) => {
    const dir = detectSwipeEnd(swipeBackRef.current, e, { minDx: 72 });
    swipeBackRef.current = null;
    if (dir === "right") {
      setPlaylistNavDir("pop");
      onSelectPlaylist(null);
    }
  };

  const applySort = (list: Track[]): Track[] => {
    if (sortBy === "default") return list;
    const copy = [...list];
    if (sortBy === "title") {
      copy.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
    } else if (sortBy === "plays") {
      copy.sort((a, b) => (b.playCount || 0) - (a.playCount || 0));
    } else if (sortBy === "duration") {
      copy.sort((a, b) => (b.duration || 0) - (a.duration || 0));
    }
    return copy;
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    await onRenamePlaylist(renameTarget.id, renameValue.trim());
    setRenameTarget(null);
    setRenameValue("");
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    await onCreatePlaylist(newPlaylistName.trim());
    setNewPlaylistName("");
    setShowCreateModal(false);
  };

  const renderTrackList = (
    list: Track[],
    opts?: { inPlaylistId?: string }
  ) => {
    if (list.length === 0) {
      return (
        <div className="empty-state">
          <Music2 size={44} color="#556074" />
          <h3>
            {tab === "favorites"
              ? "还没有收藏的歌曲"
              : tab === "recent"
              ? "还没有播放记录"
              : opts?.inPlaylistId
              ? "这个歌单还没有歌曲"
              : "曲库为空"}
          </h3>
          <p>
            {tab === "library"
              ? "点击右上角「扫描文件夹」或「导入音频」，即可极速读取 MP3 / FLAC / M4A / WAV / OGG 及内嵌封面与同目录 LRC 歌词。"
              : tab === "favorites"
              ? "在歌曲列表或播放条点击红心图标，即可将歌曲加入收藏。"
              : tab === "recent"
              ? "播放过的在线歌曲与本地歌曲都会自动记录在这里，方便随时回听。"
              : "可以在「本地曲库」中将喜欢的歌曲加入此歌单。"}
          </p>
          {tab === "library" && (
            <button className="btn btn-primary" onClick={onScanFolder}>
              <FolderPlus size={16} /> 选择音乐文件夹
            </button>
          )}
        </div>
      );
    }

    return (
      <div className="track-list">
        {list.map((track, idx) => {
          const isCurrent = track.id === currentTrackId;
          const coverUrl = getTrackCoverUrl(track, serverInfo);
          const isOffline = Boolean(track.localPath) || downloadedIds.has(track.id);
          const dlState = activeDownloads[track.id];
          const isDownloading = dlState?.status === "downloading";
          const isDirectMv =
            track.sourceId === "builtin_bilibili_music" ||
            /\bmv\b/i.test(track.title) ||
            /bilibili/i.test(track.sourceId || "");

          return (
            <div
              key={track.id}
              className={`track-row ${isCurrent ? "playing" : ""}`}
              onClick={() => onPlayTrackList(list, idx, false)}
            >
              <div className="track-index">{isCurrent ? "▶" : idx + 1}</div>
              <div className="track-cover">
                <CoverImage src={coverUrl} variant="track" iconSize={16} />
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
                  {track.format && track.format !== "ref" && (
                    <span className="format-pill mobile-hide">{track.format}</span>
                  )}
                  {track.sourceType === "downloaded" ? (
                    <span className="cap-chip mobile-hide">已离线</span>
                  ) : track.sourceType === "local" ? (
                    <span className="cap-chip mobile-hide">本地</span>
                  ) : (
                    <span className="cap-chip cap-chip-online mobile-hide">在线</span>
                  )}
                  {tab === "recent" && track.playCount > 0 && (
                    <span className="cap-chip">听过 {track.playCount} 次</span>
                  )}
                </div>
                <div className="track-artist">{track.artist}</div>
              </div>
              <div className="track-album">{track.album || "—"}</div>
              <div className="track-duration">{formatDuration(track.duration)}</div>
              <div className="track-actions" onClick={(e) => e.stopPropagation()}>
                <div className="desktop-row-actions">
                  <button
                    className="btn-icon"
                    onClick={() => onPlayNextTrack(track)}
                    title="下一首播放（插队）"
                  >
                    <ListStart size={15} />
                  </button>
                  {!isOffline && (
                    <button
                      className="btn-icon"
                      disabled={isDownloading}
                      onClick={() => onDownloadTrack(track)}
                      title={isDownloading ? `下载中 ${dlState?.percent || 0}%` : "离线下载"}
                    >
                      {isDownloading ? (
                        <Loader2 size={15} className="spin" />
                      ) : (
                        <Download size={15} />
                      )}
                    </button>
                  )}
                  {isOffline && track.sourceType === "downloaded" && (
                    <span className="btn-icon active" title="已离线缓存">
                      <CheckCircle2 size={15} />
                    </span>
                  )}
                  <button
                    className={`btn-icon ${track.isFavorite ? "heart-active" : ""}`}
                    onClick={() => onToggleFavorite(track.id)}
                    title="收藏"
                  >
                    <Heart size={15} fill={track.isFavorite ? "currentColor" : "none"} />
                  </button>
                  <button
                    className="btn-icon"
                    onClick={() => setAddModalTrack(track)}
                    title="添加到歌单"
                  >
                    <ListPlus size={15} />
                  </button>
                  {opts?.inPlaylistId ? (
                    <button
                      className="btn-icon"
                      onClick={() => onRemoveTrackFromPlaylist(opts.inPlaylistId!, track.id)}
                      title="从歌单移除"
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : (
                    <button
                      className="btn-icon"
                      onClick={() => onDeleteTrack(track.id)}
                      title="从曲库移除"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
                <button
                  className="btn-icon mobile-more-btn"
                  onClick={() =>
                    setSheetTrackCtx({
                      list,
                      index: idx,
                      track,
                      inPlaylistId: opts?.inPlaylistId,
                    })
                  }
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
  };

  const renderTrackActionSheet = () => {
    if (!sheetTrackCtx) return null;
    const { list, index, track, inPlaylistId } = sheetTrackCtx;
    const isOffline = Boolean(track.localPath) || downloadedIds.has(track.id);
    const dlState = activeDownloads[track.id];
    const isDownloading = dlState?.status === "downloading";

    return (
      <ActionSheetModal
        title={track.title}
        subtitle={track.artist}
        onClose={() => setSheetTrackCtx(null)}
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
            label: track.isFavorite ? "取消收藏" : "收藏到我喜欢的",
            icon: <Heart size={17} fill={track.isFavorite ? "currentColor" : "none"} />,
            active: track.isFavorite,
            onClick: () => onToggleFavorite(track.id),
          },
          ...(!isOffline
            ? [
                {
                  id: "dl",
                  label: isDownloading ? `下载中 (${dlState?.percent || 0}%)` : "离线下载到本地",
                  icon: <Download size={17} />,
                  disabled: isDownloading,
                  onClick: () => {
                    void onDownloadTrack(track);
                  },
                },
              ]
            : []),
          {
            id: "add-pl",
            label: "添加到歌单",
            icon: <ListPlus size={17} />,
            onClick: () => setAddModalTrack(track),
          },
          {
            id: "del",
            label: inPlaylistId ? "从歌单移除" : "从曲库移除",
            icon: <Trash2 size={17} />,
            danger: true,
            onClick: () => {
              if (inPlaylistId) {
                void onRemoveTrackFromPlaylist(inPlaylistId, track.id);
              } else {
                onDeleteTrack(track.id);
              }
            },
          },
        ]}
      />
    );
  };

  // Playlists Overview or Detail
  if (tab === "playlists") {
    if (selectedPlaylist) {
      return (
        <div key={`pl-detail-${selectedPlaylist.id}`} className="page-view-shell page-anim-push">
          <div className="page-header">
            <div className="page-title-wrap">
              <button
                className="btn btn-secondary"
                style={{ marginBottom: 8, padding: "5px 10px" }}
                onClick={() => {
                  setPlaylistNavDir("pop");
                  onSelectPlaylist(null);
                }}
              >
                <ArrowLeft size={14} /> 返回全部歌单
              </button>
              <h1>{selectedPlaylist.name}</h1>
              <div className="page-subtitle">共 {playlistTracks.length} 首曲目</div>
            </div>
            <div className="header-actions">
              {playlistTracks.length > 0 && (
                <>
                  <button
                    className="btn btn-primary"
                    onClick={() => onPlayTrackList(playlistTracks, 0, false)}
                  >
                    <Play size={15} fill="currentColor" /> 播放全部
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() =>
                      onPlayTrackList(
                        playlistTracks,
                        Math.floor(Math.random() * playlistTracks.length),
                        true
                      )
                    }
                  >
                    <Shuffle size={15} />
                    <span className="mobile-hide-label">随机播放</span>
                  </button>
                  {playlistTracks.some((t) => !t.localPath && !downloadedIds.has(t.id)) && (
                    <button
                      className="btn btn-secondary mobile-hide"
                      onClick={() =>
                        onDownloadBatch(
                          selectedPlaylist.name,
                          playlistTracks.filter((t) => !t.localPath && !downloadedIds.has(t.id))
                        )
                      }
                    >
                      <Download size={15} /> 离线下载整单
                    </button>
                  )}
                </>
              )}
              <button
                className="btn btn-secondary mobile-hide"
                onClick={() => {
                  setRenameTarget(selectedPlaylist);
                  setRenameValue(selectedPlaylist.name);
                }}
                title="重命名歌单"
              >
                <Pencil size={14} /> 重命名
              </button>
              <button
                className="btn btn-secondary mobile-hide"
                onClick={() => onExportPlaylist(selectedPlaylist, "json")}
                title="导出 JSON 歌单（跨 Android / Mac 互传）"
              >
                <Download size={15} /> 导出 JSON
              </button>
              <button
                className="btn btn-secondary mobile-hide"
                onClick={() => onExportPlaylist(selectedPlaylist, "m3u")}
              >
                <Download size={15} /> 导出 M3U
              </button>
              <button
                className="btn btn-danger mobile-hide"
                onClick={async () => {
                  await onDeletePlaylist(selectedPlaylist.id);
                  onSelectPlaylist(null);
                }}
              >
                <Trash2 size={15} /> 删除歌单
              </button>
              <button
                className="btn btn-secondary mobile-more-btn"
                onClick={() => setShowPlaylistMoreSheet(true)}
                title="更多歌单操作"
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
          </div>

          <div className="toolbar" style={{ paddingTop: 4, paddingBottom: 4, justifyContent: "flex-end" }}>
            <select
              className="select-input"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortBy)}
              style={{ maxWidth: 150 }}
            >
              <option value="default">默认排序</option>
              <option value="title">按歌名 A-Z</option>
              <option value="plays">按播放次数</option>
              <option value="duration">按曲目时长</option>
            </select>
          </div>

          <div
            className="scroll-area"
            onTouchStart={handlePlaylistDetailTouchStart}
            onTouchEnd={handlePlaylistDetailTouchEnd}
          >
            {renderTrackList(applySort(playlistTracks), { inPlaylistId: selectedPlaylist.id })}
          </div>

          {showPlaylistMoreSheet && (
            <ActionSheetModal
              title={selectedPlaylist.name}
              subtitle={`共 ${playlistTracks.length} 首曲目`}
              onClose={() => setShowPlaylistMoreSheet(false)}
              items={[
                ...(playlistTracks.some((t) => !t.localPath && !downloadedIds.has(t.id))
                  ? [
                      {
                        id: "dl-all",
                        label: "离线下载整单",
                        icon: <Download size={17} />,
                        onClick: () => {
                          void onDownloadBatch(
                            selectedPlaylist.name,
                            playlistTracks.filter((t) => !t.localPath && !downloadedIds.has(t.id))
                          );
                        },
                      },
                    ]
                  : []),
                {
                  id: "rename",
                  label: "重命名歌单",
                  icon: <Pencil size={17} />,
                  onClick: () => {
                    setRenameTarget(selectedPlaylist);
                    setRenameValue(selectedPlaylist.name);
                  },
                },
                {
                  id: "exp-json",
                  label: "导出 JSON 歌单",
                  icon: <Download size={17} />,
                  onClick: () => {
                    void onExportPlaylist(selectedPlaylist, "json");
                  },
                },
                {
                  id: "exp-m3u",
                  label: "导出 M3U 歌单",
                  icon: <Download size={17} />,
                  onClick: () => {
                    void onExportPlaylist(selectedPlaylist, "m3u");
                  },
                },
                {
                  id: "del-pl",
                  label: "删除歌单",
                  icon: <Trash2 size={17} />,
                  danger: true,
                  onClick: async () => {
                    await onDeletePlaylist(selectedPlaylist.id);
                    onSelectPlaylist(null);
                  },
                },
              ]}
            />
          )}

          {renderTrackActionSheet()}

          {renameTarget && (
            <div className="modal-backdrop" onClick={() => setRenameTarget(null)}>
              <form
                className="modal-card"
                onClick={(e) => e.stopPropagation()}
                onSubmit={handleRenameSubmit}
              >
                <h3>重命名歌单</h3>
                <input
                  className="text-input"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  placeholder="输入新的歌单名称..."
                  autoFocus
                />
                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setRenameTarget(null)}
                  >
                    取消
                  </button>
                  <button type="submit" className="btn btn-primary">
                    保存
                  </button>
                </div>
              </form>
            </div>
          )}

          {addModalTrack && (
            <div className="modal-backdrop" onClick={() => setAddModalTrack(null)}>
              <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                <h3>添加到歌单 · {addModalTrack.title}</h3>
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    className="nav-item"
                    onClick={async () => {
                      await onAddTrackToPlaylist(pl.id, addModalTrack.id);
                      setAddModalTrack(null);
                    }}
                  >
                    <ListMusic size={16} />
                    <span>{pl.name}</span>
                    <span className="nav-badge">{pl.trackCount} 首</span>
                  </button>
                ))}
                <div className="modal-actions">
                  <button className="btn btn-secondary" onClick={() => setAddModalTrack(null)}>
                    取消
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        key="pl-overview"
        className={`page-view-shell ${playlistNavDir === "pop" ? "page-anim-pop" : ""}`}
      >
        <div className="page-header">
          <div className="page-title-wrap">
            <h1>我的歌单</h1>
            <div className="page-subtitle">
              纯本地 SQLite 存储 · 支持 JSON / M3U 导入导出实现 Android 与 Mac 零依赖同步
            </div>
          </div>
          <div className="header-actions">
            <button className="btn btn-primary" onClick={onOpenImportWizard}>
              <Sparkles size={15} />
              <span>外部歌单<span className="mobile-hide-label">跨源</span>导入</span>
            </button>
            <button className="btn btn-secondary mobile-hide" onClick={onImportPlaylist}>
              <Upload size={15} /> 导入本地文件 (JSON/M3U)
            </button>
            <button className="btn btn-secondary" onClick={() => setShowCreateModal(true)}>
              <Plus size={15} /> 新建歌单
            </button>
            <button
              className="btn btn-secondary mobile-more-btn"
              onClick={() => setHeaderMoreSheet("playlists")}
              title="更多歌单导入操作"
            >
              <MoreHorizontal size={16} />
            </button>
          </div>
        </div>

        <div className="scroll-area">
          {playlists.length === 0 ? (
            <div className="empty-state">
              <ListMusic size={44} color="#556074" />
              <h3>还没有自建歌单</h3>
              <p>创建你的专属歌单（例如「开车热歌」「夜跑随机」），或导入本地 M3U / JSON 歌单。</p>
              <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
                <Plus size={16} /> 创建第一个歌单
              </button>
            </div>
          ) : (
            <div className="playlist-grid">
              {playlists.map((pl) => (
                <div
                  key={pl.id}
                  className="playlist-card"
                  onClick={() => {
                    setPlaylistNavDir("push");
                    onSelectPlaylist(pl);
                  }}
                >
                  <div className="playlist-card-icon">
                    <ListMusic size={22} />
                  </div>
                  <div className="playlist-card-title">{pl.name}</div>
                  <div className="playlist-card-meta">
                    {pl.trackCount} 首曲目{pl.description ? ` · ${pl.description}` : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {showCreateModal && (
          <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
            <form
              className="modal-card"
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleCreateSubmit}
            >
              <h3>新建歌单</h3>
              <input
                className="text-input"
                placeholder="例如：开车热歌、通勤随机..."
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                autoFocus
              />
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowCreateModal(false)}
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

        {headerMoreSheet === "playlists" && (
          <ActionSheetModal
            title="歌单操作"
            subtitle="导入本地 JSON / M3U 歌单文件"
            onClose={() => setHeaderMoreSheet(null)}
            items={[
              {
                id: "import-local-pl",
                label: "导入本地文件 (JSON / M3U)",
                icon: <Upload size={17} />,
                onClick: () => {
                  void onImportPlaylist();
                },
              },
            ]}
          />
        )}
      </div>
    );
  }

  // Recent & Most-Played History View
  if (tab === "recent") {
    const activeHistory = recentMode === "recent" ? recentTracks : mostPlayedTracks;
    return (
      <>
        <div className="page-header">
          <div className="page-title-wrap">
            <h1>{recentMode === "recent" ? "最近播放" : "常听热歌 TOP"}</h1>
            <div className="page-subtitle">
              {recentMode === "recent"
                ? `自动记录最近播放的 ${recentTracks.length} 首曲目（含在线与本地），点击即刻续听`
                : `按历史播放次数自动生成的专属热歌榜（共 ${mostPlayedTracks.length} 首）`}
            </div>
          </div>
          <div className="header-actions">
            {activeHistory.length > 0 && (
              <>
                <button
                  className="btn btn-primary"
                  onClick={() => onPlayTrackList(activeHistory, 0, false)}
                >
                  <Play size={15} fill="currentColor" /> 播放全部
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() =>
                    onPlayTrackList(
                      activeHistory,
                      Math.floor(Math.random() * activeHistory.length),
                      true
                    )
                  }
                  title="随机播放"
                >
                  <Shuffle size={15} />
                  <span className="mobile-hide-label">随机播放</span>
                </button>
              </>
            )}
            {recentMode === "recent" && recentTracks.length > 0 && (
              <button
                className="btn btn-danger"
                onClick={() => {
                  if (window.confirm("确定清空最近播放记录吗？（不会删除收藏和歌单）")) {
                    void onClearRecentHistory();
                  }
                }}
                title="清空记录"
              >
                <Trash2 size={14} />
                <span className="mobile-hide-label">清空记录</span>
              </button>
            )}
          </div>
        </div>

        <div className="toolbar" style={{ paddingTop: 4, paddingBottom: 6 }}>
          <div className="discover-segment">
            <button
              className={`discover-segment-btn ${recentMode === "recent" ? "active" : ""}`}
              onClick={() => setRecentMode("recent")}
            >
              <Clock size={14} /> 最近播放 ({recentTracks.length})
            </button>
            <button
              className={`discover-segment-btn ${recentMode === "top" ? "active" : ""}`}
              onClick={() => setRecentMode("top")}
            >
              <Flame size={14} /> 常听热歌 ({mostPlayedTracks.length})
            </button>
          </div>
        </div>

        <div className="scroll-area">{renderTrackList(activeHistory)}</div>

        {renderTrackActionSheet()}

        {addModalTrack && (
          <div className="modal-backdrop" onClick={() => setAddModalTrack(null)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <h3>添加到歌单 · {addModalTrack.title}</h3>
              {playlists.length === 0 ? (
                <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                  暂无歌单，请先新建一个歌单。
                </div>
              ) : (
                playlists.map((pl) => (
                  <button
                    key={pl.id}
                    className="nav-item"
                    onClick={async () => {
                      await onAddTrackToPlaylist(pl.id, addModalTrack.id);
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
                <button className="btn btn-secondary" onClick={() => setAddModalTrack(null)}>
                  关闭
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // Local Library & Favorites Views
  const isFav = tab === "favorites";
  const filteredTracks = isFav
    ? tracks
    : libraryFilter === "local"
    ? tracks.filter((t) => Boolean(t.localPath) || t.sourceType === "local" || t.sourceType === "downloaded")
    : libraryFilter === "online"
    ? tracks.filter((t) => !t.localPath && t.sourceType === "online")
    : tracks;
  const displayedTracks = applySort(filteredTracks);
  const undownloadedFavs = isFav
    ? tracks.filter((t) => !t.localPath && !downloadedIds.has(t.id))
    : [];

  return (
    <>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{isFav ? "我喜欢的音乐" : "本地曲库"}</h1>
          <div className="page-subtitle">
            {isFav
              ? `共收藏 ${tracks.length} 首（含本地与在线收藏，可一键离线缓存）`
              : `共 ${displayedTracks.length} 首曲目${isScanning ? " · 正在扫描音频标签..." : ""}`}
          </div>
        </div>
        <div className="header-actions">
          {displayedTracks.length > 0 && (
            <>
              <button
                className="btn btn-primary"
                onClick={() => onPlayTrackList(displayedTracks, 0, false)}
              >
                <Play size={15} fill="currentColor" /> 播放全部
              </button>
              <button
                className="btn btn-secondary"
                onClick={() =>
                  onPlayTrackList(
                    displayedTracks,
                    Math.floor(Math.random() * displayedTracks.length),
                    true
                  )
                }
                title="随机播放"
              >
                <Shuffle size={15} />
                <span className="mobile-hide-label">随机播放</span>
              </button>
            </>
          )}
          {isFav && undownloadedFavs.length > 0 && (
            <button
              className="btn btn-secondary"
              onClick={() => onDownloadBatch("我喜欢的音乐", undownloadedFavs)}
              title={`离线下载喜欢 (${undownloadedFavs.length})`}
            >
              <Download size={15} />
              <span>离线<span className="mobile-hide-label">下载喜欢</span> ({undownloadedFavs.length})</span>
            </button>
          )}
          {!isFav && (
            <>
              <button
                className="btn btn-secondary"
                onClick={onScanFolder}
                disabled={isScanning}
              >
                <FolderPlus size={15} /> 扫描<span className="mobile-hide-label">文件夹</span>
              </button>
              <button
                className="btn btn-secondary mobile-hide"
                onClick={onImportFiles}
                disabled={isScanning}
              >
                <FileAudio size={15} /> 导入音频
              </button>
              <button
                className="btn btn-secondary mobile-more-btn"
                onClick={() => setHeaderMoreSheet("library")}
                disabled={isScanning}
                title="更多曲库操作"
              >
                <MoreHorizontal size={16} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="toolbar library-toolbar">
        <div className="search-box">
          <Search size={15} color="#666e82" />
          <input
            placeholder="搜索歌名、歌手、专辑..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
        <div className="library-toolbar-row2">
          {!isFav && (
            <div className="library-filter-pills">
              <button
                className={`tag-chip ${libraryFilter === "all" ? "active" : ""}`}
                onClick={() => setLibraryFilter("all")}
              >
                全部 ({tracks.length})
              </button>
              <button
                className={`tag-chip ${libraryFilter === "local" ? "active" : ""}`}
                onClick={() => setLibraryFilter("local")}
              >
                本地/已离线
              </button>
              <button
                className={`tag-chip ${libraryFilter === "online" ? "active" : ""}`}
                onClick={() => setLibraryFilter("online")}
              >
                在线收藏
              </button>
            </div>
          )}
          <select
            className="select-input library-sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortBy)}
          >
            <option value="default">最近添加</option>
            <option value="title">按歌名 A-Z</option>
            <option value="plays">按播放次数</option>
            <option value="duration">按曲目时长</option>
          </select>
        </div>
      </div>

      <div className="scroll-area">{renderTrackList(displayedTracks)}</div>

      {headerMoreSheet === "library" && (
        <ActionSheetModal
          title="本地曲库操作"
          subtitle="导入本地音频文件"
          onClose={() => setHeaderMoreSheet(null)}
          items={[
            {
              id: "import-audio",
              label: "导入本地音频文件 (MP3/FLAC/M4A...)",
              icon: <FileAudio size={17} />,
              onClick: onImportFiles,
            },
            {
              id: "scan-folder",
              label: "扫描本地音乐文件夹",
              icon: <FolderPlus size={17} />,
              onClick: onScanFolder,
            },
          ]}
        />
      )}

      {renderTrackActionSheet()}

      {addModalTrack && (
        <div className="modal-backdrop" onClick={() => setAddModalTrack(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>添加到歌单 · {addModalTrack.title}</h3>
            {playlists.length === 0 ? (
              <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                暂无歌单，请先新建一个歌单。
              </div>
            ) : (
              playlists.map((pl) => (
                <button
                  key={pl.id}
                  className="nav-item"
                  onClick={async () => {
                    await onAddTrackToPlaylist(pl.id, addModalTrack.id);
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
                  setShowCreateModal(true);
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

      {showCreateModal && (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateSubmit}
          >
            <h3>新建歌单</h3>
            <input
              className="text-input"
              placeholder="输入歌单名称..."
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              autoFocus
            />
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowCreateModal(false)}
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
