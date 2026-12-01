import type {
  PowerupKind,
  RenderableArenaFrame,
  ReplayTankSnap,
} from "./replaySystem";

const POWERUP_META: Record<PowerupKind, { color: string; label: string }> = {
  heal: { color: "#22c55e", label: "✚" },
  shield: { color: "#38bdf8", label: "🛡" },
  rapid: { color: "#f59e0b", label: "⚡" },
  speed: { color: "#c084fc", label: "»" },
};

export interface RenderOptions {
  isReplay?: boolean;
  showAimOverride?: boolean;
}

export function renderArena(
  ctx: CanvasRenderingContext2D,
  frame: RenderableArenaFrame,
  options?: RenderOptions,
): void {
  const { width, height } = frame;
  const showAim = options?.showAimOverride ?? frame.showAimLines;
  ctx.save();

  if (frame.screenShake > 0.2) {
    const sx = (Math.random() - 0.5) * frame.screenShake * 1.6;
    const sy = (Math.random() - 0.5) * frame.screenShake * 1.6;
    ctx.translate(sx, sy);
  }

  ctx.fillStyle = "#070b14";
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(30, 41, 59, 0.55)";
  ctx.lineWidth = 1;
  const gridSize = 50;
  ctx.beginPath();
  for (let x = gridSize; x < width; x += gridSize) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = gridSize; y < height; y += gridSize) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  ctx.strokeStyle = "rgba(56, 189, 248, 0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, 160, 0, Math.PI * 2);
  ctx.stroke();

  const { storm } = frame;
  if (storm.radius < 745) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.arc(storm.centerX, storm.centerY, storm.radius, 0, Math.PI * 2, true);
    ctx.fillStyle = "rgba(236, 72, 153, 0.11)";
    ctx.fill("evenodd");

    ctx.beginPath();
    ctx.arc(storm.centerX, storm.centerY, storm.radius, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(244, 63, 94, 0.78)";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([12, 8]);
    ctx.lineDashOffset = -frame.tick * 0.8;
    ctx.stroke();
    ctx.restore();
  }

  for (const p of frame.powerups) {
    const meta = POWERUP_META[p.type];
    const pulse = 1 + Math.sin(frame.tick * 0.12) * 0.12;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.beginPath();
    ctx.arc(0, 0, p.radius * pulse + 5, 0, Math.PI * 2);
    ctx.fillStyle = `${meta.color}22`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
    ctx.fillStyle = "#0f172a";
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = meta.color;
    ctx.stroke();

    ctx.fillStyle = meta.color;
    ctx.font = "bold 14px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(meta.label, 0, 1);
    ctx.restore();
  }

  for (const w of frame.walls) {
    ctx.save();
    if (!w.destructible) {
      const grad = ctx.createLinearGradient(w.x, w.y, w.x + w.w, w.y + w.h);
      grad.addColorStop(0, "#1e293b");
      grad.addColorStop(1, "#334155");
      ctx.fillStyle = grad;
      ctx.fillRect(w.x, w.y, w.w, w.h);

      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 2;
      ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);

      ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
      ctx.lineWidth = 1;
      ctx.strokeRect(w.x + 5, w.y + 5, w.w - 10, w.h - 10);
    } else {
      const hpRatio = w.hp / w.maxHp;
      ctx.fillStyle = hpRatio > 0.5 ? "#451a03" : "#7c2d12";
      ctx.fillRect(w.x, w.y, w.w, w.h);

      ctx.strokeStyle = hpRatio > 0.5 ? "#d97706" : "#f97316";
      ctx.lineWidth = 2;
      ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);

      ctx.beginPath();
      ctx.strokeStyle = "rgba(251, 191, 36, 0.28)";
      ctx.lineWidth = 1;
      for (let yy = w.y + 14; yy < w.y + w.h; yy += 14) {
        ctx.moveTo(w.x, yy);
        ctx.lineTo(w.x + w.w, yy);
      }
      ctx.stroke();

      if (hpRatio < 0.99) {
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(w.x + 4, w.y + w.h - 7, w.w - 8, 4);
        ctx.fillStyle = "#fb923c";
        ctx.fillRect(w.x + 4, w.y + w.h - 7, (w.w - 8) * hpRatio, 4);
      }
    }
    ctx.restore();
  }

  for (const ai of frame.afterimages) {
    ctx.save();
    ctx.translate(ai.x, ai.y);
    ctx.rotate(ai.bodyAngle);
    ctx.globalAlpha = ai.alpha * 0.45;
    ctx.fillStyle = ai.color;
    ctx.fillRect(-19, -15, 38, 30);
    ctx.restore();
  }

  if (showAim) {
    for (const tank of frame.tanks) {
      if (!tank.alive) continue;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(tank.x, tank.y);
      ctx.lineTo(
        tank.x + Math.cos(tank.turretAngle) * 185,
        tank.y + Math.sin(tank.turretAngle) * 185,
      );
      const grad = ctx.createLinearGradient(
        tank.x,
        tank.y,
        tank.x + Math.cos(tank.turretAngle) * 185,
        tank.y + Math.sin(tank.turretAngle) * 185,
      );
      grad.addColorStop(0, `${tank.color}50`);
      grad.addColorStop(1, `${tank.color}00`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 5]);
      ctx.stroke();
      ctx.restore();
    }
  }

  for (const tank of frame.tanks) {
    if (!tank.alive) continue;
    if (frame.phase === "waiting_llm" && tank.llmStatus === "thinking") {
      const scanR = 26 + Math.sin(performance.now() * 0.008) * 5;
      ctx.save();
      ctx.beginPath();
      ctx.arc(tank.x, tank.y, scanR, 0, Math.PI * 2);
      ctx.strokeStyle = "#c084fc";
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.restore();
    }
    drawTankBodyAndTurret(ctx, tank);
  }

  for (const b of frame.bullets) {
    if (frame.phase === "waiting_llm") {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x + b.vx * 0.25, b.y + b.vy * 0.25);
      ctx.strokeStyle = `${b.ownerColor}66`;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.restore();
    }

    if (b.trail.length > 1) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(b.trail[0].x, b.trail[0].y);
      for (let i = 1; i < b.trail.length; i++) {
        ctx.lineTo(b.trail[i].x, b.trail[i].y);
      }
      ctx.strokeStyle = b.ownerColor;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = `${b.ownerColor}55`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = b.ownerColor;
    ctx.stroke();
    ctx.restore();
  }

  for (const sw of frame.shockwaves) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
    ctx.strokeStyle = sw.color;
    ctx.globalAlpha = Math.max(0, sw.alpha);
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  for (const p of frame.particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  for (const tank of frame.tanks) {
    if (!tank.alive) continue;
    drawTankHUD(ctx, tank, frame.phase === "waiting_llm");
  }

  for (const ft of frame.floatingTexts) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, ft.x, ft.y);
    ctx.restore();
  }

  if (options?.isReplay) {
    ctx.save();
    ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
    ctx.strokeStyle = "rgba(245, 158, 11, 0.7)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(16, 14, 118, 28, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#fbbf24";
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("🎬 REPLAY 回放", 27, 32);
    ctx.restore();
  }

  ctx.strokeStyle = options?.isReplay
    ? "rgba(245, 158, 11, 0.55)"
    : frame.phase === "waiting_llm"
      ? "rgba(192, 132, 252, 0.55)"
      : "rgba(56, 189, 248, 0.35)";
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, width - 3, height - 3);

  ctx.restore();
}

function drawTankBodyAndTurret(
  ctx: CanvasRenderingContext2D,
  tank: ReplayTankSnap,
): void {
  ctx.save();
  ctx.translate(tank.x, tank.y);

  ctx.beginPath();
  ctx.arc(0, 0, tank.radius + 7, 0, Math.PI * 2);
  ctx.fillStyle = `${tank.color}1e`;
  ctx.fill();

  if (tank.shield > 0) {
    ctx.beginPath();
    ctx.arc(0, 0, tank.radius + 6, 0, Math.PI * 2);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.2;
    ctx.setLineDash([7, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.save();
  ctx.rotate(tank.bodyAngle);

  ctx.fillStyle = "#1e293b";
  ctx.strokeStyle = "#475569";
  ctx.lineWidth = 1.5;
  ctx.fillRect(-20, -17, 40, 7);
  ctx.strokeRect(-20, -17, 40, 7);
  ctx.fillRect(-20, 10, 40, 7);
  ctx.strokeRect(-20, 10, 40, 7);

  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 1;
  const offset = tank.trackOffset % 8;
  ctx.beginPath();
  for (let tx = -18 + offset; tx <= 18; tx += 8) {
    ctx.moveTo(tx, -17);
    ctx.lineTo(tx, -10);
    ctx.moveTo(tx, 10);
    ctx.lineTo(tx, 17);
  }
  ctx.stroke();

  ctx.fillStyle = "#0f172a";
  ctx.strokeStyle = tank.color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-16, -11, 32, 22, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = tank.color;
  ctx.fillRect(10, -7, 4, 14);
  ctx.restore();

  ctx.save();
  ctx.rotate(tank.turretAngle);
  const recoilShift = tank.recoil * 5;

  ctx.fillStyle = "#334155";
  ctx.strokeStyle = tank.color;
  ctx.lineWidth = 1.8;
  ctx.fillRect(4 - recoilShift, -3.5, 22, 7);
  ctx.strokeRect(4 - recoilShift, -3.5, 22, 7);

  ctx.fillStyle = tank.color;
  ctx.fillRect(23 - recoilShift, -4.5, 5, 9);

  ctx.beginPath();
  ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
  ctx.fillStyle = "#1e293b";
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = tank.color;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = tank.color;
  ctx.fill();

  ctx.restore();
  ctx.restore();
}

function drawTankHUD(
  ctx: CanvasRenderingContext2D,
  tank: ReplayTankSnap,
  isWaitingPhase: boolean,
): void {
  const barW = 46;
  const barH = 5;
  const topY = tank.y - 33;

  ctx.save();

  ctx.font = "600 11px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  const badge = tank.kills > 0 ? ` ★${tank.kills}` : "";
  ctx.fillStyle = "#f8fafc";
  ctx.shadowColor = "rgba(0,0,0,0.9)";
  ctx.shadowBlur = 4;
  ctx.fillText(`${tank.name}${badge}`, tank.x, topY - 6);
  ctx.shadowBlur = 0;

  ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
  ctx.fillRect(tank.x - barW / 2 - 1, topY - 1, barW + 2, barH + 2);

  const hpRatio = Math.max(0, tank.hp / tank.maxHp);
  ctx.fillStyle =
    hpRatio > 0.5 ? "#22c55e" : hpRatio > 0.25 ? "#eab308" : "#ef4444";
  ctx.fillRect(tank.x - barW / 2, topY, barW * hpRatio, barH);

  if (tank.shield > 0) {
    const shRatio = Math.min(1, tank.shield / 60);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(tank.x - barW / 2, topY - 3, barW * shRatio, 2.2);
  }

  let bubbleLabel = "";
  let bubbleColor = tank.color;
  if (isWaitingPhase) {
    if (tank.llmStatus === "thinking") {
      bubbleLabel = `🤔 LLM思考中 ${tank.llmWaitSec.toFixed(1)}s`;
      bubbleColor = "#d8b4fe";
    } else if (tank.llmStatus === "ready") {
      bubbleLabel = "✅ 决策已返回";
      bubbleColor = "#4ade80";
    } else if (tank.llmStatus === "error") {
      bubbleLabel = "❌ 请求异常";
      bubbleColor = "#fb7185";
    }
  } else if (tank.tauntTimer > 0 && tank.tauntText) {
    bubbleLabel = tank.tauntText;
  }

  if (bubbleLabel) {
    const bubbleY = topY - 26;
    ctx.font = "bold 11px system-ui, sans-serif";
    const textW = ctx.measureText(bubbleLabel).width + 14;
    ctx.fillStyle = "rgba(15, 23, 42, 0.93)";
    ctx.strokeStyle = bubbleColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(tank.x - textW / 2, bubbleY - 10, textW, 19, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = bubbleColor;
    ctx.fillText(bubbleLabel, tank.x, bubbleY + 3);
  }

  ctx.restore();
}
