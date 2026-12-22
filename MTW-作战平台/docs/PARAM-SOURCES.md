# 参数与出处清单

规则：任何进入计算模型的常数，必须能指到一份可查的资料。找不到出处的写成显式参数并标 `TODO(出处)`。

## 标注规则（2026-11-18 起全项目统一）

| 标记 | 含义 | 处理 |
|---|---|---|
| **未验证** | 有推导路径，但缺一手来源（如由其他型号按比例反推） | 可以进代码，但必须带注释与开关；不得当作结论引用 |
| **未定** | 多个来源互相冲突，尚未裁决 | 取区间或中值，写明冲突双方；不得只写一个数 |
| **TODO(出处)** | 完全没有来源 | 不参与计算，或参与但默认关闭 |

每份文档、每条数据、每处代码注释都必须能对上这三种状态之一，不允许"看起来合理就默认对"。

## 一、已标定（有出处）

### 1. 爆反等效防护（js/kernel/armor.js `ERA_EQUIV`）

| 等级 | 对破甲弹（chem） | 对动能弹（kin） | 出处 |
|---|---|---|---|
| 1（轻爆反，Kontakt-1 / Blazer） | 400 mm RHA | 0 | McLeod《Modern Explosive Reactive Armours》：一代轻爆反对大口径破甲弹产生 350–400 mm RHA 防护，仅对破甲弹有效 |
| 2（Kontakt-5） | 600 mm RHA | 250 mm RHA | NII Stali 公布值（Fofanov 收录）：附加防护 vs APFSDS 250 mm、vs HEAT 600 mm；McLeod 独立估算 APFSDS 损失约 38% 穿深、约合 300 mm |
| 3（Relikt 及以后） | 600 mm | 250 mm | **TODO(出处)**：无可靠公开数据，暂按 Kontakt-5 |

- [Kontakt-5 ERA（含 NII Stali 数据）](http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/EQP/kontakt5.html)
- [Modern Explosive Reactive Armours, Robb McLeod, 1998](http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/EQP/era.html)

实现要点：爆反按"等效 RHA"单独成层（`buildLayers` 里 push `kind:'era'`，`mm` 取 chem 等效、`eraKin` 取 kin 等效），
不再从名义厚度里按比例切分，也不再叠加概率拦截 —— 一块爆反只算一次。

### 2. APS 可拦截弹种（js/kernel/gunnery.js `APS_TYPES`）

| 结论 | 出处 |
|---|---|
| 现役 APS 的交战对象是 ATGM / RPG，拦截点在车体 10–15 m | [topwar：主动防护系统综述（2017）](https://es.topwar.ru/print:page,1,132056-kompleks-aktivnoy-zaschity-amerikanskaya-armiya-pokupaet-trophy-evropa-testiruet-sistemy.html)（引 Rafael/IMI/Norinc 资料） |
| 动能弹（APFSDS，1500+ m/s）不在现役 APS 能力范围内；Rheinmetall ADS 的试验原型曾成功命中穿甲弹，但"当前提出的 APS 方案不适合处理动能弹" | 同上 |

因此 `APS_TYPES` 取 `rpg / atgm / drone / mortar / howitzer / mlrs`，去掉 `cannon`、`manpads`、`sam`。

### 3. 未击穿不产生车体毁伤（`DMG.none = [0,0]`）

结构性修改：把既有"未击穿档 0.05–0.35"归零，未引入新常数。真实装备在非贯穿时仍可能有履带/观瞄损伤，
这部分应在"部件损伤"里单列，而不是用车体血量表达 —— 待补资料后单独做。

## 二、仍待标定（全部按新规则标注）

| 参数 | 位置 | 当前值 | 状态 | 需要的资料 |
|---|---|---|---|---|
| 爆反 3 级（Relikt）等效 | `ERA_EQUIV[3]` | 借用 Kontakt-5 | **未验证** | Relikt 试验报告 |
| APS 拦截概率 | `gunnery.js` `0.25 + 0.18×等级` | 经验式 | **未验证** | 厂商手册/试验数据 |
| 半穿透档伤害 | `combat.js` 0.6–1.6 | 1.1/发 | **未验证** | 非贯穿损伤研究 |
| 命中率距离曲线 | `gunnery.js` `hitChance` | 现公式 | **未验证** | 射击试验数据 |
| 光学沙暴衰减 0.30/km | `spotting.js` `WEATHER_TAU` | 0.30 | **未验证**（内部设计文档） | 大气光学试验 |
| 热像基准视距（美系） | `data-units.js` `sens.t` | M1A1=19 格、M1A2=25 格 | **未验证**（由 Agava-2 2.5 km ÷1.3 反推） | 一代 TIS / 二代 FLIR 的公开绝对距离 |
| M1A2 正面总防护 | `data-units.js` | 855（取自 750–960 中值） | **未定**（两来源差 28%） | 美方权威数字 |
| T-72B3 正面区间 | 同上 | 借 T-90 区间 540–760 | **未验证** | T-72B3 单独公开值 |
| 装甲 `armor.{f,s,t,b}` 口径 | `data-units.js` | 已声明为"基甲" | 已定（2026-11-18） | — |
| T-90M 基甲 | `ru_t90m` | 试验版 400（旧值 900 存 legacy） | **未定**（旧值与公开区间差一倍） | T-90M 分层报告 |

详细核对过程见 [DATA-CHECK-ARMOR.md](DATA-CHECK-ARMOR.md)、[SENSOR-EVIDENCE.md](SENSOR-EVIDENCE.md)、[ARMOR-LAYERS.md](ARMOR-LAYERS.md)。

## 三、数据口径问题（阻断项）

- 若为基甲：T-90M 900 明显偏高（公开含爆反才 540–760）；
- 若为含附加总值：代码里再叠爆反 250 就是数据层面的重复计算，等于把上次修掉的错误挪到了数据里。

在这一条定下来之前，本文档里与穿深/装甲相关的结论都只是**待修正状态**。

**（2026-11-18 已定）** 口径 = 基甲；并新增 `armorRange:[lo,hi]` 记录公开区间，
运行时仍用中值保证确定性，**比较大小必须用区间**（`tools/eval/armor-compare.js`）：

| 型号 | 中值 | 公开区间 |
|---|---|---|
| M1A2 SEPv3 | 855 | 750–960 |
| M1A1 SA | 760 | 680–880 |
| M1A1 FEP | 830 | 680–900 |
| ZTZ-99A | 765 | 630–900 |
| ZTZ-96B | 550 | 550 |
| T-90M | 650 | 540–760 |
| T-72B3 | 580 | 540–760（借 T-90 同族，未验证） |

**M1A1 FEP（830）与 99A（765）的 65 mm 差，落在两者区间内，不能判定谁更厚**——
这条已用工具验证并写进 [ARMOR-LAYERS.md](ARMOR-LAYERS.md)。

## 三、已知的模型边界问题

- 爆反计入正面/侧面/顶部，尾部与底部不计（数组通常不覆盖这两个面）。
- `armorAt(target, face, isTop, threat, noEra)`：`noEra=true` 时只返回基甲+附加装甲，
  供 `MTSE_BAL.resolveGeom` 使用（那里的分层模型自己加爆反层，避免重复计算）。