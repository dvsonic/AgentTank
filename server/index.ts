import "dotenv/config";
import cors from "cors";
import express from "express";
import type {
  BattleReport,
  CodegenSSEEvent,
  TankTurnObservation,
  TurnDecisionSSEEvent,
} from "../shared/types.ts";
import { validateTankCode } from "./codeValidator.ts";
import {
  decideTankTurnWithSdk,
  fetchAvailableModels,
  generateOrEvolveTankCodeWithSdk,
  getSdkAuthInfo,
  logoutSdk,
  resetAllTankSessions,
  setRuntimeApiKey,
  shutdownCursorSdk,
  triggerInteractiveLogin,
  warmupCursorSdkIfAuthenticated,
} from "./cursorService.ts";

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(express.json({ limit: "4mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

app.get("/api/auth/status", async (_req, res) => {
  try {
    const info = await getSdkAuthInfo();
    res.json(info);
  } catch (err) {
    res.status(500).json({
      authenticated: false,
      source: "none",
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/auth/apikey", async (req, res) => {
  const { apiKey } = req.body as { apiKey?: string };
  setRuntimeApiKey(apiKey);
  const info = await getSdkAuthInfo();
  res.json(info);
});

app.post("/api/auth/login", async (_req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const sendEvent = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const authInfo = await triggerInteractiveLogin((url) => {
      sendEvent({ type: "login_url", url });
    });
    sendEvent({ type: "login_success", authInfo });
  } catch (err) {
    sendEvent({
      type: "login_error",
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    res.end();
  }
});

app.post("/api/auth/logout", async (_req, res) => {
  await logoutSdk();
  const info = await getSdkAuthInfo();
  res.json(info);
});

app.get("/api/models", async (_req, res) => {
  const result = await fetchAvailableModels();
  res.json(result);
});

app.post("/api/match/reset", async (_req, res) => {
  await resetAllTankSessions();
  res.json({ ok: true });
});

app.post("/api/validate-code", (req, res) => {
  const { code } = req.body as { code?: string };
  res.json(validateTankCode(code || ""));
});

app.post("/api/decide-turn", async (req, res) => {
  const { matchId, turn, observations } = req.body as {
    matchId: string;
    turn: number;
    observations: TankTurnObservation[];
  };

  if (!Array.isArray(observations) || observations.length === 0) {
    res.status(400).json({ error: "observations 不能为空" });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
  res.write(": connected\n\n");

  const turnStartedAt = Date.now();
  const abortController = new AbortController();
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(": ping\n\n");
    }
  }, 1500);

  res.on("close", () => {
    clearInterval(heartbeat);
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const emit = (ev: TurnDecisionSSEEvent) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    }
  };

  await Promise.all(
    observations.map((obs) =>
      decideTankTurnWithSdk({
        matchId: matchId || "default_match",
        obs,
        emit,
        signal: abortController.signal,
      }),
    ),
  );

  clearInterval(heartbeat);
  emit({
    type: "turn_all_completed",
    turn,
    turnWallClockMs: Date.now() - turnStartedAt,
  });
  if (!res.writableEnded) {
    res.end();
  }
});

interface SlotCodegenInput {
  slotId: string;
  name: string;
  modelId: string;
  strategyHint?: string;
  generation: number;
  previousAgentId?: string;
  previousCode?: string;
}

app.post("/api/generate-code", async (req, res) => {
  const { slots, evolutionReport } = req.body as {
    slots: SlotCodegenInput[];
    evolutionReport?: BattleReport;
  };

  if (!Array.isArray(slots) || slots.length === 0) {
    res.status(400).json({ error: "slots 不能为空" });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
  res.write(": connected\n\n");

  const abortController = new AbortController();
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(": ping\n\n");
    }
  }, 1500);

  res.on("close", () => {
    clearInterval(heartbeat);
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const emit = (ev: CodegenSSEEvent) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    }
  };

  const totalTanks = slots.length;
  await Promise.all(
    slots.map((slot) =>
      generateOrEvolveTankCodeWithSdk({
        slotId: slot.slotId,
        tankName: slot.name,
        modelId: slot.modelId,
        strategyHint: slot.strategyHint,
        totalTanks,
        generation: slot.generation,
        previousAgentId: slot.previousAgentId,
        previousCode: slot.previousCode,
        evolutionReport,
        emit,
        signal: abortController.signal,
      }),
    ),
  );

  clearInterval(heartbeat);
  emit({ type: "all_done" });
  if (!res.writableEnded) {
    res.end();
  }
});

const server = app.listen(PORT, () => {
  console.log(`[AgentTank Server] Listening on http://localhost:${PORT}`);
  void warmupCursorSdkIfAuthenticated();
});

const handleExit = async () => {
  server.close();
  await shutdownCursorSdk();
  process.exit(0);
};

process.on("SIGINT", handleExit);
process.on("SIGTERM", handleExit);
