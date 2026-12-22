# -*- coding: utf-8 -*-
"""把主炮换成按型号区分的弹种（只改武器数组里的第一个名字，不动 id）。"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"

ASSIGN = {
    "us_m1a2sep3": "M829A3 120mm",
    "us_m1a2c": "M829A3 120mm",
    "us_m1a2sep4": "M829A3 120mm",
    "us_m1a2d": "M829A3 120mm",
    "us_m1a2_tusk": "M829A2 120mm",
    "us_m1a2sep2": "M829A2 120mm",
    "us_m1a1sa": "M829A2 120mm",
    "us_m1a1fep": "M829A2 120mm",
    "ru_t90m": "3BM59 125mm",
    "ru_t90m_2023": "3BM59 125mm",
    "ru_t72b3": "3BM46 125mm",
    "ru_t72b3m": "3BM46 125mm",
    "cn_99a": "三期弹 125mm",
    "cn_99a2": "三期弹 125mm",
    "cn_99a_urban": "三期弹 125mm",
    "cn_96a": "二期弹 125mm",
    "cn_96b": "二期弹 125mm",
}

lines = open(UN, encoding="utf-8").read().split("\n")
changed = []
for i, line in enumerate(lines):
    for uid, target in ASSIGN.items():
        if not line.startswith("['" + uid + "',"):
            continue
        m = re.search(r"\],(\['[^\]]+\])", line)   # 紧跟在装甲数字数组之后的武器数组
        if not m:
            continue
        weapons = m.group(1)
        first = re.search(r"'([^']+)'", weapons).group(1)
        if first == target:
            continue
        new = weapons.replace("'" + first + "'", "'" + target + "'", 1)
        lines[i] = line.replace(weapons, new, 1)
        changed.append("%s: %s -> %s" % (uid, first, target))
        break
open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))

print("改挂 %d 个：" % len(changed))
for c in changed:
    print("  " + c)