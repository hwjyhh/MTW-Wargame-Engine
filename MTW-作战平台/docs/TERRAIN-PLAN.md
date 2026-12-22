# 地形怎么做：三层方案与取舍（2026-11-20）

> 问题：sim 要接地形，需不需要去找 73 Easting 的卫星地形？

**直接回答：不需要先找卫星地形。** 先把现有的地形表接进来，就能解决 90% 的问题；
卫星高程是第三层、可选，而且对 73 Easting 这种沙漠战例收益很小。

## 一、现状：地形生成器已经是纯函数

`js/kernel/terrain.js` 的 `genMap(i)` 已经把"随机源、地形表、索引表"全部作为参数传入，
**可以直接被 sim 调用，不需要旧引擎的回合制外壳**：

```js
genMap({ type:'desert', cols:30, rows:22, T_IDX, terrain: TERRAIN, rnd, rng })
  → { cols, rows, cells: [{ c, r, t, elev, fort, mine, road }] }
```

地形表 `TERRAIN` 每项带四个关键字段：

| 字段 | 含义 | 对 sim 的用途 |
|---|---|---|
| `con` | 隐蔽度 | `canSee` 里的 `con`（现在写死 0.1） |
| `cov` | 掩护 | 直射命中率减益（现在写死 0） |
| `blk` | 遮蔽高度 | 视线遮挡（LOS） |
| `el` | 高程等级 | 制高与视线 |

**这一步不花外部成本**：旧引擎用的就是这张表 + 种子，接进来后沙暴下红方探测对不上问题会自然消失。

## 二、三层方案

### 第一层（推荐先做）：接现有地形表，0.5–1 天

```js
// sim/kernel/terrain.js
genMap(opts)            // 调 js/kernel/terrain.js 的实现
cellAt(map, c, r)
concealment(def, cell)  // 用 TERRAIN[t].con
coverOf(cell)           // 用 TERRAIN[t].cov
los(map, a, b)          // 用 TERRAIN[t].blk + elev
```

成本：脚本 1 个，改 `spotting.js`（用 cell.con 替代 0.1）、`direct-fire.js`（用 cell.cov）。
**验收**：sim 的 73Easting 沙暴结果与旧引擎对齐（蓝 13 / 红 6）。

### 第二层（要做"73 Easting 情景"时）：手工标注地图，约 1 天

**这是关键判断：73 Easting 的遮蔽主要来自 wadi（干河床）与人工掩体，不是高程。**

- SRTM 30 m 的沙漠起伏通常只有 1–3 m，降到 100 m 格后几乎抹平；
- 而 wadi 深度 5–15 m、宽度 50–200 m，正好是 1–2 格的尺度——**能标出来才有战术意义**。

做法：
1. 找公开的 73 Easting 战斗示意图（CALL/US Army 报告插图、维基、战史书）；
2. 在 30×22 网格上手工标 5 类：`open / wadi / road / village / ridge`；
3. 存成 `sim/maps/73easting.json`：

```json
{
  "name": "73easting",
  "cols": 30, "rows": 22,
  "cells": "0 0 0 1 1 0 ...",     // 每格的类别索引，一行 30 个
  "legend": { "0": "open", "1": "wadi", "2": "road", "3": "village" }
}
```

成本低、可解释性最强，而且**能直接对齐历史记述**（"美军沿 73 Easting 线向北，伊军坦克藏在 wadi 里"）。

⚠️ 73 Easting 的确切坐标需要查公开战例地图核实（我目前只知道大致在伊拉克南部、
科威特以北的沙漠带，**未验证**）。动手前应先找到一张带网格的战斗示意图。

### 第三层（可选）：真实高程，2–3 天

数据源按可获取性排序：

| 源 | 分辨率 | 许可 | 账号 | 本机可达性 |
|---|---|---|---|---|
| **AWS Terrain Tiles**（terrarium） | ~30 m | 公开 | 不需要 | 大概率可达（S3） |
| SRTM 30 m（NASA/USGS） | 30 m | 公有领域 | 需账号 | 不可达（此前实测 .gov 全线阻断） |
| ALOS AW3D30（JAXA） | 30 m | 需注册 | 注册 | 未测 |

流程：下载瓦片 → 按格心采样 → `elev` 字段 → 用 `kernel/los.js` 计算遮蔽。

**但要说清楚**：对沙漠战例，这一层的边际收益很低——起伏 1–3 m 在 100 m 格上基本不构成遮蔽。
它的价值在**林地、山地、城镇**场景，不在 73 Easting。

## 三、建议的推进顺序

| 步 | 内容 | 工作量 | 收益 |
|---|---|---|---|
| **1** | 接现有地形表 + LOS + cov/con | 0.5–1 天 | 沙暴探测对齐、直射有掩体减益 |
| **2** | 手工标注 73 Easting 地图 | 1 天 | 战例可解释，wadi 战术出现 |
| 3 | 真实高程（AWS 瓦片） | 2–3 天 | 山地/城镇场景；沙漠收益低 |

**先做 1，再决定要不要 2。** 第 2 步需要你先找到一张带网格的 73 Easting 战斗示意图。

## 四、接口设计（第 1 步就会定下来）

```js
// sim/kernel/terrain.js（新）
genMap({ type, cols, rows, seed })   → map
cellAt(map, c, r)                    → { t, elev, ... }
terrainOf(map, c, r)                 → TERRAIN 项
concealOf(map, c, r)                 → con
coverOf(map, c, r)                   → cov
los(map, a, b)                       → boolean   // 用 blk + elev
```

世界对象加 `map` 字段；`world.cellAt(c,r)` 转发即可。

## 五、需要你确认的两件事

1. **73 Easting 的战斗示意图**：有没有现成的（CALL 报告、战史书插图、维基地图）？
   有的话第 2 步就能直接开工；没有的话先做第 1 步，用程序化沙漠地图。
2. **要不要真实高程**：如果只关心 73 Easting（沙漠），建议不做；
   如果以后要跑山地/城镇场景，值得做。

## 六、一句话

**卫星地形不是必需品。先把现有的地形表接进来（半天），
再用一张战斗示意图手工标注 73 Easting（一天），比找 30 m DEM 划算得多。**
