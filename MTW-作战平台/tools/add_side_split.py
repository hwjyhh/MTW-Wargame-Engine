# -*- coding: utf-8 -*-
"""侧面拆分：给艾布拉姆斯填车体侧面（公开 240–250），炮塔侧面仍留空。"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"
TARGETS = {
    "us_m1a2sep3": 245,
    "us_m1a1sa": 245,
    "us_m1a1fep": 245,
}

lines = open(UN, encoding="utf-8").read().split("\n")
n = 0
for i, ln in enumerate(lines):
    m = re.match(r"\['([a-z0-9_]+)',", ln)
    if not m or m.group(1) not in TARGETS:
        continue
    if "sideHull" in ln:
        continue
    if ",{" in ln:
        lines[i] = ln.replace(",{", ",{sideHull:%d,sideTurret:null," % TARGETS[m.group(1)], 1)
        n += 1
open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))
print("已填车体侧面：%d 个（炮塔侧面留 null）" % n)