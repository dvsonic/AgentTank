import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Agent,
  Cursor,
  CursorAgentError,
  emptyFs,
  type SDKAgent,
} from "@cursor/sdk";
import type {
  AvailableModel,
  BattleReport,
  CodegenSSEEvent,
  SDKAuthInfo,
  TankTurnObservation,
  TurnDecisionSSEEvent,
} from "../shared/types.ts";
import { validateTankCode } from "./codeValidator.ts";
import {
  buildCodeEvolutionPrompt,
  buildCodegenPrompt,
  buildCodeRepairPrompt,
  buildTurnDecisionPrompt,
  parseTankTurnDecision,
} from "./promptBuilder.ts";

const SANDBOX_CWD = path.join(os.tmpdir(), "agent-tank-cursor-sdk-workspace");
fs.mkdirSync(SANDBOX_CWD, { recursive: true });

function getSlotSandboxCwd(slotKey: string): string {
  const safe = slotKey.replace(/[^a-zA-Z0-9_-]/g, "_");
  const dir = path.join(SANDBOX_CWD, safe);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function raceWithTimeoutAndSignal<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("请求已取消"));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    const onAbort = () => {
      cleanup();
      reject(new Error("请求已取消"));
    };

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    promise.then(
      (val) => {
        cleanup();
        resolve(val);
      },
      (err) => {
        cleanup();
        reject(err);
      },
    );
  });
}

function disposeAgentSafely(agent: SDKAgent | null): void {
  if (!agent) return;
  const disposePromise = Promise.resolve()
    .then(() => agent[Symbol.asyncDispose]())
    .catch(() => {
      try {
        agent.close();
      } catch {
        // ignore
      }
    });
  void Promise.race([
    disposePromise,
    new Promise((r) => setTimeout(r, 2000)),
  ]).then(() => {
    try {
      agent.close();
    } catch {
      // ignore
    }
  });
}

let runtimeApiKey: string | undefined =
  process.env.CURSOR_API_KEY?.trim() || undefined;
let activeLoginAbort: AbortController | null = null;

interface TankAgentSession {
  matchId: string;
  slotId: string;
  modelId: string;
  agent: SDKAgent;
  turnsExecuted: number;
}

const tankSessions = new Map<string, TankAgentSession>();

export const FALLBACK_MODELS: AvailableModel[] = [
  { id: "composer-2.5", displayName: "Composer 2.5" },
  { id: "claude-sonnet-5-5", displayName: "Claude Sonnet 5.5" },
  { id: "gpt-5.4-mini", displayName: "GPT-5.4 Mini" },
  { id: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" },
  { id: "grok-4.7", displayName: "Grok 4.7" },
];

export function setRuntimeApiKey(key: string | undefined): void {
  const cleaned = key?.trim();
  runtimeApiKey = cleaned ? cleaned : undefined;
}

function getEffectiveApiKey(): string | undefined {
  if (runtimeApiKey) return runtimeApiKey;
  const envKey = process.env.CURSOR_API_KEY?.trim();
  return envKey || undefined;
}

export async function getSdkAuthInfo(): Promise<SDKAuthInfo> {
  const explicitKey = getEffectiveApiKey();
  if (explicitKey) {
    const source =
      runtimeApiKey !== process.env.CURSOR_API_KEY?.trim()
        ? "runtime_key"
        : "env_key";
    try {
      const me = await Cursor.me({ apiKey: explicitKey });
      return {
        authenticated: true,
        source,
        email: me.userEmail,
        apiKeyName: me.apiKeyName,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        authenticated: false,
        source,
        error: `API Key 验证未通过: ${msg}`,
      };
    }
  }

  try {
    const stored = await Cursor.auth.status();
    if (stored.status === "logged-in") {
      return {
        authenticated: true,
        source: "stored_login",
        email: stored.email,
        expiresAtMs: stored.apiKeyExpiresAtMs,
      };
    }
  } catch {
    // ignore status check error
  }

  return {
    authenticated: false,
    source: "none",
  };
}

export async function triggerInteractiveLogin(
  onUrl?: (url: string) => void,
): Promise<SDKAuthInfo> {
  if (activeLoginAbort) {
    activeLoginAbort.abort();
  }
  const abortController = new AbortController();
  activeLoginAbort = abortController;

  try {
    const res = await Cursor.auth.login({
      apiKeyName: "AgentTank-Arena",
      openBrowser: true,
      signal: abortController.signal,
      onLoginUrl: (url) => {
        console.log(`[Cursor SDK] OAuth Login URL: ${url}`);
        onUrl?.(url);
      },
    });
    return {
      authenticated: true,
      source: "stored_login",
      email: res.email,
      expiresAtMs: res.apiKeyExpiresAtMs,
    };
  } finally {
    if (activeLoginAbort === abortController) {
      activeLoginAbort = null;
    }
  }
}

export async function logoutSdk(): Promise<void> {
  runtimeApiKey = undefined;
  await resetAllTankSessions();
  await Cursor.auth.logout();
}

export async function fetchAvailableModels(): Promise<{
  models: AvailableModel[];
  fromSdk: boolean;
}> {
  try {
    const apiKey = getEffectiveApiKey();
    const list = await Cursor.models.list(apiKey ? { apiKey } : undefined);
    if (Array.isArray(list) && list.length > 0) {
      const mapped: AvailableModel[] = list.map((m) => ({
        id: m.id,
        displayName: m.displayName || m.id,
        description: m.description,
      }));
      return { models: mapped, fromSdk: true };
    }
  } catch (err) {
    console.warn(
      "[Cursor SDK] Models list fallback:",
      err instanceof Error ? err.message : err,
    );
  }
  return { models: FALLBACK_MODELS, fromSdk: false };
}

async function disposeSession(session: TankAgentSession): Promise<void> {
  try {
    await session.agent[Symbol.asyncDispose]();
  } catch {
    session.agent.close();
  }
}

export async function resetAllTankSessions(): Promise<void> {
  const entries = Array.from(tankSessions.values());
  tankSessions.clear();
  await Promise.all(entries.map((s) => disposeSession(s)));
}

/* ==================== 模式 A: 实时逐回合决策 ==================== */

async function getOrCreateTankSession(
  matchId: string,
  obs: TankTurnObservation,
): Promise<{ session: TankAgentSession; isNew: boolean }> {
  const key = `${matchId}::${obs.slotId}`;
  const existing = tankSessions.get(key);
  if (existing && existing.modelId === obs.modelId) {
    return { session: existing, isNew: false };
  }

  if (existing) {
    tankSessions.delete(key);
    await disposeSession(existing);
  }

  const apiKey = getEffectiveApiKey();
  const agent = await raceWithTimeoutAndSignal(
    Agent.create({
      ...(apiKey ? { apiKey } : {}),
      name: `Tank-${obs.name}-TurnAgent`,
      model: { id: obs.modelId || "composer-2.5" },
      tools: [],
      local: {
        cwd: getSlotSandboxCwd(`turn_${obs.slotId}`),
        settingSources: [],
        fs: emptyFs(),
      },
    }),
    25_000,
    `创建模型 [${obs.modelId}] 会话超时 (25s)`,
  );

  const created: TankAgentSession = {
    matchId,
    slotId: obs.slotId,
    modelId: obs.modelId,
    agent,
    turnsExecuted: 0,
  };
  tankSessions.set(key, created);
  return { session: created, isNew: true };
}

export async function decideTankTurnWithSdk(params: {
  matchId: string;
  obs: TankTurnObservation;
  emit: (ev: TurnDecisionSSEEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { matchId, obs, emit, signal } = params;
  const startedAt = Date.now();

  emit({
    type: "tank_thinking_start",
    slotId: obs.slotId,
    turn: obs.turn,
    modelId: obs.modelId,
  });

  try {
    emit({
      type: "tank_stage",
      slotId: obs.slotId,
      stage: `正在连接 @cursor/sdk 准备 [${obs.modelId}] 会话...`,
    });

    const { session, isNew } = await getOrCreateTankSession(matchId, obs);
    const { agent } = session;

    if (!isNew && session.turnsExecuted > 0 && session.turnsExecuted % 10 === 0) {
      try {
        const sumRun = await agent.summarize();
        await sumRun.wait();
      } catch {
        // ignore summarize error
      }
    }

    emit({
      type: "tank_stage",
      slotId: obs.slotId,
      stage: `Agent(${agent.agentId.slice(0, 8)}) 已就绪，正在发送战场态势等待推理...`,
    });

    // 关键：以模型实际接收态势开始思考的时刻（或包含创建开销）统计，这里从本轮请求进入开始精确计时
    const thinkStartAt = Date.now();
    const prompt = buildTurnDecisionPrompt(
      obs,
      isNew || session.turnsExecuted === 0,
    );
    const run = await agent.send(prompt);

    console.log(
      `[Cursor SDK Turn#${obs.turn}] Tank=${obs.name} (${obs.modelId}) Agent=${agent.agentId} Run=${run.id}`,
    );

    emit({
      type: "tank_run_created",
      slotId: obs.slotId,
      agentId: agent.agentId,
      runId: run.id,
    });

    const onAbort = () => {
      if (run.supports("cancel")) {
        void run.cancel().catch(() => {});
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    let thinkingText = "";
    let streamedText = "";
    let reportedTokens: number | undefined;

    try {
      for await (const event of run.stream()) {
        if (signal?.aborted) break;

        if (event.type === "thinking" && event.text) {
          thinkingText += event.text;
          emit({
            type: "tank_thinking_delta",
            slotId: obs.slotId,
            delta: event.text,
          });
        } else if (event.type === "assistant") {
          for (const block of event.message.content) {
            if (block.type === "text" && block.text) {
              streamedText += block.text;
              emit({
                type: "tank_text_delta",
                slotId: obs.slotId,
                delta: block.text,
              });
            }
          }
        } else if (event.type === "usage") {
          reportedTokens =
            event.usage.totalTokens + (event.usage.reasoningTokens || 0);
        }
      }

      const result = await run.wait();
      if (result.status === "error") {
        throw new Error(
          `Agent 运行失败 (${result.id}): ${result.error?.message || "未知错误"}`,
        );
      }
      if (result.status === "cancelled") {
        throw new Error("本回合请求已取消");
      }

      if (result.usage) {
        reportedTokens =
          result.usage.totalTokens + (result.usage.reasoningTokens || 0);
      }

      const finalRaw =
        result.result &&
        result.result.trim().length >= streamedText.trim().length
          ? result.result
          : streamedText;

      let decision;
      try {
        decision = parseTankTurnDecision(finalRaw);
      } catch {
        const retryRun = await agent.send(
          `请仅输出合法的 JSON 对象: {"thought":"...","taunt":"...","moveAngleDeg":0,"moveThrottle":1,"dash":false,"aimAngleDeg":0,"fire":true,"fireBurst":2}`,
        );
        const retryRes = await retryRun.wait();
        decision = parseTankTurnDecision(retryRes.result || "{}");
      }

      session.turnsExecuted++;
      const totalDurationMs = result.durationMs ?? Date.now() - thinkStartAt;
      void startedAt;

      emit({
        type: "tank_decision_ready",
        slotId: obs.slotId,
        turn: obs.turn,
        agentId: agent.agentId,
        runId: run.id,
        durationMs: totalDurationMs,
        totalTokens: reportedTokens,
        decision,
        thinkingText,
        rawOutput: finalRaw,
      });
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  } catch (err) {
    if (err instanceof CursorAgentError) {
      emit({
        type: "tank_decision_error",
        slotId: obs.slotId,
        turn: obs.turn,
        error: `Cursor SDK 错误: ${err.message}`,
        isRetryable: err.isRetryable,
      });
      return;
    }
    emit({
      type: "tank_decision_error",
      slotId: obs.slotId,
      turn: obs.turn,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/* ==================== 模式 B: 策略代码生成与进化 ==================== */

async function sendCodegenRun(
  agent: SDKAgent,
  slotId: string,
  modelId: string,
  prompt: string,
  emit: (ev: CodegenSSEEvent) => void,
  signal?: AbortSignal,
): Promise<{ text: string; thinking: string; tokens?: number }> {
  const runStartedAt = Date.now();
  const SINGLE_RUN_TIMEOUT_MS = 100_000;

  const run = await raceWithTimeoutAndSignal(
    agent.send(prompt),
    25_000,
    `向模型 [${modelId}] 发送请求超时 (25s)`,
    signal,
  );

  console.log(
    `[Cursor SDK Codegen] START Slot=${slotId} Model=${modelId} Agent=${agent.agentId} Run=${run.id}`,
  );
  emit({
    type: "slot_agent_created",
    slotId,
    agentId: agent.agentId,
    runId: run.id,
  });

  let finishedOrAborted = false;
  const cancelRunQuietly = () => {
    finishedOrAborted = true;
    if (run.supports("cancel")) {
      void run.cancel().catch(() => {});
    }
  };
  signal?.addEventListener("abort", cancelRunQuietly, { once: true });

  let streamedText = "";
  let thinkingText = "";
  let pendingThinkingDelta = "";
  let pendingTextDelta = "";
  let lastChunkAt = Date.now();
  let lastLogAt = Date.now();
  let tokens: number | undefined;

  const flushPendingDeltas = () => {
    if (pendingThinkingDelta) {
      emit({ type: "slot_thinking", slotId, delta: pendingThinkingDelta });
      pendingThinkingDelta = "";
    }
    if (pendingTextDelta) {
      emit({ type: "slot_text", slotId, delta: pendingTextDelta });
      pendingTextDelta = "";
    }
  };

  const batchAndAliveTimer = setInterval(() => {
    if (finishedOrAborted) return;
    flushPendingDeltas();
    const now = Date.now();
    const elapsedSec = Math.round((now - runStartedAt) / 1000);
    if (
      now - lastChunkAt >= 3000 &&
      thinkingText.length < 400 &&
      streamedText.length === 0
    ) {
      emit({
        type: "slot_stage",
        slotId,
        stage: `⏳ [${modelId}] 云端深度推理中，请稍候 (已用时 ${elapsedSec}s)...`,
      });
    }
    if (now - lastLogAt >= 8000) {
      lastLogAt = now;
      console.log(
        `[Cursor SDK Codegen] PROGRESS Slot=${slotId} Model=${modelId} elapsed=${elapsedSec}s thinkChars=${thinkingText.length} codeChars=${streamedText.length}`,
      );
    }
  }, 80);

  const consumeStreamAndWait = async () => {
    for await (const event of run.stream()) {
      if (signal?.aborted || finishedOrAborted) break;
      if (event.type === "thinking" && event.text) {
        lastChunkAt = Date.now();
        thinkingText += event.text;
        pendingThinkingDelta += event.text;
      } else if (event.type === "assistant") {
        for (const block of event.message.content) {
          if (block.type === "text" && block.text) {
            lastChunkAt = Date.now();
            streamedText += block.text;
            pendingTextDelta += block.text;
          }
        }
      } else if (event.type === "usage") {
        tokens = event.usage.totalTokens + (event.usage.reasoningTokens || 0);
      }
    }

    flushPendingDeltas();
    const result = await run.wait();
    if (result.status === "error") {
      throw new Error(
        `Agent 运行期错误 (${result.id}): ${result.error?.message || "未知错误"}`,
      );
    }
    if (result.status === "cancelled") {
      throw new Error("代码生成已取消");
    }
    if (result.usage) {
      tokens = result.usage.totalTokens + (result.usage.reasoningTokens || 0);
    }

    const finalText =
      result.result && result.result.trim().length > streamedText.trim().length
        ? result.result
        : streamedText;

    console.log(
      `[Cursor SDK Codegen] RUN_DONE Slot=${slotId} Model=${modelId} elapsed=${((Date.now() - runStartedAt) / 1000).toFixed(1)}s thinkChars=${thinkingText.length} codeChars=${finalText.length} tokens=${tokens ?? "?"}`,
    );

    return { text: finalText, thinking: thinkingText, tokens };
  };

  try {
    return await raceWithTimeoutAndSignal(
      consumeStreamAndWait(),
      SINGLE_RUN_TIMEOUT_MS,
      `模型 [${modelId}] 单次生成超过 ${SINGLE_RUN_TIMEOUT_MS / 1000}s 超时，请点击「单独生成」重试或切换更快模型`,
      signal,
    );
  } catch (err) {
    cancelRunQuietly();
    throw err;
  } finally {
    finishedOrAborted = true;
    clearInterval(batchAndAliveTimer);
    flushPendingDeltas();
    signal?.removeEventListener("abort", cancelRunQuietly);
  }
}

export async function generateOrEvolveTankCodeWithSdk(params: {
  slotId: string;
  tankName: string;
  modelId: string;
  strategyHint?: string;
  totalTanks: number;
  generation: number;
  previousAgentId?: string;
  previousCode?: string;
  evolutionReport?: BattleReport;
  emit: (ev: CodegenSSEEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const {
    slotId,
    tankName,
    modelId,
    strategyHint,
    totalTanks,
    generation,
    previousAgentId,
    previousCode,
    evolutionReport,
    emit,
    signal,
  } = params;

  const startedAt = Date.now();
  const apiKey = getEffectiveApiKey();

  emit({ type: "slot_start", slotId, modelId, generation });
  emit({
    type: "slot_stage",
    slotId,
    stage: `正在通过 @cursor/sdk 创建 [${modelId}] 编程会话...`,
  });

  const sharedOpts = {
    ...(apiKey ? { apiKey } : {}),
    model: { id: modelId || "composer-2.5" },
    tools: [] as [],
    local: {
      cwd: getSlotSandboxCwd(`codegen_${slotId}`),
      settingSources: [] as [],
      fs: emptyFs(),
    },
  };

  let agent: SDKAgent | null = null;
  let resumed = false;

  try {
    console.log(
      `[Cursor SDK Codegen] INIT_AGENT Slot=${slotId} Model=${modelId} Generation=${generation}`,
    );
    if (evolutionReport && previousAgentId) {
      try {
        agent = await raceWithTimeoutAndSignal(
          Agent.resume(previousAgentId, sharedOpts),
          20_000,
          `恢复模型 [${modelId}] 会话超时`,
          signal,
        );
        resumed = true;
      } catch {
        // fallback to fresh agent
      }
    }
    if (!agent) {
      agent = await raceWithTimeoutAndSignal(
        Agent.create({
          ...sharedOpts,
          name: `TankCodegen-${tankName}-${modelId}`,
        }),
        25_000,
        `创建模型 [${modelId}] 本地会话超时 (25s)`,
        signal,
      );
    }

    let prompt: string;
    if (evolutionReport) {
      const myStats =
        evolutionReport.rankings.find((r) => r.slotId === slotId) ??
        evolutionReport.rankings[evolutionReport.rankings.length - 1];
      prompt = buildCodeEvolutionPrompt({
        tankName,
        previousCode: previousCode || "",
        report: evolutionReport,
        myStats,
        includeFullSpec: !resumed,
      });
    } else {
      prompt = buildCodegenPrompt({ tankName, strategyHint, totalTanks });
    }

    let runOut = await sendCodegenRun(
      agent,
      slotId,
      modelId,
      prompt,
      emit,
      signal,
    );
    let totalTokens = runOut.tokens || 0;
    let combinedThinking = runOut.thinking;

    const MAX_RETRIES = 2;
    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      emit({ type: "slot_validating", slotId, attempt });
      const check = validateTankCode(runOut.text);
      if (check.valid) {
        const totalMs = Date.now() - startedAt;
        console.log(
          `[Cursor SDK Codegen] READY Slot=${slotId} Model=${modelId} lines=${check.codeLines} duration=${(totalMs / 1000).toFixed(1)}s`,
        );
        emit({
          type: "slot_ready",
          slotId,
          agentId: agent.agentId,
          code: check.code,
          codeLines: check.codeLines,
          durationMs: totalMs,
          totalTokens: totalTokens || undefined,
          generation,
          thinkingText: combinedThinking,
        });
        return;
      }

      if (attempt <= MAX_RETRIES && !signal?.aborted) {
        const reason = check.error || "代码未通过沙盒验证";
        console.warn(
          `[Cursor SDK Codegen] RETRY #${attempt} Slot=${slotId} Model=${modelId} Reason=${reason}`,
        );
        emit({ type: "slot_retry", slotId, attempt, reason });
        runOut = await sendCodegenRun(
          agent,
          slotId,
          modelId,
          buildCodeRepairPrompt(reason),
          emit,
          signal,
        );
        totalTokens += runOut.tokens || 0;
        combinedThinking += "\n" + runOut.thinking;
      } else {
        throw new Error(check.error || "多次修复后仍未通过沙盒校验");
      }
    }
  } catch (err) {
    console.error(
      `[Cursor SDK Codegen] ERROR Slot=${slotId} Model=${modelId}:`,
      err instanceof Error ? err.message : err,
    );
    if (err instanceof CursorAgentError) {
      emit({
        type: "slot_error",
        slotId,
        error: `Cursor SDK 错误: ${err.message}`,
        isRetryable: err.isRetryable,
      });
      return;
    }
    emit({
      type: "slot_error",
      slotId,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    disposeAgentSafely(agent);
  }
}

export async function warmupCursorSdkIfAuthenticated(): Promise<void> {
  try {
    const auth = await getSdkAuthInfo();
    if (!auth.authenticated) return;
    const apiKey = getEffectiveApiKey();
    const warmAgent = await Agent.create({
      ...(apiKey ? { apiKey } : {}),
      name: "AgentTank-Warmup",
      model: { id: "composer-2.5" },
      tools: [],
      local: {
        cwd: SANDBOX_CWD,
        settingSources: [],
        fs: emptyFs(),
      },
    });
    await warmAgent[Symbol.asyncDispose]();
    console.log("[Cursor SDK] Local runtime & SQLite store warmed up!");
  } catch (err) {
    console.warn(
      "[Cursor SDK] Warmup skipped:",
      err instanceof Error ? err.message : err,
    );
  }
}

export async function shutdownCursorSdk(): Promise<void> {
  await resetAllTankSessions();
  try {
    await Agent.disposeLocalStores();
  } catch {
    // ignore cleanup error
  }
}
