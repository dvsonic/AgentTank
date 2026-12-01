export interface WallRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  destructible: boolean;
  hp: number;
  maxHp: number;
}

export interface ArenaMapDef {
  id: string;
  name: string;
  subtitle: string;
  createWalls: () => WallRect[];
  spawnPoints: Array<{ x: number; y: number }>;
}

const ARENA_W = 1200;
const ARENA_H = 800;

function makeWall(
  idx: number,
  x: number,
  y: number,
  w: number,
  h: number,
  destructible: boolean,
): WallRect {
  const hp = destructible ? 66 : 999999;
  return {
    id: `w_${idx}`,
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(w),
    h: Math.round(h),
    destructible,
    hp,
    maxHp: hp,
  };
}

const STANDARD_SPAWNS = [
  { x: 110, y: 110 },
  { x: ARENA_W - 110, y: ARENA_H - 110 },
  { x: ARENA_W - 110, y: 110 },
  { x: 110, y: ARENA_H - 110 },
  { x: 600, y: 85 },
  { x: 600, y: ARENA_H - 85 },
  { x: 95, y: 400 },
  { x: ARENA_W - 95, y: 400 },
];

export const ARENA_MAPS: ArenaMapDef[] = [
  {
    id: "crossfire",
    name: "霓虹十字街区",
    subtitle: "中央跳弹钢柱 + 四象限可破坏掩体",
    spawnPoints: STANDARD_SPAWNS,
    createWalls: () => {
      let id = 1;
      const walls: WallRect[] = [];
      // 中央对称 4 根L型钢墙（支持炮弹反弹）
      walls.push(makeWall(id++, 450, 270, 90, 26, false));
      walls.push(makeWall(id++, 450, 270, 26, 85, false));

      walls.push(makeWall(id++, 660, 270, 90, 26, false));
      walls.push(makeWall(id++, 724, 270, 26, 85, false));

      walls.push(makeWall(id++, 450, 504, 90, 26, false));
      walls.push(makeWall(id++, 450, 445, 26, 85, false));

      walls.push(makeWall(id++, 660, 504, 90, 26, false));
      walls.push(makeWall(id++, 724, 445, 26, 85, false));

      // 外围可破坏砖墙掩体
      walls.push(makeWall(id++, 230, 170, 32, 120, true));
      walls.push(makeWall(id++, 938, 170, 32, 120, true));
      walls.push(makeWall(id++, 230, 510, 32, 120, true));
      walls.push(makeWall(id++, 938, 510, 32, 120, true));

      walls.push(makeWall(id++, 260, 384, 95, 32, true));
      walls.push(makeWall(id++, 845, 384, 95, 32, true));
      walls.push(makeWall(id++, 584, 150, 32, 80, true));
      walls.push(makeWall(id++, 584, 570, 32, 80, true));

      return walls;
    },
  },
  {
    id: "colosseum",
    name: "超频角斗圆环",
    subtitle: "开阔视野高频弹幕对轰，极度考验走位与预判",
    spawnPoints: STANDARD_SPAWNS,
    createWalls: () => {
      let id = 1;
      const walls: WallRect[] = [];
      // 中央核心能量柱（可破坏）
      walls.push(makeWall(id++, 568, 368, 64, 64, true));

      // 环形 6 根钢柱
      const cx = 600;
      const cy = 400;
      const rx = 280;
      const ry = 195;
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3 + Math.PI / 6;
        const wx = cx + Math.cos(ang) * rx - 24;
        const wy = cy + Math.sin(ang) * ry - 24;
        walls.push(makeWall(id++, wx, wy, 48, 48, i % 2 === 1));
      }

      // 四角斜护板
      walls.push(makeWall(id++, 190, 210, 80, 24, false));
      walls.push(makeWall(id++, 930, 210, 80, 24, false));
      walls.push(makeWall(id++, 190, 566, 80, 24, false));
      walls.push(makeWall(id++, 930, 566, 80, 24, false));
      return walls;
    },
  },
  {
    id: "labyrinth",
    name: "矩阵双环巷战",
    subtitle: "紧凑掩体走廊，跳弹大师与近战狗斗天堂",
    spawnPoints: STANDARD_SPAWNS,
    createWalls: () => {
      let id = 1;
      const walls: WallRect[] = [];
      // 左右钢墙长廊
      walls.push(makeWall(id++, 260, 160, 26, 200, false));
      walls.push(makeWall(id++, 260, 440, 26, 200, false));
      walls.push(makeWall(id++, 914, 160, 26, 200, false));
      walls.push(makeWall(id++, 914, 440, 26, 200, false));

      // 上下横梁
      walls.push(makeWall(id++, 410, 175, 130, 26, false));
      walls.push(makeWall(id++, 660, 175, 130, 26, false));
      walls.push(makeWall(id++, 410, 599, 130, 26, false));
      walls.push(makeWall(id++, 660, 599, 130, 26, false));

      // 内部可破坏砖块墙阵
      walls.push(makeWall(id++, 430, 310, 100, 30, true));
      walls.push(makeWall(id++, 670, 310, 100, 30, true));
      walls.push(makeWall(id++, 430, 460, 100, 30, true));
      walls.push(makeWall(id++, 670, 460, 100, 30, true));
      walls.push(makeWall(id++, 585, 340, 30, 120, true));

      return walls;
    },
  },
  {
    id: "symmetry_rng",
    name: "量子镜像群岛 (随机对称)",
    subtitle: "每局中心对称随机生成掩体，杜绝背板公平竞技",
    spawnPoints: STANDARD_SPAWNS,
    createWalls: () => {
      let id = 1;
      const walls: WallRect[] = [];
      const count = 5;
      for (let i = 0; i < count; i++) {
        const w = i % 2 === 0 ? 78 : 32;
        const h = i % 2 === 0 ? 30 : 84;
        const x = 210 + Math.floor(Math.random() * 310);
        const y = 155 + Math.floor(Math.random() * 200);
        const destructible = i >= 2;

        // 四象限镜像保证绝对公平
        walls.push(makeWall(id++, x, y, w, h, destructible));
        walls.push(makeWall(id++, ARENA_W - x - w, ARENA_H - y - h, w, h, destructible));
        walls.push(makeWall(id++, ARENA_W - x - w, y, w, h, destructible));
        walls.push(makeWall(id++, x, ARENA_H - y - h, w, h, destructible));
      }
      return walls;
    },
  },
];
