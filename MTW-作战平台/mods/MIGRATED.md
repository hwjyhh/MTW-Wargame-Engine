# 已迁入核心的机制 mod

以下旧 mod 目录已从仓库移除；`mods/index.json` 已不再加载它们，
运行时规则改由 `js/systems/mechanics.js` + `js/kernel/mechanics.js` 提供。

| 旧 mod | 现在的开关 |
|---|---|
| `advanced-combat` | 烟幕 / 压制 / 火炮散布 / 徐进弹幕 |
| `tank-damage` | 坦克部位 / 多血量 / 多弹种 / 炮塔惩罚 |
| `artillery-protocol` | 火炮架设 |
| `urban-destruction` | 城市视野 / 重火力废墟 |
| `air-superiority` | IADS / 反辐射 / 空袭拦截 |
| `logistics` | 燃油 |
| `logistics-system` | 燃油（高级补给后勤，原为 defaultOff） |
| `c2-morale` | 指挥部被毁 / 包围投降 |
| `realistic-vision` | 真实视野 |

开关在作战推演 / WE-GO / 沙盒左侧「机制」页，写入 `localStorage.mtse_mechanics`。
`classic` 预设会全部关闭，回到这些 mod 加入之前的行为。