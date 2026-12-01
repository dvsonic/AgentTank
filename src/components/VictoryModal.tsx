import React from "react";
import { Trophy, Film, Sparkles, RotateCcw, X } from "lucide-react";
import type { BattleReport } from "../../shared/types";

interface VictoryModalProps {
  report: BattleReport | null;
  hasReplay: boolean;
  isBusy: boolean;
  onClose: () => void;
  onWatchReplay: () => void;
  onRematch: () => void;
  onEvolveCodegen?: (report: BattleReport) => void;
}

export const VictoryModal: React.FC<VictoryModalProps> = ({
  report,
  hasReplay,
  isBusy,
  onClose,
  onWatchReplay,
  onRematch,
  onEvolveCodegen,
}) => {
  if (!report) return null;

  const winner = report.rankings[0];
  const isTurnMode = report.mode === "turn_llm";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card victory-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <Trophy size={20} className="trophy-gold" />
            <h3>
              第 {report.roundNumber} 局战报结算 ·{" "}
              {isTurnMode ? "实时决策模式" : "策略代码模式"} · {report.mapName}
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {winner && (
            <div
              className="champion-banner"
              style={{ borderColor: winner.color }}
            >
              <div className="champ-crown">👑 本局吃鸡冠军</div>
              <div className="champ-name" style={{ color: winner.color }}>
                {winner.name}
              </div>
              <div className="champ-meta">
                驱动模型: <code>{winner.modelId}</code> · {winner.kills} 击杀 ·{" "}
                {winner.damageDealt} 伤害 · 剩余 {winner.hpLeft} HP
                {isTurnMode && winner.avgThinkTimeMs !== undefined
                  ? ` · 平均每轮思考 ${(winner.avgThinkTimeMs / 1000).toFixed(2)}s`
                  : ""}
              </div>
            </div>
          )}

          {isTurnMode &&
            (report.globalAvgTurnWaitMs !== undefined ||
              report.overallModelAvgThinkMs !== undefined) && (
              <div className="think-stats-strip">
                <div>
                  <span className="stat-k">本局总回合数</span>
                  <strong className="stat-v">{report.totalTurns} 回合</strong>
                </div>
                {report.overallModelAvgThinkMs !== undefined && (
                  <div>
                    <span className="stat-k">全场模型单次平均思考耗时</span>
                    <strong className="stat-v highlight">
                      {(report.overallModelAvgThinkMs / 1000).toFixed(2)}s / 轮
                    </strong>
                  </div>
                )}
                {report.globalAvgTurnWaitMs !== undefined && (
                  <div>
                    <span className="stat-k">每轮全员并发等待均时</span>
                    <strong className="stat-v">
                      {(report.globalAvgTurnWaitMs / 1000).toFixed(2)}s / 轮
                    </strong>
                  </div>
                )}
              </div>
            )}

          <table className="report-table">
            <thead>
              <tr>
                <th>排名</th>
                <th>坦克 / 模型</th>
                <th>击杀</th>
                <th>输出伤害</th>
                <th>命中率</th>
                {isTurnMode ? (
                  <>
                    <th>平均每轮思考</th>
                    <th>存活回合</th>
                  </>
                ) : (
                  <>
                    <th>拾取道具</th>
                    <th>存活时长</th>
                  </>
                )}
                <th>结局</th>
              </tr>
            </thead>
            <tbody>
              {report.rankings.map((r) => {
                const acc =
                  r.shotsFired > 0
                    ? `${Math.round((r.shotsHit / r.shotsFired) * 100)}% (${r.shotsHit}/${r.shotsFired})`
                    : "0%";
                return (
                  <tr key={r.slotId}>
                    <td className="rank-cell">#{r.rank}</td>
                    <td>
                      <div className="tank-cell-info">
                        <span
                          className="color-dot"
                          style={{ backgroundColor: r.color }}
                        />
                        <div>
                          <div className="fw-600">{r.name}</div>
                          <div className="sub-model">{r.modelId}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num-cell">{r.kills}</td>
                    <td className="num-cell">{r.damageDealt}</td>
                    <td className="num-cell">{acc}</td>
                    {isTurnMode ? (
                      <>
                        <td className="num-cell highlight-think">
                          {r.avgThinkTimeMs !== undefined
                            ? `${(r.avgThinkTimeMs / 1000).toFixed(2)}s/轮`
                            : "-"}
                        </td>
                        <td className="num-cell">{r.turnsSurvived} 轮</td>
                      </>
                    ) : (
                      <>
                        <td className="num-cell">{r.powerupsCollected}</td>
                        <td className="num-cell">
                          {r.survivalSeconds.toFixed(1)}s
                        </td>
                      </>
                    )}
                    <td className="fate-cell">
                      {r.alive ? (
                        <span className="alive-pill">存活 ({r.hpLeft} HP)</span>
                      ) : (
                        <span className="dead-pill">
                          被 {r.killedBy || "未知"} 淘汰
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="victory-actions">
            {hasReplay && (
              <button className="replay-launch-btn" onClick={onWatchReplay}>
                <Film size={16} /> 🎬 播放本局精彩录像
              </button>
            )}
            <button className="secondary-btn" onClick={onRematch}>
              <RotateCcw size={16} /> 再战一局
            </button>
            {!isTurnMode && onEvolveCodegen && (
              <button
                className="evolve-btn"
                disabled={isBusy}
                onClick={() => onEvolveCodegen(report)}
              >
                <Sparkles size={16} /> 🧬 战报注入进化下一代代码
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
