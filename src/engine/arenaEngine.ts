import type {
  BattleMode,
  BattleReport,
  BulletThreatIntel,
  EnemyIntel,
  PowerupIntel,
  TankBattleStats,
  TankSlotConfig,
  TankTurnDecision,
  TankTurnObservation,
} from "../../shared/types";
import { ARENA_MAPS, type ArenaMapDef, type WallRect } from "./maps";
import type { MatchRecording, PowerupKind, RenderableArenaFrame } from "./replaySystem";
import { soundFX } from "./sound";

export const ARENA_WIDTH = 1200;
export const ARENA_HEIGHT = 800;
export const TANK_RADIUS = 18;
export const BULLET_SPEED = 540;
export const BULLET_RADIUS = 4.5;
export const BULLET_DAMAGE = 22;
export const TURN_DURATION_SEC = 1.0;

export interface PowerupEntity {
  id: string;
  type: PowerupKind;
  x: number;
  y: number;
  radius: number;
  spawnTick: number;
}

export interface BulletEntity {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerColor: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  radius: number;
  bouncesLeft: number;
  damage: number;
  trail: Array<{ x: number; y: number }>;
  ttl: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface Afterimage {
  x: number;
  y: number;
  bodyAngle: number;
  color: string;
  alpha: number;
}

export interface KillFeedItem {
  id: string;
  killerName: string;
  killerColor: string;
  victimName: string;
  victimColor: string;
  viaStorm?: boolean;
  timestamp: number;
}

export interface TankRuntime {
  slotId: string;
  name: string;
  modelId: string;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  bodyAngle: number;
  turretAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  energy: number;
  cooldown: number;
  rapidFireTimer: number;
  speedBoostTimer: number;
  dashTimer: number;
  recoil: number;
  trackOffset: number;
  alive: boolean;
  tauntText: string;
  tauntTimer: number;
  tauntCooldown: number;
  llmStatus: "idle" | "thinking" | "ready" | "error";
  llmWaitSec: number;
  activeDecision?: TankTurnDecision;
  thoughtSummary?: string;
  burstShotsRemaining: number;
  dashQueued: boolean;
  recentEvents: string[];
  lastDamagedBySlotId?: string;
  killedBy?: string;
  deathTimeSeconds?: number;
  turnsSurvived: number;
  thinkDurationsMs: number[];
  totalTokens: number;
  kills: number;
  damageDealt: number;
  damageTaken: number;
  shotsFired: number;
  shotsHit: number;
  powerupsCollected: number;
  stormDamageTaken: number;
  memory: Record<string, unknown>;
  aiFn?: (
    me: Record<string, unknown>,
    world: Record<string, unknown>,
    memory: Record<string, unknown>,
  ) => Record<string, unknown>;
}

export interface StormState {
  centerX: number;
  centerY: number;
  radius: number;
  initialRadius: number;
  minRadius: number;
  damagePerSec: number;
}

function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;

  const checks: Array<[number, number]> = [
    [-dx, x1 - rx],
    [dx, rx + rw - x1],
    [-dy, y1 - ry],
    [dy, ry + rh - y1],
  ];

  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function compileCodegenScript(
  code: string,
): TankRuntime["aiFn"] {
  if (!code || !code.trim()) return undefined;
  try {
    const factory = new Function(
      `
      "use strict";
      const window = undefined;
      const document = undefined;
      const fetch = undefined;
      const XMLHttpRequest = undefined;
      const localStorage = undefined;
      const sessionStorage = undefined;
      const globalThis = undefined;
      ${code}
      return typeof update === "function" ? update : undefined;
      `,
    );
    return factory() as TankRuntime["aiFn"];
  } catch (err) {
    console.error("[ArenaEngine] Script compile error:", err);
    return undefined;
  }
}

export class ArenaEngine implements RenderableArenaFrame {
  public width = ARENA_WIDTH;
  public height = ARENA_HEIGHT;
  public mode: BattleMode = "turn_llm";
  public mapDef: ArenaMapDef = ARENA_MAPS[0];
  public walls: WallRect[] = [];
  public tanks: TankRuntime[] = [];
  public bullets: BulletEntity[] = [];
  public powerups: PowerupEntity[] = [];
  public particles: Particle[] = [];
  public shockwaves: Shockwave[] = [];
  public floatingTexts: FloatingText[] = [];
  public afterimages: Afterimage[] = [];
  public killFeed: KillFeedItem[] = [];
  public storm: StormState = {
    centerX: ARENA_WIDTH / 2,
    centerY: ARENA_HEIGHT / 2,
    radius: 760,
    initialRadius: 760,
    minRadius: 100,
    damagePerSec: 14,
  };

  public tick = 0;
  public turn = 0;
  public timeElapsed = 0;
  public turnStepRemainingSec = 0;
  public phase: "idle" | "waiting_llm" | "acting" | "finished" = "idle";
  public roundNumber = 1;
  public screenShake = 0;
  public showAimLines = true;
  public finished = false;
  public battleReport: BattleReport | null = null;

  public turnWallClockDurationsMs: number[] = [];
  public recordedFrames: RenderableArenaFrame[] = [];

  private nextEntityId = 1;
  private powerupSpawnTimer = 3.0;

  constructor(
    slots: TankSlotConfig[],
    mapId: string,
    mode: BattleMode = "turn_llm",
    roundNumber = 1,
  ) {
    this.setupMatch(slots, mapId, mode, roundNumber);
  }

  public setupMatch(
    slots: TankSlotConfig[],
    mapId: string,
    mode: BattleMode,
    roundNumber: number,
  ): void {
    this.mode = mode;
    this.mapDef = ARENA_MAPS.find((m) => m.id === mapId) ?? ARENA_MAPS[0];
    this.walls = this.mapDef.createWalls();
    this.bullets = [];
    this.powerups = [];
    this.particles = [];
    this.shockwaves = [];
    this.floatingTexts = [];
    this.afterimages = [];
    this.killFeed = [];
    this.tick = 0;
    this.turn = 0;
    this.timeElapsed = 0;
    this.turnStepRemainingSec = 0;
    this.phase = "idle";
    this.roundNumber = roundNumber;
    this.screenShake = 0;
    this.finished = false;
    this.battleReport = null;
    this.turnWallClockDurationsMs = [];
    this.recordedFrames = [];
    this.powerupSpawnTimer = 3.0;

    this.storm = {
      centerX: ARENA_WIDTH / 2 + (Math.random() - 0.5) * 80,
      centerY: ARENA_HEIGHT / 2 + (Math.random() - 0.5) * 60,
      radius: 760,
      initialRadius: 760,
      minRadius: 100,
      damagePerSec: 13,
    };

    const spawns = this.mapDef.spawnPoints;
    this.tanks = slots.map((slot, idx) => {
      const sp = spawns[idx % spawns.length];
      const angleToCenter = Math.atan2(
        ARENA_HEIGHT / 2 - sp.y,
        ARENA_WIDTH / 2 - sp.x,
      );
      return {
        slotId: slot.slotId,
        name: slot.name,
        modelId: slot.modelId,
        color: slot.color,
        x: sp.x,
        y: sp.y,
        vx: 0,
        vy: 0,
        radius: TANK_RADIUS,
        bodyAngle: angleToCenter,
        turretAngle: angleToCenter,
        hp: 100,
        maxHp: 100,
        shield: 0,
        energy: 100,
        cooldown: mode === "codegen" ? 0.35 : 0,
        rapidFireTimer: 0,
        speedBoostTimer: 0,
        dashTimer: 0,
        recoil: 0,
        trackOffset: 0,
        alive: true,
        tauntText: "",
        tauntTimer: 0,
        tauntCooldown: 0,
        llmStatus: "idle",
        llmWaitSec: 0,
        burstShotsRemaining: 0,
        dashQueued: false,
        recentEvents: ["对局刚开始，准备抢占先机"],
        turnsSurvived: 0,
        thinkDurationsMs: [],
        totalTokens: slot.cumulativeTokens || 0,
        kills: 0,
        damageDealt: 0,
        damageTaken: 0,
        shotsFired: 0,
        shotsHit: 0,
        powerupsCollected: 0,
        stormDamageTaken: 0,
        memory: {},
        aiFn: mode === "codegen" ? compileCodegenScript(slot.code) : undefined,
      };
    });

    this.spawnPowerup();
    this.spawnPowerup();
    // 录制开局第 0 帧快照
    this.captureSnapshot();
  }

  public captureSnapshot(): void {
    // 限制单局最多 3600 帧 (30fps * 120s)，内存安全无忧
    if (this.recordedFrames.length >= 3600) return;

    this.recordedFrames.push({
      width: this.width,
      height: this.height,
      tick: this.tick,
      turn: this.turn,
      timeElapsed: this.timeElapsed,
      screenShake: this.screenShake,
      showAimLines: this.showAimLines,
      phase: this.phase === "waiting_llm" ? "acting" : this.phase,
      storm: {
        centerX: this.storm.centerX,
        centerY: this.storm.centerY,
        radius: this.storm.radius,
      },
      walls: this.walls.map((w) => ({ ...w })),
      powerups: this.powerups.map((p) => ({
        type: p.type,
        x: p.x,
        y: p.y,
        radius: p.radius,
        spawnTick: p.spawnTick,
      })),
      tanks: this.tanks.map((t) => ({
        slotId: t.slotId,
        name: t.name,
        modelId: t.modelId,
        color: t.color,
        x: t.x,
        y: t.y,
        radius: t.radius,
        bodyAngle: t.bodyAngle,
        turretAngle: t.turretAngle,
        recoil: t.recoil,
        trackOffset: t.trackOffset,
        hp: t.hp,
        maxHp: t.maxHp,
        shield: t.shield,
        energy: t.energy,
        alive: t.alive,
        kills: t.kills,
        damageDealt: t.damageDealt,
        tauntText: t.tauntText,
        tauntTimer: t.tauntTimer,
        llmStatus: "ready",
        llmWaitSec: 0,
        thoughtSummary: t.thoughtSummary,
      })),
      bullets: this.bullets.map((b) => ({
        x: b.x,
        y: b.y,
        vx: b.vx,
        vy: b.vy,
        radius: b.radius,
        ownerColor: b.ownerColor,
        trail: b.trail.map((pt) => ({ x: pt.x, y: pt.y })),
      })),
      particles: this.particles.map((p) => ({
        x: p.x,
        y: p.y,
        size: p.size,
        color: p.color,
        alpha: p.alpha,
      })),
      shockwaves: this.shockwaves.map((sw) => ({
        x: sw.x,
        y: sw.y,
        radius: sw.radius,
        color: sw.color,
        alpha: sw.alpha,
      })),
      afterimages: this.afterimages.map((ai) => ({
        x: ai.x,
        y: ai.y,
        bodyAngle: ai.bodyAngle,
        color: ai.color,
        alpha: ai.alpha,
      })),
      floatingTexts: this.floatingTexts.map((ft) => ({
        x: ft.x,
        y: ft.y,
        text: ft.text,
        color: ft.color,
        life: ft.life,
        maxLife: ft.maxLife,
      })),
      killFeed: this.killFeed.map((kf) => ({
        id: kf.id,
        killerName: kf.killerName,
        killerColor: kf.killerColor,
        victimName: kf.victimName,
        victimColor: kf.victimColor,
      })),
    });
  }

  public exportMatchRecording(): MatchRecording | null {
    if (this.recordedFrames.length < 3) return null;
    const modeLabel = this.mode === "turn_llm" ? "实时决策" : "策略代码";
    const winner = this.battleReport?.winnerName ?? null;
    return {
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: `第${this.roundNumber}局 [${modeLabel}] ${this.mapDef.name}${winner ? ` · 🏆${winner}` : ""}`,
      createdAt: Date.now(),
      mode: this.mode,
      roundNumber: this.roundNumber,
      mapName: this.mapDef.name,
      fps: 30,
      durationSec: this.timeElapsed,
      totalTurns: this.turn,
      winnerName: winner,
      report: this.battleReport ?? undefined,
      frames: [...this.recordedFrames],
    };
  }

  /* ==================== 实时决策模式辅助方法 ==================== */

  private raycastClearance(x: number, y: number, angleDeg: number): number {
    const rad = degToRad(angleDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const step = 12;
    const maxDist = 420;

    for (let d = step; d <= maxDist; d += step) {
      const px = x + cos * d;
      const py = y + sin * d;
      if (
        px < TANK_RADIUS ||
        px > this.width - TANK_RADIUS ||
        py < TANK_RADIUS ||
        py > this.height - TANK_RADIUS
      ) {
        return Math.max(0, d - step);
      }
      for (const w of this.walls) {
        if (
          px + TANK_RADIUS > w.x &&
          px - TANK_RADIUS < w.x + w.w &&
          py + TANK_RADIUS > w.y &&
          py - TANK_RADIUS < w.y + w.h
        ) {
          return Math.max(0, d - step);
        }
      }
    }
    return maxDist;
  }

  private inspectLineOfSight(
    p1: { x: number; y: number },
    p2: { x: number; y: number },
  ): EnemyIntel["lineOfSight"] {
    let blockedByBrick = false;
    for (const w of this.walls) {
      if (segmentIntersectsRect(p1.x, p1.y, p2.x, p2.y, w.x, w.y, w.w, w.h)) {
        if (!w.destructible) return "BLOCKED_BY_STEEL";
        blockedByBrick = true;
      }
    }
    return blockedByBrick ? "BLOCKED_BY_BRICK" : "CLEAR";
  }

  private computeLeadDeg(
    shooter: { x: number; y: number },
    target: { x: number; y: number; vx: number; vy: number },
  ): number {
    const dx = target.x - shooter.x;
    const dy = target.y - shooter.y;
    const d = Math.hypot(dx, dy);
    const t = d / BULLET_SPEED;
    const tx = clamp(target.x + target.vx * t, 20, this.width - 20);
    const ty = clamp(target.y + target.vy * t, 20, this.height - 20);
    return radToDeg(Math.atan2(ty - shooter.y, tx - shooter.x));
  }

  public buildObservationsForNextTurn(
    slots: TankSlotConfig[],
  ): TankTurnObservation[] {
    const nextTurn = this.turn + 1;
    const slotMap = new Map(slots.map((s) => [s.slotId, s]));
    const aliveTanks = this.tanks.filter((t) => t.alive);

    const radarDirs: Array<[string, number]> = [
      ["东(0°)", 0],
      ["东南(45°)", 45],
      ["南(90°)", 90],
      ["西南(135°)", 135],
      ["西(180°)", 180],
      ["西北(-135°)", -135],
      ["北(-90°)", -90],
      ["东北(-45°)", -45],
    ];

    return aliveTanks.map((me) => {
      const cfg = slotMap.get(me.slotId);
      const radar8DirClearancePx: Record<string, number> = {};
      for (const [label, deg] of radarDirs) {
        radar8DirClearancePx[label] = this.raycastClearance(me.x, me.y, deg);
      }

      const enemies: EnemyIntel[] = aliveTanks
        .filter((other) => other.slotId !== me.slotId)
        .map((e) => ({
          id: e.slotId,
          name: e.name,
          x: e.x,
          y: e.y,
          vx: e.vx,
          vy: e.vy,
          hp: e.hp,
          shield: e.shield,
          distancePx: Math.hypot(e.x - me.x, e.y - me.y),
          directAngleDeg: radToDeg(Math.atan2(e.y - me.y, e.x - me.x)),
          leadAimAngleDeg: this.computeLeadDeg(me, e),
          lineOfSight: this.inspectLineOfSight(me, e),
        }))
        .sort((a, b) => a.distancePx - b.distancePx);

      const incomingThreats: BulletThreatIntel[] = [];
      for (const b of this.bullets) {
        if (b.ownerId === me.slotId) continue;
        const rx = me.x - b.x;
        const ry = me.y - b.y;
        const v2 = b.vx * b.vx + b.vy * b.vy || 1;
        const t = (rx * b.vx + ry * b.vy) / v2;
        if (t > 0 && t < 1.2) {
          const cx = b.x + b.vx * t;
          const cy = b.y + b.vy * t;
          const miss = Math.hypot(me.x - cx, me.y - cy);
          if (miss < 90) {
            let sx = -b.vy;
            let sy = b.vx;
            if (sx * rx + sy * ry < 0) {
              sx = -sx;
              sy = -sy;
            }
            incomingThreats.push({
              fromName: b.ownerName,
              x: b.x,
              y: b.y,
              vx: b.vx,
              vy: b.vy,
              closestApproachPx: miss,
              etaSec: t,
              suggestDodgeAngleDeg: radToDeg(Math.atan2(sy, sx)),
            });
          }
        }
      }

      const powerups: PowerupIntel[] = this.powerups
        .map((p) => ({
          type: p.type,
          x: p.x,
          y: p.y,
          distancePx: Math.hypot(p.x - me.x, p.y - me.y),
          angleDeg: radToDeg(Math.atan2(p.y - me.y, p.x - me.x)),
          hasClearPath: this.inspectLineOfSight(me, p) === "CLEAR",
        }))
        .sort((a, b) => a.distancePx - b.distancePx);

      const distToStorm = Math.hypot(
        me.x - this.storm.centerX,
        me.y - this.storm.centerY,
      );

      return {
        slotId: me.slotId,
        name: cfg?.name || me.name,
        modelId: cfg?.modelId || me.modelId,
        strategyHint: cfg?.strategyHint,
        turn: nextTurn,
        arenaWidth: this.width,
        arenaHeight: this.height,
        storm: {
          centerX: this.storm.centerX,
          centerY: this.storm.centerY,
          radius: this.storm.radius,
          myDistToCenter: distToStorm,
          outsideStorm: distToStorm > this.storm.radius,
          angleToCenterDeg: radToDeg(
            Math.atan2(this.storm.centerY - me.y, this.storm.centerX - me.x),
          ),
          damagePerSec: this.storm.damagePerSec,
        },
        me: {
          x: me.x,
          y: me.y,
          hp: me.hp,
          shield: me.shield,
          energy: me.energy,
          rapidFireActive: me.rapidFireTimer > 0,
          speedBoostActive: me.speedBoostTimer > 0,
          radar8DirClearancePx,
        },
        recentEvents: [...me.recentEvents],
        enemies,
        incomingThreats,
        powerups,
      };
    });
  }

  public markWaitingForLlm(slots: TankSlotConfig[]): void {
    this.phase = "waiting_llm";
    const slotMap = new Map(slots.map((s) => [s.slotId, s]));
    for (const t of this.tanks) {
      const cfg = slotMap.get(t.slotId);
      if (cfg) {
        t.name = cfg.name;
        t.modelId = cfg.modelId;
      }
      if (t.alive) {
        t.llmStatus = "thinking";
        t.llmWaitSec = 0;
      }
    }
  }

  public updateSingleTankLlmStatus(
    slotId: string,
    status: TankRuntime["llmStatus"],
    decision?: TankTurnDecision,
    durationMs?: number,
    addedTokens?: number,
  ): void {
    const tank = this.tanks.find((t) => t.slotId === slotId);
    if (!tank) return;
    tank.llmStatus = status;
    if (decision) {
      tank.activeDecision = decision;
      tank.thoughtSummary = `💭 ${decision.thought} | 🎯 移:${decision.moveAngleDeg}° 瞄:${decision.aimAngleDeg}°`;
    }
    if (typeof durationMs === "number" && durationMs > 0) {
      tank.thinkDurationsMs.push(durationMs);
    }
    if (addedTokens) {
      tank.totalTokens += addedTokens;
    }
  }

  public tickWaitingVisuals(dt: number): void {
    for (const t of this.tanks) {
      if (t.alive && t.llmStatus === "thinking") {
        t.llmWaitSec += dt;
      }
    }
  }

  public commitTurnDecisionsAndStartActing(
    decisions: Map<string, TankTurnDecision>,
    turnWallClockMs?: number,
  ): void {
    this.turn += 1;
    this.phase = "acting";
    this.turnStepRemainingSec = TURN_DURATION_SEC;
    if (typeof turnWallClockMs === "number" && turnWallClockMs > 0) {
      this.turnWallClockDurationsMs.push(turnWallClockMs);
    }

    for (const tank of this.tanks) {
      if (!tank.alive) continue;
      tank.recentEvents = [];
      tank.turnsSurvived = this.turn;
      const dec = decisions.get(tank.slotId) ?? tank.activeDecision;
      if (dec) {
        tank.activeDecision = dec;
        tank.burstShotsRemaining = dec.fire ? (dec.fireBurst ?? 2) : 0;
        tank.dashQueued = dec.dash === true;
        if (dec.taunt) {
          tank.tauntText = dec.taunt;
          tank.tauntTimer = 2.2;
        }
      } else {
        tank.burstShotsRemaining = 0;
        tank.dashQueued = false;
      }
      tank.llmStatus = "ready";
    }
  }

  /* ==================== 模式 A: 实时决策单步帧推演 ==================== */

  public stepTurnActingFrame(
    dt = 1 / 60,
  ): "running" | "turn_done" | "match_finished" {
    if (this.finished) return "match_finished";
    if (this.phase !== "acting") return "turn_done";

    this.tick++;
    this.timeElapsed += dt;
    this.turnStepRemainingSec -= dt;
    this.screenShake = Math.max(0, this.screenShake - dt * 28);

    if (this.turn >= 4) {
      const shrinkRate = this.turn >= 12 ? 26 : 16;
      this.storm.radius = Math.max(
        this.storm.minRadius,
        this.storm.radius - shrinkRate * dt,
      );
      this.storm.damagePerSec = this.turn >= 12 ? 24 : 14;
    }

    this.powerupSpawnTimer -= dt;
    if (this.powerupSpawnTimer <= 0 && this.powerups.length < 4) {
      this.spawnPowerup();
      this.powerupSpawnTimer = 3.5;
    }

    const aliveTanks = this.tanks.filter((t) => t.alive);

    for (const tank of aliveTanks) {
      tank.cooldown = Math.max(0, tank.cooldown - dt);
      tank.rapidFireTimer = Math.max(0, tank.rapidFireTimer - dt);
      tank.speedBoostTimer = Math.max(0, tank.speedBoostTimer - dt);
      tank.dashTimer = Math.max(0, tank.dashTimer - dt);
      tank.recoil = Math.max(0, tank.recoil - dt * 5.5);
      tank.tauntTimer = Math.max(0, tank.tauntTimer - dt);
      tank.energy = Math.min(100, tank.energy + 22 * dt);

      const dec = tank.activeDecision;
      const baseMaxSpeed = tank.speedBoostTimer > 0 ? 285 : 195;

      let desiredVx = 0;
      let desiredVy = 0;

      if (dec && dec.moveThrottle > 0.02) {
        const moveRad = degToRad(dec.moveAngleDeg);
        const speed = baseMaxSpeed * clamp(dec.moveThrottle, 0, 1);
        desiredVx = Math.cos(moveRad) * speed;
        desiredVy = Math.sin(moveRad) * speed;
      }

      if (tank.dashQueued) {
        tank.dashQueued = false;
        if (tank.energy >= 45 && tank.dashTimer <= 0) {
          tank.energy -= 45;
          tank.dashTimer = 0.18;
          const dashRad = dec ? degToRad(dec.moveAngleDeg) : tank.bodyAngle;
          tank.vx = Math.cos(dashRad) * 620;
          tank.vy = Math.sin(dashRad) * 620;
          this.spawnBurst(tank.x, tank.y, tank.color, 12, 150);
          tank.recentEvents.push("你发动了战术冲刺闪避");
        }
      }

      this.integrateTankMovement(tank, desiredVx, desiredVy, dt);

      const targetAimRad = dec ? degToRad(dec.aimAngleDeg) : tank.turretAngle;
      const aimDiff = normalizeAngle(targetAimRad - tank.turretAngle);
      const maxTurretStep = 9.5 * dt;
      tank.turretAngle = normalizeAngle(
        tank.turretAngle + clamp(aimDiff, -maxTurretStep, maxTurretStep),
      );

      if (
        tank.burstShotsRemaining > 0 &&
        tank.cooldown <= 0 &&
        Math.abs(aimDiff) < 0.18
      ) {
        tank.burstShotsRemaining--;
        tank.cooldown = tank.rapidFireTimer > 0 ? 0.18 : 0.36;
        this.fireBulletFromTank(tank);
      }

      this.emitLowHpSmoke(tank);
    }

    this.stepSharedWorldPhysics(aliveTanks, dt);

    if (this.tick % 2 === 0) {
      this.captureSnapshot();
    }

    const remaining = this.tanks.filter((t) => t.alive);
    if ((this.tanks.length > 1 && remaining.length <= 1) || this.turn >= 45) {
      this.finishMatch();
      this.captureSnapshot();
      return "match_finished";
    }

    if (this.turnStepRemainingSec <= 0) {
      this.phase = "idle";
      return "turn_done";
    }

    return "running";
  }

  /* ==================== 模式 B: 策略代码 60FPS 连续帧推演 ==================== */

  private createCodegenUtils() {
    const wallsRef = this.walls;
    const width = this.width;
    const height = this.height;

    const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot(a.x - b.x, a.y - b.y);
    const angleTo = (
      from: { x: number; y: number },
      to: { x: number; y: number },
    ) => Math.atan2(to.y - from.y, to.x - from.x);

    const hasLineOfSight = (
      p1: { x: number; y: number },
      p2: { x: number; y: number },
    ) => {
      for (let i = 0; i < wallsRef.length; i++) {
        const w = wallsRef[i];
        if (segmentIntersectsRect(p1.x, p1.y, p2.x, p2.y, w.x, w.y, w.w, w.h)) {
          return false;
        }
      }
      return true;
    };

    const leadAngle = (
      shooter: { x: number; y: number },
      target: { x: number; y: number; vx?: number; vy?: number },
      bulletSpeed = BULLET_SPEED,
    ) => {
      const speed = bulletSpeed > 1 ? bulletSpeed : BULLET_SPEED;
      const dx = target.x - shooter.x;
      const dy = target.y - shooter.y;
      const tvx = target.vx || 0;
      const tvy = target.vy || 0;
      const t = Math.hypot(dx, dy) / speed;
      const tx = clamp(target.x + tvx * t, 20, width - 20);
      const ty = clamp(target.y + tvy * t, 20, height - 20);
      return Math.atan2(ty - shooter.y, tx - shooter.x);
    };

    const nearestWallDist = (pt: { x: number; y: number }) => {
      let minD = Math.min(pt.x, pt.y, width - pt.x, height - pt.y);
      for (let i = 0; i < wallsRef.length; i++) {
        const w = wallsRef[i];
        const cx = clamp(pt.x, w.x, w.x + w.w);
        const cy = clamp(pt.y, w.y, w.y + w.h);
        const d = Math.hypot(pt.x - cx, pt.y - cy);
        if (d < minD) minD = d;
      }
      return minD;
    };

    return {
      dist,
      angleTo,
      normalizeAngle,
      clamp,
      hasLineOfSight,
      leadAngle,
      nearestWallDist,
    };
  }

  public stepCodegenFrame(dt = 1 / 60): "running" | "match_finished" {
    if (this.finished) return "match_finished";
    this.phase = "acting";

    this.tick++;
    this.timeElapsed += dt;
    this.screenShake = Math.max(0, this.screenShake - dt * 28);

    if (this.timeElapsed > 10) {
      const shrinkRate = this.timeElapsed > 45 ? 18 : 11.5;
      this.storm.radius = Math.max(
        this.storm.minRadius,
        this.storm.radius - shrinkRate * dt,
      );
      this.storm.damagePerSec = this.timeElapsed > 50 ? 22 : 12;
    }

    this.powerupSpawnTimer -= dt;
    if (this.powerupSpawnTimer <= 0 && this.powerups.length < 4) {
      this.spawnPowerup();
      this.powerupSpawnTimer = 5.0;
    }

    const utils = this.createCodegenUtils();
    const aliveTanks = this.tanks.filter((t) => t.alive);

    const bulletsSnap = this.bullets.map((b) => ({
      id: b.id,
      ownerId: b.ownerId,
      x: b.x,
      y: b.y,
      vx: b.vx,
      vy: b.vy,
      speed: b.speed,
      radius: b.radius,
      bouncesLeft: b.bouncesLeft,
      damage: b.damage,
    }));

    const wallsSnap = this.walls.map((w) => ({
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      destructible: w.destructible,
      hp: w.hp,
      maxHp: w.maxHp,
    }));

    const powerupsSnap = this.powerups.map((p) => ({
      id: p.id,
      type: p.type,
      x: p.x,
      y: p.y,
      radius: p.radius,
    }));

    const actions = new Map<string, Record<string, unknown>>();
    for (const tank of aliveTanks) {
      if (!tank.aiFn) continue;
      const meSnap = {
        id: tank.slotId,
        name: tank.name,
        x: tank.x,
        y: tank.y,
        vx: tank.vx,
        vy: tank.vy,
        radius: tank.radius,
        bodyAngle: tank.bodyAngle,
        turretAngle: tank.turretAngle,
        hp: tank.hp,
        maxHp: tank.maxHp,
        shield: tank.shield,
        energy: tank.energy,
        cooldown: tank.cooldown,
        rapidFireTimer: tank.rapidFireTimer,
        speedBoostTimer: tank.speedBoostTimer,
      };
      const enemiesSnap = aliveTanks
        .filter((o) => o.slotId !== tank.slotId)
        .map((e) => ({
          id: e.slotId,
          name: e.name,
          x: e.x,
          y: e.y,
          vx: e.vx,
          vy: e.vy,
          radius: e.radius,
          bodyAngle: e.bodyAngle,
          turretAngle: e.turretAngle,
          hp: e.hp,
          maxHp: e.maxHp,
          shield: e.shield,
          cooldown: e.cooldown,
        }));
      const worldSnap = {
        width: this.width,
        height: this.height,
        tick: this.tick,
        timeElapsed: this.timeElapsed,
        storm: {
          centerX: this.storm.centerX,
          centerY: this.storm.centerY,
          radius: this.storm.radius,
          damagePerSec: this.storm.damagePerSec,
        },
        enemies: enemiesSnap,
        bullets: bulletsSnap,
        walls: wallsSnap,
        powerups: powerupsSnap,
        utils,
      };
      try {
        const act = tank.aiFn(meSnap, worldSnap, tank.memory);
        if (act && typeof act === "object") actions.set(tank.slotId, act);
      } catch {
        // ignore script runtime exception per frame
      }
    }

    for (const tank of aliveTanks) {
      tank.cooldown = Math.max(0, tank.cooldown - dt);
      tank.rapidFireTimer = Math.max(0, tank.rapidFireTimer - dt);
      tank.speedBoostTimer = Math.max(0, tank.speedBoostTimer - dt);
      tank.dashTimer = Math.max(0, tank.dashTimer - dt);
      tank.recoil = Math.max(0, tank.recoil - dt * 5.5);
      tank.tauntTimer = Math.max(0, tank.tauntTimer - dt);
      tank.tauntCooldown = Math.max(0, tank.tauntCooldown - dt);
      tank.energy = Math.min(100, tank.energy + 18 * dt);

      const act = actions.get(tank.slotId) ?? {};
      const baseMaxSpeed = tank.speedBoostTimer > 0 ? 285 : 195;
      let desiredVx = 0;
      let desiredVy = 0;

      if (
        typeof act.moveX === "number" &&
        typeof act.moveY === "number" &&
        Number.isFinite(act.moveX) &&
        Number.isFinite(act.moveY)
      ) {
        const mag = Math.hypot(act.moveX, act.moveY);
        if (mag > 0.02) {
          const scale = Math.min(1, mag);
          desiredVx = (act.moveX / mag) * baseMaxSpeed * scale;
          desiredVy = (act.moveY / mag) * baseMaxSpeed * scale;
        }
      }

      if (act.dash === true && tank.energy >= 45 && tank.dashTimer <= 0) {
        tank.energy -= 45;
        tank.dashTimer = 0.16;
        const dashRad =
          Math.hypot(desiredVx, desiredVy) > 5
            ? Math.atan2(desiredVy, desiredVx)
            : tank.bodyAngle;
        tank.vx = Math.cos(dashRad) * 620;
        tank.vy = Math.sin(dashRad) * 620;
        this.spawnBurst(tank.x, tank.y, tank.color, 10, 140);
      }

      this.integrateTankMovement(tank, desiredVx, desiredVy, dt);

      let targetAim = tank.turretAngle;
      if (typeof act.aimAngle === "number" && Number.isFinite(act.aimAngle)) {
        targetAim = act.aimAngle;
      } else if (
        act.aimAt &&
        typeof act.aimAt === "object" &&
        typeof (act.aimAt as { x?: unknown }).x === "number" &&
        typeof (act.aimAt as { y?: unknown }).y === "number"
      ) {
        const pt = act.aimAt as { x: number; y: number };
        targetAim = Math.atan2(pt.y - tank.y, pt.x - tank.x);
      }
      const aimDiff = normalizeAngle(targetAim - tank.turretAngle);
      const maxTurretStep = 7.8 * dt;
      tank.turretAngle = normalizeAngle(
        tank.turretAngle + clamp(aimDiff, -maxTurretStep, maxTurretStep),
      );

      const rawTaunt = typeof act.taunt === "string" ? act.taunt : "";
      if (rawTaunt.trim() && tank.tauntCooldown <= 0) {
        tank.tauntText = rawTaunt.trim().slice(0, 15);
        tank.tauntTimer = 2.0;
        tank.tauntCooldown = 3.2;
      }

      if (act.fire === true && tank.cooldown <= 0) {
        tank.cooldown = tank.rapidFireTimer > 0 ? 0.2 : 0.45;
        this.fireBulletFromTank(tank);
      }

      this.emitLowHpSmoke(tank);
    }

    this.stepSharedWorldPhysics(aliveTanks, dt);

    if (this.tick % 2 === 0) {
      this.captureSnapshot();
    }

    const remaining = this.tanks.filter((t) => t.alive);
    if (
      (this.tanks.length > 1 && remaining.length <= 1) ||
      this.timeElapsed >= 120
    ) {
      this.finishMatch();
      this.captureSnapshot();
      return "match_finished";
    }

    return "running";
  }

  /* ==================== 共享物理细节实现 ==================== */

  private integrateTankMovement(
    tank: TankRuntime,
    desiredVx: number,
    desiredVy: number,
    dt: number,
  ): void {
    if (tank.dashTimer > 0) {
      if (this.tick % 2 === 0) {
        this.afterimages.push({
          x: tank.x,
          y: tank.y,
          bodyAngle: tank.bodyAngle,
          color: tank.color,
          alpha: 0.55,
        });
      }
    } else {
      const accel = 11.5;
      tank.vx += (desiredVx - tank.vx) * Math.min(1, accel * dt);
      tank.vy += (desiredVy - tank.vy) * Math.min(1, accel * dt);
    }

    const speedNow = Math.hypot(tank.vx, tank.vy);
    if (speedNow > 10) {
      const targetBody = Math.atan2(tank.vy, tank.vx);
      const diff = normalizeAngle(targetBody - tank.bodyAngle);
      tank.bodyAngle = normalizeAngle(
        tank.bodyAngle + clamp(diff, -6.8 * dt, 6.8 * dt),
      );
      tank.trackOffset = (tank.trackOffset + speedNow * dt * 0.35) % 12;
    }

    tank.x += tank.vx * dt;
    tank.y += tank.vy * dt;
    this.resolveTankWallAndBoundary(tank);
  }

  private fireBulletFromTank(tank: TankRuntime): void {
    tank.recoil = 1.0;
    tank.shotsFired++;
    const muzzleDist = tank.radius + 9;
    const bx = tank.x + Math.cos(tank.turretAngle) * muzzleDist;
    const by = tank.y + Math.sin(tank.turretAngle) * muzzleDist;

    this.bullets.push({
      id: `bul_${this.nextEntityId++}`,
      ownerId: tank.slotId,
      ownerName: tank.name,
      ownerColor: tank.color,
      x: bx,
      y: by,
      vx: Math.cos(tank.turretAngle) * BULLET_SPEED,
      vy: Math.sin(tank.turretAngle) * BULLET_SPEED,
      speed: BULLET_SPEED,
      radius: BULLET_RADIUS,
      bouncesLeft: 1,
      damage: BULLET_DAMAGE,
      trail: [{ x: bx, y: by }],
      ttl: 2.9,
    });

    this.spawnBurst(bx, by, tank.color, 6, 95);
    soundFX.playShoot();
  }

  private emitLowHpSmoke(tank: TankRuntime): void {
    if (tank.hp < 38 && this.tick % 6 === 0) {
      this.particles.push({
        x: tank.x + (Math.random() - 0.5) * 14,
        y: tank.y + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 24,
        vy: -20 - Math.random() * 25,
        size: 3 + Math.random() * 3,
        color: Math.random() > 0.4 ? "#64748b" : "#f97316",
        alpha: 0.75,
        life: 0.45,
        maxLife: 0.45,
      });
    }
  }

  private stepSharedWorldPhysics(aliveTanks: TankRuntime[], dt: number): void {
    for (let i = 0; i < aliveTanks.length; i++) {
      for (let j = i + 1; j < aliveTanks.length; j++) {
        const a = aliveTanks[i];
        const b = aliveTanks[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius;
        if (d > 0.001 && d < minDist) {
          const overlap = (minDist - d) * 0.5;
          const nx = dx / d;
          const ny = dy / d;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
          this.resolveTankWallAndBoundary(a);
          this.resolveTankWallAndBoundary(b);
        }
      }
    }

    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const p = this.powerups[i];
      let picked = false;
      for (const tank of aliveTanks) {
        if (Math.hypot(tank.x - p.x, tank.y - p.y) < tank.radius + p.radius) {
          tank.powerupsCollected++;
          if (p.type === "heal") {
            const gain = Math.min(tank.maxHp - tank.hp, 35);
            tank.hp += gain;
            tank.recentEvents.push(`你拾取了修复包回复 ${Math.round(gain)} HP`);
            this.addFloatingText(
              tank.x,
              tank.y - 24,
              `+${Math.round(gain)} HP`,
              "#22c55e",
            );
          } else if (p.type === "shield") {
            tank.shield = Math.min(60, tank.shield + 40);
            tank.recentEvents.push("你拾取了护盾 +40");
            this.addFloatingText(tank.x, tank.y - 24, "+40 SHIELD", "#38bdf8");
          } else if (p.type === "rapid") {
            tank.rapidFireTimer = 5.5;
            tank.recentEvents.push("你拾取了连发核心");
            this.addFloatingText(tank.x, tank.y - 24, "RAPID FIRE!", "#f59e0b");
          } else if (p.type === "speed") {
            tank.speedBoostTimer = 5.5;
            tank.recentEvents.push("你拾取了超频引擎");
            this.addFloatingText(tank.x, tank.y - 24, "OVERDRIVE!", "#c084fc");
          }
          this.spawnBurst(p.x, p.y, "#ffffff", 12, 130);
          soundFX.playPowerup();
          picked = true;
          break;
        }
      }
      if (picked) this.powerups.splice(i, 1);
    }

    this.updateBullets(dt);

    for (const tank of this.tanks) {
      if (!tank.alive) continue;
      const dStorm = Math.hypot(
        tank.x - this.storm.centerX,
        tank.y - this.storm.centerY,
      );
      if (dStorm > this.storm.radius) {
        const dmg = this.storm.damagePerSec * dt;
        tank.stormDamageTaken += dmg;
        this.applyDamage(tank, dmg, undefined, true);
        if (this.tick % 12 === 0) {
          this.spawnBurst(tank.x, tank.y, "#ec4899", 3, 65);
        }
      }
    }

    this.updateEffects(dt);
  }

  private resolveTankWallAndBoundary(tank: TankRuntime): void {
    tank.x = clamp(tank.x, tank.radius, this.width - tank.radius);
    tank.y = clamp(tank.y, tank.radius, this.height - tank.radius);

    for (const w of this.walls) {
      const closestX = clamp(tank.x, w.x, w.x + w.w);
      const closestY = clamp(tank.y, w.y, w.y + w.h);
      const dx = tank.x - closestX;
      const dy = tank.y - closestY;
      const distSq = dx * dx + dy * dy;

      if (distSq < tank.radius * tank.radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const overlap = tank.radius - dist;
          tank.x += (dx / dist) * overlap;
          tank.y += (dy / dist) * overlap;
        } else {
          const leftPen = tank.x - w.x;
          const rightPen = w.x + w.w - tank.x;
          const topPen = tank.y - w.y;
          const bottomPen = w.y + w.h - tank.y;
          const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
          if (minPen === leftPen) tank.x = w.x - tank.radius;
          else if (minPen === rightPen) tank.x = w.x + w.w + tank.radius;
          else if (minPen === topPen) tank.y = w.y - tank.radius;
          else tank.y = w.y + w.h + tank.radius;
        }
      }
    }

    tank.x = clamp(tank.x, tank.radius, this.width - tank.radius);
    tank.y = clamp(tank.y, tank.radius, this.height - tank.radius);
  }

  private updateBullets(dt: number): void {
    const subSteps = 3;
    const subDt = dt / subSteps;

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.ttl -= dt;
      if (b.ttl <= 0) {
        this.bullets.splice(i, 1);
        continue;
      }

      let destroyed = false;

      for (let s = 0; s < subSteps; s++) {
        const prevX = b.x;
        const prevY = b.y;
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;

        if (b.x <= b.radius || b.x >= this.width - b.radius) {
          if (b.bouncesLeft > 0) {
            b.bouncesLeft--;
            b.vx = -b.vx;
            b.x = clamp(b.x, b.radius + 1, this.width - b.radius - 1);
            this.spawnBurst(b.x, b.y, "#fde047", 6, 110);
            soundFX.playBounce();
          } else {
            this.spawnBurst(b.x, b.y, b.ownerColor, 6, 95);
            destroyed = true;
            break;
          }
        }
        if (b.y <= b.radius || b.y >= this.height - b.radius) {
          if (b.bouncesLeft > 0) {
            b.bouncesLeft--;
            b.vy = -b.vy;
            b.y = clamp(b.y, b.radius + 1, this.height - b.radius - 1);
            this.spawnBurst(b.x, b.y, "#fde047", 6, 110);
            soundFX.playBounce();
          } else {
            this.spawnBurst(b.x, b.y, b.ownerColor, 6, 95);
            destroyed = true;
            break;
          }
        }

        let hitWall = false;
        for (let wIdx = this.walls.length - 1; wIdx >= 0; wIdx--) {
          const w = this.walls[wIdx];
          if (
            b.x + b.radius > w.x &&
            b.x - b.radius < w.x + w.w &&
            b.y + b.radius > w.y &&
            b.y - b.radius < w.y + w.h
          ) {
            hitWall = true;
            if (w.destructible) {
              w.hp -= b.damage;
              this.spawnBurst(b.x, b.y, "#d97706", 9, 130);
              if (w.hp <= 0) {
                this.spawnBurst(
                  w.x + w.w / 2,
                  w.y + w.h / 2,
                  "#f59e0b",
                  22,
                  180,
                );
                this.walls.splice(wIdx, 1);
                this.screenShake = Math.max(this.screenShake, 4);
              }
              destroyed = true;
            } else if (b.bouncesLeft > 0) {
              b.bouncesLeft--;
              const wasLeftOrRight =
                prevX <= w.x - b.radius + 2 || prevX >= w.x + w.w + b.radius - 2;
              const wasTopOrBottom =
                prevY <= w.y - b.radius + 2 || prevY >= w.y + w.h + b.radius - 2;

              if (wasLeftOrRight && !wasTopOrBottom) b.vx = -b.vx;
              else if (wasTopOrBottom && !wasLeftOrRight) b.vy = -b.vy;
              else {
                const penX = Math.min(
                  Math.abs(b.x - w.x),
                  Math.abs(w.x + w.w - b.x),
                );
                const penY = Math.min(
                  Math.abs(b.y - w.y),
                  Math.abs(b.y + w.h - b.y),
                );
                if (penX < penY) b.vx = -b.vx;
                else b.vy = -b.vy;
              }
              b.x = prevX + b.vx * subDt;
              b.y = prevY + b.vy * subDt;
              this.spawnBurst(b.x, b.y, "#fde047", 8, 130);
              soundFX.playBounce();
            } else {
              this.spawnBurst(b.x, b.y, b.ownerColor, 7, 100);
              destroyed = true;
            }
            break;
          }
        }
        if (destroyed) break;
        if (hitWall) continue;

        for (const tank of this.tanks) {
          if (!tank.alive || tank.slotId === b.ownerId) continue;
          if (tank.dashTimer > 0.06) continue;

          const d = Math.hypot(tank.x - b.x, tank.y - b.y);
          if (d < tank.radius + b.radius) {
            const shooter = this.tanks.find((t) => t.slotId === b.ownerId);
            if (shooter) {
              shooter.shotsHit++;
              shooter.damageDealt += b.damage;
              shooter.recentEvents.push(
                `你的炮弹命中了 [${tank.name}] 造成 ${b.damage} 伤害`,
              );
            }
            tank.recentEvents.push(
              `你被 [${b.ownerName}] 的炮弹击中，损失 ${b.damage} HP`,
            );

            this.spawnBurst(b.x, b.y, b.ownerColor, 14, 175);
            this.shockwaves.push({
              x: b.x,
              y: b.y,
              radius: 4,
              maxRadius: 28,
              color: b.ownerColor,
              alpha: 0.85,
            });
            this.addFloatingText(
              tank.x,
              tank.y - 22,
              `-${b.damage}`,
              tank.shield > 0 ? "#38bdf8" : "#f43f5e",
            );
            soundFX.playHit();
            this.screenShake = Math.max(this.screenShake, 3.5);

            this.applyDamage(tank, b.damage, shooter, false);
            destroyed = true;
            break;
          }
        }
        if (destroyed) break;
      }

      if (destroyed) {
        this.bullets.splice(i, 1);
      } else {
        b.trail.push({ x: b.x, y: b.y });
        if (b.trail.length > 8) b.trail.shift();
      }
    }
  }

  private applyDamage(
    victim: TankRuntime,
    amount: number,
    attacker?: TankRuntime,
    isStorm = false,
  ): void {
    if (!victim.alive) return;

    victim.damageTaken += amount;
    if (attacker) {
      victim.lastDamagedBySlotId = attacker.slotId;
    }

    let rem = amount;
    if (victim.shield > 0 && !isStorm) {
      const absorbed = Math.min(victim.shield, rem);
      victim.shield -= absorbed;
      rem -= absorbed;
    }
    victim.hp -= rem;

    if (victim.hp <= 0) {
      victim.hp = 0;
      victim.alive = false;
      victim.deathTimeSeconds = this.timeElapsed;

      const creditedKiller =
        attacker ??
        (victim.lastDamagedBySlotId
          ? this.tanks.find((t) => t.slotId === victim.lastDamagedBySlotId)
          : undefined);

      if (creditedKiller && creditedKiller.slotId !== victim.slotId) {
        creditedKiller.kills++;
        creditedKiller.recentEvents.push(`🔥 你成功击毁了 [${victim.name}]！`);
        victim.killedBy = creditedKiller.name;
        this.killFeed.unshift({
          id: `kf_${this.nextEntityId++}`,
          killerName: creditedKiller.name,
          killerColor: creditedKiller.color,
          victimName: victim.name,
          victimColor: victim.color,
          viaStorm: isStorm,
          timestamp: this.timeElapsed,
        });
      } else {
        victim.killedBy = "电磁风暴";
        this.killFeed.unshift({
          id: `kf_${this.nextEntityId++}`,
          killerName: "⚡ 电磁风暴",
          killerColor: "#ec4899",
          victimName: victim.name,
          victimColor: victim.color,
          viaStorm: true,
          timestamp: this.timeElapsed,
        });
      }
      if (this.killFeed.length > 6) this.killFeed.pop();

      this.spawnBurst(victim.x, victim.y, victim.color, 42, 260);
      this.spawnBurst(victim.x, victim.y, "#fbbf24", 24, 190);
      this.shockwaves.push({
        x: victim.x,
        y: victim.y,
        radius: 8,
        maxRadius: 82,
        color: victim.color,
        alpha: 1,
      });
      this.screenShake = 12;
      soundFX.playExplosion();
    }
  }

  private spawnPowerup(): void {
    const types: PowerupKind[] = ["heal", "shield", "rapid", "speed"];
    const type = types[Math.floor(Math.random() * types.length)];

    for (let tries = 0; tries < 30; tries++) {
      const angle = Math.random() * Math.PI * 2;
      const maxR = Math.min(340, this.storm.radius * 0.78);
      const r = Math.random() * maxR;
      const x = clamp(
        this.storm.centerX + Math.cos(angle) * r,
        90,
        this.width - 90,
      );
      const y = clamp(
        this.storm.centerY + Math.sin(angle) * r,
        90,
        this.height - 90,
      );

      let blocked = false;
      for (const w of this.walls) {
        if (
          x > w.x - 24 &&
          x < w.x + w.w + 24 &&
          y > w.y - 24 &&
          y < w.y + w.h + 24
        ) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        this.powerups.push({
          id: `pow_${this.nextEntityId++}`,
          type,
          x,
          y,
          radius: 14,
          spawnTick: this.tick,
        });
        return;
      }
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    color: string,
    count: number,
    maxSpeed: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * maxSpeed;
      const life = 0.22 + Math.random() * 0.38;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2 + Math.random() * 3.5,
        color,
        alpha: 1,
        life,
        maxLife: life,
      });
    }
  }

  private addFloatingText(
    x: number,
    y: number,
    text: string,
    color: string,
  ): void {
    this.floatingTexts.push({
      x,
      y,
      vy: -38,
      text,
      color,
      life: 0.75,
      maxLife: 0.75,
    });
  }

  private updateEffects(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
      else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.93;
        p.vy *= 0.93;
        p.alpha = p.life / p.maxLife;
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.radius += (sw.maxRadius - sw.radius) * 10 * dt + 40 * dt;
      sw.alpha -= dt * 2.6;
      if (sw.alpha <= 0 || sw.radius >= sw.maxRadius) {
        this.shockwaves.splice(i, 1);
      }
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const ai = this.afterimages[i];
      ai.alpha -= dt * 3.2;
      if (ai.alpha <= 0) this.afterimages.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
      else ft.y += ft.vy * dt;
    }
  }

  private finishMatch(): void {
    this.finished = true;
    this.phase = "finished";
    soundFX.playVictory();

    const sorted = [...this.tanks].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (a.alive && b.alive) {
        const hpDiff = b.hp + b.shield - (a.hp + a.shield);
        if (Math.abs(hpDiff) > 1) return hpDiff;
        if (b.kills !== a.kills) return b.kills - a.kills;
        return b.damageDealt - a.damageDealt;
      }
      if (this.mode === "turn_llm") {
        if (b.turnsSurvived !== a.turnsSurvived) {
          return b.turnsSurvived - a.turnsSurvived;
        }
      } else {
        const sa = a.deathTimeSeconds ?? 0;
        const sb = b.deathTimeSeconds ?? 0;
        if (Math.abs(sb - sa) > 0.05) return sb - sa;
      }
      return b.damageDealt - a.damageDealt;
    });

    const allIndivDurations: number[] = [];

    const rankings: TankBattleStats[] = sorted.map((t, index) => {
      const avgThink =
        t.thinkDurationsMs.length > 0
          ? t.thinkDurationsMs.reduce((s, v) => s + v, 0) /
            t.thinkDurationsMs.length
          : undefined;
      allIndivDurations.push(...t.thinkDurationsMs);

      return {
        slotId: t.slotId,
        name: t.name,
        modelId: t.modelId,
        color: t.color,
        rank: index + 1,
        alive: t.alive,
        hpLeft: Math.round(t.hp),
        kills: t.kills,
        damageDealt: Math.round(t.damageDealt),
        damageTaken: Math.round(t.damageTaken),
        shotsFired: t.shotsFired,
        shotsHit: t.shotsHit,
        powerupsCollected: t.powerupsCollected,
        stormDamageTaken: Math.round(t.stormDamageTaken),
        survivalSeconds: t.alive
          ? this.timeElapsed
          : (t.deathTimeSeconds ?? this.timeElapsed),
        turnsSurvived: t.turnsSurvived,
        avgThinkTimeMs: avgThink,
        thinkTurnsCount: t.thinkDurationsMs.length,
        totalTokens: t.totalTokens,
        killedBy: t.killedBy,
      };
    });

    const globalAvgTurnWaitMs =
      this.turnWallClockDurationsMs.length > 0
        ? this.turnWallClockDurationsMs.reduce((s, v) => s + v, 0) /
          this.turnWallClockDurationsMs.length
        : undefined;

    const overallModelAvgThinkMs =
      allIndivDurations.length > 0
        ? allIndivDurations.reduce((s, v) => s + v, 0) / allIndivDurations.length
        : undefined;

    const top = rankings[0];
    this.battleReport = {
      id: `rep_${Date.now()}`,
      mode: this.mode,
      roundNumber: this.roundNumber,
      mapId: this.mapDef.id,
      mapName: this.mapDef.name,
      totalTurns: this.turn,
      durationSeconds: this.timeElapsed,
      globalAvgTurnWaitMs,
      overallModelAvgThinkMs,
      winnerSlotId: top ? top.slotId : null,
      winnerName: top ? top.name : null,
      winnerModelId: top ? top.modelId : null,
      rankings,
    };
  }
}
