# MTW 核心内核（四层解耦版）

从 MTW 8.0 试验版里抽出来的**核心机制层**，可以脱离游戏单独运行、单独测试、单独移植。

- 无全局变量（不读 `G` / `window` / `document`）
- 无副作用（入参冻结，结果 `return` 新对象）
- 无 `Math.random()`（随机数由参数注入，同种子结果完全一致）
- 纯 JS，零依赖，浏览器当 `<script>` 用、Node 直接 `require`

> 这是"能算的部分"。渲染（Canvas）和交互（面板/弹窗）留在原游戏里，通过 `js/adapters/bridge.js` 对接。

---

## 先打开看一眼

双击 **`index.html`**（或拖进浏览器）。不用服务器、不用构建、不用联网。

左栏是 14 个内核模块和各自导出的函数；右栏是固定种子的无头推演输出 ——
地形、视线、寻路、对射、电子战、导弹制导，一次跑完。每次刷新结果**完全一致**，
因为内核里没有任何 `Math.random()`，随机源都是注入的。

命令行等价操作：

```bash
npm run demo              # 同一份 demo/sim.js，输出到终端
npm run browser           # 检查浏览器路径（脚本存在性 + 全局注册 + 推演可跑）
```

---
## 快速开始

```bash
npm test        # 139 条断言 + 6038 次等价性对比 + 2100 次接线对账 + 分层/重复检查
npm run demo    # 无头推演：地形 → 视线 → 寻路 → 对射，打印报表
```

`npm run demo` 的输出长这样：

```
=== 地形（# 山脊  . 平地）===
 0 ...............###..............
 6 ................................   ← 隘口
 7 ................................

=== 视线 ===
  穿过隘口 (1,7)→(30,7)  →  通视
  正对山脊 (1,2)→(30,2)  →  被挡   遮挡点=(15,2)

=== 寻路（履带车）===
  沿隘口直行：代价 29.0  步数 30
  从北侧绕隘口：代价 34.0  步数 35
  绕路多花 17% 的行动力

=== 对射 ===
  弹种            面     θ     视厚   有效   穿深   档位       剩余   部位
  APFSDS 打正面    front   33°  1533mm 1284mm   680  none          0mm  -
  APFSDS 打侧面    side     0°   378mm  298mm   600  penetrate   302mm  hull
  APFSDS 俯射顶甲   top     24°   579mm  456mm   641  penetrate   185mm  gun
```

---

## 目录

```
js/kernel/types.js       C++ struct 的 JS 模拟（冻结结构体 + 种子随机）
js/kernel/hexgeo.js      六角格几何 + 三维命中法线（面选择/倾角/视厚倍数）
js/kernel/armor.js       装甲穿深全链路：分层→转正→跳弹→档位→部位→乘员
js/kernel/los.js         3D 视线遮挡（只吃 height[]）
js/kernel/pathfind.js    A*（代价函数外部注入，六角运算复用 hexgeo）
js/kernel/movecost.js    坡度 → 行动力（履带/轮式/徒步/空中）
js/kernel/gunnery.js     命中率 + 主动防护（APS/反应装甲），1600 次等价性对比通过
js/kernel/spotting.js    探测视程 / 可见性 / 电子战结算，1320 次等价性对比通过
js/kernel/missile.js     导弹参数 / 比例导引 / 燃料衰减 / 拦截概率 / NEZ
js/kernel/area-fire.js   区域射击结算（中心加成、误伤折扣、压制士气）

js/state/eventbus.js     事件总线（15 个事件名，实例化，不挂全局）
js/state/store.js        单向数据流状态容器（深度冻结，dispatch 唯一入口）

js/adapters/bridge.js    唯一读 G / 单位对象的接缝：翻译 → 调 kernel → 返回

tools/verify.js          139 条 console.assert 单元测试
tools/equivalence.js     射击等价性回归（对照 fixtures/combat-legacy.js）
tools/equivalence-spotting.js  探测/电子战等价性回归（对照 fixtures/visibility-legacy.js）
tools/equivalence-salvo.js     导弹/区域射击等价性回归（1922 次）
tools/fixtures/          逐字照抄的老实现，作为对比基线
tools/check-layers.js    分层依赖扫描（Core 里禁止 window/DOM/Math.random）
demo/sim.js              无头推演，证明整个栈可以脱离浏览器运行
docs/架构.md                      设计说明、依赖矩阵、迁移顺序、Worker 协议、C++ 对照
docs/装甲对抗机制代码索引.md      原游戏里装甲相关代码的逐条索引（file:line）
```

---

## 四条硬约束怎么落地

| 约束 | 实现 | 怎么验证 |
|---|---|---|
| 无全局依赖 | 地形/单位/配置全走参数 | `check-layers.js` 扫到 `window.` 直接报错 |
| 无副作用 | 构造器 `Object.freeze`，函数内只读 | 测试里比对 `JSON.stringify(input)` 前后 |
| 结果靠 return | 全部返回新对象，不写回入参 | `console.assert(r !== input)` |
| 可复现 | `Math.random` 换成注入的 `rng` | 同 `mulberry32(seed)` 两次逐字段相等 |

```js
// 这就是全部用法
const r = MTW_KERNEL.armor.resolveHit({
  projectile: types.makeProjectile('APFSDS', 600, 120),
  face:       types.makeArmorFace(1000, 550, 450, 200),
  opt:        types.makeArmorOption({ addArmor: 150, era: 2, spall: true }),
  geom:       types.makeHitGeom('front', 33, 1.19, 0),
  flags:      { ricochet: true, layers: true },   // 11 个开关，可关
  rng:        types.mulberry32(2024)
});
// → { tier, dmg, residual, stoppedBy, layerLog, part, crewWounded, ... }
```

---

## 数据结构（C++ 对照）

```js
ArmorFace   { f, s, t, b }                     // mm
ArmorOption { addArmor, era, spall, autoloader, layers? }
Projectile  { ammo, pen, caliber }
HitGeom     { face, thetaDeg, mult, cosInc, elevAngle }
TerrainField{ cols, rows, hexM, height[] }     // height 行优先，单位 m
```

```cpp
struct ArmorFace  { float f, s, t, b; };
struct ArmorOption{ int addArmor, era; bool spall, autoloader; };
struct Projectile { AmmoType ammo; float pen, caliber; };
struct HitGeom    { Face face; float thetaDeg, mult, cosInc, elevAngle; };
struct TerrainField { int cols, rows; float hexM; const float* height; };
```

---

## 接回游戏（三行）

```html
<script src="js/kernel/types.js"></script>      <!-- 六个 kernel 文件 + state 两个 -->
<script src="js/state/armor.js"></script>
<script src="js/adapters/bridge.js"></script>
```

然后：

```js
const report = MTW_ADAPTER.bridge.resolveShot(weapon, target, {
  pTarget: unitWorldPos(target), pAtk: unitWorldPos(attacker),
  facing: target.facing, armorAt
});
```

`bridge` 不写回单位，怎么用由调用方决定 —— 所以可以平滑替换老的结算逻辑。

---

## 迁移进度

| 原件（游戏里） | 迁到包里 | 状态 | 验证方式 |
|---|---|---|---|
| `js/systems/ballistics.js` 装甲结算 | `js/kernel/armor.js` | ✅ | 47 条断言 + 与老实现逐字段对齐 |
| `js/systems/combat.js:9` 命中率 | `js/kernel/gunnery.js` | ✅ | **1600 次等价性对比，偏差 0** |
| `js/systems/combat.js:98` 主动防护 | `js/kernel/gunnery.js` | ✅ | 同上（含拦截弹计数不改入参） |
| `js/systems/elevation.js` 视线 | `js/kernel/los.js` | ✅ | 平地/山脊/高地三种场景 |
| `js/systems/movement.js` 内置 A* | `js/kernel/pathfind.js` | ✅ | 直行/绕墙/全封死 |
| `js/systems/elevation.js` 坡度代价 | `js/kernel/movecost.js` | ✅ | 上坡/下坡/轮式不可通行/空中 |
| `js/systems/visibility.js` 探测与干扰 | `js/kernel/spotting.js` | ✅ | **1320 次等价性对比，偏差 0** |
| `js/systems/missiles.js` 制导/拦截 | `js/kernel/missile.js` | ✅ | **1922 次等价性对比，偏差 0** |
| `js/systems/area-fire.js` 格循环 | `js/kernel/area-fire.js` | ✅ | 同上 |
| `js/systems/engineer.js` 工兵规则 | `js/kernel/engineer.js` | ✅ | 四种行动 × 随机场景，成功/失败/消耗/结果全等 |
| `js/systems/terrain.js` 生成与地块代价 | `js/kernel/terrain.js` | ✅ | 7 种地形 × 3 个种子，逐格比对；代价 400 次 |
| `js/systems/ballistics.js` 弹种/开关 | `js/kernel/ballistics.js` | ✅ | 15 种弹 × 9 种武器类型 |
| `js/systems/elevation.js` 高程查询 | `js/kernel/elevation.js` | ✅ | DEM 采样/遮蔽衰减 300 次 |
| `js/render/*` `js/ui/*` | — | ❌ 不移 | 依赖 DOM，属于渲染层/交互层 |
### 已经接回游戏

内核不是摆设：`mtw8.0试验` 里下面这些函数**已经改成一行调内核**，原公式删除。

| 文件 | 换成 | 说明 |
|---|---|---|
| `js/systems/combat.js` `hitChance` | `MTW_ADAPTER.game.hitChance(MTW_HOST, …)` | 67 行 → 2 行 |
| `js/systems/combat.js` `applyProtection` | `…applyProtection(…)` | 拦截弹仍写回 `target.apsShots` |
| `js/systems/engineer.js` 四个行动 | `MTW_ADAPTER.game.engineer*` | 规则在内核，日志/特效留在原函数 |
| `js/systems/terrain.js` `moveCost` | `…tileCost(…)` | 15 行 → 2 行 |
| `js/systems/elevation.js` `demAt / cellElevM / cellBlockM / canopyAtten` | `…` | DEM 采样与遮蔽衰减 |

接线的依据是 **2100 次对账**，不是"看着一样"：

```bash
node tools/equivalence-wiring.js "<旧版备份游戏目录>"
# 加载真实游戏源码（node:vm），旧函数 ↔ 新内核逐字段比：
#   hitChance 800 · applyProtection 400 · 工兵 200 · 地块代价 300 · 高程 400
#   通过 2100 / 2100
```

对账跑的是**备份目录**里的旧代码，所以它始终是真·老实现，不会跟着接线一起被改掉。

游戏侧新增三个文件：

| 文件 | 作用 |
|---|---|
| `js/adapters/game.js` | 游戏对象 → 内核入参的翻译（包里的同一份） |
| `js/adapters/mtw-host.js` | 把 `G / TERRAIN / cellAt / hexDist / DEM` 包成 host |
| `docs/tools/_mtw-boot.js` | 让老测试脚本也能加载内核 |

同步命令：`npm run patch:game`（幂等，已换过的会跳过）。
`index.html` 里 14 个 `js/kernel/*.js` 是从本包复制过去的 —— **改内核后要重新复制**。

"等价性对比"不是口号，是真的两条路径各算一遍：

```js
// tools/equivalence.js
const oldP = legacy.hitChance(shooter, target, weapon, dist);   // 逐字照抄的老实现
const newP = gunnery.hitChance({ shooter: {...}, target: {...}, weapon, terrain, ctx });
if (Math.abs(oldP - newP) < 1e-12) pass++;
```

800 个随机场景（固定种子）× 2 项 = 1600 次，**最大偏差 0.00e+0**。
## 这个包里**没有**什么（以及为什么）

| 没放进来 | 原因 |
|---|---|
| Canvas 渲染（`js/render/*`） | 依赖 DOM，属于渲染层，搬进来反而制造新的耦合 |
| 面板/弹窗（`js/ui/*`） | 同上，属于交互层 |
| 地图生成器 / DEM 加载 | 属于数据准备，不进内核；内核只认 `height[]` |
| mod 系统 | 是热补丁机制，与内核无关；内核的 11 个开关已经覆盖了机制可选 |

内核只做一件事：**输入纯数据，输出纯结果**。谁把它画出来、谁把它记下来，都不归它管。

---

## 下一步（可选）

1. **接回游戏**：`combat.js` 的命中结算改调 `bridge.resolveShot`（先写新旧等价性对比脚本）
2. **搬进 Worker**：`postMessage({op:'resolveHit', payload})`，`height` 用 `Float32Array` 走 Transferable
3. **平移 C++**：`types.js` 里每个 `makeXxx` 注释就是 struct 定义，`armor.js` 是纯函数，直接照抄