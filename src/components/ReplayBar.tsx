import React, { useRef } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  Download,
  Upload,
  X,
  Film,
} from "lucide-react";
import type { MatchRecording } from "../engine/replaySystem";

interface ReplayBarProps {
  recordings: MatchRecording[];
  activeRecording: MatchRecording;
  frameIndex: number;
  isPlaying: boolean;
  speed: 0.5 | 1 | 2 | 4;
  onTogglePlay: () => void;
  onSeek: (idx: number) => void;
  onChangeSpeed: () => void;
  onSelectRecording: (recId: string) => void;
  onImportRecording: (rec: MatchRecording) => void;
  onCloseReplay: () => void;
}

export const ReplayBar: React.FC<ReplayBarProps> = ({
  recordings,
  activeRecording,
  frameIndex,
  isPlaying,
  speed,
  onTogglePlay,
  onSeek,
  onChangeSpeed,
  onSelectRecording,
  onImportRecording,
  onCloseReplay,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const totalFrames = Math.max(1, activeRecording.frames.length);
  const curFrame =
    activeRecording.frames[Math.min(frameIndex, totalFrames - 1)];

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(activeRecording)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `agent-tank-replay-r${activeRecording.roundNumber}-${activeRecording.mode}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as MatchRecording;
      if (parsed && Array.isArray(parsed.frames) && parsed.frames.length > 0) {
        onImportRecording(parsed);
      }
    } catch (err) {
      alert("录像文件格式无效: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      e.target.value = "";
    }
  };

  return (
    <div className="replay-bar-container">
      <div className="replay-bar-top">
        <div className="replay-badge-group">
          <span className="replay-tag">
            <Film size={13} /> 录像回放模式
          </span>
          <select
            className="replay-select"
            value={activeRecording.id}
            onChange={(e) => onSelectRecording(e.target.value)}
          >
            {recordings.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title} ({r.durationSec.toFixed(1)}s)
              </option>
            ))}
          </select>
        </div>

        <div className="replay-actions-right">
          <button
            className="mini-btn"
            onClick={handleExport}
            title="导出当前录像为本地 JSON 文件"
          >
            <Download size={13} /> 导出录像
          </button>
          <button
            className="mini-btn"
            onClick={() => fileInputRef.current?.click()}
            title="从本地导入 JSON 录像文件播放"
          >
            <Upload size={13} /> 导入录像
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            style={{ display: "none" }}
            onChange={handleFileImport}
          />
          <button className="replay-exit-btn" onClick={onCloseReplay}>
            <X size={14} /> 退出回放
          </button>
        </div>
      </div>

      <div className="replay-controls-row">
        <button className="ctrl-btn go" onClick={onTogglePlay}>
          {isPlaying ? (
            <>
              <Pause size={14} /> 暂停
            </>
          ) : (
            <>
              <Play size={14} /> 播放
            </>
          )}
        </button>

        <button
          className="ctrl-btn"
          onClick={() => onSeek(0)}
          title="回到录像开头"
        >
          <RotateCcw size={14} />
        </button>

        <button className="ctrl-btn speed-btn" onClick={onChangeSpeed}>
          {speed}x
        </button>

        <input
          type="range"
          className="replay-slider"
          min={0}
          max={totalFrames - 1}
          value={Math.min(frameIndex, totalFrames - 1)}
          onChange={(e) => onSeek(Number(e.target.value))}
        />

        <span className="replay-time-readout">
          {curFrame ? `${curFrame.timeElapsed.toFixed(1)}s` : "0.0s"} /{" "}
          {activeRecording.durationSec.toFixed(1)}s
          {activeRecording.mode === "turn_llm" && curFrame
            ? ` · Turn #${curFrame.turn}`
            : ""}
        </span>
      </div>
    </div>
  );
};
