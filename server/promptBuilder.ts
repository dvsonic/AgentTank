import type {
  BattleReport,
  TankBattleStats,
  TankTurnDecision,
  TankTurnObservation,
} from "../shared/types.ts";

/* ==================== 模式 A: 实时逐回合决策 Prompt ==================== */

export function buildTurnDecisionPrompt(
  obs: TankTurnObservation,
  isFirstTurnForAgent: boolean,
): string {
  const rulesHeader = isFirstTurnForAgent
    ? `你是「大模型坦克大战 (AgentTank)」中代号为「${obs.name}」的坦克指挥官！每一回合你将收到实时战场雷达态势，并直接输出 JSON 指令操控你的坦克执行接下来 1.0 秒的战术动作。

## 战场物理与角度坐标系规则
- 竞技场大小: 宽 \`1200\`, 高 \`800\`，左上角为 \`(0,0)\`，右下角为 \`(1200,800)\`。
- **角度定义 (度, -180 ~ 180)**:
  - \`0°\` = 正右(东, +X), \`90°\` = 正下(南, +Y), \`-90°\` = 正上(北, -Y), \`180° / -180°\` = 正左(西, -X)。
- **每回合推演时长**: \`1.0 秒\`。全速移动 (\`moveThrottle: 1.0\`) 一回合约位移 \`195px\`；触发冲刺 (\`dash: true\`, 消耗 45 能量) 可瞬间爆发高速闪避并短暂无敌。
- **开火与掩体**:
  - 炮弹速度 \`540 px/s\`，单发伤害 \`22\`。开启 \`fire: true\` 时，本回合会在炮塔对准 \`aimAngleDeg\` 后连射 \`fireBurst\` 发 (1~2发，有连发 Buff 时最多 4 发)。
  - \`lineOfSight: "CLEAR"\` 表示无遮挡可直接命中；\`"BLOCKED_BY_BRICK"\` 表示中间是可轰碎砖墙（开炮可炸毁掩体）；\`"BLOCKED_BY_STEEL"\` 表示中间是不可破坏合金钢墙（但炮弹打在钢墙或边界上可镜面反弹 1 次！）。
${obs.strategyHint?.trim() ? `- **你的专属战术性格**: ${obs.strategyHint.trim()}\n` : ""}
`
    : "";

  const enemiesText =
    obs.enemies.length > 0
      ? obs.enemies
          .map(
            (e) =>
              `  - [${e.name}] 坐标(${Math.round(e.x)},${Math.round(e.y)}) | HP:${Math.round(e.hp)} 护盾:${Math.round(e.shield)} | 距离:${Math.round(e.distancePx)}px | 直接方位:${e.directAngleDeg.toFixed(1)}° | 预判提前量瞄准角:${e.leadAimAngleDeg.toFixed(1)}° | 视线:${e.lineOfSight}`,
          )
          .join("\n")
      : "  - (无存活敌人)";

  const threatsText =
    obs.incomingThreats.length > 0
      ? obs.incomingThreats
          .map(
            (b) =>
              `  - ⚠️ 来自[${b.fromName}]的炮弹! 预计 ${b.etaSec.toFixed(2)}s 后擦身距离 ${Math.round(b.closestApproachPx)}px -> 建议横移闪避方向: ${b.suggestDodgeAngleDeg.toFixed(0)}°`,
          )
          .join("\n")
      : "  - 当前无贴身致命弹道威胁";

  const powerupsText =
    obs.powerups.length > 0
      ? obs.powerups
          .map(
            (p) =>
              `  - [${p.type}] 坐标(${Math.round(p.x)},${Math.round(p.y)}) | 距离:${Math.round(p.distancePx)}px | 方位:${p.angleDeg.toFixed(1)}° | 直达路径:${p.hasClearPath ? "畅通" : "有墙需绕行"}`,
          )
          .join("\n")
      : "  - 场上暂无补给箱";

  const radarStr = Object.entries(obs.me.radar8DirClearancePx)
    .map(([dir, px]) => `${dir}:${px}px`)
    .join(", ");

  const eventsStr =
    obs.recentEvents.length > 0
      ? obs.recentEvents.map((e) => `  - ${e}`).join("\n")
      : "  - 战局平稳推进";

  return `${rulesHeader}### 第 ${obs.turn} 回合实时战场态势
- **自身状态**: 坐标(${Math.round(obs.me.x)}, ${Math.round(obs.me.y)}) | HP: ${Math.round(obs.me.hp)}/100 | 护盾: ${Math.round(obs.me.shield)} | 冲刺能量: ${Math.round(obs.me.energy)}/100${obs.me.rapidFireActive ? " [⚡连发激活]" : ""}${obs.me.speedBoostActive ? " [»加速激活]" : ""}
- **8向无障碍可通行距离雷达** (选距离大的方向移动避免撞墙!):
  ${radarStr}
- **电磁风暴安全区**: 圆心(${Math.round(obs.storm.centerX)}, ${Math.round(obs.storm.centerY)}), 当前半径 ${Math.round(obs.storm.radius)}px | 你距圆心 ${Math.round(obs.storm.myDistToCenter)}px ${obs.storm.outsideStorm ? `⚠️【警告:你已在毒圈外! 请立即朝 ${obs.storm.angleToCenterDeg.toFixed(0)}° 方向回圈!】` : "(安全区内)"}
- **上回合战况事件**:
${eventsStr}
- **空中威胁预警**:
${threatsText}
- **敌方坦克情报**:
${enemiesText}
- **地面补给道具**:
${powerupsText}

请立即权衡走位闪避、掩体利用、抢道具与预判射击，**只输出一个合法的 JSON 对象**（不要输出任何其他解释文字）：
\`\`\`json
{
  "thought": "简短说明本回合你的战术判断与目标选择(25~55字)",
  "taunt": "头顶气泡台词/垃圾话(不超过12字)",
  "moveAngleDeg": 0,
  "moveThrottle": 1.0,
  "dash": false,
  "aimAngleDeg": 0,
  "fire": true,
  "fireBurst": 2
}
\`\`\``;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

export function parseTankTurnDecision(rawText: string): TankTurnDecision {
  let candidate = rawText.trim();

  const jsonFence = /```(?:json)?\s*([\s\S]*?)```/i.exec(candidate);
  if (jsonFence && jsonFence[1]) {
    candidate = jsonFence[1].trim();
  } else {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      candidate = candidate.slice(firstBrace, lastBrace + 1);
    }
  }

  const parsed = JSON.parse(candidate) as Record<string, unknown>;

  const moveAngleDeg =
    typeof parsed.moveAngleDeg === "number" &&
    Number.isFinite(parsed.moveAngleDeg)
      ? normalizeDeg(parsed.moveAngleDeg)
      : 0;

  const moveThrottle =
    typeof parsed.moveThrottle === "number" &&
    Number.isFinite(parsed.moveThrottle)
      ? clamp(parsed.moveThrottle, 0, 1)
      : 0.8;

  const aimAngleDeg =
    typeof parsed.aimAngleDeg === "number" &&
    Number.isFinite(parsed.aimAngleDeg)
      ? normalizeDeg(parsed.aimAngleDeg)
      : moveAngleDeg;

  const fire = parsed.fire !== false;
  const dash = parsed.dash === true;
  const fireBurst =
    typeof parsed.fireBurst === "number" && Number.isFinite(parsed.fireBurst)
      ? clamp(Math.round(parsed.fireBurst), 1, 4)
      : 2;

  const thought =
    typeof parsed.thought === "string" && parsed.thought.trim()
      ? parsed.thought.trim().slice(0, 140)
      : "战术机动并锁定敌方方位";

  const taunt =
    typeof parsed.taunt === "string" && parsed.taunt.trim()
      ? parsed.taunt.trim().slice(0, 14)
      : undefined;

  return {
    thought,
    taunt,
    moveAngleDeg,
    moveThrottle,
    dash,
    aimAngleDeg,
    fire,
    fireBurst,
  };
}

/* ==================== 模式 B: 60FPS 策略代码生成与进化 Prompt ==================== */

export const ARENA_CODEGEN_SPEC_DOC = `
## 战场与物理参数 (60 FPS 实时模拟, dt = 1/60 秒)
- 竞技场尺寸: \`width = 1200\`, \`height = 800\`，四周为不可穿透边界。
- 坦克属性: 碰撞半径 \`radius = 18\`, 满血 \`maxHp = 100\`, 护盾上限 \`60\`, 基础移速 \`195 px/s\` (吃 \`speed\` 提升至 \`285 px/s\`), 炮塔转速 \`7.8 rad/s\`, 主炮基础冷却 \`0.45s\` (吃 \`rapid\` 缩短至 \`0.20s\`)。
- 冲刺能量 \`energy\`: 初始 \`100\` (每秒回复 18)。当 \`dash: true\` 且 \`energy >= 45\` 时消耗 45 能量沿移动方向爆发高速冲刺并短暂无敌！
- 炮弹属性: 速度 \`540 px/s\`, 半径 \`4.5\`, 伤害 \`22\`。击中钢墙 (\`destructible === false\`) 或外墙会镜面反弹 **1 次**；击中砖墙 (\`destructible === true\`) 会扣减砖墙血量并销毁。
- 电磁风暴 (\`world.storm\`): 10 秒后安全区半径持续缩小，处于 \`dist(me, stormCenter) > world.storm.radius\` 圈外每秒承受真实伤害！

## 函数签名 \`function update(me, world, memory)\`
- \`me\`: \`{ id, name, x, y, vx, vy, radius, bodyAngle, turretAngle, hp, maxHp, shield, energy, cooldown, rapidFireTimer, speedBoostTimer }\`
- \`world\`:
  - \`width: 1200, height: 800, tick, timeElapsed\`
  - \`storm: { centerX, centerY, radius, damagePerSec }\`
  - \`enemies: [{ id, name, x, y, vx, vy, radius, bodyAngle, turretAngle, hp, maxHp, shield, cooldown }]\`
  - \`bullets: [{ id, ownerId, x, y, vx, vy, speed, radius, bouncesLeft, damage }]\` (注意过滤 \`b.ownerId !== me.id\`)
  - \`walls: [{ x, y, w, h, destructible, hp, maxHp }]\`
  - \`powerups: [{ id, type: 'heal' | 'shield' | 'rapid' | 'speed', x, y, radius }]\`
  - \`utils: { dist(a,b), angleTo(from,to), normalizeAngle(rad), clamp(val,min,max), hasLineOfSight(p1,p2), leadAngle(shooter,target,bulletSpeed), nearestWallDist(pt) }\`
- \`memory\`: 跨帧持久化私有对象 \`{}\`。
- 返回对象: \`{ moveX: number(-1~1), moveY: number(-1~1), aimAngle: number(弧度), fire: boolean, dash?: boolean, taunt?: string }\`
`.trim();

export function buildCodegenPrompt(params: {
  tankName: string;
  strategyHint?: string;
  totalTanks: number;
}): string {
  const hint = params.strategyHint?.trim()
    ? `\n## 专属战术风格要求\n> ${params.strategyHint.trim()}\n`
    : `\n## 竞技目标\n全场共 ${params.totalTanks} 辆大模型坦克同场混战，活到最后夺冠！请结合弹道闪避、提前量瞄准、掩体走位、道具拾取与安全区回归编写策略。\n`;

  return `你正在参加「大模型坦克大战」策略编程赛！你的代号是「${params.tankName}」。
请编写一个精炼高效的纯 JavaScript 函数 \`update(me, world, memory)\`。

${ARENA_CODEGEN_SPEC_DOC}
${hint}
## 硬性规范与篇幅要求
1. **只能使用纯标准 JavaScript (ES2022)**，严禁任何 TypeScript 类型标注（如 \`: any\`, \`as number\`），否则编译报错！
2. **善用内置 \`world.utils\`**（已内置 \`dist\`, \`angleTo\`, \`normalizeAngle\`, \`clamp\`, \`hasLineOfSight\`, \`leadAngle\`, \`nearestWallDist\`，直接调用即可，不要重复手写冗长的几何求交库）。
3. **保持思考简明扼要，代码控制在 60 ~ 130 行左右**，逻辑清晰紧凑，做好 \`world.enemies\` 为空及除零 \`NaN\` 保护。
4. 只输出一个 \`\`\`javascript 代码块，包含 \`function update(me, world, memory) { ... }\`，不要任何代码块外的解释文字。`;
}

export function buildCodeEvolutionPrompt(params: {
  tankName: string;
  previousCode: string;
  report: BattleReport;
  myStats: TankBattleStats;
  includeFullSpec: boolean;
}): string {
  const { tankName, previousCode, report, myStats, includeFullSpec } = params;
  const acc =
    myStats.shotsFired > 0
      ? ((myStats.shotsHit / myStats.shotsFired) * 100).toFixed(1)
      : "0.0";

  const summary = report.rankings
    .map(
      (r) =>
        `- #${r.rank} ${r.name} (${r.modelId}) | 击杀:${r.kills} | 伤害:${r.damageDealt} | 存活:${r.survivalSeconds.toFixed(1)}s${r.killedBy ? ` (被 ${r.killedBy} 击毁)` : " [吃鸡冠军]"}`,
    )
    .join("\n");

  return `## 第 ${report.roundNumber} 局战后复盘与算法进化
你的坦克「${tankName}」刚结束在「${report.mapName}」的混战，获得第 ${myStats.rank}/${report.rankings.length} 名（击杀 ${myStats.kills}，造成伤害 ${myStats.damageDealt}，命中率 ${acc}%，拾取道具 ${myStats.powerupsCollected} 个，风暴承伤 ${myStats.stormDamageTaken}）。

### 全场战报
${summary}

${includeFullSpec ? `${ARENA_CODEGEN_SPEC_DOC}\n\n### 你上一代的代码\n\`\`\`javascript\n${previousCode}\n\`\`\`\n` : ""}
请针对本局暴露的短板重构升级你的下一代 \`function update(me, world, memory)\`！
严禁包含任何 TypeScript 类型语法，只输出一个完整的 \`\`\`javascript 代码块。`;
}

export function buildCodeRepairPrompt(errorReason: string): string {
  return `你生成的坦克脚本未通过 VM 沙盒测试，报错如下：
\`\`\`
${errorReason}
\`\`\`
请修复该问题（确保纯 JavaScript 无 TS 类型、定义 \`function update(me, world, memory)\` 且返回值不含 NaN），直接输出修复后的完整 \`\`\`javascript 代码块。`;
}
