import React from "react";
import { Check, SlidersHorizontal, Sparkles, X } from "lucide-react";
import {
  EQ_FREQUENCIES,
  getSoundEffectPreset,
  SOUND_EFFECTS,
  type SoundEffectId,
} from "../services/audioEffects";

interface AudioEffectModalProps {
  currentEffect: SoundEffectId;
  onSelectEffect: (id: SoundEffectId) => void;
  onClose: () => void;
}

const FREQ_LABELS = ["60Hz", "230Hz", "910Hz", "3.2k", "8k", "14k"];

export const AudioEffectModal: React.FC<AudioEffectModalProps> = ({
  currentEffect,
  onSelectEffect,
  onClose,
}) => {
  const activePreset = getSoundEffectPreset(currentEffect);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card fx-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="progress-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <SlidersHorizontal size={18} color="var(--accent)" />
            <h3 style={{ margin: 0 }}>音乐音效 · DSP 调音</h3>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        {/* Live 6-band EQ Response Curve Visual Preview */}
        <div className="fx-eq-banner">
          <div className="fx-eq-header">
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={14} color="var(--accent)" />
              <strong>{activePreset.name}</strong>
              <span className="cap-chip">{activePreset.badge}</span>
            </div>
            <span className="panel-hint">
              {activePreset.reverbWet > 0.2
                ? "含空间混响"
                : activePreset.surroundAmount > 0.5
                ? "含 3D 环绕声场"
                : activePreset.id === "off"
                ? "平直原音"
                : "均衡器实时生效"}
            </span>
          </div>

          <div className="fx-eq-bars" aria-label="频响曲线预览">
            {EQ_FREQUENCIES.map((freq, idx) => {
              const db = activePreset.eqDb[idx] || 0;
              // Map -6dB..+7dB to 14%..100% bar height
              const pct = Math.max(14, Math.min(100, Math.round(((db + 6) / 13) * 100)));
              return (
                <div key={freq} className="fx-eq-col">
                  <span className="fx-eq-db">
                    {db > 0 ? `+${db.toFixed(1)}` : db === 0 ? "0" : db.toFixed(1)}
                  </span>
                  <div className="fx-eq-track">
                    <div className="fx-eq-fill" style={{ height: `${pct}%` }} />
                  </div>
                  <span className="fx-eq-freq">{FREQ_LABELS[idx]}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 8 Sound Effect Presets Grid */}
        <div className="fx-grid">
          {SOUND_EFFECTS.map((fx) => {
            const active = fx.id === currentEffect;
            return (
              <button
                key={fx.id}
                className={`fx-card ${active ? "active" : ""}`}
                onClick={() => onSelectEffect(fx.id)}
              >
                <div className="fx-card-top">
                  <span className="fx-card-badge">{fx.badge}</span>
                  {active && (
                    <span className="fx-card-check">
                      <Check size={12} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div className="fx-card-name">{fx.name}</div>
                <div className="fx-card-desc">{fx.desc}</div>
              </button>
            );
          })}
        </div>

        <div className="modal-actions">
          <span className="panel-hint mobile-hide" style={{ marginRight: "auto" }}>
            播放中点击即刻切换，双端硬件/DSP 实时生效
          </span>
          <button className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
