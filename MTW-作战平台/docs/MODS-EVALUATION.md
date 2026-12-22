# Mod 内容评估：哪些机制与补丁应当并入内核

> 前提：桌面冗余平台副本已归档清理（见文末）。
> 判断标准沿用《装备与挂件系统设计》：机制只应有一份实现；能被数据表达的（口径、参数、套餐）不要写成代码覆盖。

## 一、扫描结果（35 个 mod，`tools/scan_mods.py`）

按“是否覆盖核心函数”分类，覆盖 = `api.override('xxx')`，这类 mod 会替换全局函数，最容易和内核打架。

| mod | 行数 | 覆盖的核心函数 | 性质 |
|---|---|---|---|
| tank-damage | 394 | `computeDamage` `hitChance` | **机制**（多部位伤害 + 自行补弹种） |
| advanced-combat | 267 | `canAreaFire` `executeAreaFire` `endTurn` `hasLOS` `hitChance` `resolveShot` | **机制** |
| realistic-vision | 213 | `canSee` `sensorRange` | **机制**（视野/传感器） |
| ai-advanced | 447 | `executeAreaFire` `hitChance` `runAI` | 机制（AI，默认关闭） |
| air-superiority | 69 | `canSee` `orderFire` `resolveShot` | **机制**（制空判定） |
| c2-morale | 51 | `endTurn` | **机制**（指挥链断链 → 士气/mp 惩罚） |
| logistics-system | 272 | `draw` `endTurn` `performMove` `spawn` `updateUI` | 机制（补给） |
| logistics | 51 | `endTurn` `performMove` | 机制（简化补给） |
| artillery-protocol | 92 | `orderFire` `performMove` `updateUI` | 机制（火炮指挥延迟） |
| urban-destruction | 50 | `executeAreaFire` `sensorRange` | 机制（地形破坏） |
| auto-combat-turning | 228 | `tickMovement` `spawn` `handleClick` | 机制+表现（自动开火、平滑转向） |
| battalion | 259 | `generateDeploy` | 编制/部署 |
| advanced-warfare | 500 | `generateDeploy` | 部署扩展 |
| real-terrain | 109 | `genMapByType` | 地形生成（DEM） |
| true-range | 294 | `draw` `updateUI`（并直接改 `UNIT_DEFS` 射程） | **数据标定** |
| armor-mechanics | 181 | 无（改 `MTSE_BAL.FLAGS` 开关） | **配置开关** |
| save-fix | 160 | `doLoad` | **纯补丁** |
| llm-ai | 1938 | `handleClick` `initGame` | AI 指挥官（核心已有 agent） |
| 其余 17 个 | — | 无覆盖 | UI / 阵营 / 剧本 / 工具 |

## 二、结论：先并入内核的六类

### P0｜纯补丁与标定（低风险，收益直接）

1. **save-fix**（`doLoad` 防崩溃）——这是 bug 修复，不该以 mod 形式存在；并入 `js/game/save.js` 或加载逻辑。
2. **true-range**——它做的是“把武器射程改成真实值”，本质是**数据标定**，应在 `data-weapons.js` 里定值，
   由内核直接使用，而不是 mod 启动时改 `UNIT_DEFS`。现状：裸平台主炮 9 格、加载后 30 格，同一份数据两个口径。
3. **armor-mechanics**——它不实现机制，只是把 ballistics 的 11 个开关做成面板。开关应进内核配置（`CFG`/flags），
   面板留在 mod 或 UI。

### P1｜伤害模型（与内核重复，必须先统一）

4. **tank-damage**：自己实现了部位伤害、乘员伤、跳弹，并**自建弹种** `120mm APFSDS 850`、`125mm APFSDS 900`。
   而内核 `js/kernel/armor.js` 已有 `allocatePart / crewCasualty / ricochetCheck`，单位表里 M256 又是 780。
   → 三套数字（780 / 850 / 900）并存，这是当前最该收敛的冲突。并入内核时以“内核部位模型 + 一份弹种表”为准。

### P2｜观察链（决定命中与先敌发现）

5. **realistic-vision**：给出按兵种的基准视距（步兵 11 格、装甲 22 格、直升机 35 格、飞机 50 格），
   覆盖 `canSee` / `sensorRange`。这正是《装备与挂件》里“传感器挂件四参数”的雏形——
   应进内核 `js/kernel/spotting.js`，参数表进挂件数据，而不是覆盖全局函数。
6. **air-superiority**：制空判定覆盖 `canSee` / `resolveShot`，与观察链同源，一并处理。

### P3｜指挥、士气、后勤

7. **c2-morale**：指挥单位被击毁 → 同阵营 mp 减半、士气 -3、AI 强制撤退。属于内核状态转移，不该挂 `unitKilled` 钩子改全局。
8. **logistics-system / logistics**：补给与消耗，两个 mod 功能重叠，先合并成一份内核机制。
9. **artillery-protocol**：火炮指挥延迟，属于“发现-决策-开火”链条的耗时，应进内核时间推进。

### P4｜生成与编制（与挂件/套餐模型同源）

10. **battalion / advanced-warfare**：`generateDeploy` 的编制与部署规则，应进 `js/core/formations.js`，
    编制表做成数据（对应挂件设计里的“套餐”）。
11. **real-terrain**：DEM 驱动地形生成，属于内核 `terrain.js` 的可选输入；DEM 文件本身作为数据资产。
12. **urban-destruction**：地形破坏 + 传感器衰减，内核已有 `terrain` 与 `area-fire`，可合并。

## 三、留在 mod 层的东西

| 类别 | mod | 理由 |
|---|---|---|
| UI/表现 | radar、electronic-warfare、hide-radar-visual、nato-symbols、tactical-manual、db-advanced、situation-awareness、replay-tools、terrain-enhance、terrain-editor-patch、unit-deleter、mod-manager | 只读快照、只画不改状态 |
| 内容 | africa、ukraine、base-advanced、mission-valley、ultimate-upgrade | 阵营/剧本，不改变规则 |
| AI | ai-advanced、llm-ai | AI 属于编排层；核心已有 `js/agent/`，不重复造 |

## 四、并入内核的顺序与验收

| 阶段 | 内容 | 验收 |
|---|---|---|
| 0 | 清理冗余平台副本 | 桌面只剩 `MTW-作战平台`（已完成） |
| 1 | save-fix、true-range、armor-mechanics 开关 | 裸平台射程与游戏一致（30 格）；存档损坏不再崩；selftest 8 项通过 |
| 2 | tank-damage → 内核部位模型 + 单一弹种表 | 部位伤害结果与旧 mod 基本一致；三套穿深数字收敛为一套并注明出处 |
| 3 | realistic-vision、air-superiority → kernel/spotting | 1/2/3 km 命中率曲线可复现；先敌发现顺序与 73 Easting 定性一致 |
| 4 | c2-morale、logistics、artillery-protocol | 指挥链断链、补给耗尽、火力延迟三项可单独触发并观测 |
| 5 | battalion、real-terrain、urban-destruction | 部署与地形生成结果可复现；DEM 缺失时回退原逻辑 |

每阶段的硬要求：**并入后删除对应 mod 的 override**，不允许两套实现并存（否则又回到 ballistics.js 那种“改一处要改两处”的状态）。

## 五、与挂件设计的接口

内核化之后的落点，正好是挂件模型的三层：

```
平台 platform        车体五面基甲、乘员、挂点布局
挂件 weapon          弹种（穿深/射程/射速）—— 取代 tank-damage 自建弹种
挂件 sensor          CAT_BASE_SIGHT 那类视距表 —— 取代 realistic-vision 的覆盖
挂件 protection      爆反/APS/附加装甲 —— 取代 armor-mechanics 的开关
挂件 power           功率/传动 —— 目前完全没有
套餐 package         编制与改装 —— 取代 battalion/advanced-warfare 的部署逻辑
```

也就是说：**mod 里那些“覆盖核心函数”的代码，绝大多数是在替数据层干活**。把它们搬进内核，等于把散在代码里的数值收回到数据表里。

## 六、风险与标注

- 风险 1：`api.override` 之间**顺序敏感**（后加载覆盖前者）。并入时必须确认当时的加载顺序与生效版本，否则行为会变。
- 风险 2：tank-damage 自建弹种（850/900）与单位表（780）冲突，合并前必须先定“弹种表以谁为准”，这一步依赖公开资料（见 [DATA-CHECK-ARMOR.md](DATA-CHECK-ARMOR.md)）。
- 风险 3：realistic-vision 的视距是**格数**（1 格 = 100 m），与 `true-range` 的米制标定存在量纲冲突，合并时要统一到米。
- 标注：本文的 mod 规模、覆盖函数均来自脚本实测，可复现；优先级是工程判断，不是实测结论。

---

## 附：桌面清理记录（2026-11-18）

| 项 | 结果 |
|---|---|
| 归档 | `桌面\MTW-旧备份_20261118.zip`（31.6 MB，3951 条目） |
| 已删除 | 6 个 `MTW-作战平台_backup_*` + `mtw8.0试验`（共 7 个目录） |
| 保留 | `MTW-作战平台`（738 文件 / 49.2 MB）、`MTW-核心内核`（0.4 MB，未动，待确认是否还需要） |
| 校验 | 压缩包内含各备份的 `js/game/init.js`、以及备份独有的 3 个 mod（`no-radar`、`no-electronic-warfare`、`traditional-war`） |