# -*- coding: utf-8 -*-
"""按弹种型号拆分主炮武器，并把具体型号挂到对应坦克上。

依据（2026-11-18 查证）：
  1. topwar 俄方分析：M829A2 740、M829A3 770–800（2000–2500 m）
  2. sohu 2018-12-22：M1A2 SEPv3 穿甲 780（M829A3/A4）；99A 700（三期弹）；96B 600（二期弹）；
     T-90AM 400/550–580/600（3BM42/42M/46）
  3. defence24 2020-01-22：3BM44 650、3BM59 740、3BM60 640–660（60°、2000 m）

只改数据，不改机制；未列出的单位保持原武器名。
"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

WP = "js/core/data-weapons.js"
UN = "js/core/data-units.js"

# 型号 -> (弹名, 穿深 mm, 备注)
NEW_ROUNDS = [
    ("M829A2 120mm", 740, "M829A2，topwar 2000–2500 m"),
    ("M829A3 120mm", 780, "M829A3，topwar 770–800 取 780；sohu 给 SEPv3 780"),
    ("3BM46 125mm", 600, "3BM46 Svinets，sohu 600"),
    ("3BM59 125mm", 740, "3BM59 Svinets-1，defence24 740"),
    ("三期弹 125mm", 700, "国产三期弹，sohu 99A 700"),
    ("二期弹 125mm", 600, "国产二期弹，sohu 96B 600"),
]

# 单位 -> 弹名（只替换第一件武器）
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

w = open(WP, encoding="utf-8").read()
added = []
for name, pen, note in NEW_ROUNDS:
    if ("'" + name + "'") in w:
        continue
    line = "W('%s','cannon',9,%d,.82,2,42);   // %s\n" % (name, pen, note)
    # 插在 M256A1 之后
    anchor = "W('M256A1 120mm','cannon',9,780,.82,2,42);"
    idx = w.index(anchor) + len(anchor)
    w = w[:idx] + "\n" + line.rstrip() + w[idx:]
    added.append(name)
open(WP, "w", encoding="utf-8", newline="\n").write(w)

u = open(UN, encoding="utf-8").read()
changed = []
lines = u.split("\n")
i = 0
while i < len(lines):
    line = lines[i]
    m = re.search(r"\['([a-z0-9_]+)',", line)
    if m and m.group(1) in ASSIGN:
        uid = m.group(1)
        target = ASSIGN[uid]
        # 只替换该行第一个武器名（形如 ['旧武器','新单位… 之后的第一段引号）
        wm = re.search(r"\[\[?'([^']+)'", line)
        if wm and wm.group(1) != target:
            line = line.replace("'" + wm.group(1) + "'", "'" + target + "'", 1)
            lines[i] = line
            changed.append(uid + " -> " + target)
    i += 1
open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))

print("新增弹种 %d 个：%s" % (len(added), ", ".join(added) or "（已存在）"))
print("改挂单位 %d 个：" % len(changed))
for c in changed:
    print("  " + c)