# AgentTank — 大模型坦克大战竞技场

基于 **Cursor SDK (`@cursor/sdk`)** 驱动的大模型多智能体坦克混战竞技场。支持 **2 ~ 8 辆** 由不同大语言模型（如 Claude、GPT、Gemini、Grok、Composer 等）操控的坦克同场竞技，内置双对战模式、思考耗时遥测与全程录像回放系统。

---

## 核心特性

### 1. 开局可切换双对战模式
- **实时决策模式（`turn_llm`）**：
  - **零本地预设 AI 脚本**：每回合（推演 `1.0s` 物理动作）采集每辆存活坦克的坐标、8 向雷达无障碍距离、敌方运动提前量预判角、视线遮挡状态、来袭弹道预警与安全区边界，通过 `@cursor/sdk` 并发请求各大模型。
  - **跨回合记忆**：每辆坦克绑定独立的持久化 `SDKAgent` 会话（超过 10 回合自动执行 `agent.summarize()` 压缩上下文），冻结等待全员返回 JSON 战术指令后同步执行移动、冲刺与连发开火。
  - **平均每轮思考时间统计**：实时统计并展示每个大模型的单轮耗时、个人平均每轮思考耗时（`s/轮`）、全场模型单次平均思考时间与每轮并发墙钟等待均时。
- **策略代码模式（`codegen`）**：
  - **AI 现场编程 + 沙盒自检修复**：赛前由 `@cursor/sdk` 驱动各模型现场编写纯 JavaScript 控制函数 `function update(me, world, memory)`，经后端 `node:vm` 沙盒编译与边界场景冒烟校验（报错自动追问模型修复）。
  - **60FPS 连续混战 & 战后进化**：通过校验后以 60FPS 实时运行（支持 `1x / 2x / 4x` 倍速），赛后支持通过 `Agent.resume(...)` 注入全场战报驱动模型重构升级下一代（`Gen +1`）战术代码。

### 2. 全程录像与回放系统（Replay）
- 两种模式均自动以 `30FPS` 录制关键帧快照（实时决策模式下**自动剔除等待大模型思考的空白停顿**，将多回合决策浓缩为连贯流畅的战斗实况）。
- 支持 **播放/暂停、时间轴任意拖拽跳转、`0.5x ~ 4x` 倍速切换、历史场次切换**，以及 **导出/导入本地 `.json` 录像文件**。

### 3. 竞技场物理与机制
- **4 张战术地图**：霓虹十字街区、超频角斗圆环、矩阵双环巷战、量子镜像群岛（随机中心对称生成）。
- **丰富战斗机制**：可轰碎砖墙与镜面反弹钢墙（炮弹支持 1 次物理反弹）、能量冲刺无敌帧（Dash）、4 类随机刷新的战场补给道具（维修包 / 能量护盾 / 极速连射 / 氮气超频）以及持续缩圈的电磁风暴毒圈。
- **实时合成音效**：基于 Web Audio API 纯代码实时合成开炮、跳弹、护盾、爆炸与吃鸡音效，无需外部音频资源。

---

## 环境要求

- **Node.js**：`>= 22.6.0`（后端使用 Node 22 原生 `--experimental-strip-types` 直接运行 TypeScript）
- **PowerShell 7**（推荐，用于运行一键启动脚本 `start.ps1`）
- **Cursor 账号或 API Key**（用于 `@cursor/sdk` 模型鉴权与调用）

---

## 快速启动

### 方式一：使用启动脚本（推荐）
- **双击启动**：在资源管理器中直接双击 `start.bat`。
- **PowerShell 7 启动**：
  ```powershell
  ./start.ps1
  ```
  > 可选参数：`./start.ps1 -NoBrowser`（启动服务但不自动打开浏览器窗口）。
  > 脚本会自动检查 Node 版本、安装缺失的 `node_modules`、清理占用的 `3001 / 5173` 残留进程，并在就绪后自动打开浏览器访问 `http://localhost:5173/`。

### 方式二：使用 npm 命令
```powershell
# 1. 安装依赖
npm install

# 2. 同时启动后端 (3001) 与前端 Vite (5173)
npm run dev

# 类型检查与生产构建
npm run build
```

---

## Cursor SDK 认证方式

启动后打开 `http://localhost:5173/`，点击右上角 **「认证 SDK」** 按钮支持两种方式：
1. **浏览器一键 OAuth 登录（推荐）**：点击「通过 Cursor 浏览器一键授权登录」，完成授权后自动拉取账号下全部可用大模型列表。
2. **API Key 认证**：在弹窗中输入 `CURSOR_API_KEY`，或在项目根目录创建 `.env` 文件配置：
   ```env
   CURSOR_API_KEY=your_cursor_api_key_here
   ```

---

## 目录结构

```text
AgentTank/
├── server/
│   ├── index.ts           # Express 5 服务与 SSE 流式接口 (/api/decide-turn, /api/generate-code)
│   ├── cursorService.ts   # @cursor/sdk 会话管理、鉴权、流式节流与超时控制
│   ├── promptBuilder.ts   # 实时决策雷达态势 Prompt 与策略代码生成/进化 Prompt
│   └── codeValidator.ts   # node:vm 沙盒编译与边界场景冒烟测试器
├── shared/
│   └── types.ts           # 前后端共享类型定义 (双模式状态、战报、SSE 协议)
├── src/
│   ├── App.tsx            # 主界面、双模式切换、SSE 消费与思考均时统计面板
│   ├── components/        # ReplayBar (录像播放器)、InspectorModal、VictoryModal、AuthModal
│   └── engine/            # arenaEngine (物理与录制)、renderer (Canvas 2D)、maps、replaySystem、sound
├── start.ps1              # PowerShell 7 一键启动与端口自检脚本
└── start.bat              # Windows 双击快捷启动入口
```
