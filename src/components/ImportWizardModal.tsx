import React, { useState } from "react";
import { Check, Download, Link2, Loader2, Sparkles, TextQuote, X } from "lucide-react";
import { matchSongsAcrossSources, parseSongListText } from "../services/importer";
import { importExternalSheetByPlugins, type LoadedPlugin } from "../services/pluginRuntime";
import { api } from "../services/tauriApi";
import type { MatchResultItem, Track } from "../types/music";

interface ImportWizardModalProps {
  plugins: LoadedPlugin[];
  favoriteIds: Set<string>;
  onConfirmImport: (
    playlistName: string,
    tracks: Track[],
    autoDownload: boolean
  ) => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const ImportWizardModal: React.FC<ImportWizardModalProps> = ({
  plugins,
  favoriteIds,
  onConfirmImport,
  onClose,
  onNotify,
}) => {
  const [mode, setMode] = useState<"text" | "link">("text");
  const [playlistName, setPlaylistName] = useState("QQ音乐导入歌单");
  const [rawText, setRawText] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [lineOrder, setLineOrder] = useState<"title-artist" | "artist-title">("title-artist");
  const [autoDownload, setAutoDownload] = useState(false);

  const [step, setStep] = useState<"input" | "matching" | "preview">("input");
  const [matchProgress, setMatchProgress] = useState({
    processed: 0,
    total: 0,
    currentTitle: "",
  });
  const [results, setResults] = useState<MatchResultItem[]>([]);
  const [saving, setSaving] = useState(false);

  const handleStartMatch = async () => {
    if (mode === "link") {
      if (!linkUrl.trim()) {
        onNotify("请先粘贴外部歌单链接或歌单 ID");
        return;
      }
      setStep("matching");
      setMatchProgress({ processed: 0, total: 1, currentTitle: "正在调用音源插件解析歌单链接..." });
      try {
        const imported = await importExternalSheetByPlugins(
          linkUrl.trim(),
          plugins,
          favoriteIds
        );
        if (!imported || imported.tracks.length === 0) {
          onNotify("当前已启用插件未能解析该链接，建议切换为「粘贴歌单文本」模式");
          setStep("input");
          return;
        }
        setResults(
          imported.tracks.map((t) => ({
            entry: { rawLine: `${t.title} - ${t.artist}`, title: t.title, artist: t.artist },
            selected: true,
            matchedTrack: t,
            candidates: [t],
            matchSource: "online",
          }))
        );
        setStep("preview");
        onNotify(`已通过「${imported.pluginName}」解析出 ${imported.tracks.length} 首歌曲`);
      } catch (e) {
        onNotify(`链接解析失败: ${e}`);
        setStep("input");
      }
      return;
    }

    // Text parsing + concurrent cross-source fuzzy matching
    const entries = parseSongListText(rawText, lineOrder);
    if (entries.length === 0) {
      onNotify("未识别到有效曲目，请每行输入一首「歌名 - 歌手」");
      return;
    }

    setStep("matching");
    setMatchProgress({ processed: 0, total: entries.length, currentTitle: "正在读取本地曲库..." });

    try {
      const localTracks = await api.getTracks(false);
      const matched = await matchSongsAcrossSources(
        entries,
        localTracks,
        plugins,
        favoriteIds,
        (info) => setMatchProgress(info)
      );
      setResults(matched);
      setStep("preview");
    } catch (e) {
      onNotify(`匹配失败: ${e}`);
      setStep("input");
    }
  };

  const toggleItem = (idx: number) => {
    setResults((prev) =>
      prev.map((item, i) =>
        i === idx && item.matchedTrack
          ? { ...item, selected: !item.selected }
          : item
      )
    );
  };

  const changeCandidate = (idx: number, candidateId: string) => {
    setResults((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const picked = item.candidates.find((c) => c.id === candidateId) || null;
        return {
          ...item,
          matchedTrack: picked,
          selected: Boolean(picked),
          matchSource: picked ? (picked.localPath ? "local" : "online") : "none",
        };
      })
    );
  };

  const selectedTracks = results
    .filter((r) => r.selected && r.matchedTrack)
    .map((r) => r.matchedTrack!);

  const localHits = results.filter((r) => r.matchSource === "local").length;
  const onlineHits = results.filter((r) => r.matchSource === "online").length;
  const missedCount = results.filter((r) => r.matchSource === "none").length;

  const handleConfirm = async () => {
    if (selectedTracks.length === 0) {
      onNotify("请至少勾选 1 首已匹配的歌曲");
      return;
    }
    setSaving(true);
    try {
      await onConfirmImport(
        playlistName.trim() || "导入歌单",
        selectedTracks,
        autoDownload
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const matchPct =
    matchProgress.total > 0
      ? Math.round((matchProgress.processed / matchProgress.total) * 100)
      : 0;

  return (
    <div className="modal-backdrop" onClick={step === "matching" ? undefined : onClose}>
      <div
        className="modal-card wizard-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="progress-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={18} color="#3ddc97" />
            <h3>导入外部歌单（跨源自动匹配）</h3>
          </div>
          {step !== "matching" && (
            <button className="btn-icon" onClick={onClose}>
              <X size={18} />
            </button>
          )}
        </div>

        {step === "input" && (
          <>
            <div className="source-pills" style={{ marginBottom: 0 }}>
              <button
                className={`source-pill ${mode === "text" ? "active" : ""}`}
                onClick={() => setMode("text")}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <TextQuote size={14} /> 粘贴歌单文本（QQ音乐 / 通用）
                </span>
              </button>
              <button
                className={`source-pill ${mode === "link" ? "active" : ""}`}
                onClick={() => setMode("link")}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Link2 size={14} /> 外部歌单链接（插件解析）
                </span>
              </button>
            </div>

            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <input
                className="text-input"
                style={{ flex: 1, minWidth: 180 }}
                placeholder="保存为本地歌单名称..."
                value={playlistName}
                onChange={(e) => setPlaylistName(e.target.value)}
              />
              {mode === "text" && (
                <select
                  className="select-input"
                  value={lineOrder}
                  onChange={(e) =>
                    setLineOrder(e.target.value as "title-artist" | "artist-title")
                  }
                >
                  <option value="title-artist">格式：歌名 - 歌手</option>
                  <option value="artist-title">格式：歌手 - 歌名</option>
                </select>
              )}
            </div>

            {mode === "text" ? (
              <>
                <textarea
                  className="text-input wizard-textarea"
                  placeholder={
                    "每行粘贴一首歌，自动识别序号与括号，例如：\n1. 晴天 - 周杰伦\n2. 稻香 - 周杰伦\n3. 富士山下 - 陈奕迅\n4. 江南 - 林俊杰"
                  }
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                />
                <div className="panel-hint">
                  将优先命中本地已有曲库，其余歌曲并发在全部已启用音源中自动模糊匹配。
                </div>
              </>
            ) : (
              <>
                <input
                  className="text-input"
                  placeholder="粘贴 QQ 音乐 / 网易云歌单分享链接或歌单 ID（需已安装支持导歌单的 MusicFree 插件）"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                />
                <div className="panel-hint">
                  当前有 {plugins.filter((p) => p.record.enabled && p.capabilities.importSheet).length}{" "}
                  个已启用插件支持外部链接直接解析。
                </div>
              </>
            )}

            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={onClose}>
                取消
              </button>
              <button className="btn btn-primary" onClick={handleStartMatch}>
                <Sparkles size={15} /> 开始匹配
              </button>
            </div>
          </>
        )}

        {step === "matching" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "12px 0" }}>
            <div className="progress-meta-row">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Loader2 size={16} className="spin" color="#3ddc97" />
                正在并发跨音源匹配...
              </span>
              <span className="progress-pct">
                {matchProgress.processed} / {matchProgress.total} ({matchPct}%)
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${matchPct}%` }} />
            </div>
            <div className="progress-current-file">{matchProgress.currentTitle}</div>
          </div>
        )}

        {step === "preview" && (
          <>
            <div className="wizard-summary-bar">
              <span>本地命中 <strong>{localHits}</strong></span>
              <span>跨源匹配 <strong>{onlineHits}</strong></span>
              <span>未匹配 <strong>{missedCount}</strong></span>
              <span style={{ marginLeft: "auto", color: "var(--accent)" }}>
                已选 {selectedTracks.length} 首
              </span>
            </div>

            <div className="wizard-match-list">
              {results.map((item, idx) => (
                <div
                  key={`${item.entry.rawLine}-${idx}`}
                  className={`wizard-match-row ${item.matchSource === "none" ? "missed" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={item.selected}
                    disabled={!item.matchedTrack}
                    onChange={() => toggleItem(idx)}
                  />
                  <div className="track-main" style={{ flex: 1 }}>
                    <div className="track-title" style={{ fontSize: 13 }}>
                      {item.entry.title}
                      {item.entry.artist && (
                        <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                          {" "}
                          - {item.entry.artist}
                        </span>
                      )}
                    </div>
                    <div className="track-artist">
                      {item.matchedTrack ? (
                        <>
                          <span className="cap-chip" style={{ marginLeft: 0, marginRight: 6 }}>
                            {item.matchSource === "local" ? "本地曲库" : item.matchedTrack.format}
                          </span>
                          {item.matchedTrack.title} · {item.matchedTrack.artist}
                        </>
                      ) : (
                        <span style={{ color: "var(--danger)" }}>未在当前已启用音源中找到匹配</span>
                      )}
                    </div>
                  </div>

                  {item.candidates.length > 1 && (
                    <select
                      className="select-input"
                      style={{ maxWidth: 165, fontSize: 12, padding: "4px 6px" }}
                      value={item.matchedTrack?.id || ""}
                      onChange={(e) => changeCandidate(idx, e.target.value)}
                    >
                      {item.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          [{c.localPath ? "本地" : c.format}] {c.title} - {c.artist}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  color: "var(--text-muted)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={autoDownload}
                  onChange={(e) => setAutoDownload(e.target.checked)}
                />
                <Download size={14} /> 导入后自动离线下载在线曲目
              </label>

              <div className="modal-actions">
                <button className="btn btn-secondary" onClick={() => setStep("input")}>
                  返回修改
                </button>
                <button
                  className="btn btn-primary"
                  disabled={saving || selectedTracks.length === 0}
                  onClick={handleConfirm}
                >
                  {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                  创建本地歌单 ({selectedTracks.length})
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
