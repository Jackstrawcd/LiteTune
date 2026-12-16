import React from "react";
import { Check, Moon, Timer, X } from "lucide-react";
import type { SleepTimerMode } from "../types/music";

interface SleepTimerModalProps {
  mode: SleepTimerMode;
  remainingSec: number;
  onSelectMode: (mode: SleepTimerMode) => void;
  onClose: () => void;
}

const OPTIONS: Array<{ id: SleepTimerMode; label: string; hint: string }> = [
  { id: "off", label: "关闭定时", hint: "持续播放，不自动暂停" },
  { id: "15", label: "15 分钟后", hint: "小憩片刻" },
  { id: "30", label: "30 分钟后", hint: "睡前推荐" },
  { id: "45", label: "45 分钟后", hint: "深度助眠" },
  { id: "60", label: "60 分钟后", hint: "完整一小时" },
  { id: "after-track", label: "播完当前歌曲后", hint: "本曲结束自动停止" },
];

export function formatCountdown(sec: number): string {
  if (sec <= 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const SleepTimerModal: React.FC<SleepTimerModalProps> = ({
  mode,
  remainingSec,
  onSelectMode,
  onClose,
}) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 400 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Moon size={18} color="var(--accent)" />
            <h3>睡眠定时关闭</h3>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {mode !== "off" && (
          <div className="sleep-status-banner">
            <Timer size={15} />
            <span>
              {mode === "after-track"
                ? "将在当前歌曲播完后自动暂停"
                : `剩余 ${formatCountdown(remainingSec)} 后自动暂停播放`}
            </span>
          </div>
        )}

        <div className="sleep-option-list">
          {OPTIONS.map((opt) => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                className={`sleep-option-item ${active ? "active" : ""}`}
                onClick={() => {
                  onSelectMode(opt.id);
                  onClose();
                }}
              >
                <div>
                  <div className="sleep-option-title">{opt.label}</div>
                  <div className="sleep-option-hint">{opt.hint}</div>
                </div>
                {active && <Check size={16} color="var(--accent)" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
