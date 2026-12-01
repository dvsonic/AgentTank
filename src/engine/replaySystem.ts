import type { BattleMode, BattleReport } from "../../shared/types";
import type { WallRect } from "./maps";

export type PowerupKind = "heal" | "shield" | "rapid" | "speed";

export interface ReplayTankSnap {
  slotId: string;
  name: string;
  modelId: string;
  color: string;
  x: number;
  y: number;
  radius: number;
  bodyAngle: number;
  turretAngle: number;
  recoil: number;
  trackOffset: number;
  hp: number;
  maxHp: number;
  shield: number;
  energy: number;
  alive: boolean;
  kills: number;
  damageDealt: number;
  tauntText: string;
  tauntTimer: number;
  llmStatus: "idle" | "thinking" | "ready" | "error";
  llmWaitSec: number;
  thoughtSummary?: string;
}

export interface ReplayBulletSnap {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  ownerColor: string;
  trail: Array<{ x: number; y: number }>;
}

export interface ReplayPowerupSnap {
  type: PowerupKind;
  x: number;
  y: number;
  radius: number;
  spawnTick: number;
}

export interface ReplayParticleSnap {
  x: number;
  y: number;
  size: number;
  color: string;
  alpha: number;
}

export interface ReplayShockwaveSnap {
  x: number;
  y: number;
  radius: number;
  color: string;
  alpha: number;
}

export interface ReplayAfterimageSnap {
  x: number;
  y: number;
  bodyAngle: number;
  color: string;
  alpha: number;
}

export interface ReplayFloatingTextSnap {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface ReplayKillFeedSnap {
  id: string;
  killerName: string;
  killerColor: string;
  victimName: string;
  victimColor: string;
}

export interface RenderableArenaFrame {
  width: number;
  height: number;
  tick: number;
  turn: number;
  timeElapsed: number;
  screenShake: number;
  showAimLines: boolean;
  phase: "idle" | "waiting_llm" | "acting" | "finished";
  storm: {
    centerX: number;
    centerY: number;
    radius: number;
  };
  walls: WallRect[];
  powerups: ReplayPowerupSnap[];
  tanks: ReplayTankSnap[];
  bullets: ReplayBulletSnap[];
  particles: ReplayParticleSnap[];
  shockwaves: ReplayShockwaveSnap[];
  afterimages: ReplayAfterimageSnap[];
  floatingTexts: ReplayFloatingTextSnap[];
  killFeed: ReplayKillFeedSnap[];
}

export interface MatchRecording {
  id: string;
  title: string;
  createdAt: number;
  mode: BattleMode;
  roundNumber: number;
  mapName: string;
  fps: number;
  durationSec: number;
  totalTurns: number;
  winnerName: string | null;
  report?: BattleReport;
  frames: RenderableArenaFrame[];
}
