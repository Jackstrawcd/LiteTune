import React, { useRef, useState } from "react";
import { Check, ImagePlus, Loader2, Palette, Trash2, X } from "lucide-react";
import { THEMES, type ThemeId } from "../themes";

export interface CustomBgConfig {
  version: string;
  /** Wallpaper visibility 0.1 .. 0.9 */
  opacity: number;
  /** Wallpaper blur in px 0 .. 24 */
  blur: number;
  /** Surface glass opacity 0.45 .. 0.94 (lower = more see-through) */
  surfaceAlpha: number;
}

interface ThemeModalProps {
  currentTheme: ThemeId;
  bgConfig: CustomBgConfig;
  bgPreviewUrl: string | null;
  onSelectTheme: (id: ThemeId) => void;
  onUploadBackground: (base64Data: string, ext: string) => Promise<void>;
  onClearBackground: () => Promise<void>;
  onChangeBgConfig: (patch: Partial<Omit<CustomBgConfig, "version">>) => void;
  onClose: () => void;
}

async function prepareImageBase64(file: File): Promise<{ base64: string; ext: string }> {
  // Keep GIFs untouched if reasonably sized
  if (file.type === "image/gif" && file.size <= 8 * 1024 * 1024) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return { base64: btoa(bin), ext: "gif" };
  }

  // Decode & cap resolution to 2048px so giant 48MP phone photos render smoothly at 60fps
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("无法读取该图片格式"));
      el.src = objectUrl;
    });

    const maxSide = 2048;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w > maxSide || h > maxSide) {
      if (w >= h) {
        h = Math.round((h * maxSide) / w);
        w = maxSide;
      } else {
        w = Math.round((w * maxSide) / h);
        h = maxSide;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("画布初始化失败");
    ctx.drawImage(img, 0, 0, w, h);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    const base64 = dataUrl.split(",")[1] || "";
    return { base64, ext: "jpg" };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const ThemeModal: React.FC<ThemeModalProps> = ({
  currentTheme,
  bgConfig,
  bgPreviewUrl,
  onSelectTheme,
  onUploadBackground,
  onClearBackground,
  onChangeBgConfig,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const { base64, ext } = await prepareImageBase64(file);
      await onUploadBackground(base64, ext);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const opacityPct = Math.round(bgConfig.opacity * 100);
  const opacitySliderPct = Math.round(((bgConfig.opacity - 0.1) / 0.85) * 100);
  const blurSliderPct = Math.round((bgConfig.blur / 24) * 100);
  const glassPct = Math.round((1 - bgConfig.surfaceAlpha) * 100);
  const glassSliderPct = Math.round(((0.94 - bgConfig.surfaceAlpha) / 0.5) * 100);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card theme-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="progress-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Palette size={18} color="var(--accent)" />
            <h3 style={{ margin: 0 }}>个性皮肤 & 自定义背景</h3>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="panel-hint">
          点选配色即时切换；支持叠加本地自定义壁纸并自由调节透明度与毛玻璃质感
        </div>

        <div className="theme-grid">
          {THEMES.map((t) => {
            const active = t.id === currentTheme;
            return (
              <button
                key={t.id}
                className={`theme-card ${active ? "active" : ""}`}
                onClick={() => onSelectTheme(t.id)}
              >
                <div
                  className="theme-preview"
                  style={{ background: t.bgHex }}
                >
                  <div
                    className="theme-preview-bar"
                    style={{ background: t.surfaceHex }}
                  >
                    <span
                      className="theme-preview-dot"
                      style={{ background: t.accentHex }}
                    />
                    <span
                      className="theme-preview-line"
                      style={{
                        background: t.isLight
                          ? "rgba(15,23,42,0.18)"
                          : "rgba(255,255,255,0.2)",
                      }}
                    />
                  </div>
                  <div
                    className="theme-preview-pill"
                    style={{ background: t.accentHex }}
                  />
                  {active && (
                    <span className="theme-check-badge">
                      <Check size={12} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div className="theme-card-name">{t.name}</div>
                <div className="theme-card-desc">{t.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Custom Background Wallpaper Section */}
        <div className="bg-config-box">
          <div className="bg-config-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <ImagePlus size={16} color="var(--accent)" />
              <strong style={{ fontSize: 13.5 }}>自定义背景图片</strong>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={handleFileChange}
              />
              <button
                className="btn btn-secondary"
                style={{ padding: "5px 10px", fontSize: 12 }}
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? (
                  <>
                    <Loader2 size={13} className="spin" /> 处理中...
                  </>
                ) : (
                  <>
                    <ImagePlus size={13} /> {bgPreviewUrl ? "更换图片" : "选择本地图片"}
                  </>
                )}
              </button>
              {bgPreviewUrl && (
                <button
                  className="btn btn-danger"
                  style={{ padding: "5px 10px", fontSize: 12 }}
                  onClick={onClearBackground}
                >
                  <Trash2 size={13} /> 清除
                </button>
              )}
            </div>
          </div>

          {uploadError && (
            <div style={{ fontSize: 12, color: "var(--danger)" }}>{uploadError}</div>
          )}

          {bgPreviewUrl ? (
            <div className="bg-config-body">
              <div className="bg-thumb-wrap">
                <img
                  src={bgPreviewUrl}
                  alt="背景预览"
                  style={{
                    opacity: bgConfig.opacity,
                    filter: `blur(${Math.min(8, bgConfig.blur * 0.5)}px)`,
                  }}
                />
              </div>
              <div className="bg-sliders">
                <label className="bg-slider-row">
                  <div className="bg-slider-meta">
                    <span>图片可见度</span>
                    <span className="progress-pct">{opacityPct}%</span>
                  </div>
                  <input
                    className="range-slider"
                    type="range"
                    min={0.1}
                    max={0.95}
                    step={0.05}
                    value={bgConfig.opacity}
                    style={{ "--pct": `${Math.max(0, Math.min(100, opacitySliderPct))}%` } as React.CSSProperties}
                    onChange={(e) => onChangeBgConfig({ opacity: Number(e.target.value) })}
                  />
                </label>

                <label className="bg-slider-row">
                  <div className="bg-slider-meta">
                    <span>背景模糊度</span>
                    <span className="progress-pct">{bgConfig.blur}px</span>
                  </div>
                  <input
                    className="range-slider"
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={bgConfig.blur}
                    style={{ "--pct": `${Math.max(0, Math.min(100, blurSliderPct))}%` } as React.CSSProperties}
                    onChange={(e) => onChangeBgConfig({ blur: Number(e.target.value) })}
                  />
                </label>

                <label className="bg-slider-row">
                  <div className="bg-slider-meta">
                    <span>界面通透度（毛玻璃）</span>
                    <span className="progress-pct">{glassPct}%</span>
                  </div>
                  <input
                    className="range-slider"
                    type="range"
                    min={0.44}
                    max={0.94}
                    step={0.02}
                    value={1.38 - bgConfig.surfaceAlpha}
                    style={{ "--pct": `${Math.max(0, Math.min(100, glassSliderPct))}%` } as React.CSSProperties}
                    onChange={(e) =>
                      onChangeBgConfig({
                        surfaceAlpha: Number((1.38 - Number(e.target.value)).toFixed(2)),
                      })
                    }
                  />
                </label>
              </div>
            </div>
          ) : (
            <div className="panel-hint">
              支持 PNG / JPG / WebP / GIF（手机相册与 Mac 本地图片均支持），可叠加任意深色或浅色皮肤。
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
