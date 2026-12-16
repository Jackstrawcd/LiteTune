import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { GripHorizontal, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { api } from "../services/tauriApi";
import type { FloatingLyricPayload } from "../types/music";

export const FloatingLyricsWindow: React.FC = () => {
  const [state, setState] = useState<FloatingLyricPayload>({
    title: "LiteTune 桌面迷你歌词",
    artist: "",
    line: "等待播放歌曲...",
    nextLine: "",
    isPlaying: false,
  });

  useEffect(() => {
    document.body.classList.add("floating-lyrics-body");
    let unlisten: (() => void) | null = null;
    listen<FloatingLyricPayload>("floating-lyric-state", (event) => {
      if (event.payload) {
        setState(event.payload);
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      document.body.classList.remove("floating-lyrics-body");
      unlisten?.();
    };
  }, []);

  const handleClose = () => {
    getCurrentWindow().close().catch(() => {});
  };

  return (
    <div className="floating-lyrics-shell" data-tauri-drag-region>
      <div className="floating-lyrics-top" data-tauri-drag-region>
        <div className="floating-lyrics-song" data-tauri-drag-region>
          <GripHorizontal size={14} opacity={0.6} />
          <span>
            {state.title}
            {state.artist ? ` · ${state.artist}` : ""}
          </span>
        </div>
        <div className="floating-lyrics-controls">
          <button
            className="floating-ctrl-btn"
            onClick={() => api.sendFloatingLyricCmd("prev").catch(() => {})}
            title="上一曲"
          >
            <SkipBack size={13} />
          </button>
          <button
            className="floating-ctrl-btn"
            onClick={() => api.sendFloatingLyricCmd("toggle-play").catch(() => {})}
            title={state.isPlaying ? "暂停" : "播放"}
          >
            {state.isPlaying ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button
            className="floating-ctrl-btn"
            onClick={() => api.sendFloatingLyricCmd("next").catch(() => {})}
            title="下一曲"
          >
            <SkipForward size={13} />
          </button>
          <button
            className="floating-ctrl-btn"
            onClick={handleClose}
            title="关闭迷你歌词"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="floating-lyrics-main" data-tauri-drag-region>
        <div className="floating-lyrics-active" data-tauri-drag-region>
          {state.line || state.title}
        </div>
        {state.nextLine && (
          <div className="floating-lyrics-next" data-tauri-drag-region>
            {state.nextLine}
          </div>
        )}
      </div>
    </div>
  );
};
