# sim/ 三层架构（最小实现，2026-11-19）

> 目标：把"循环"从兵棋回合制换成时间步进，同时按**内核层 / 编排层 / 表现层**分开。
> 当前是**最小闭环**：1 门 M109A7 打 1 个目标，跑 300 秒 × N 次。

## 一、分层与依赖方向

```
表现层 presentation/  ← 只读世界，产出指标与报告
        ↑
编排层 orchestration/ ← 唯一能改世界状态的地方（时间、事件、压制、伤害）
        ↑
内核层 kernel/        ← 无状态：CEP、杀伤半径、伤害档位、距离；复用 js/kernel 与 data-cep
```

**依赖只能向上**：内核层不知道世界存在；编排层不知道报告长什么样；表现层不写状态。

## 二、文件

| 层 | 文件 | 职责 |
|---|---|---|
| 内核 | `kernel/index.js` | 按种子取内核；`cepFor / lethalRadius / pLandOnTarget / damage / hexDist / random` |
| 内核 | `kernel/suppression.js` | **压制四函数（纯）**：`addSuppression / decaySuppression / accuracyFactor / mobilityFactor / isPinned` |
| 编排 | `orchestration/world.js` | 世界状态：单位、时间、压制上限与半衰期；衰减委托内核 |
| 编排 | `orchestration/scheduler.js` | 时间事件堆：`{at, fn, order}`，没有回合 |
| 编排 | `orchestration/scenario.js` | **场景 DSL 加载**：JSON → 世界 + 火力计划 |
| 编排 | `orchestration/engine.js` | `step(dt)`：推进时间 → 压制衰减 → 执行到期事件 → 采样 |
| 表现 | `presentation/metrics.js` | 采集：齐射、命中、伤害、压制时间序列 |
| 表现 | `presentation/report.js` | 控制台表格 + JSON 输出 |
| 入口 | `main.js` | 拼三层、跑 N 次、打印与落盘 |
| 自检 | `check.js` | 内核纯函数 + 场景加载 + 确定性 + 与现有评估一致（14 项） |
| 场景 | `scenarios/*.json` | 编成、位置、天气、时长、火力计划 |

## 二之二、场景 DSL

```json
{
  "name": "two-guns-one-tank",
  "weather": "clear",
  "duration": 300, "dt": 1,
  "sup": { "max": 20, "halfLife": 90 },
  "units": [
    { "id": "us1", "side": 0, "type": "us_m109a7", "c": 5, "r": 4 },
    { "id": "ru1", "side": 1, "type": "ru_t72m", "c": 15, "r": 5 }
  ],
  "fires": [
    { "shooter": "us1", "target": "ru1", "weaponType": "howitzer", "interval": 10, "until": 299 }
  ]
}
```

**改实验不用改代码**：换编成、换距离、加炮位、改射速，全部在 JSON 里完成。
已内置三个场景：

| 场景 | 内容 | 结果（`node sim/main.js <file> --runs N`） |
|---|---|---|
| `one-gun-one-tank.json` | 1 门炮打坦克 | 命中 2.60%（3000 发） |
| `one-gun-one-inf.json` | 1 门炮打步兵 | 命中 21.10% |
| `two-guns-one-tank.json` | 2 门炮打 1 辆坦克 | 命中 2.79%，首次命中 20 s（50 次 × 300 s） |


## 三、一个 dt 里发生什么

```js
function step(dt) {
  world.t += dt;                    // 1. 时间
  decaySuppression(world, dt);      // 2. 压制按 exp(-ln2·dt/90) 衰减
  for (const ev of scheduler.due(world.t)) ev.fn(world);   // 3. 到期事件
  metrics.sample(world, dt);        // 4. 采样
}
```

**没有回合、没有玩家、没有胜负**。射击按 10 秒一次排进事件堆，与时间对齐。

## 四、实测（`node sim/main.js`）

| 场景 | 齐射 | 命中率 | 压制峰值 |
|---|---|---|---|
| 对装甲（T-72M） | 3000 | **2.60%** | 20 / 20 |
| 对步兵（摩托化步兵班） | 3000 | **21.10%** | 20 / 20 |

与 `tools/eval/arty-stats.js`（2500 发）的实测一致：对装甲 1–7%、对步兵 21–26%。
说明**内核脱离回合制后行为不变**——这是本次验证的核心结论。

## 五、自检（`node sim/check.js`）

```
PASS  半衰期：sup=20、dt=90s → 10
PASS  半衰期：dt=0 不变
PASS  上限钳制：+30 不超过 max
PASS  下限钳制：负值不为负
PASS  命中率系数：满压 0.4、零压 1.0
PASS  机动系数单调下降
PASS  满压被钉住
PASS  场景加载：对装甲场景跑通
PASS  场景加载：对步兵场景跑通
PASS  确定性：两次运行逐次结果一致
PASS  对装甲命中率在 1%~6%
PASS  对步兵命中率在 12%~30%
PASS  步兵命中率高于装甲
PASS  压制能到达上限附近
通过 14 / 14
```

「同一 seed 两次结果逐字节一致」是这套架构的硬约束：**不允许出现真实时钟**。

## 六、与旧引擎的关系

- **复用**：`js/kernel/*`、`js/core/data-*`、`tools/headless/env.js`（作为内核加载器）；
- **不复用**：`js/game/turn.js`、`js/game/wego.js` 的调度职责；`js/ui`、`js/render*`；
- 旧的 `tools/eval/*` 不动，作为"参照实现"，用来对新架构做回归比对。

## 七、用 sim 复跑 73 Easting（等价性验证）

`node sim/73easting.js --runs 30 [--weather sandstorm --attenuation]`

编成与旧脚本一致（9 辆 M1A1FEP 进攻 vs 28 辆 T-72M 防御，间距 19 格），
**每 30 秒一个"决策节拍"**，压制按半衰期 90 s 连续衰减，没有回合。

| 指标 | 晴朗（sim） | 晴朗（旧引擎） | 沙暴+衰减（sim） | 沙暴+衰减（旧引擎） |
|---|---|---|---|---|
| 先发现中位 | 蓝 20 / 红 20 | 蓝 21 / 红 20 | 蓝 13 / 红 6 | 蓝 13 / 红 6 |
| 击毁 | 蓝 28.0 / 红 0.0 | 蓝 28.0 / 红 0.0 | 蓝 28.0 / 红 0.0 | 蓝 28.0 / 红 0.0 |
| 蓝方先发现 | 0/30 | 0/200 | **30/30** | 200/200 |

**结论：行为等价。** 唯一可见差异是晴朗时先发现距离差 1 格（20 vs 21），
来源是 sim 里"先移动后观察"的节拍顺序与旧脚本略有不同，不影响结论。

### 这一步暴露的架构债

`sim/legacy-bridge.js` 是临时桥：直射（`resolveShot`）与观察链（`canSee`/`sensorRange`）
仍住在旧引擎里，且依赖全局 `G`。要彻底脱离，需要把它们搬进 `sim/kernel`。
**在那之前，sim 只能算"半独立"**——间接火力已独立，直射还没有。

## 八、下一步（按性价比）

| 步 | 内容 | 状态 |
|---|---|---|
| 1 | 压制四函数进 `kernel/suppression.js` | ✅ 已完成（7 项单测） |
| 2 | 场景 DSL（JSON） | ✅ 已完成（3 个场景，改实验不改代码） |
| 3 | 多单位"快照 + 事件队列" | 待做（当前 2 打 1 是顺序结算） |
| 4 | 指标扩展：交战距离、毁伤曲线、弹药消耗 | 待做 |
| 5 | 用 `sim/` 复跑 73Easting，与旧结果对比 | 待做 |
| 5 | 用 `sim/` 复跑 73Easting，与旧结果对比 | 验证大规模场景 |

## 八、已知限制

- 目前只有"1 打 1"，没有多单位、没有机动、没有观察链；
- 内核仍是"从旧引擎里取函数"，长期应把 `js/kernel` 直接 require 进 Node，而不是经 vm 沙箱；
- 压制上限仍是 20（0–100 迁移未做）；
- 伤害用的是 `computeDamage` 的一次抽样，没有弹药/装填/射界限制。
