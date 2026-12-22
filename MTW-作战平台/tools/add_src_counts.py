# -*- coding: utf-8 -*-
"""给装甲数值补来源计数与侧面区间。

srcCount：该面有几个独立来源（0=无，1=单来源，2+=多来源）
sideRange：公开的侧面区间（目前只有艾布拉姆斯车体 240–250 mm vs KE）
"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"

# 正面来源条数（见 docs/ARMOR-SOURCES-AUDIT.md）
FRONT_SRC = {
    "us_m1a2sep3": 2,
    "us_m1a1sa": 1,
    "us_m1a1fep": 1,
    "cn_99a": 1,
    "cn_96b": 1,
    "ru_t90m": 1,
    "ru_t72b3": 0,
}
# 侧面有公开值的：艾布拉姆斯车体 240–250 vs KE（topwar 2013）
SIDE = {
    "us_m1a2sep3": [240, 250],
    "us_m1a1sa": [240, 250],
    "us_m1a1fep": [240, 250],
}

lines = open(UN, encoding="utf-8").read().split("\n")
n = 0
for i, ln in enumerate(lines):
    m = re.match(r"\['([a-z0-9_]+)',", ln)
    if not m:
        continue
    uid = m.group(1)
    if uid not in FRONT_SRC and uid not in SIDE:
        continue
    if "srcCount" in ln:
        continue
    add = []
    if uid in FRONT_SRC:
        add.append("srcCount:{f:%d,s:%d,t:0,b:0}" % (FRONT_SRC[uid], 1 if uid in SIDE else 0))
    if uid in SIDE:
        add.append("sideRange:[%d,%d]" % tuple(SIDE[uid]))
    if ",{" in ln:
        lines[i] = ln.replace(",{", ",{" + ",".join(add) + ",", 1)
        n += 1
open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))
print("已补来源计数/侧面区间的单位：%d" % n)