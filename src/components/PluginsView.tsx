import React, { useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileCode2,
  FilterX,
  Globe,
  Link2,
  Loader2,
  MoreHorizontal,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { LoadedPlugin } from "../services/pluginRuntime";
import type { PluginSubscription } from "../types/music";
import { ActionSheetModal } from "./TrackActionSheet";

export interface PluginHealthStatus {
  ok: boolean;
  message: string;
}

interface PluginsViewProps {
  subscriptions: PluginSubscription[];
  plugins: LoadedPlugin[];
  pluginHealth: Record<string, PluginHealthStatus>;
  ghMirror: string;
  onSaveGhMirror: (prefix: string) => Promise<void>;
  onAddSubscription: (name: string, url: string) => Promise<void>;
  onSyncSubscription: (sub: PluginSubscription) => Promise<void>;
  onSyncAllSubscriptions: () => Promise<void>;
  onDeleteSubscription: (subId: string) => Promise<void>;
  onImportLocalPlugin: () => Promise<void>;
  onInstallPluginUrl: (url: string) => Promise<void>;
  onRestoreBuiltins: () => Promise<void>;
  onBatchTestPlugins: () => Promise<void>;
  onDisableFailedPlugins: () => Promise<void>;
  onDeleteFailedPlugins: () => Promise<void>;
  onTogglePlugin: (pluginId: string, enabled: boolean) => Promise<void>;
  onMovePriority: (pluginId: string, direction: "up" | "down") => Promise<void>;
  onTestPlugin: (plugin: LoadedPlugin) => Promise<void>;
  onDeletePlugin: (pluginId: string) => Promise<void>;
}

export const PluginsView: React.FC<PluginsViewProps> = React.memo(({
  subscriptions,
  plugins,
  pluginHealth,
  ghMirror,
  onSaveGhMirror,
  onAddSubscription,
  onSyncSubscription,
  onSyncAllSubscriptions,
  onDeleteSubscription,
  onImportLocalPlugin,
  onInstallPluginUrl,
  onRestoreBuiltins,
  onBatchTestPlugins,
  onDisableFailedPlugins,
  onDeleteFailedPlugins,
  onTogglePlugin,
  onMovePriority,
  onTestPlugin,
  onDeletePlugin,
}) => {
  const [subName, setSubName] = useState("");
  const [subUrl, setSubUrl] = useState("");
  const [singleUrl, setSingleUrl] = useState("");
  const [mirrorInput, setMirrorInput] = useState(ghMirror);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showHeaderSheet, setShowHeaderSheet] = useState(false);

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddSub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subUrl.trim()) return;
    await runBusy("addSub", async () => {
      await onAddSubscription(subName.trim() || "GitHub 音源订阅", subUrl.trim());
      setSubName("");
      setSubUrl("");
    });
  };

  const handleInstallSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!singleUrl.trim()) return;
    await runBusy("singleUrl", async () => {
      await onInstallPluginUrl(singleUrl.trim());
      setSingleUrl("");
    });
  };

  return (
    <>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>音源插件中心（兼容 MusicFree 规范）</h1>
          <div className="page-subtitle">
            支持 GitHub <code>plugins.json</code> 一键订阅更新、本地 .js 导入与跨源兜底优先级排序
          </div>
        </div>
        <div className="header-actions">
          <button
            className="btn btn-secondary mobile-hide"
            onClick={() => runBusy("importFile", onImportLocalPlugin)}
            disabled={busyAction !== null}
          >
            <FileCode2 size={15} /> 导入本地 .js 插件
          </button>
          <button
            className="btn btn-secondary mobile-hide"
            onClick={() => runBusy("restore", onRestoreBuiltins)}
            disabled={busyAction !== null}
          >
            <RotateCcw size={15} /> 恢复内置示例源
          </button>
          {subscriptions.length > 0 && (
            <button
              className="btn btn-primary"
              onClick={() => runBusy("syncAll", onSyncAllSubscriptions)}
              disabled={busyAction !== null}
            >
              {busyAction === "syncAll" ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <RefreshCw size={15} />
              )}
              一键更新全部订阅
            </button>
          )}
          <button
            className="btn btn-secondary mobile-more-btn"
            onClick={() => setShowHeaderSheet(true)}
            disabled={busyAction !== null}
            title="更多插件操作"
          >
            <MoreHorizontal size={16} />
          </button>
        </div>
      </div>

      <div className="scroll-area" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        {/* GitHub plugins.json Subscriptions Card */}
        <section className="panel-card">
          <div className="panel-header">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Globe size={18} color="#3ddc97" />
              <h3>GitHub 音源订阅（plugins.json）</h3>
            </div>
            <span className="panel-hint">
              填入兼容 MusicFree 的 plugins.json 直链，源仓库更新后点一下刷新即热更新
            </span>
          </div>

          <form className="inline-form" onSubmit={handleAddSub}>
            <input
              className="text-input plugin-input-name"
              placeholder="订阅名称（可选）"
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
            />
            <input
              className="text-input plugin-input-url"
              placeholder="粘贴 GitHub plugins.json 订阅链接，例如 https://raw.githubusercontent.com/.../plugins.json"
              value={subUrl}
              onChange={(e) => setSubUrl(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busyAction !== null || !subUrl.trim()}
            >
              {busyAction === "addSub" ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <Plus size={15} />
              )}
              添加并同步
            </button>
          </form>

          {/* GitHub Mirror Accelerator Row */}
          <div className="mirror-row">
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>GitHub 加速前缀（可选）：</span>
            <input
              className="text-input plugin-input-mirror"
              placeholder="留空直连，或如 https://ghfast.top/"
              value={mirrorInput}
              onChange={(e) => setMirrorInput(e.target.value)}
            />
            <div className="mirror-actions">
              <button
                className="btn btn-secondary"
                style={{ padding: "5px 10px", fontSize: 12 }}
                onClick={() => onSaveGhMirror(mirrorInput.trim())}
              >
                保存
              </button>
              <button
                className="btn btn-secondary"
                style={{ padding: "5px 10px", fontSize: 12 }}
                onClick={() => {
                  setMirrorInput("https://ghfast.top/");
                  onSaveGhMirror("https://ghfast.top/");
                }}
              >
                设为 ghfast.top
              </button>
              <button
                className="btn btn-secondary"
                style={{ padding: "5px 10px", fontSize: 12 }}
                onClick={() => {
                  setMirrorInput("");
                  onSaveGhMirror("");
                }}
              >
                直连
              </button>
            </div>
          </div>

          {subscriptions.length > 0 && (
            <div className="plugin-list" style={{ marginTop: 8 }}>
              {subscriptions.map((sub) => (
                <div key={sub.id} className="plugin-row">
                  <div className="track-main plugin-row-info">
                    <div className="track-title">
                      <span className="track-title-text">{sub.name}</span>
                    </div>
                    <div className="track-artist">{sub.url}</div>
                  </div>
                  <div className="plugin-row-actions">
                    <div style={{ fontSize: 11, color: "var(--text-subtle)", marginRight: "auto" }}>
                      {sub.lastUpdated > 0
                        ? `上次同步 ${new Date(sub.lastUpdated).toLocaleString()}`
                        : "未同步"}
                    </div>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: "6px 10px", fontSize: 12 }}
                      disabled={busyAction !== null}
                      onClick={() => runBusy(`sync_${sub.id}`, () => onSyncSubscription(sub))}
                    >
                      {busyAction === `sync_${sub.id}` ? (
                        <Loader2 size={14} className="spin" />
                      ) : (
                        <RefreshCw size={14} />
                      )}
                      更新
                    </button>
                    <button
                      className="btn-icon"
                      onClick={() => onDeleteSubscription(sub.id)}
                      title="移除订阅"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Install Single Plugin via URL */}
        <section className="panel-card">
          <div className="panel-header">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Link2 size={18} color="#3ddc97" />
              <h3>通过单个 .js 链接安装插件</h3>
            </div>
          </div>
          <form className="inline-form" onSubmit={handleInstallSingle}>
            <input
              className="text-input plugin-input-url"
              placeholder="粘贴单个 MusicFree 插件 .js 直链..."
              value={singleUrl}
              onChange={(e) => setSingleUrl(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={busyAction !== null || !singleUrl.trim()}
            >
              {busyAction === "singleUrl" ? <Loader2 size={15} className="spin" /> : "安装"}
            </button>
          </form>
        </section>

        {/* Installed Plugins List */}
        <section className="panel-card">
          <div className="panel-header">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Plug size={18} color="#3ddc97" />
              <h3>已安装音源 ({plugins.length})</h3>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                className="btn btn-secondary"
                style={{ padding: "5px 10px", fontSize: 12 }}
                disabled={busyAction !== null || plugins.length === 0}
                onClick={() => runBusy("batchTest", onBatchTestPlugins)}
              >
                {busyAction === "batchTest" ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <Activity size={13} />
                )}
                一键批量检测
              </button>
              {Object.values(pluginHealth).some((h) => !h.ok) && (
                <>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    disabled={busyAction !== null}
                    onClick={() => runBusy("disableFailed", onDisableFailedPlugins)}
                  >
                    <FilterX size={13} /> 禁用失效源
                  </button>
                  <button
                    className="btn btn-danger"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    disabled={busyAction !== null}
                    onClick={() => runBusy("deleteFailed", onDeleteFailedPlugins)}
                  >
                    <Trash2 size={13} /> 删除全部失效源
                  </button>
                </>
              )}
            </div>
          </div>

          {plugins.length === 0 ? (
            <div style={{ color: "var(--text-subtle)", padding: "20px 0", textAlign: "center" }}>
              暂无音源插件，可点击右上角「恢复内置示例源」或添加 GitHub 订阅。
            </div>
          ) : (
            <div className="plugin-list">
              {plugins.map((p, idx) => {
                const health = pluginHealth[p.record.id];
                return (
                <div
                  key={p.record.id}
                  className={`plugin-row ${p.record.enabled ? "" : "plugin-disabled"}`}
                >
                  <div className="track-main plugin-row-info">
                    <div className="track-title">
                      <span className="track-title-text">{p.record.name}</span>
                      <span className="format-pill">v{p.record.version}</span>
                      {p.capabilities.search && <span className="cap-chip mobile-hide">搜索</span>}
                      {p.capabilities.topLists && <span className="cap-chip mobile-hide">榜单</span>}
                      {p.capabilities.sheets && <span className="cap-chip mobile-hide">歌单</span>}
                      {p.capabilities.lyric && <span className="cap-chip mobile-hide">歌词</span>}
                      {p.capabilities.importSheet && <span className="cap-chip mobile-hide">导歌单</span>}
                      {health && (
                        <span
                          className="cap-chip"
                          style={
                            health.ok
                              ? undefined
                              : {
                                  background: "rgba(255, 93, 115, 0.16)",
                                  color: "#ff5d73",
                                }
                          }
                        >
                          {health.ok ? `✓ ${health.message}` : `✕ ${health.message}`}
                        </span>
                      )}
                    </div>
                    <div className="track-artist">
                      作者：{p.record.author || "未知"}
                      {p.record.sourceUrl ? ` · ${p.record.sourceUrl}` : " · 本地/内置"}
                    </div>
                  </div>

                  <div className="plugin-row-actions">
                    <button
                      className="btn-icon"
                      disabled={idx === 0}
                      onClick={() => onMovePriority(p.record.id, "up")}
                      title="提高优先级"
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      className="btn-icon"
                      disabled={idx === plugins.length - 1}
                      onClick={() => onMovePriority(p.record.id, "down")}
                      title="降低优先级"
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      disabled={busyAction !== null}
                      onClick={() => runBusy(`test_${p.record.id}`, () => onTestPlugin(p))}
                    >
                      {busyAction === `test_${p.record.id}` ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <CheckCircle2 size={13} />
                      )}
                      测试
                    </button>
                    <button
                      className={`btn ${p.record.enabled ? "btn-primary" : "btn-secondary"}`}
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      onClick={() => onTogglePlugin(p.record.id, !p.record.enabled)}
                    >
                      {p.record.enabled ? "已启用" : "已禁用"}
                    </button>
                    <button
                      className="btn-icon"
                      onClick={() => onDeletePlugin(p.record.id)}
                      title="删除插件"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {showHeaderSheet && (
        <ActionSheetModal
          title="音源插件操作"
          subtitle="导入本地插件或恢复默认内置源"
          onClose={() => setShowHeaderSheet(false)}
          items={[
            {
              id: "import-local",
              label: "导入本地 .js 插件文件",
              icon: <FileCode2 size={17} />,
              onClick: () => {
                void runBusy("importFile", onImportLocalPlugin);
              },
            },
            {
              id: "restore-builtins",
              label: "恢复内置示例音源",
              icon: <RotateCcw size={17} />,
              onClick: () => {
                void runBusy("restore", onRestoreBuiltins);
              },
            },
          ]}
        />
      )}
    </>
  );
});
