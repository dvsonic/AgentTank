import vm from "node:vm";

export interface ValidationResult {
  valid: boolean;
  code: string;
  codeLines: number;
  error?: string;
}

export function extractJavaScriptCode(rawText: string): string {
  const fencedRegex = /```(?:javascript|js)?\s*\n([\s\S]*?)```/gi;
  const matches: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = fencedRegex.exec(rawText)) !== null) {
    if (match[1] && match[1].trim().length > 20) {
      matches.push(match[1].trim());
    }
  }

  if (matches.length > 0) {
    const withUpdate = matches.find((m) => /function\s+update\s*\(/.test(m));
    return withUpdate ?? matches[matches.length - 1];
  }

  const fnIdx = rawText.indexOf("function update");
  if (fnIdx !== -1) {
    return rawText.slice(fnIdx).trim();
  }

  return rawText.trim();
}

function createMockUtils() {
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const angleTo = (
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) => Math.atan2(to.y - from.y, to.x - from.x);
  const normalizeAngle = (rad: number) => {
    let a = rad % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
  };
  const clamp = (val: number, min: number, max: number) =>
    Math.max(min, Math.min(max, val));
  const hasLineOfSight = () => true;
  const leadAngle = (
    shooter: { x: number; y: number },
    target: { x: number; y: number; vx?: number; vy?: number },
    bulletSpeed = 540,
  ) => {
    const d = dist(shooter, target);
    const t = d / (bulletSpeed || 540);
    const tx = target.x + (target.vx || 0) * t;
    const ty = target.y + (target.vy || 0) * t;
    return Math.atan2(ty - shooter.y, tx - shooter.x);
  };
  const nearestWallDist = (pt: { x: number; y: number }) =>
    Math.min(pt.x, pt.y, 1200 - pt.x, 800 - pt.y);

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

export function validateTankCode(rawResponse: string): ValidationResult {
  const extracted = extractJavaScriptCode(rawResponse);
  if (!extracted || extracted.length < 25) {
    return {
      valid: false,
      code: extracted,
      codeLines: 0,
      error:
        "未提取到有效的 JavaScript 代码块，请输出包含 function update(me, world, memory) 的代码块。",
    };
  }

  const utils = createMockUtils();

  const sandbox: Record<string, unknown> = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    __utils: utils,
  };

  let context: vm.Context;
  try {
    context = vm.createContext(sandbox);
    const script = new vm.Script(
      `"use strict";\n${extracted}\n;globalThis.__tankUpdateFn = (typeof update === "function" ? update : null);\nglobalThis.__tankMemory = {};`,
      { filename: "tank_ai.js" },
    );
    script.runInContext(context, { timeout: 250 });
  } catch (err) {
    const msg =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      valid: false,
      code: extracted,
      codeLines: extracted.split("\n").length,
      error: `语法或编译错误: ${msg}`,
    };
  }

  if (typeof context.__tankUpdateFn !== "function") {
    return {
      valid: false,
      code: extracted,
      codeLines: extracted.split("\n").length,
      error:
        "未找到顶层函数 function update(me, world, memory)，请确保函数名准确为 update。",
    };
  }

  const scenarios = [
    {
      tick: 0,
      enemies: [
        {
          id: "enemy_1",
          name: "EnemyA",
          x: 780,
          y: 420,
          vx: -80,
          vy: 110,
          radius: 18,
          bodyAngle: 0.5,
          turretAngle: -2.4,
          hp: 80,
          maxHp: 100,
          shield: 20,
          cooldown: 0.1,
        },
      ],
      bullets: [
        {
          id: "b_1",
          ownerId: "enemy_1",
          x: 460,
          y: 390,
          vx: -480,
          vy: 120,
          speed: 540,
          radius: 4.5,
          bouncesLeft: 1,
          damage: 22,
        },
      ],
      powerups: [{ id: "p_1", type: "shield", x: 600, y: 300, radius: 14 }],
    },
    {
      tick: 1,
      enemies: [],
      bullets: [],
      powerups: [],
    },
    {
      tick: 2,
      enemies: [
        {
          id: "enemy_close",
          name: "CloseOne",
          x: 400.001,
          y: 400.001,
          vx: 0,
          vy: 0,
          radius: 18,
          bodyAngle: 0,
          turretAngle: 0,
          hp: 100,
          maxHp: 100,
          shield: 0,
          cooldown: 0,
        },
      ],
      bullets: [],
      powerups: [],
    },
  ];

  const walls = [
    {
      x: 300,
      y: 220,
      w: 90,
      h: 28,
      destructible: false,
      hp: 9999,
      maxHp: 9999,
    },
  ];

  for (let i = 0; i < scenarios.length; i++) {
    const sc = scenarios[i];
    const me = {
      id: "me_tank",
      name: "ValidatorTank",
      x: 400,
      y: 400,
      vx: 50,
      vy: -20,
      radius: 18,
      bodyAngle: 0.2,
      turretAngle: 0.4,
      hp: i === 1 ? 25 : 90,
      maxHp: 100,
      shield: 10,
      energy: 80,
      cooldown: 0,
      rapidFireTimer: 0,
      speedBoostTimer: 0,
    };

    const world = {
      width: 1200,
      height: 800,
      tick: sc.tick,
      timeElapsed: sc.tick * (1 / 60),
      storm: {
        centerX: 600,
        centerY: 400,
        radius: i === 1 ? 150 : 550,
        damagePerSec: 8,
      },
      enemies: sc.enemies,
      bullets: sc.bullets,
      walls,
      powerups: sc.powerups,
      utils,
    };

    try {
      context.__meJson = JSON.stringify(me);
      context.__worldJson = JSON.stringify({
        width: world.width,
        height: world.height,
        tick: world.tick,
        timeElapsed: world.timeElapsed,
        storm: world.storm,
        enemies: world.enemies,
        bullets: world.bullets,
        walls: world.walls,
        powerups: world.powerups,
      });
      const invokeScript = new vm.Script(
        `(() => { const m = JSON.parse(__meJson); const w = JSON.parse(__worldJson); w.utils = __utils; return globalThis.__tankUpdateFn(m, w, globalThis.__tankMemory); })()`,
      );
      const action = invokeScript.runInContext(context, {
        timeout: 100,
      }) as Record<string, unknown>;

      if (!action || typeof action !== "object") {
        return {
          valid: false,
          code: extracted,
          codeLines: extracted.split("\n").length,
          error: `第 ${i + 1} 组测试场景返回了非对象结果 (${typeof action})。`,
        };
      }

      if (
        ("moveX" in action &&
          typeof action.moveX === "number" &&
          Number.isNaN(action.moveX)) ||
        ("moveY" in action &&
          typeof action.moveY === "number" &&
          Number.isNaN(action.moveY)) ||
        ("aimAngle" in action &&
          typeof action.aimAngle === "number" &&
          Number.isNaN(action.aimAngle))
      ) {
        return {
          valid: false,
          code: extracted,
          codeLines: extracted.split("\n").length,
          error: `第 ${i + 1} 组测试返回的数值包含 NaN，请检查除零保护！`,
        };
      }
    } catch (err) {
      const msg =
        err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return {
        valid: false,
        code: extracted,
        codeLines: extracted.split("\n").length,
        error: `第 ${i + 1} 组边界测试场景运行时异常: ${msg}`,
      };
    }
  }

  return {
    valid: true,
    code: extracted,
    codeLines: extracted.split("\n").length,
  };
}
