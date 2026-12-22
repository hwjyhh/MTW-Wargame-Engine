# 机制入核门槛（MECHANISM GATE）

> 本文件是**机制前置说明文档**：任何机制进内核之前，必须先在下面有自己的一节，
> 列出全部依据（编号 + 类型 + 链接/文件名），再做代码。没有这一节，不许入核。

## 规则（2026-11-18 定稿）

依据分五类：

| 代号 | 类型 | 说明 |
|---|---|---|
| A | 真实战例数据 | 具体战例 + 可量化数字 |
| B | 真实军方测验 | 试验报告、军方公布数据 |
| C | 公开规格 | 厂商手册、条令、公开技术资料；**行业资料也算 C，但单独成一条时需 ≥3 个独立来源** |
| D | 真实物理依据 | 可推导的物理/工程关系 |
| E | 实测结果 | 本项目 harness 的 A/B、probe 数据 |

判定：

1. **A–D 任意一条成立即可入核**。
2. **E 必须与 A–D 中至少一条同时成立**；只有 E 的，不入核。
3. **A–D 满足两条及以上 → 记为「可信」**；只满足一条 → 记为「基本」。
4. 依据必须**全部列出**（编号、类型、出处、链接或文件名），不许写"有资料"。
5. 入核后必须挂开关（`js/kernel/flags.js`），可关闭回基线；开关的 `sources` 与本节一一对应。

## 汇总

| 机制 | 开关 id | 依据类别 | 判定 | 默认 |
|---|---|---|---|---|
| 爆反等效防护 | `armor.era_equiv` | B + C + D | **可信** | 开 |
| APS 不拦截 APFSDS | `aps.no_cannon` | C（3 条行业资料） | **基本（通过）** | 开 |
| 未击穿不产生车体毁伤 | `damage.none_zero` | D | **基本（通过）** | 开 |
| 真实射程标定 | `weapon.true_range` | C（2 条） | **基本（通过，待迁移）** | 关 |

---

## 一、已入核机制

### 1. 爆反等效防护（`ERA_EQUIV`）— 可信（B+C+D）

| # | 类型 | 内容 | 出处 |
|---|---|---|---|
| 1 | B | Kontakt-5 附加防护：vs APFSDS 250 mm、vs HEAT 600 mm（NII Stali 公布值） | [Fofanov：Kontakt-5 ERA](http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/EQP/kontakt5.html) |
| 2 | B | 美军试验：装 Kontakt-5 的 T-72 对 M829 正面免疫（Jane's IDR 1997 引 Leland Ness） | 同上页面转载 |
| 3 | C | T-90 炮塔正面 540–760 mm vs APFSDS、首上 690 mm（含 K5） | [Fofanov：T-90 MBT](http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/MBT/t-90.html) |
| 4 | C | 一代轻爆反 350–400 mm RHA、仅对破甲弹有效 | [McLeod：Modern ERA](http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/EQP/era.html) |
| 5 | D | 抛板切割射流、长杆损失约 38% 穿深 | 同上（McLeod 分析） |
| 6 | E | `probe-damage`：0.59→0、0.61→1.09、1.11→3.21 | `tools/eval/probe-damage.js` |

判定：B+C+D 三类别 → **可信**　开关：`armor.era_equiv`（默认开）

### 2. APS 不拦截 APFSDS — 基本（C，3 条行业资料）

| # | 类型 | 内容 | 出处 |
|---|---|---|---|
| 1 | C | 环球时报/新浪 2021-02-17 引 Jane's：拉斐尔负责人明确表示 APS 挡不住 APFSDS；长杆初速 1800 m/s、存速 1500 m/s，超出 APS 计算与响应速度 | [新浪转载](http://finance.sina.com.cn/tech/2021-02-17/doc-ikftssap6156103.shtml) |
| 2 | C | 现役 APS 交战对象是 ATGM/RPG（10–15 m 拦截）；Rheinmetall ADS 原型曾命中穿甲弹，但"当前 APS 方案不适合处理动能弹" | [topwar 综述](https://es.topwar.ru/print:page,1,132056-kompleks-aktivnoy-zaschity-amerikanskaya-armiya-pokupaet-trophy-evropa-testiruet-sistemy.html) |
| 3 | C | Trophy 对高速 KE 弹能力弱；Iron Fist 以 KE 为目标，美陆军将其拦截率从约 50% 提到 70% | [乗りものニュース 2025-12](https://trafficnews.jp/post/611619/2) |
| 4 | E | `probe-protection`：cannon 0%、atgm 62%、rpg 75% | `tools/eval/probe-protection.js` |

判定：行业资料 3 条 → 计 C 一类 + E → **通过，基本**。
**已注明的例外**：Iron Fist 宣称对 KE 有部分能力（第 3 条），当前模型对全部 APS 一律不拦 APFSDS，属简化；若要区分，需给单位加 `apsType` 字段。

### 3. 未击穿不产生车体毁伤（`DMG.none = [0,0]`）— 基本（D）

| # | 类型 | 内容 | 出处 |
|---|---|---|---|
| 1 | D | 未穿透 → 无射流/杆体进入战斗室，无车体后效 | 装甲力学常识 + `kernel/armor.js` 分层模型 |
| 2 | E | `probe-damage`：0.59 档伤害 0.000（改前 0.20） | `tools/eval/probe-damage.js` |

判定：D + E → **通过，基本**。**缺口**：履带、观瞄、天线的非贯穿损伤未建模，代码注释已写明。

### 4. 真实射程标定（`true-range` 数据）— 基本（C，2 条）

| # | 类型 | 内容 | 出处 |
|---|---|---|---|
| 1 | C | 120mm 弹药体系与弹种（M829/A1/A2） | [FAS 120mm Ammunition](https://man.fas.org/dod-101/sys/land/120.htm) |
| 2 | C | T-90 主炮与观瞄识别距离 | [Fofanov：T-90 MBT](http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/MBT/t-90.html) |
| 3 | E | `mod-ab --mod true-range`：射程 9→30 格 | `tools/eval/mod-ab.js` |

判定：C + E → **通过，基本**。射程表已迁入 `js/core/data-range-true.js`（208 条），开关 `weapon.true_range` 默认**开**；
关闭后主炮回到 9 格。原 `mods/true-range` 只剩传感器标定部分，射程部分已冗余。

---

## 二、不入核（缺 A–D）

| 机制 | 现状 | 缺什么 |
|---|---|---|
| 多部位伤害（tank-damage） | 自建弹种 850/900 无出处，与单位表 780 冲突 | C：弹种穿深公开数据（≥3 条） |
| 真实视野（realistic-vision） | 仅 Fofanov 的 T-90 观瞄距离可作单车型依据 | C：全兵种视距表（≥3 条） |
| 指挥链（c2-morale） | 幅度无出处 | A：指挥车被毁后的组织崩溃数据 |
| 后勤（logistics、logistics-system） | 无消耗率 | C：条令消耗附表 |
| 火炮延迟（artillery-protocol） | 无时间线 | C：呼叫-首发时间 |
| 编制部署（battalion、advanced-warfare） | 无编制表 | C：公开 TO&E |
| 巷战破坏（urban-destruction） | 无战例数字 | A：格罗兹尼/摩苏尔复盘 |
| 制空判定（air-superiority） | 无防空包线 | C：厂商/条令 |
| DEM 地形（real-terrain） | C+D 有，E 未跑 | E：跑一次 A/B |

### 弹种穿深：已找到第 1 条来源（还差 2 条）

| # | 类型 | 内容 | 出处 |
|---|---|---|---|
| 1 | C(行业) | 3BM42 Mango：520 mm RHA（俄方口径）/ 440–460 mm（西方评估），60° 倾斜、2000 m；3BM44 Lekalo 650；3BM59 Svinets-1 740；3BM60 Svinets-2 640–660 | [Defence24，2020-01-22](https://defence24.pl/sily-zbrojne/rosyjskie-czolgi-z-nowa-amunicja-przeciwpancerna) |

**由此得到的结论**：tank-damage 里自建的 `125mm APFSDS = 900 mm` 高于上述任何公开值（最高 740），
`120mm APFSDS = 850` 也缺乏对应来源。**这两条数字不能进内核**，需等 M829 系列的公开数据补齐后再定。

---

## 三、每节固定格式（写代码前必须填）

```
### N. <机制名> — <可信/基本>（<类别组合>）

| # | 类型 | 内容 | 出处 |
|---|---|---|---|
| 1 | A/B/C/D | ... | 链接或文件名 |
| 2 | E | ... | 脚本名 |

判定：<类别统计> → <结论>　开关：<flags id>（默认开/关）　回归：<要跑的三件套>
```

## 四、执行约束

1. 先写本节，再改代码；顺序不许颠倒。
2. 判定为「不入核」的，代码里不许出现该机制的实现（包括注释掉的版本）。
3. 每次入核后跑三件套：`selftest`、对应 `mod-ab`、数值类 `probe`。
4. 依据来自行业资料时，必须凑满 3 条独立来源并逐条列链接。
5. 开关登记表在 `js/kernel/flags-registry.js`，与本文档逐条对应，不允许出现文档里没有的开关。