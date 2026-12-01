import React, { useEffect, useState } from "react";
import { BrainCircuit, Code2, Save, Check, X } from "lucide-react";
import type { BattleMode, TankSlotConfig } from "../../shared/types";

interface InspectorModalProps {
  slot: TankSlotConfig | null;
  mode: BattleMode;
  onClose: () => void;
  onUpdateCode: (slotId: string, newCode: string) => void;
}

export const InspectorModal: React.FC<InspectorModalProps> = ({
  slot,
  mode,
  onClose,
  onUpdateCode,
}) => {
  const [tab, setTab] = useState<"turns" | "code">("turns");
  const [draftCode, setDraftCode] = useState("");
  const [checkMsg, setCheckMsg] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  useEffect(() => {
    if (slot) {
      setDraftCode(slot.code || "");
      setCheckMsg(null);
      setTab(mode === "codegen" ? "code" : "turns");
    }
  }, [slot, mode]);

  if (!slot) return null;

  const avgThinkSec =
    slot.thinkDurationsMs.length > 0
      ? (
          slot.thinkDurationsMs.reduce((a, b) => a + b, 0) /
          slot.thinkDurationsMs.length /
          1000
        ).toFixed(2)
      : null;

  const minThinkSec =
    slot.thinkDurationsMs.length > 0
      ? (Math.min(...slot.thinkDurationsMs) / 1000).toFixed(2)
      : null;

  const maxThinkSec =
    slot.thinkDurationsMs.length > 0
      ? (Math.max(...slot.thinkDurationsMs) / 1000).toFixed(2)
      : null;

  const handleValidateAndApply = async () => {
    const resp = await fetch("/api/validate-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: draftCode }),
    });
    const res = (await resp.json()) as {
      valid: boolean;
      code: string;
      error?: string;
    };
    if (res.valid) {
      onUpdateCode(slot.slotId, res.code);
      setCheckMsg({ ok: true, text: "沙盒校验通过，已应用至该坦克！" });
    } else {
      setCheckMsg({ ok: false, text: res.error || "校验未通过" });
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card code-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <span
              className="color-dot"
              style={{ backgroundColor: slot.color }}
            />
            <h3>
              {slot.name} — <code>{slot.modelId}</code>
            </h3>
            {(slot.agentId || slot.codegenAgentId) && (
              <span className="agent-badge">
                Agent: {(slot.agentId || slot.codegenAgentId || "").slice(0, 16)}...
              </span>
            )}
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="drawer-tabs">
          <button
            className={`tab-btn ${tab === "turns" ? "active" : ""}`}
            onClick={() => setTab("turns")}
          >
            <BrainCircuit size={15} /> 实时决策记录 & 思考耗时统计 ({slot.logs.length} 轮)
          </button>
          <button
            className={`tab-btn ${tab === "code" ? "active" : ""}`}
            onClick={() => setTab("code")}
          >
            <Code2 size={15} /> 策略代码脚本 ({slot.codeLines || 0} 行)
          </button>
        </div>

        {tab === "turns" ? (
          <div className="modal-body thinking-viewer">
            {avgThinkSec && (
              <div className="think-stats-strip">
                <div>
                  <span className="stat-k">平均每轮思考时间</span>
                  <strong className="stat-v highlight">{avgThinkSec}s / 轮</strong>
                </div>
                <div>
                  <span className="stat-k">最快单轮</span>
                  <strong className="stat-v">{minThinkSec}s</strong>
                </div>
                <div>
                  <span className="stat-k">最慢单轮</span>
                  <strong className="stat-v">{maxThinkSec}s</strong>
                </div>
                <div>
                  <span className="stat-k">已完成轮数</span>
                  <strong className="stat-v">{slot.thinkDurationsMs.length} 轮</strong>
                </div>
                <div>
                  <span className="stat-k">累计 Tokens</span>
                  <strong className="stat-v">
                    {slot.cumulativeTokens.toLocaleString()}
                  </strong>
                </div>
              </div>
            )}

            {slot.logs.length === 0 ? (
              <p className="muted-desc">
                暂无实时回合记录。在「实时决策模式」下发起回合后，每一轮通过 <code>@cursor/sdk</code> 的思考耗时、Run ID 与原始 JSON 将完整展示在此。
              </p>
            ) : (
              [...slot.logs].reverse().map((entry, idx) => (
                <div key={`${entry.runId}_${idx}`} className="audit-turn-card">
                  <div className="audit-head">
                    <strong>第 #{entry.turn} 回合</strong>
                    <span className="text-ok">
                      思考耗时: {(entry.durationMs / 1000).toFixed(2)}s
                    </span>
                    {entry.totalTokens !== undefined && (
                      <span>Tokens: {entry.totalTokens}</span>
                    )}
                    <code>runId: {entry.runId}</code>
                  </div>
                  {entry.thinkingText && (
                    <>
                      <h5>模型思考链 (Thinking)</h5>
                      <pre>{entry.thinkingText}</pre>
                    </>
                  )}
                  <h5>模型原始 JSON 决策</h5>
                  <pre>{entry.rawOutput}</pre>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="modal-body code-body">
            <textarea
              className="code-editor-area"
              value={draftCode}
              onChange={(e) => setDraftCode(e.target.value)}
              placeholder="尚未生成策略代码。切换到「策略代码模式」并点击顶部「召唤各大模型编写 AI 脚本」，或在此手写 function update(me, world, memory) {...}"
              spellCheck={false}
            />
            {slot.codegenThinking && (
              <details className="codegen-thinking-details">
                <summary>查看生成此脚本时的模型思考链</summary>
                <pre>{slot.codegenThinking}</pre>
              </details>
            )}
            <div className="code-footer-bar">
              {checkMsg ? (
                <span className={checkMsg.ok ? "text-ok" : "text-err"}>
                  {checkMsg.ok && <Check size={14} />} {checkMsg.text}
                </span>
              ) : (
                <span className="muted-desc">
                  通过后端 <code>node:vm</code> 沙盒边界校验后可应用到策略代码战局
                </span>
              )}
              <button className="primary-btn" onClick={handleValidateAndApply}>
                <Save size={15} /> 沙盒校验并保存代码
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
