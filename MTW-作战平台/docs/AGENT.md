# 指挥 Agent（核心内置）

平台的指挥层，位于 `js/agent/agent.js`，直接进核心脚本链，不占 mod 名额。

```
观察（按营/连/排/单车裁剪态势）
  → 检索（条令库 /rag/query，BM25）
  → 规划（LLM 或规则回退）
  → 校验（动作白名单 + 坐标/参数前置检查）
  → 执行（performMove / orderFire / executeAreaFire / endTurn …）
  → 留痕（结构化决策日志，可导出）
```

## 文件

| 路径 | 作用 |
|---|---|
| `js/agent/agent.js` | 框架本体：态势裁剪、Mission 协议、白名单、RAG/LLM 客户端、规划与执行、日志、面板 |
| `agent-server/server.js` | 零依赖条令检索服务（BM25），`/rag/query`、`/rag/ingest`、`/health` |
| `tools/ingest_pdf.py` | PDF → `data/kb/chunks.jsonl`，按页切块、保留页码 |
| `tools/agent-selftest.js` | 无头自检：假 G / 假 fetch 跑完整链路 |
| `tools/rag-selftest.js` | 检索服务自检 |
| `tools/agent-rag-e2e.js` | 核心 agent ↔ 真实条令库端到端 |
| `data/kb/chunks.jsonl` | 条令库（红队指南 245 块、俄军条令 1017 块、ATP 7-100.3 1287 块、演习指南 206 块） |

## 用法

1. 启动平台（`启动.bat`）。
2. 需要条令支撑时，另开一个窗口跑 `启动检索服务.bat`（默认 `127.0.0.1:8137`）。
3. 控制台打开面板：

```js
MTSE_AGENT.openPanel()
```

或直接调用：

```js
// 分析（只看不动）
await MTSE_AGENT.analyze()
// 下命令（suggest 模式只出建议；execute 模式真正执行）
MTSE_AGENT.saveCfg({ mode: 'execute' })
await MTSE_AGENT.ask('把二连移到(12,8)')
// 只给建议
MTSE_AGENT.saveCfg({ mode: 'suggest' })
await MTSE_AGENT.ask('分析当面之敌，给出主攻方向')
// 编制树 / 决策日志
MTSE_AGENT.tree(0)
MTSE_AGENT.exportLog()
```

## 配置

| 键 | 说明 |
|---|---|
| `mtse_agent_rag` | 检索服务地址，默认 `http://127.0.0.1:8137`；留空则不检索 |
| `mtse_agent_mode` | `suggest`（默认）或 `execute` |
| `mtse_agent_level` | `BN` / `CO` / `PLT` / `UNIT`，决定态势裁剪粒度 |
| `mtse_llm_*` | 与 llm-ai mod 共用：`endpoint`、`key`、`model`、`temp` |

没有配 LLM 时走规则回退：能解析坐标（`(12,8)`）和常见动词（移动/攻击/防守/撤退/结束回合），并给出态势摘要；其它自然语言会提示需要配模型。

## 决策日志字段

```json
{
  "ts": 1730000000000, "level": "BN", "formation": "BN-1", "side": 0, "turn": 4,
  "input": "把二连移到(12,8)", "mode": "execute", "source": "llm",
  "citations": ["UK_MOD_Red_Teaming_Guide_201#p9-2"],
  "analysis": "…", "missions": [ … ], "commands": [ … ],
  "rejected": [ {"action": "nuke", "reason": "动作不在白名单: nuke"} ],
  "results": [ {"action": "move", "ok": true, "msg": "…"} ]
}
```

## 已接 / 未接

已接核心动作（11 个）：`select` `clearselection` `move` `attack` `areafire` `stance` `retreat` `endturn` `recon` `defend` `ew`。

- `recon` 优先走电子侦察（侦察车 `executeEWRecon`），没有 EW 能力时机动到目标 4 格观察位。
- `defend` 设姿态为 `defense`；工兵（`ENG`）且 MP≥2 时调用 `engineerFortify` 构筑工事。
- `ew` 走 `executeJamming`（默认 VHF 波段）或 `mode:'hack'` 的 `executeHack`，只挑 `def.ew.jam>0` 的单位。

白名单里还剩 5 个只校验、暂不执行：`board` `unload` `supply` `engineer` `face`。

## 跨回合记忆

- 每次决策写入 `MEM`（最近 60 条，落盘 `mtse_agent_mem`），规划提示词里自动带最近 5 条“此前决策”。
- `MTSE_AGENT.memory()` 查看，`clearMemory()` 清空。
- `MTSE_AGENT.replan()`：回合变化后复用上一条指令重规划（`{force:true}` 可强制重跑）。

## DRL 接口

平台只负责“观测编码 → 策略动作 → 校验执行”，训练闭环留在外部。

```js
MTSE_AGENT.drl.observation({ level: 'PLT' })
// {schema:'mtw-drl/1', turn, side, level, map,
//  units:[{uid,c,r,hp,mp,cat,rng,jam}], enemies:[…], mission, legal_actions}

await MTSE_AGENT.drl.step({ level: 'PLT' })   // POST {drlUrl}/drl/step，回动作并执行
MTSE_AGENT.drl.apply([{ type:'attack', target:{c:12,r:8}, units:[101] }])  // 手动回填
```

动作形状：`{type, target:{c,r}, units:[uid], stance, mode, band}`；`type` 取自 `legal_actions`（move/attack/areafire/defend/stance/recon/retreat/ew/endturn）。

服务端（`agent-server/server.js`）：

- `GET /drl/spec` — 动作空间说明
- `POST /drl/step` — `{obs:{…}}` → `{actions:[…], policy:'heuristic|forward'}`
- 内置启发式保证闭环可跑；设 `AGENT_DRL_URL` 后转发给外部策略服务，超时/报错自动回落启发式并带 `fallback_reason`

奖励不进平台：训练环境按战损、推进、任务完成度自行计算。

## 无头评估与步数基准

```
tools/headless/env.js    40 个核心脚本 + DOM 桩 + 可复现 RNG，脱离浏览器跑整局
tools/eval/sim.js        双方启发式对打（射程内开火、否则机动接近），movement 立即结算
tools/eval/wego-sim.js   同拍（WE-GO）对局：10 Hz 推帧，命令同 tick 结算
tools/eval/compare-engines.js  两种引擎同种子对照
tools/eval/run-eval.js   批量跑局：胜率 / 交换比 / 决策轨迹，--mirror 消除阵营侧偏
tools/eval/bench.js      步进基准：加载耗时、ms/回合、回合/秒
tools/eval/selftest.js   确定性自检（回合制 + WE-GO，8 项）
```

```bash
node tools/eval/bench.js --turns 10 --reps 2
node tools/eval/run-eval.js --runs 8 --turns 10 --mirror 1
node tools/eval/selftest.js
```

基线（启发式双方、10 回合）：

- 加载 39/39 脚本 23 ms；small（54 单位）≈ 24 回合/秒，medium（60 单位）≈ 14 回合/秒
- **small 图不可用于平衡评估**：20×15 只放得下蓝 24 / 红 30，兵力天然不对等
- medium（30×22，双方各 30）镜像 8 种子 × 2：固定先手蓝 69% / 红 31%，先手轮换蓝 81% / 红 19%
- 按国家聚合：CN 56% / US 44%（两种先手口径都接近五五开）
- 结论：当前剩余偏差来自地图/部署几何，不是国家差异；先手轮换只改幅度不改方向，回合序不是主因
- 规则：评估一律 `--mirror`，默认 `--size medium`，small 只做冒烟

这套数字只用于**同一基线下的横向比较**（改策略前后、BC 前后、DRL 前后），不是绝对强度。

### WE-GO 同拍对照

`tools/eval/wego-sim.js` 直接驱动平台的 `wego.js`（10 Hz，执行窗 20 s），双方命令在同一 tick 快照内结算。加载时给 wego.js 打了三个**仅评估用**的补丁（不改平台文件）：`skipAI`（双方都由评估策略下令）、`anySide`（放开“只有玩家侧能下令”）、以及暴露 `step/tick`。

```bash
node tools/eval/compare-engines.js --runs 8 --turns 8 --mirror 1 --wego-order blue
node tools/eval/compare-engines.js --runs 8 --turns 8 --mirror 1 --wego-order red
```

| 引擎 / 单位顺序 | 蓝胜 | 95%CI | 红胜 | 蓝损% | 红损% | CN胜 |
|---|---|---|---|---|---|---|
| 回合制 · 原序 | 40% | ±7 | 60% | 38.0 | 34.8 | 66% |
| 回合制 · 打乱 | 45% | ±7 | 55% | 35.8 | 32.8 | 65% |
| WE-GO · 原序 | 49% | ±7 | 51% | 33.7 | 33.0 | 64% |
| WE-GO · 打乱 | 48% | ±7 | 52% | 32.9 | 32.2 | 59% |

每格 200 局（100 种子 × 镜像），medium，8 回合，`bias-probe.js`。上表是**部署镜像修正之后**的数字，修正前 WE-GO 是 68–69%。

排查过程（`tools/eval/shot-audit.js` 逐发核对）：

1. 初版 WE-GO 蓝方 85%，红方每回合火力命令只有蓝方 60%（12–17 vs 22–25）
2. 逐发核对发现命令**全部进入结算**，丢弃项（已开火/弹药/结算失败）几乎为零 → 问题在上游下达环节
3. 上游探针：双方可见敌数接近（15.0 vs 14.6），但蓝方能开火单位 24.6 vs 红方 17.8
4. 定位到评估策略的 bug：无接触时它让所有单位扑向“目标点数组的中间项”，而中间项是 25% 处的点（在蓝方左翼），红方要多跑 3–4 格
5. 改为取“最靠近地图中心的目标点”后，85% 降到 60% 量级
6. 继续排除：地形按行完全对称（200 张图，部署带差值 0.000）；打乱单位顺序（68→69）、反转 uid（88）、对调侧别标签（80→5）、改规划顺序、换镜像部署位置 —— 都不是
7. 受击方向也排除了：双方正面/侧面/顶部命中率基本一致（26.6/27.8/24.1 对 29.1/29.0/35.0）
8. 最终定位：**`init.js` 红方部署行写死 `2 + r`（从第 2 行往下排），蓝方从 `rows-6` 向上排**，两边不是镜像关系，蓝方天然占“先填靠近中线那一行”的位置
9. 修正为 `(m.rows - 1) - blueStartR - r` 后：WE-GO 68% → 49%，打乱顺序 48%

结论（200 局/格，已修正部署）：

- **WE-GO 按阵营已平衡**（49/51、48/52），之前的 68% 是部署不对称，不是引擎执行
- 回合制修正后略偏红（40/60、45/55），剩余 5–10 个点可能是先手顺序，未再深究
- **CN 稳定强于 US（59–66%）**，四格一致、跨引擎一致；这是单位/策略层面的真实差异，与座位无关，需要单独看武器与装甲数值
- 地形、数组顺序、uid、侧别标签、规划顺序、受击方向均已排除
- 规则：评估报告用**按阵营**口径 + 镜像；按国家口径在镜像下接近五五开是算术结果，不能当证据

## 测试

```bash
node tools/agent-selftest.js     # 47 项：动作/记忆/DRL/日志
node tools/rag-selftest.js       # 16 项：检索 + DRL 服务
node tools/agent-rag-e2e.js      # 5 项：agent ↔ 真实条令库
node tools/eval/selftest.js      # 8 项：回合制 + WE-GO 确定性
```

## 边界

- 决策是单回合的；`replan()` 只在回合变化时复用上一条指令，没有长期作战计划。
- 多级之间靠 Mission 传递，下级 agent 不会自动循环唤醒。
- DRL 只到“观测→动作”接口，训练与奖励在外部，平台不产生奖励信号。
- 检索是 BM25 词法匹配，未上向量与重排；中/英/俄可用，语义近似弱。
- 核心已接 11 个动作，`board` `unload` `supply` `engineer` `face` 只校验不执行。