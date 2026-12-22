# -*- coding: utf-8 -*-
"""把 4 个试点单位从 data-units.js 的 RAW 表移除（已改由 data-packages.js 合成）。"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"
IDS = {"us_m1a1fep", "us_m1a2sep3", "ru_t90m", "cn_99a"}

lines = open(UN, encoding="utf-8").read().split("\n")
out, removed = [], []
for ln in lines:
    m = re.match(r"\['([a-z0-9_]+)',", ln)
    if m and m.group(1) in IDS:
        removed.append(m.group(1))
        continue
    out.append(ln)
open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(out))
print("已从 RAW 移除：%s" % ", ".join(removed))