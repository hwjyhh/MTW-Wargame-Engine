# 验证测试怎么跑（2026-11-19）

## 一、总体结构

三层：**无头环境 → 机制调用 → 统计判定**

```
tools/headless/env.js        用 vm.createContext 造一个没有浏览器的运行环境
        ↓                     加载 js/**（顺序在 FILES 里定死）+ 可选 mods/**
tools/eval/*.js              每个脚本：建场景 → 调引擎函数 → 跑 N 次 → 打印统计
        ↓
node tools/eval/xxx.js       输出表格/断言，人工看数字是否在预期区间
```

## 二、无头环境做了什么

| 能力 | 说明 |
|---|---|
| 加载顺序 | `env.js` 的 `FILES` 数组按游戏 `index.html` 的顺序加载 `js/core`、`js/kernel`、`js/systems`、`js/game` |
| DOM 桩 | 没有真实浏览器，用最小桩替换 canvas/DOM，使引擎能跑到 `updateUI` 而不崩 |
| 随机数 | `mulberry32(seed)` 替换 `Math.random`，**同种子完全可复现** |
| 开关注入 | `createEnv({flags: {'armor.layer_trial': false}})` 写入 localStorage 的 `mtse_flags` |
| mod 注入 | `createEnv({mods: ['true-range']})` 额外加载 `js/mod/api.js` 与 `mods/<id>/mod.js` |
| 取值 | `e.run('DEF_BY_ID["cn_99a"]')` 读任意词法作用域里的变量或函数 |

## 三、六类脚本与各自的判定方式

### 1. 结构性自检（每次改动后必跑）

```
node tools/eval/selftest.js
```

8 项断言：结果结构完整、有决策轨迹、**同种子可复现**、不同种子有差异、回合数受上限约束、
WE-GO 可跑通、WE-GO 同种子可复现、双方都能下命令。判定：8/8 通过。

### 2. 数值探针（看单个机制算出来的数）

| 脚本 | 看什么 |
|---|---|
| `probe-shot.js` | 一次 `resolveShot` 的完整返回 |
| `probe-damage.js` | 穿深/装甲比 → 平均伤害（动能弹与化学能弹分开） |
| `probe-protection.js` | APS/爆反：该拦的要拦，不该拦的（动能弹）必须为 0 |
| `armor-audit.js` | 全表装甲值与来源计数（`--known` 只列已知项） |
| `armor-compare.js` | 两辆车间面装甲区间比较，显著重叠时明确说"不可判定" |

### 3. 机制 A/B（开/关同一开关比结果）

| 脚本 | 对照 |
|---|---|
| `armor-trial-test.js` | `armor.layer_trial` 开/关两套装甲值 |
| `side-split-test.js` | `armor.side_split` 打开但数据不全时必须回退 |
| `range-migrate-test.js` | `weapon.true_range` 开/关的射程 |
| `mod-ab.js` | 裸平台 vs 加载 mod |
| `cep-condition-test.js` | 射击条件系数：默认必须是 1.0 |

### 4. 场景复刻（战例）

```
node tools/eval/73easting.js --runs 10 [--weather sandstorm] [--attenuation] [--red ru_t72b3]
```

不问"复刻 57:0"，而是量化**谁先发现谁、在多少距离首次开火**。当前基线：蓝 25 格 / 红 23 格，
击毁 28:0，先发现蓝 19 格 / 红 5 格（沙暴+衰减开启时不对称最明显）。

### 5. 报告复核（对外数字的四种口径）

```
node tools/eval/verify-report.js --case pen|ricochet|duel|curve [--runs 1000] [--dist 10] [--mods true-range] [--legacy]
```

| case | 输出 |
|---|---|
| `pen` | 命中率、被拦截率、平均伤害、击毁需发数 |
| `ricochet` | 未击穿档的伤害与跳弹 |
| `duel` | 单挑回合数与胜率 |
| `curve` | 命中率随距离的曲线 |

`--legacy` 会关闭 `armor.layer_trial`，用来复核试验版装甲的影响。

### 6. 数学与等价性校验（不跑引擎博弈）

| 脚本 | 校验对象 |
|---|---|
| `pilot-equivalence.js` | 挂件合成单位 vs 迁移前快照，逐字段比对 |
| `ammo-consumption.js --check` | 弹药消耗式 vs 1918 年表 |
| `area-fire-test.js` / `area-adjust-test.js` / `area-mlrs-test.js` | 面杀伤命中率、修正射击、火箭炮散布 |
| `sensor-weather-test.js` | 各天气下的有效视距矩阵 |
| `gun-round-test.js` / `hp-crew-test.js` | 炮弹拆分、乘员与耐久分离 |

## 四、判定标准从哪来

多数脚本**没有硬断言**，靠人工比对预期区间；明确写进代码的阈值只有少数：

| 项 | 阈值 | 出处 |
|---|---|---|
| `selftest` | 8/8 | 结构正确性 |
| 命中率 1 km / 2 km | ≥70% / ≥30% | 早期评估约定（已按士气 bug 修正后复核） |
| 73 Easting | 蓝 28:0、先发现 19 vs 5 | 战例对照目标，非硬性通过线 |
| `pilot-equivalence` | 全部字段一致（已知改动白名单） | 迁移等价性 |

## 五、当前缺什么

1. **没有 CI/自动回归**：每次改动后靠人工跑几条命令、人工比对数字；
2. **没有基线快照对比**：`03_试验结果/` 里是人工挑选保存的结果，不是每次自动生成的基准；
3. **统计口径不统一**：有的脚本跑 1000 次、有的跑 10 次，置信区间没标注。

如果要补，最小可用方案是：把上面 8 条命令串成一个 `tools/eval/regress.js`，
输出统一的 JSON（指标 + 期望区间），失败即非零退出——这样每次改完只跑一条命令。
