# -*- coding: utf-8 -*-
"""给有公开区间的单位加 armorRange{lo,hi}（正面、vs APFSDS，含附加/爆反）。

运行时仍用 armor.f（中值）保证确定性；区间只用于展示与比较，避免"点值比点值"误导。
"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"

RANGES = {
    "us_m1a2sep3": (750, 960),   # 搜狐 750；topwar 940–960（未定）
    "ru_t90m": (540, 760),       # Fofanov T-90 含 K5
    "ru_t72b3": (540, 760),      # 借 T-90 同族（未验证）
    "cn_99a": (630, 900),        # 搜狐：防穿 700，塔正面 630–900
    "cn_96b": (550, 550),        # 搜狐：96B 防穿 550
    "us_m1a1sa": (680, 880),     # topwar：M1A1HA 680 → AIM 880–900
    "us_m1a1fep": (680, 900),    # 同上，FEP 无专属值（未验证）
}

lines = open(UN, encoding="utf-8").read().split("\n")
n = 0
for i, ln in enumerate(lines):
    m = re.match(r"\['([a-z0-9_]+)',", ln)
    if not m or m.group(1) not in RANGES:
        continue
    if "armorRange" in ln:
        continue
    lo, hi = RANGES[m.group(1)]
    if ",{" in ln:
        lines[i] = ln.replace(",{", ",{armorRange:[%d,%d]," % (lo, hi), 1)
        n += 1
open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))
print("已加 armorRange 的单位数：%d" % n)