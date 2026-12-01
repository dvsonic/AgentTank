export type BattleMode = "turn_llm" | "codegen";

export interface SDKAuthInfo {
  authenticated: boolean;
  source: "runtime_key" | "env_key" | "stored_login" | "none";
  email?: string;
  apiKeyName?: string;
  expiresAtMs?: number;
  error?: string;
}

export interface AvailableModel {
  id: string;
  displayName: string;
  description?: string;
}

export interface TankTurnDecision {
  thought: string;
  taunt?: string;
  moveAngleDeg: number;
  moveThrottle: number;
  dash: boolean;
  aimAngleDeg: number;
  fire: boolean;
  fireBurst?: number;
}

export interface TurnLogEntry {
  turn: number;
  agentId: string;
  runId: string;
  durationMs: number;
  totalTokens?: number;
  thinkingText: string;
  rawOutput: string;
  decision?: TankTurnDecision;
  error?: string;
}

export interface TankSlotConfig {
  slotId: string;
  name: string;
  modelId: string;
  color: string;
  strategyHint: string;
  // 实时决策模式状态与统计
  agentId?: string;
  currentStatus: "idle" | "thinking" | "validating" | "retrying" | "ready" | "error";
  liveThinking: string;
  liveText: string;
  lastDecision?: TankTurnDecision;
  lastDurationMs?: number;
  thinkDurationsMs: number[];
  cumulativeTokens: number;
  logs: TurnLogEntry[];
  // 策略代码模式状态
  code: string;
  codeReady: boolean;
  codeLines: number;
  generation: number;
  codegenAgentId?: string;
  codegenDurationMs?: number;
  codegenThinking?: string;
  errorMsg?: string;
}

export interface EnemyIntel {
  id: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  shield: number;
  distancePx: number;
  directAngleDeg: number;
  leadAimAngleDeg: number;
  lineOfSight: "CLEAR" | "BLOCKED_BY_BRICK" | "BLOCKED_BY_STEEL";
}

export interface BulletThreatIntel {
  fromName: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  closestApproachPx: number;
  etaSec: number;
  suggestDodgeAngleDeg: number;
}

export interface PowerupIntel {
  type: "heal" | "shield" | "rapid" | "speed";
  x: number;
  y: number;
  distancePx: number;
  angleDeg: number;
  hasClearPath: boolean;
}

export interface TankTurnObservation {
  slotId: string;
  name: string;
  modelId: string;
  strategyHint?: string;
  turn: number;
  arenaWidth: number;
  arenaHeight: number;
  storm: {
    centerX: number;
    centerY: number;
    radius: number;
    myDistToCenter: number;
    outsideStorm: boolean;
    angleToCenterDeg: number;
    damagePerSec: number;
  };
  me: {
    x: number;
    y: number;
    hp: number;
    shield: number;
    energy: number;
    rapidFireActive: boolean;
    speedBoostActive: boolean;
    radar8DirClearancePx: Record<string, number>;
  };
  recentEvents: string[];
  enemies: EnemyIntel[];
  incomingThreats: BulletThreatIntel[];
  powerups: PowerupIntel[];
}

export interface TankBattleStats {
  slotId: string;
  name: string;
  modelId: string;
  color: string;
  rank: number;
  alive: boolean;
  hpLeft: number;
  kills: number;
  damageDealt: number;
  damageTaken: number;
  shotsFired: number;
  shotsHit: number;
  powerupsCollected: number;
  stormDamageTaken: number;
  survivalSeconds: number;
  turnsSurvived: number;
  avgThinkTimeMs?: number;
  thinkTurnsCount?: number;
  totalTokens: number;
  killedBy?: string;
}

export interface BattleReport {
  id: string;
  mode: BattleMode;
  roundNumber: number;
  mapId: string;
  mapName: string;
  totalTurns: number;
  durationSeconds: number;
  globalAvgTurnWaitMs?: number;
  overallModelAvgThinkMs?: number;
  winnerSlotId: string | null;
  winnerName: string | null;
  winnerModelId: string | null;
  rankings: TankBattleStats[];
}

export type TurnDecisionSSEEvent =
  | {
      type: "tank_thinking_start";
      slotId: string;
      turn: number;
      modelId: string;
    }
  | {
      type: "tank_stage";
      slotId: string;
      stage: string;
    }
  | {
      type: "tank_run_created";
      slotId: string;
      agentId: string;
      runId: string;
    }
  | {
      type: "tank_thinking_delta";
      slotId: string;
      delta: string;
    }
  | {
      type: "tank_text_delta";
      slotId: string;
      delta: string;
    }
  | {
      type: "tank_decision_ready";
      slotId: string;
      turn: number;
      agentId: string;
      runId: string;
      durationMs: number;
      totalTokens?: number;
      decision: TankTurnDecision;
      thinkingText: string;
      rawOutput: string;
    }
  | {
      type: "tank_decision_error";
      slotId: string;
      turn: number;
      error: string;
      isRetryable?: boolean;
    }
  | {
      type: "turn_all_completed";
      turn: number;
      turnWallClockMs: number;
    };

export type CodegenSSEEvent =
  | {
      type: "slot_start";
      slotId: string;
      modelId: string;
      generation: number;
    }
  | {
      type: "slot_stage";
      slotId: string;
      stage: string;
    }
  | {
      type: "slot_agent_created";
      slotId: string;
      agentId: string;
      runId: string;
    }
  | {
      type: "slot_thinking";
      slotId: string;
      delta: string;
    }
  | {
      type: "slot_text";
      slotId: string;
      delta: string;
    }
  | {
      type: "slot_validating";
      slotId: string;
      attempt: number;
    }
  | {
      type: "slot_retry";
      slotId: string;
      attempt: number;
      reason: string;
    }
  | {
      type: "slot_ready";
      slotId: string;
      agentId: string;
      code: string;
      codeLines: number;
      durationMs: number;
      totalTokens?: number;
      generation: number;
      thinkingText: string;
    }
  | {
      type: "slot_error";
      slotId: string;
      error: string;
      isRetryable?: boolean;
    }
  | {
      type: "all_done";
    };
