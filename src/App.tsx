import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  Square,
  StepForward,
  RotateCcw,
  Zap,
  Sparkles,
  Film,
  Volume2,
  VolumeX,
  Crosshair,
  Plus,
  Trash2,
  BrainCircuit,
  Code2,
  ShieldCheck,
  ShieldAlert,
  Swords,
  Loader2,
  FastForward,
  RefreshCw,
  Clock,
} from "lucide-react";
import type {
  AvailableModel,
  BattleMode,
  BattleReport,
  CodegenSSEEvent,
  SDKAuthInfo,
  TankSlotConfig,
  TankTurnDecision,
  TurnDecisionSSEEvent,
} from "../shared/types";
import { ArenaEngine, ARENA_HEIGHT, ARENA_WIDTH } from "./engine/arenaEngine";
import { ARENA_MAPS } from "./engine/maps";
import type { MatchRecording, ReplayKillFeedSnap } from "./engine/replaySystem";
import { renderArena } from "./engine/renderer";
import { soundFX } from "./engine/sound";
import { AuthModal } from "./components/AuthModal";
import { InspectorModal } from "./components/InspectorModal";
import { ReplayBar } from "./components/ReplayBar";
import { VictoryModal } from "./components/VictoryModal";

const NEON_PALETTE = [
  "#38bdf8",
  "#f43f5e",
  "#a855f7",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#22d3ee",
  "#eab308",
];

const INITIAL_SLOTS: TankSlotConfig[] = [
  {
    slotId: "tank_1",
    name: "Composer 2.5",
    modelId: "composer-2.5",
    color: NEON_PALETTE[0],
    strategyHint: "",
    currentStatus: "idle",
    liveThinking: "",
    liveText: "",
    thinkDurationsMs: [],
    cumulativeTokens: 0,
    logs: [],
    code: "",
    codeReady: false,
    codeLines: 0,
    generation: 1,
  },
  {
    slotId: "tank_2",
    name: "Claude Sonnet",
    modelId: "claude-sonnet-5-5",
    color: NEON_PALETTE[1],
    strategyHint: "",
    currentStatus: "idle",
    liveThinking: "",
    liveText: "",
    thinkDurationsMs: [],
    cumulativeTokens: 0,
    logs: [],
    code: "",
    codeReady: false,
    codeLines: 0,
    generation: 1,
  },
  {
    slotId: "tank_3",
    name: "GPT-5.4 Mini",
    modelId: "gpt-5.4-mini",
    color: NEON_PALETTE[2],
    strategyHint: "",
    currentStatus: "idle",
    liveThinking: "",
    liveText: "",
    thinkDurationsMs: [],
    cumulativeTokens: 0,
    logs: [],
    code: "",
    codeReady: false,
    codeLines: 0,
    generation: 1,
  },
  {
    slotId: "tank_4",
    name: "Gemini 3.8 Flash",
    modelId: "gemini-3.8-flash",
    color: NEON_PALETTE[3],
    strategyHint: "",
    currentStatus: "idle",
    liveThinking: "",
    liveText: "",
    thinkDurationsMs: [],
    cumulativeTokens: 0,
    logs: [],
    code: "",
    codeReady: false,
    codeLines: 0,
    generation: 1,
  },
];

function pickDiverseModelsForDefaults(
  models: AvailableModel[],
  currentSlots: TankSlotConfig[],
): TankSlotConfig[] {
  if (models.length === 0) return currentSlots;
  const validIds = new Set(models.map((m) => m.id));

  const findBestMatch = (
    preferredIds: string[],
    keywords: string[],
    fallbackIdx: number,
  ): AvailableModel => {
    for (const exact of preferredIds) {
      const hit = models.find((m) => m.id === exact);
      if (hit) return hit;
    }
    for (const kw of keywords) {
      const hit = models.find((m) => m.id.toLowerCase().includes(kw));
      if (hit) return hit;
    }
    return models[fallbackIdx % models.length];
  };

  const slotPrefs: Array<{ exact: string[]; kw: string[] }> = [
    { exact: ["composer-2.5", "composer-2"], kw: ["composer"] },
    {
      exact: ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-sonnet-4-5"],
      kw: ["sonnet", "haiku", "claude"],
    },
    {
      exact: ["gpt-5.4-mini", "gpt-5.5", "gpt-5.2", "gpt-5.6-sol"],
      kw: ["gpt"],
    },
    {
      exact: ["gemini-3.8-flash", "gemini-3.5-flash", "grok-4.7"],
      kw: ["gemini", "grok"],
    },
  ];

  return currentSlots.map((slot, idx) => {
    if (validIds.has(slot.modelId) || slot.logs.length > 0 || slot.codeReady) {
      return slot;
    }
    const pref = slotPrefs[idx % slotPrefs.length];
    const chosen = findBestMatch(pref.exact, pref.kw, idx);
    const shortTitle = chosen.displayName.split("(")[0].trim().slice(0, 16);
    return {
      ...slot,
      modelId: chosen.id,
      name: shortTitle || slot.name,
    };
  });
}

function calcAvgMs(arr: number[]): number | null {
  if (arr.length === 0) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

export const App: React.FC = () => {
  const [battleMode, setBattleMode] = useState<BattleMode>("turn_llm");
  const [authInfo, setAuthInfo] = useState<SDKAuthInfo>({
    authenticated: false,
    source: "none",
  });
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [slots, setSlots] = useState<TankSlotConfig[]>(INITIAL_SLOTS);
  const [selectedMapId, setSelectedMapId] = useState<string>(ARENA_MAPS[0].id);
  const [roundNumber, setRoundNumber] = useState<number>(1);
  const [matchId, setMatchId] = useState<string>(() => `match_${Date.now()}`);

  // 实时决策模式运行态
  const [autoTurnLoop, setAutoTurnLoop] = useState<boolean>(false);
  const [isWaitingLlm, setIsWaitingLlm] = useState<boolean>(false);
  const [isTurnActing, setIsTurnActing] = useState<boolean>(false);
  const [turnWaitSec, setTurnWaitSec] = useState<number>(0);

  // 策略代码模式运行态
  const [isGeneratingCode, setIsGeneratingCode] = useState<boolean>(false);
  const [isCodegenRunning, setIsCodegenRunning] = useState<boolean>(false);
  const [codegenSimSpeed, setCodegenSimSpeed] = useState<1 | 2 | 4>(1);

  // 录像回放系统状态
  const [recordings, setRecordings] = useState<MatchRecording[]>([]);
  const [activeReplayId, setActiveReplayId] = useState<string | null>(null);
  const [replayFrameIdx, setReplayFrameIdx] = useState<number>(0);
  const [replayPlaying, setReplayPlaying] = useState<boolean>(false);
  const [replaySpeed, setReplaySpeed] = useState<0.5 | 1 | 2 | 4>(1);

  const [soundOn, setSoundOn] = useState<boolean>(true);
  const [showAim, setShowAim] = useState<boolean>(true);

  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [inspectSlotId, setInspectSlotId] = useState<string | null>(null);
  const [victoryReport, setVictoryReport] = useState<BattleReport | null>(null);
  const [lastReport, setLastReport] = useState<BattleReport | null>(null);
  const [globalBannerErr, setGlobalBannerErr] = useState<string | null>(null);

  const [, setHudTick] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ArenaEngine>(
    new ArenaEngine(INITIAL_SLOTS, ARENA_MAPS[0].id, "turn_llm", 1),
  );
  const importReplayInputRef = useRef<HTMLInputElement | null>(null);

  const slotsRef = useRef<TankSlotConfig[]>(slots);
  slotsRef.current = slots;

  const autoTurnLoopRef = useRef<boolean>(autoTurnLoop);
  autoTurnLoopRef.current = autoTurnLoop;

  const matchIdRef = useRef<string>(matchId);
  matchIdRef.current = matchId;

  const authRef = useRef<SDKAuthInfo>(authInfo);
  authRef.current = authInfo;

  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const savedCurrentEngineRecRef = useRef<string | null>(null);

  const activeReplay =
    recordings.find((r) => r.id === activeReplayId) ?? null;

  const saveRecordingFromEngineIfNeeded = useCallback((): MatchRecording | null => {
    const engine = engineRef.current;
    if (engine.recordedFrames.length < 4) return null;
    if (savedCurrentEngineRecRef.current === `${matchIdRef.current}_${engine.tick}`) {
      return recordings[0] ?? null;
    }
    const rec = engine.exportMatchRecording();
    if (!rec) return null;
    savedCurrentEngineRecRef.current = `${matchIdRef.current}_${engine.tick}`;
    setRecordings((prev) => [rec, ...prev].slice(0, 12));
    return rec;
  }, [recordings]);

  const refreshModelsAndAuth = useCallback(async () => {
    try {
      const [authResp, modelsResp] = await Promise.all([
        fetch("/api/auth/status"),
        fetch("/api/models"),
      ]);
      const authData = (await authResp.json()) as SDKAuthInfo;
      const modelsData = (await modelsResp.json()) as {
        models: AvailableModel[];
        fromSdk: boolean;
      };
      setAuthInfo(authData);
      if (Array.isArray(modelsData.models) && modelsData.models.length > 0) {
        setModels(modelsData.models);
        if (modelsData.fromSdk) {
          setSlots((prev) =>
            pickDiverseModelsForDefaults(modelsData.models, prev),
          );
        }
      }
    } catch (err) {
      console.warn("Initial status fetch warning:", err);
    }
  }, []);

  useEffect(() => {
    void refreshModelsAndAuth();
  }, [refreshModelsAndAuth]);

  const resetArenaForMode = useCallback(
    (
      targetSlots: TankSlotConfig[],
      mapId: string,
      targetMode: BattleMode,
      nextRound: number,
      preserveCode = true,
    ) => {
      abortRef.current?.abort();
      inFlightRef.current = false;
      setAutoTurnLoop(false);
      setIsWaitingLlm(false);
      setIsTurnActing(false);
      setIsGeneratingCode(false);
      setIsCodegenRunning(false);
      setActiveReplayId(null);
      setReplayPlaying(false);
      setVictoryReport(null);
      setGlobalBannerErr(null);

      const newMatchId = `match_${Date.now()}`;
      setMatchId(newMatchId);
      savedCurrentEngineRecRef.current = null;

      const nextSlots: TankSlotConfig[] = targetSlots.map((s) => ({
        ...s,
        agentId: undefined,
        currentStatus:
          targetMode === "codegen" && preserveCode && s.codeReady
            ? "ready"
            : "idle",
        liveThinking: "",
        liveText: "",
        lastDecision: undefined,
        lastDurationMs: undefined,
        thinkDurationsMs: [],
        logs: [],
        errorMsg: undefined,
        ...(preserveCode
          ? {}
          : { code: "", codeReady: false, codeLines: 0, generation: 1 }),
      }));
      setSlots(nextSlots);

      engineRef.current.setupMatch(nextSlots, mapId, targetMode, nextRound);
      engineRef.current.showAimLines = showAim;
      setHudTick((t) => t + 1);

      void fetch("/api/match/reset", { method: "POST" }).catch(() => {});
    },
    [showAim],
  );

  const handleSwitchMode = (nextMode: BattleMode) => {
    if (nextMode === battleMode) return;
    if (engineRef.current.tick > 10) {
      saveRecordingFromEngineIfNeeded();
    }
    setBattleMode(nextMode);
    resetArenaForMode(slots, selectedMapId, nextMode, roundNumber, true);
  };

  /* ==================== 模式 A: 发起单轮实时大模型决策 ==================== */

  const executeSingleLlmTurn = useCallback(async () => {
    const engine = engineRef.current;
    if (engine.finished || inFlightRef.current) return;

    if (!authRef.current.authenticated) {
      setAutoTurnLoop(false);
      setAuthModalOpen(true);
      return;
    }

    inFlightRef.current = true;
    setGlobalBannerErr(null);
    setIsWaitingLlm(true);
    setTurnWaitSec(0);

    const currentSlots = slotsRef.current;
    const observations = engine.buildObservationsForNextTurn(currentSlots);
    if (observations.length === 0) {
      inFlightRef.current = false;
      setIsWaitingLlm(false);
      return;
    }

    engine.markWaitingForLlm(currentSlots);

    const aliveSet = new Set(observations.map((o) => o.slotId));
    setSlots((prev) =>
      prev.map((s) =>
        aliveSet.has(s.slotId)
          ? {
              ...s,
              currentStatus: "thinking",
              liveThinking: "",
              liveText: "",
              errorMsg: undefined,
            }
          : s,
      ),
    );

    const abortController = new AbortController();
    abortRef.current = abortController;
    const decisionsMap = new Map<string, TankTurnDecision>();
    let turnWallClockMs: number | undefined;
    let anyError: string | null = null;

    try {
      const resp = await fetch("/api/decide-turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matchId: matchIdRef.current,
          turn: engine.turn + 1,
          observations,
        }),
        signal: abortController.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`后端决策接口异常 (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const rawChunk of parts) {
          const lines = rawChunk
            .split("\n")
            .map((l) => l.trim())
            .filter((l) => l.startsWith("data:"));

          for (const line of lines) {
            const ev = JSON.parse(line.slice(5).trim()) as TurnDecisionSSEEvent;

            if (ev.type === "turn_all_completed") {
              turnWallClockMs = ev.turnWallClockMs;
              continue;
            }

            if (ev.type === "tank_decision_ready") {
              decisionsMap.set(ev.slotId, ev.decision);
              engine.updateSingleTankLlmStatus(
                ev.slotId,
                "ready",
                ev.decision,
                ev.durationMs,
                ev.totalTokens,
              );
            } else if (ev.type === "tank_decision_error") {
              anyError = ev.error;
              engine.updateSingleTankLlmStatus(ev.slotId, "error");
            }

            setSlots((prev) =>
              prev.map((s) => {
                if (s.slotId !== ev.slotId) return s;
                switch (ev.type) {
                  case "tank_thinking_start":
                    return {
                      ...s,
                      currentStatus: "thinking",
                      liveThinking: "",
                      liveText: "",
                      errorMsg: undefined,
                    };
                  case "tank_stage":
                    return {
                      ...s,
                      liveThinking: s.liveThinking || ev.stage,
                    };
                  case "tank_run_created":
                    return {
                      ...s,
                      agentId: ev.agentId,
                      liveThinking: `Run(${ev.runId.slice(0, 12)}) 推理中...\n`,
                    };
                  case "tank_thinking_delta":
                    return { ...s, liveThinking: s.liveThinking + ev.delta };
                  case "tank_text_delta":
                    return { ...s, liveText: s.liveText + ev.delta };
                  case "tank_decision_ready":
                    return {
                      ...s,
                      agentId: ev.agentId,
                      currentStatus: "ready",
                      lastDecision: ev.decision,
                      lastDurationMs: ev.durationMs,
                      thinkDurationsMs: [...s.thinkDurationsMs, ev.durationMs],
                      cumulativeTokens:
                        s.cumulativeTokens + (ev.totalTokens || 0),
                      logs: [
                        ...s.logs,
                        {
                          turn: ev.turn,
                          agentId: ev.agentId,
                          runId: ev.runId,
                          durationMs: ev.durationMs,
                          totalTokens: ev.totalTokens,
                          thinkingText: ev.thinkingText,
                          rawOutput: ev.rawOutput,
                          decision: ev.decision,
                        },
                      ],
                    };
                  case "tank_decision_error":
                    return {
                      ...s,
                      currentStatus: "error",
                      errorMsg: ev.error,
                    };
                }
              }),
            );
          }
        }
      }

      setIsWaitingLlm(false);
      inFlightRef.current = false;

      if (decisionsMap.size === 0) {
        setAutoTurnLoop(false);
        engine.phase = "idle";
        setGlobalBannerErr(
          anyError || "本回合没有模型返回有效决策，请检查 Cursor SDK 状态。",
        );
        return;
      }

      engine.commitTurnDecisionsAndStartActing(decisionsMap, turnWallClockMs);
      setIsTurnActing(true);
    } catch (err) {
      inFlightRef.current = false;
      setIsWaitingLlm(false);
      engine.phase = "idle";
      if ((err as Error).name !== "AbortError") {
        setAutoTurnLoop(false);
        setGlobalBannerErr(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
    }
  }, []);

  /* ==================== 模式 B: 调用 SDK 生成/进化策略代码 ==================== */

  const runCodegenWithSdk = async (
    targetSlotIds: string[],
    evolutionReport?: BattleReport,
  ) => {
    if (!authInfo.authenticated) {
      setAuthModalOpen(true);
      return;
    }

    setVictoryReport(null);
    setActiveReplayId(null);
    setIsCodegenRunning(false);
    setIsGeneratingCode(true);
    setGlobalBannerErr(null);

    abortRef.current?.abort();
    const abortController = new AbortController();
    abortRef.current = abortController;

    // 快速探测本地后端服务是否在线（防止隔夜休眠/后端未启动时界面傻等 TCP 超时）
    try {
      const pingCtrl = new AbortController();
      const pingTimer = setTimeout(() => pingCtrl.abort(), 3000);
      const pingResp = await fetch("/api/health", { signal: pingCtrl.signal });
      clearTimeout(pingTimer);
      if (!pingResp.ok) {
        throw new Error(`后端状态异常 (${pingResp.status})`);
      }
    } catch {
      setIsGeneratingCode(false);
      setGlobalBannerErr(
        "无法连接本地后端服务 (localhost:3001)！请确认开发服务 npm run dev 正在运行并刷新页面。",
      );
      return;
    }

    const targetSet = new Set(targetSlotIds);
    const reqSlots = slots
      .filter((s) => targetSet.has(s.slotId))
      .map((s) => ({
        slotId: s.slotId,
        name: s.name,
        modelId: s.modelId,
        strategyHint: s.strategyHint,
        generation: evolutionReport ? s.generation + 1 : 1,
        previousAgentId: evolutionReport ? s.codegenAgentId : undefined,
        previousCode: evolutionReport ? s.code : undefined,
      }));

    setSlots((prev) =>
      prev.map((s) =>
        targetSet.has(s.slotId)
          ? {
              ...s,
              currentStatus: "thinking",
              liveThinking: "",
              liveText: "",
              errorMsg: undefined,
            }
          : s,
      ),
    );

    const updatedMap = new Map<string, TankSlotConfig>(
      slots.map((s) => [s.slotId, { ...s }]),
    );

    try {
      const resp = await fetch("/api/generate-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slots: reqSlots, evolutionReport }),
        signal: abortController.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`代码生成接口异常 (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const rawChunk of parts) {
          const lines = rawChunk
            .split("\n")
            .map((l) => l.trim())
            .filter((l) => l.startsWith("data:"));

          for (const line of lines) {
            const ev = JSON.parse(line.slice(5).trim()) as CodegenSSEEvent;
            if (ev.type === "all_done") continue;

            setSlots((prev) =>
              prev.map((s) => {
                if (s.slotId !== ev.slotId) return s;
                let next: TankSlotConfig = s;
                switch (ev.type) {
                  case "slot_start":
                    next = {
                      ...s,
                      currentStatus: "thinking",
                      liveThinking: "",
                      liveText: "",
                      errorMsg: undefined,
                    };
                    break;
                  case "slot_stage":
                    next = {
                      ...s,
                      liveThinking:
                        s.liveText.length === 0 && s.liveThinking.length < 400
                          ? ev.stage
                          : s.liveThinking,
                    };
                    break;
                  case "slot_agent_created":
                    next = {
                      ...s,
                      codegenAgentId: ev.agentId,
                      liveThinking: `Run(${ev.runId.slice(0, 12)}) 编写算法中...\n`,
                    };
                    break;
                  case "slot_thinking":
                    next = { ...s, liveThinking: s.liveThinking + ev.delta };
                    break;
                  case "slot_text":
                    next = { ...s, liveText: s.liveText + ev.delta };
                    break;
                  case "slot_validating":
                    next = { ...s, currentStatus: "validating" };
                    break;
                  case "slot_retry":
                    next = {
                      ...s,
                      currentStatus: "retrying",
                      liveText: "",
                      errorMsg: `沙盒自检修复 #${ev.attempt}: ${ev.reason}`,
                    };
                    break;
                  case "slot_ready":
                    next = {
                      ...s,
                      currentStatus: "ready",
                      codegenAgentId: ev.agentId,
                      code: ev.code,
                      codeReady: true,
                      codeLines: ev.codeLines,
                      codegenDurationMs: ev.durationMs,
                      codegenThinking: ev.thinkingText,
                      generation: ev.generation,
                      cumulativeTokens:
                        s.cumulativeTokens + (ev.totalTokens || 0),
                      errorMsg: undefined,
                    };
                    break;
                  case "slot_error":
                    next = {
                      ...s,
                      currentStatus: "error",
                      errorMsg: ev.error,
                    };
                    break;
                }
                updatedMap.set(next.slotId, next);
                return next;
              }),
            );
          }
        }
      }

      const finalSlots = slotsRef.current.map(
        (s) => updatedMap.get(s.slotId) ?? s,
      );
      const nextRound = evolutionReport ? roundNumber + 1 : roundNumber;
      if (evolutionReport) setRoundNumber(nextRound);

      const readySlots = finalSlots.filter((s) => s.codeReady);
      savedCurrentEngineRecRef.current = null;
      engineRef.current.setupMatch(finalSlots, selectedMapId, "codegen", nextRound);
      engineRef.current.showAimLines = showAim;

      if (finalSlots.every((s) => s.codeReady)) {
        setIsCodegenRunning(true);
      } else if (readySlots.length > 0) {
        setGlobalBannerErr(
          `已有 ${readySlots.length}/${finalSlots.length} 辆坦克生成完毕，未就绪的槽位可点击「单独生成」重试或切换更快模型。`,
        );
      }
    } catch (err) {
      // 若用户手动点击停止生成，仍将已完成的坦克同步进竞技场
      const partialSlots = slotsRef.current.map(
        (s) => updatedMap.get(s.slotId) ?? s,
      );
      engineRef.current.setupMatch(partialSlots, selectedMapId, "codegen", roundNumber);
      engineRef.current.showAimLines = showAim;
      if ((err as Error).name !== "AbortError") {
        setGlobalBannerErr(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setIsGeneratingCode(false);
      abortRef.current = null;
    }
  };

  /* ==================== 主循环：双模式物理推演 + 录像播放器渲染 ==================== */

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let replayAccumulator = 0;
    const fixedDt = 1 / 60;
    let frameCounter = 0;

    const loop = (now: number) => {
      const delta = Math.min(0.08, (now - lastTime) / 1000);
      lastTime = now;

      // 1. 若当前处于「录像回放模式」
      if (activeReplay) {
        if (replayPlaying) {
          replayAccumulator += delta * replaySpeed;
          const frameInterval = 1 / activeReplay.fps;
          if (replayAccumulator >= frameInterval) {
            const steps = Math.floor(replayAccumulator / frameInterval);
            replayAccumulator -= steps * frameInterval;
            setReplayFrameIdx((prev) => {
              const next = prev + steps;
              if (next >= activeReplay.frames.length - 1) {
                setReplayPlaying(false);
                return activeReplay.frames.length - 1;
              }
              return next;
            });
          }
        }

        const safeIdx = Math.min(
          replayFrameIdx,
          activeReplay.frames.length - 1,
        );
        const replayFrame = activeReplay.frames[safeIdx];
        if (replayFrame && canvasRef.current) {
          const ctx = canvasRef.current.getContext("2d");
          if (ctx) {
            renderArena(ctx, replayFrame, {
              isReplay: true,
              showAimOverride: showAim,
            });
          }
        }
        rafId = requestAnimationFrame(loop);
        return;
      }

      // 2. 正常赛场渲染与物理推进
      const engine = engineRef.current;
      engine.showAimLines = showAim;

      if (battleMode === "turn_llm") {
        if (engine.phase === "waiting_llm") {
          engine.tickWaitingVisuals(delta);
          setTurnWaitSec((s) => s + delta);
        } else if (isTurnActing && engine.phase === "acting" && !engine.finished) {
          accumulator += delta;
          let maxSteps = 6;
          while (accumulator >= fixedDt && maxSteps > 0) {
            const st = engine.stepTurnActingFrame(fixedDt);
            accumulator -= fixedDt;
            maxSteps--;

            if (st === "match_finished") {
              setIsTurnActing(false);
              setAutoTurnLoop(false);
              saveRecordingFromEngineIfNeeded();
              if (engine.battleReport) {
                setLastReport(engine.battleReport);
                setVictoryReport(engine.battleReport);
              }
              break;
            } else if (st === "turn_done") {
              setIsTurnActing(false);
              accumulator = 0;
              if (autoTurnLoopRef.current && !engine.finished) {
                void executeSingleLlmTurn();
              }
              break;
            }
          }
        }
      } else {
        // 策略代码 60FPS 模式
        if (isCodegenRunning && !engine.finished) {
          accumulator += delta * codegenSimSpeed;
          let maxSteps = 8;
          while (accumulator >= fixedDt && maxSteps > 0) {
            const st = engine.stepCodegenFrame(fixedDt);
            accumulator -= fixedDt;
            maxSteps--;
            if (st === "match_finished") {
              setIsCodegenRunning(false);
              saveRecordingFromEngineIfNeeded();
              if (engine.battleReport) {
                setLastReport(engine.battleReport);
                setVictoryReport(engine.battleReport);
              }
              break;
            }
          }
        }
      }

      if (canvasRef.current) {
        const ctx = canvasRef.current.getContext("2d");
        if (ctx) renderArena(ctx, engine);
      }

      frameCounter++;
      if (frameCounter % 5 === 0) {
        setHudTick((t) => (t + 1) % 100000);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [
    activeReplay,
    replayPlaying,
    replaySpeed,
    replayFrameIdx,
    battleMode,
    isTurnActing,
    isCodegenRunning,
    codegenSimSpeed,
    showAim,
    executeSingleLlmTurn,
    saveRecordingFromEngineIfNeeded,
  ]);

  /* ==================== 交互事件处理 ==================== */

  const handleOpenReplayMode = () => {
    setVictoryReport(null);
    setAutoTurnLoop(false);
    setIsCodegenRunning(false);

    // 如果当前战局已经有录制帧，优先把当前战局存入录像库并立即播放！
    const latestFromEngine = saveRecordingFromEngineIfNeeded();
    const target = latestFromEngine ?? recordings[0];
    if (target) {
      setActiveReplayId(target.id);
      setReplayFrameIdx(0);
      setReplayPlaying(true);
    } else {
      // 尚无已打过的对局时触发本地录像导入选择框
      importReplayInputRef.current?.click();
    }
  };

  const handleToggleAutoTurnBattle = () => {
    if (autoTurnLoop || isWaitingLlm) {
      setAutoTurnLoop(false);
      abortRef.current?.abort();
      inFlightRef.current = false;
      setIsWaitingLlm(false);
      engineRef.current.phase = isTurnActing ? "acting" : "idle";
      return;
    }
    if (!authInfo.authenticated) {
      setAuthModalOpen(true);
      return;
    }
    setActiveReplayId(null);
    if (engineRef.current.finished) {
      resetArenaForMode(slots, selectedMapId, "turn_llm", roundNumber + 1, true);
      setRoundNumber((r) => r + 1);
    }
    setAutoTurnLoop(true);
    autoTurnLoopRef.current = true;
    if (!isTurnActing && !inFlightRef.current) {
      void executeSingleLlmTurn();
    }
  };

  const handleStepOneTurn = () => {
    if (isWaitingLlm || isTurnActing) return;
    setActiveReplayId(null);
    setAutoTurnLoop(false);
    autoTurnLoopRef.current = false;
    void executeSingleLlmTurn();
  };

  const handleStartOrPauseCodegenMatch = () => {
    setActiveReplayId(null);
    const anyMissing = slots.some((s) => !s.codeReady);
    if (anyMissing) {
      void runCodegenWithSdk(slots.filter((s) => !s.codeReady).map((s) => s.slotId));
      return;
    }
    if (engineRef.current.finished) {
      const nextR = roundNumber + 1;
      setRoundNumber(nextR);
      savedCurrentEngineRecRef.current = null;
      engineRef.current.setupMatch(slots, selectedMapId, "codegen", nextR);
      setIsCodegenRunning(true);
    } else {
      setIsCodegenRunning((v) => !v);
    }
  };

  const handleAddSlot = () => {
    if (slots.length >= 8 || isWaitingLlm || isTurnActing || isGeneratingCode) return;
    const idx = slots.length;
    const pickedModel = models[idx % Math.max(1, models.length)];
    const modelId = pickedModel?.id || "composer-2.5";
    const newSlot: TankSlotConfig = {
      slotId: `tank_${Date.now()}`,
      name: pickedModel
        ? pickedModel.displayName.split("(")[0].trim().slice(0, 16)
        : `Tank #${idx + 1}`,
      modelId,
      color: NEON_PALETTE[idx % NEON_PALETTE.length],
      strategyHint: "",
      currentStatus: "idle",
      liveThinking: "",
      liveText: "",
      thinkDurationsMs: [],
      cumulativeTokens: 0,
      logs: [],
      code: "",
      codeReady: false,
      codeLines: 0,
      generation: 1,
    };
    const updated = [...slots, newSlot];
    resetArenaForMode(updated, selectedMapId, battleMode, roundNumber, true);
  };

  const handleRemoveSlot = (slotId: string) => {
    if (slots.length <= 2 || isWaitingLlm || isTurnActing || isGeneratingCode) return;
    const updated = slots.filter((s) => s.slotId !== slotId);
    resetArenaForMode(updated, selectedMapId, battleMode, roundNumber, true);
  };

  const handleSlotChange = (
    slotId: string,
    patch: Partial<TankSlotConfig>,
  ) => {
    setSlots((prev) =>
      prev.map((s) => (s.slotId === slotId ? { ...s, ...patch } : s)),
    );
    const t = engineRef.current.tanks.find((tk) => tk.slotId === slotId);
    if (t) {
      if (patch.name !== undefined) t.name = patch.name;
      if (patch.modelId !== undefined) t.modelId = patch.modelId;
    }
  };

  const engine = engineRef.current;
  const inspectSlot = slots.find((s) => s.slotId === inspectSlotId) ?? null;

  // 计算实时决策模式下的全场平均每轮思考时间
  const allThinkDurations = slots.flatMap((s) => s.thinkDurationsMs);
  const overallModelAvgThinkMs = calcAvgMs(allThinkDurations);
  const avgWallTurnWaitMs = calcAvgMs(engine.turnWallClockDurationsMs);

  const displayFrame = activeReplay
    ? activeReplay.frames[Math.min(replayFrameIdx, activeReplay.frames.length - 1)]
    : engine;

  const aliveCount = displayFrame.tanks.filter((t) => t.alive).length;
  const isMatchBusy = isWaitingLlm || isTurnActing || isGeneratingCode || isCodegenRunning;

  return (
    <div className="arena-app">
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-icon">
            <Swords size={20} />
          </div>
          <div>
            <h1>AGENT TANK // 大模型坦克大战</h1>
            <span className="brand-sub">
              Powered by <code>@cursor/sdk</code> · 双模式竞技 & 全程录像回放
            </span>
          </div>
        </div>

        {/* 开局双模式切换开关 */}
        <div className="mode-switcher" title="切换对战驱动模式">
          <button
            className={`mode-seg-btn ${battleMode === "turn_llm" ? "active" : ""}`}
            onClick={() => handleSwitchMode("turn_llm")}
          >
            <BrainCircuit size={14} /> 实时决策模式
          </button>
          <button
            className={`mode-seg-btn ${battleMode === "codegen" ? "active" : ""}`}
            onClick={() => handleSwitchMode("codegen")}
          >
            <Code2 size={14} /> 策略代码模式
          </button>
        </div>

        {/* 模式专属主控按钮组 */}
        <div className="center-controls">
          {battleMode === "turn_llm" ? (
            <>
              <button
                className={`sdk-gen-btn ${autoTurnLoop || isWaitingLlm ? "stop-mode" : ""}`}
                onClick={handleToggleAutoTurnBattle}
              >
                {autoTurnLoop || isWaitingLlm ? (
                  <>
                    <Square size={14} /> 停止自动回合
                  </>
                ) : (
                  <>
                    <Play size={15} /> 自动回合对决
                  </>
                )}
              </button>

              <button
                className="ctrl-btn go"
                disabled={isWaitingLlm || isTurnActing || engine.finished}
                onClick={handleStepOneTurn}
                title="调用所有存活坦克大模型思考 1 轮，返回后推演 1 秒动作"
              >
                <StepForward size={15} /> 单步 1 回合
              </button>
            </>
          ) : (
            <>
              <button
                className={`sdk-gen-btn ${isGeneratingCode ? "stop-mode" : ""}`}
                onClick={() =>
                  isGeneratingCode
                    ? abortRef.current?.abort()
                    : void runCodegenWithSdk(slots.map((s) => s.slotId))
                }
              >
                <Zap size={15} />
                {isGeneratingCode ? "停止生成代码" : "召唤大模型编写 AI"}
              </button>

              {lastReport &&
                lastReport.mode === "codegen" &&
                !isGeneratingCode && (
                  <button
                    className="evolve-top-btn"
                    onClick={() =>
                      void runCodegenWithSdk(
                        slots.map((s) => s.slotId),
                        lastReport,
                      )
                    }
                  >
                    <Sparkles size={14} /> 战后进化 (Gen+1)
                  </button>
                )}

              <button
                className={`ctrl-btn ${isCodegenRunning ? "warn" : "go"}`}
                disabled={isGeneratingCode}
                onClick={handleStartOrPauseCodegenMatch}
              >
                {isCodegenRunning ? (
                  <>
                    <Pause size={14} /> 暂停
                  </>
                ) : (
                  <>
                    <Play size={14} /> {slots.every((s) => s.codeReady) ? "开战" : "生成并开战"}
                  </>
                )}
              </button>

              <button
                className="ctrl-btn speed-btn"
                onClick={() =>
                  setCodegenSimSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))
                }
              >
                <FastForward size={13} /> {codegenSimSpeed}x
              </button>
            </>
          )}

          <button
            className="ctrl-btn"
            onClick={() => {
              if (engine.tick > 10) saveRecordingFromEngineIfNeeded();
              resetArenaForMode(slots, selectedMapId, battleMode, roundNumber, true);
            }}
            title="重置当前赛场位置与状态"
          >
            <RotateCcw size={14} /> 重置
          </button>

          <div className="divider-v" />

          {/* 录像回放入口（两种模式通用） */}
          <button
            className={`ctrl-btn replay-top-btn ${activeReplay ? "active" : ""}`}
            onClick={() =>
              activeReplay ? setActiveReplayId(null) : handleOpenReplayMode()
            }
            title="播放对局录像或导入录像文件"
          >
            <Film size={15} />
            {activeReplay
              ? "退出回放"
              : `录像回放${recordings.length > 0 || engine.recordedFrames.length > 4 ? ` (${recordings.length || 1})` : ""}`}
          </button>
          <input
            ref={importReplayInputRef}
            type="file"
            accept=".json"
            style={{ display: "none" }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const parsed = JSON.parse(await f.text()) as MatchRecording;
                if (parsed?.frames?.length) {
                  setRecordings((prev) => [parsed, ...prev]);
                  setActiveReplayId(parsed.id);
                  setReplayFrameIdx(0);
                  setReplayPlaying(true);
                }
              } catch {
                alert("录像 JSON 解析失败");
              } finally {
                e.target.value = "";
              }
            }}
          />
        </div>

        <div className="right-tools">
          <select
            className="map-select"
            value={selectedMapId}
            disabled={isMatchBusy}
            onChange={(e) => {
              const nextMap = e.target.value;
              setSelectedMapId(nextMap);
              resetArenaForMode(slots, nextMap, battleMode, roundNumber, true);
            }}
          >
            {ARENA_MAPS.map((m) => (
              <option key={m.id} value={m.id}>
                🗺️ {m.name}
              </option>
            ))}
          </select>

          <button
            className={`icon-toggle ${showAim ? "on" : ""}`}
            onClick={() => setShowAim((v) => !v)}
            title="炮塔瞄准激光线开关"
          >
            <Crosshair size={16} />
          </button>

          <button
            className={`icon-toggle ${soundOn ? "on" : ""}`}
            onClick={() => {
              const next = !soundOn;
              soundFX.enabled = next;
              setSoundOn(next);
            }}
            title="合成战斗音效开关"
          >
            {soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>

          <button
            className={`auth-pill ${authInfo.authenticated ? "ok" : "unauth"}`}
            onClick={() => setAuthModalOpen(true)}
          >
            {authInfo.authenticated ? (
              <>
                <ShieldCheck size={15} />
                <span>SDK 已认证</span>
              </>
            ) : (
              <>
                <ShieldAlert size={15} />
                <span>认证 SDK</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main className="workspace-grid">
        {/* 左侧：参战大模型编队 */}
        <aside className="side-panel left-panel">
          <div className="panel-header">
            <h2>参战模型编队 ({slots.length}/8)</h2>
            <button
              className="mini-btn"
              onClick={handleAddSlot}
              disabled={slots.length >= 8 || isMatchBusy}
            >
              <Plus size={14} /> 添加坦克
            </button>
          </div>

          <div className="slot-list">
            {slots.map((slot) => {
              const tankRt = displayFrame.tanks.find(
                (t) => t.slotId === slot.slotId,
              );
              const isDead = tankRt ? !tankRt.alive : false;
              const slotAvgMs = calcAvgMs(slot.thinkDurationsMs);

              return (
                <div
                  key={slot.slotId}
                  className={`slot-card ${slot.currentStatus === "thinking" ? "generating" : ""} ${isDead ? "eliminated" : ""}`}
                  style={{ borderLeftColor: slot.color }}
                >
                  <div className="slot-row-top">
                    <input
                      className="tank-name-input"
                      value={slot.name}
                      onChange={(e) =>
                        handleSlotChange(slot.slotId, { name: e.target.value })
                      }
                      placeholder="坦克代号"
                    />
                    {battleMode === "turn_llm" ? (
                      <span className="source-tag llm">
                        {tankRt ? `HP ${Math.ceil(tankRt.hp)}` : "100 HP"}
                      </span>
                    ) : (
                      <span
                        className={`source-tag ${slot.codeReady ? "llm" : "preset"}`}
                      >
                        {slot.codeReady ? `Gen v${slot.generation}` : "待生成代码"}
                      </span>
                    )}
                    {slots.length > 2 && (
                      <button
                        className="icon-btn-sm"
                        onClick={() => handleRemoveSlot(slot.slotId)}
                        disabled={isMatchBusy}
                        title="移除此坦克"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <div className="slot-model-row">
                    <select
                      className="model-select"
                      disabled={isMatchBusy}
                      value={
                        models.some((m) => m.id === slot.modelId)
                          ? slot.modelId
                          : "__custom__"
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "__custom__") return;
                        const matched = models.find((m) => m.id === val);
                        handleSlotChange(slot.slotId, {
                          modelId: val,
                          codeReady: false,
                          name: matched
                            ? matched.displayName.split("(")[0].trim().slice(0, 16)
                            : slot.name,
                        });
                      }}
                    >
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName} ({m.id})
                        </option>
                      ))}
                      {!models.some((m) => m.id === slot.modelId) && (
                        <option value="__custom__">自定义: {slot.modelId}</option>
                      )}
                    </select>
                  </div>

                  <input
                    className="hint-input"
                    value={slot.strategyHint}
                    onChange={(e) =>
                      handleSlotChange(slot.slotId, {
                        strategyHint: e.target.value,
                      })
                    }
                    placeholder="可选战术倾向 (如: 激进贴脸 / 猥琐劝架)..."
                  />

                  <div className="slot-card-footer">
                    <button
                      className="text-link-btn accent"
                      onClick={() => setInspectSlotId(slot.slotId)}
                    >
                      {battleMode === "turn_llm" ? (
                        <>
                          <BrainCircuit size={13} /> 日志 ({slot.logs.length}轮)
                        </>
                      ) : (
                        <>
                          <Code2 size={13} /> 源码 ({slot.codeLines || 0}行)
                        </>
                      )}
                    </button>

                    {battleMode === "turn_llm" ? (
                      <span className="token-mini" title="该模型平均每轮思考耗时">
                        {slotAvgMs !== null
                          ? `⏱ 均 ${(slotAvgMs / 1000).toFixed(2)}s/轮`
                          : "尚无轮次耗时"}
                      </span>
                    ) : (
                      <button
                        className="text-link-btn"
                        disabled={isGeneratingCode}
                        onClick={() => void runCodegenWithSdk([slot.slotId])}
                      >
                        <RefreshCw size={12} /> 单独生成
                      </button>
                    )}
                  </div>

                  {slot.errorMsg && (
                    <div className="slot-error-line">{slot.errorMsg}</div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* 中央：高清 1200x800 竞技场与回放控制台 */}
        <section className="arena-stage">
          <div className="stage-hud-top">
            <div className="hud-chip">
              <span className="hud-label">MODE</span>
              <strong style={{ color: "#38bdf8" }}>
                {activeReplay
                  ? `🎬 录像 (${activeReplay.mode === "turn_llm" ? "实时决策" : "策略代码"})`
                  : battleMode === "turn_llm"
                    ? "🧠 实时决策"
                    : "💻 策略代码"}
              </strong>
            </div>

            {battleMode === "turn_llm" && !activeReplay ? (
              <>
                <div className="hud-chip">
                  <span className="hud-label">TURN</span>
                  <strong>#{engine.turn}</strong>
                </div>
                <div className="hud-chip">
                  <span className="hud-label">AVG THINK</span>
                  <strong style={{ color: "#fde047" }}>
                    {overallModelAvgThinkMs !== null
                      ? `${(overallModelAvgThinkMs / 1000).toFixed(2)}s/轮`
                      : "--"}
                  </strong>
                </div>
                <div className="hud-chip">
                  <span className="hud-label">PHASE</span>
                  <strong
                    style={{
                      color: isWaitingLlm
                        ? "#d8b4fe"
                        : isTurnActing
                          ? "#4ade80"
                          : "#94a3b8",
                    }}
                  >
                    {isWaitingLlm
                      ? `⏳ 等待返回 (${turnWaitSec.toFixed(1)}s)`
                      : isTurnActing
                        ? `🎬 推演动作 (${engine.turnStepRemainingSec.toFixed(1)}s)`
                        : "⏸ 待命"}
                  </strong>
                </div>
              </>
            ) : (
              <div className="hud-chip">
                <span className="hud-label">TIME</span>
                <strong>{displayFrame.timeElapsed.toFixed(1)}s</strong>
              </div>
            )}

            <div className="hud-chip">
              <span className="hud-label">ALIVE</span>
              <strong>
                {aliveCount} / {displayFrame.tanks.length}
              </strong>
            </div>

            <div className="hud-chip storm-chip">
              <span className="hud-label">STORM</span>
              <strong>{Math.round(displayFrame.storm.radius)}px</strong>
            </div>
          </div>

          {globalBannerErr && (
            <div className="top-error-strip">{globalBannerErr}</div>
          )}

          <div className="canvas-wrapper">
            <canvas
              ref={canvasRef}
              width={ARENA_WIDTH}
              height={ARENA_HEIGHT}
              className="battle-canvas"
            />

            {isWaitingLlm && !activeReplay && (
              <div className="waiting-llm-floating-pill">
                <Loader2 size={15} className="spin-icon" />
                <span>
                  画面已定格：正在等待第 #{engine.turn + 1} 回合各坦克大模型通过{" "}
                  <code>@cursor/sdk</code> 返回决策 ({turnWaitSec.toFixed(1)}s)...
                </span>
              </div>
            )}

            {displayFrame.killFeed.length > 0 && (
              <div className="kill-feed-overlay">
                {displayFrame.killFeed.slice(0, 4).map((kf: ReplayKillFeedSnap) => (
                  <div key={kf.id} className="kill-feed-item">
                    <span style={{ color: kf.killerColor }}>{kf.killerName}</span>
                    <span className="kf-verb">💥 击毁了</span>
                    <span style={{ color: kf.victimColor }}>{kf.victimName}</span>
                  </div>
                ))}
              </div>
            )}

            {/* 策略代码生成期并发流式写代码监控层 */}
            {isGeneratingCode && !activeReplay && (
              <div className="sdk-stream-overlay">
                <div className="stream-overlay-header">
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Zap size={18} className="pulse-icon" />
                    <span>
                      正在通过 <code>@cursor/sdk</code> 并发驱动各大模型编写 60FPS 坦克控制算法...
                    </span>
                  </div>
                  <button
                    className="ctrl-btn warn"
                    style={{ marginLeft: "auto", padding: "4px 12px", fontSize: 12 }}
                    onClick={() => abortRef.current?.abort()}
                  >
                    <Square size={12} /> 停止等待
                  </button>
                </div>
                <div className="stream-terminals-grid">
                  {slots.map((s) => {
                    const preview =
                      [s.liveThinking, s.liveText].filter(Boolean).join("\n") ||
                      "等待 Cursor SDK 响应...";
                    const statChars =
                      s.liveThinking.length > 0 || s.liveText.length > 0
                        ? ` (${s.liveThinking.length}思 / ${s.liveText.length}码)`
                        : "";
                    return (
                      <div
                        key={s.slotId}
                        className="stream-terminal-card"
                        style={{ borderColor: s.color }}
                      >
                        <div className="term-head">
                          <span style={{ color: s.color }} className="fw-600">
                            ● {s.name} ({s.modelId})
                          </span>
                          <span className="term-badge">
                            {s.currentStatus === "thinking" &&
                              `⚡ 流式编码中${statChars}`}
                            {s.currentStatus === "validating" && "🧪 VM 沙盒校验"}
                            {s.currentStatus === "retrying" && "🔧 自动修复重试"}
                            {s.currentStatus === "ready" &&
                              `✅ 就绪 · ${s.codeLines}行 (${((s.codegenDurationMs || 0) / 1000).toFixed(1)}s)`}
                            {s.currentStatus === "error" && "❌ 失败"}
                          </span>
                        </div>
                        <pre className="term-code-preview">{preview.slice(-500)}</pre>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 录像回放专用底部控制栏 */}
          {activeReplay && (
            <ReplayBar
              recordings={recordings}
              activeRecording={activeReplay}
              frameIndex={replayFrameIdx}
              isPlaying={replayPlaying}
              speed={replaySpeed}
              onTogglePlay={() => {
                if (
                  !replayPlaying &&
                  replayFrameIdx >= activeReplay.frames.length - 1
                ) {
                  setReplayFrameIdx(0);
                }
                setReplayPlaying((p) => !p);
              }}
              onSeek={(idx) => {
                setReplayPlaying(false);
                setReplayFrameIdx(idx);
              }}
              onChangeSpeed={() =>
                setReplaySpeed((s) =>
                  s === 0.5 ? 1 : s === 1 ? 2 : s === 2 ? 4 : 0.5,
                )
              }
              onSelectRecording={(recId) => {
                setActiveReplayId(recId);
                setReplayFrameIdx(0);
                setReplayPlaying(true);
              }}
              onImportRecording={(rec) => {
                setRecordings((prev) => [rec, ...prev]);
                setActiveReplayId(rec.id);
                setReplayFrameIdx(0);
                setReplayPlaying(true);
              }}
              onCloseReplay={() => {
                setActiveReplayId(null);
                setReplayPlaying(false);
              }}
            />
          )}
        </section>

        {/* 右侧：实时思考耗时统计 & 遥测终端 */}
        <aside className="side-panel right-panel">
          <div className="panel-header">
            <h2>
              {activeReplay
                ? "录像回放同步遥测"
                : battleMode === "turn_llm"
                  ? "实时推理 & 思考均时监控"
                  : "60FPS 战况遥测排行榜"}
            </h2>
            {lastReport && !victoryReport && (
              <button
                className="mini-btn"
                onClick={() => setVictoryReport(lastReport)}
              >
                战报
              </button>
            )}
          </div>

          {/* 实时决策模式下专门展示全局平均每轮思考时间汇总面板 */}
          {battleMode === "turn_llm" && !activeReplay && (
            <div className="avg-think-summary-box">
              <div className="avg-row">
                <span>
                  <Clock size={12} /> 模型单次平均思考时间:
                </span>
                <strong className="avg-val">
                  {overallModelAvgThinkMs !== null
                    ? `${(overallModelAvgThinkMs / 1000).toFixed(2)}s / 轮`
                    : "等待首轮完成"}
                </strong>
              </div>
              <div className="avg-row sub">
                <span>每轮全员并发等待均时:</span>
                <b>
                  {avgWallTurnWaitMs !== null
                    ? `${(avgWallTurnWaitMs / 1000).toFixed(2)}s / 轮 (${engine.turnWallClockDurationsMs.length}轮)`
                    : "--"}
                </b>
              </div>
            </div>
          )}

          <div className="telemetry-list">
            {slots.map((s) => {
              const tankSnap = displayFrame.tanks.find(
                (t) => t.slotId === s.slotId,
              );
              const alive = tankSnap ? tankSnap.alive : true;
              const indivAvgMs = calcAvgMs(s.thinkDurationsMs);

              if (activeReplay) {
                return (
                  <div
                    key={s.slotId}
                    className={`llm-live-card ${!alive ? "eliminated" : ""}`}
                    style={{ borderTopColor: s.color }}
                  >
                    <div className="tele-top">
                      <span
                        className="color-dot"
                        style={{ backgroundColor: s.color }}
                      />
                      <div className="tele-title">
                        <div className="tele-name">
                          {tankSnap?.name || s.name}
                        </div>
                        <div className="tele-model">
                          {tankSnap?.modelId || s.modelId}
                        </div>
                      </div>
                      <span className="llm-state-tag ready">
                        {alive ? `${Math.ceil(tankSnap?.hp ?? 0)} HP` : "💀 阵亡"}
                      </span>
                    </div>
                    {tankSnap?.thoughtSummary && (
                      <pre className="llm-thought-box">
                        {tankSnap.thoughtSummary}
                      </pre>
                    )}
                    <div className="tele-metrics">
                      <span>击杀: <b>{tankSnap?.kills ?? 0}</b></span>
                      <span>伤害: <b>{Math.round(tankSnap?.damageDealt ?? 0)}</b></span>
                    </div>
                  </div>
                );
              }

              if (battleMode === "turn_llm") {
                const streamingPreview =
                  s.currentStatus === "thinking"
                    ? [s.liveThinking, s.liveText].filter(Boolean).join("\n") ||
                      "等待 Cursor SDK 响应..."
                    : s.lastDecision
                      ? `💭 ${s.lastDecision.thought}\n🎯 移动:${s.lastDecision.moveAngleDeg}°(油门${s.lastDecision.moveThrottle}) | 瞄准:${s.lastDecision.aimAngleDeg}° | ${s.lastDecision.fire ? "🔥开火" : "停火"}`
                      : "待发起回合请求";

                return (
                  <div
                    key={s.slotId}
                    className={`llm-live-card ${!alive ? "eliminated" : ""}`}
                    style={{ borderTopColor: s.color }}
                  >
                    <div className="tele-top">
                      <span
                        className="color-dot"
                        style={{ backgroundColor: s.color }}
                      />
                      <div className="tele-title">
                        <div className="tele-name">{s.name}</div>
                        <div className="tele-model">{s.modelId}</div>
                      </div>
                      <span className={`llm-state-tag ${s.currentStatus}`}>
                        {!alive
                          ? "💀 已阵亡"
                          : s.currentStatus === "thinking"
                            ? "⏳ 思考中..."
                            : s.currentStatus === "ready"
                              ? `本轮 ${((s.lastDurationMs || 0) / 1000).toFixed(1)}s`
                              : s.currentStatus === "error"
                                ? "❌ 异常"
                                : "待命"}
                      </span>
                    </div>

                    <pre className="llm-thought-box">
                      {streamingPreview.slice(-240)}
                    </pre>

                    <div className="tele-metrics">
                      <span className="avg-pill">
                        平均思考:{" "}
                        <b>
                          {indivAvgMs !== null
                            ? `${(indivAvgMs / 1000).toFixed(2)}s`
                            : "--"}
                        </b>
                      </span>
                      <span>伤害: <b>{Math.round(tankSnap?.damageDealt ?? 0)}</b></span>
                      <button
                        className="tiny-code-btn"
                        onClick={() => setInspectSlotId(s.slotId)}
                      >
                        详情
                      </button>
                    </div>
                  </div>
                );
              }

              // 策略代码模式右侧遥测卡片
              return (
                <div
                  key={s.slotId}
                  className={`telemetry-card ${!alive ? "eliminated" : ""}`}
                >
                  <div className="tele-top">
                    <span
                      className="color-dot"
                      style={{ backgroundColor: s.color }}
                    />
                    <div className="tele-title">
                      <div className="tele-name">{s.name}</div>
                      <div className="tele-model">{s.modelId}</div>
                    </div>
                    <div className="tele-kills">
                      {(tankSnap?.kills ?? 0) > 0 ? `💀 ${tankSnap?.kills}` : ""}
                    </div>
                  </div>

                  <div className="bars-stack">
                    <div className="bar-track">
                      <div
                        className="bar-fill hp"
                        style={{ width: `${Math.max(0, tankSnap?.hp ?? 100)}%` }}
                      />
                      <span className="bar-text">
                        {alive ? `${Math.ceil(tankSnap?.hp ?? 100)} HP` : "已阵亡"}
                      </span>
                    </div>
                    <div className="bar-track thin">
                      <div
                        className="bar-fill energy"
                        style={{ width: `${Math.min(100, tankSnap?.energy ?? 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="tele-metrics">
                    <span>伤害: <b>{Math.round(tankSnap?.damageDealt ?? 0)}</b></span>
                    <span>
                      代码:{" "}
                      <b>{s.codeReady ? `${s.codeLines}行` : "未生成"}</b>
                    </span>
                    <button
                      className="tiny-code-btn"
                      onClick={() => setInspectSlotId(s.slotId)}
                    >
                      源码
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      </main>

      <AuthModal
        open={authModalOpen}
        authInfo={authInfo}
        onClose={() => setAuthModalOpen(false)}
        onAuthUpdated={(info) => {
          setAuthInfo(info);
          void refreshModelsAndAuth();
        }}
      />

      <InspectorModal
        slot={inspectSlot}
        mode={battleMode}
        onClose={() => setInspectSlotId(null)}
        onUpdateCode={(slotId, newCode) => {
          const updated = slots.map((s) =>
            s.slotId === slotId
              ? {
                  ...s,
                  code: newCode,
                  codeReady: true,
                  codeLines: newCode.split("\n").length,
                  currentStatus: "ready" as const,
                }
              : s,
          );
          setSlots(updated);
          if (battleMode === "codegen") {
            savedCurrentEngineRecRef.current = null;
            engineRef.current.setupMatch(
              updated,
              selectedMapId,
              "codegen",
              roundNumber,
            );
          }
        }}
      />

      <VictoryModal
        report={victoryReport}
        hasReplay={recordings.length > 0 || engine.recordedFrames.length > 3}
        isBusy={isMatchBusy}
        onClose={() => setVictoryReport(null)}
        onWatchReplay={handleOpenReplayMode}
        onRematch={() => {
          const nextR = roundNumber + 1;
          setRoundNumber(nextR);
          resetArenaForMode(slots, selectedMapId, battleMode, nextR, true);
        }}
        onEvolveCodegen={
          battleMode === "codegen"
            ? (rep) => void runCodegenWithSdk(slots.map((s) => s.slotId), rep)
            : undefined
        }
      />
    </div>
  );
};
