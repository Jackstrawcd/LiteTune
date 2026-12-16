import React from "react";
import { Loader2, Minimize2 } from "lucide-react";
import type { BackgroundTaskState } from "../types/music";

interface ProgressModalProps {
  task: BackgroundTaskState | null;
  onToggleMinimize: () => void;
}

export const ProgressModal: React.FC<ProgressModalProps> = ({
  task,
  onToggleMinimize,
}) => {
  if (!task) return null;

  const pct =
    !task.indeterminate && task.total > 0
      ? Math.min(100, Math.round((task.processed / task.total) * 100))
      : 0;

  if (task.minimized) {
    return (
      <button
        className="bg-task-pill"
        onClick={onToggleMinimize}
        title="点击展开任务进度"
      >
        <Loader2 size={15} className="spin" color="#3ddc97" />
        <span className="bg-task-pill-text">
          {task.title}
          {!task.indeterminate && task.total > 0
            ? ` ${task.processed}/${task.total} (${pct}%)`
            : task.total > 0
            ? ` (${task.total})`
            : "..."}
        </span>
      </button>
    );
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card progress-modal-card">
        <div className="progress-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Loader2 size={18} className="spin" color="#3ddc97" />
            <h3>{task.title}</h3>
          </div>
          <button
            className="btn btn-secondary"
            style={{ padding: "5px 10px", fontSize: 12 }}
            onClick={onToggleMinimize}
          >
            <Minimize2 size={13} /> 后台运行
          </button>
        </div>

        <div className="progress-meta-row">
          <span>{task.subtitle}</span>
          <span className="progress-pct">
            {task.indeterminate
              ? task.total > 0
                ? `已发现 ${task.total} 个文件`
                : "准备中..."
              : `${task.processed} / ${task.total} (${pct}%)`}
          </span>
        </div>

        <div className="progress-track">
          <div
            className={`progress-fill ${task.indeterminate ? "indeterminate" : ""}`}
            style={task.indeterminate ? undefined : { width: `${pct}%` }}
          />
        </div>

        <div className="progress-current-file">
          {task.currentItem || "后台线程处理中，界面可随时转入后台继续听歌..."}
        </div>
      </div>
    </div>
  );
};
