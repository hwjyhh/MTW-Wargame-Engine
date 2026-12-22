# -*- coding: utf-8 -*-
"""三件事：
1) 新增 1991 年伊军 T-72M（未验证数据，仅用于 73 Easting 对照）
2) 新增 3BM42 125mm 弹种（穿深 450，Defence24 给 440–460 取中值）
3) 给 8 个美系单位加 sensLegacyT，供开关 sensor.derived_thermal 回退
"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

WP = "js/core/data-weapons.js"
UN = "js/core/data-units.js"

# ---------- 1) 弹种 3BM42 ----------
w = open(WP, encoding="utf-8").read()
if "'3BM42 125mm'" not in w:
    anchor = "W('3BM46 125mm','cannon',9,600,.82,2,42);"
    if anchor not in w:
        anchor = "W('M829A3 120mm','cannon',9,780,.82,2,42);"
    idx = w.index(anchor) + len(anchor)
    w = w[:idx] + "\nW('3BM42 125mm','cannon',9,450,.80,2,36);   // 3BM42 Mango：Defence24 440–460，取中值；1991 伊军主用弹" + w[idx:]
    open(WP, "w", encoding="utf-8", newline="\n").write(w)
    print("已新增弹种 3BM42 125mm")

# ---------- 2) 新增单位 T-72M ----------
u = open(UN, encoding="utf-8").read()
if "'ru_t72m'" not in u:
    line = ("['ru_t72m','T-72M（1991 伊军）','RU','ARM','TM',3,'track',4,[400,220,60,30],"
            "['3BM42 125mm','PKM通用机枪'],[5,0,0,0],[0,0,1],6,6,3,60,"
            "'1991 年伊军装备的出口型 T-72M，无热像；装甲为未验证估值',"
            "{era:0,addArmor:0,cap:'光学瞄准'}],")
    # 插在 RAW 数组最后一项之后
    last = u.rindex("];")
    u = u[:last] + line + "\n" + u[last:]
    print("已新增单位 ru_t72m（数据标未验证）")

# ---------- 3) sensLegacyT ----------
targets = ["us_m1a2sep3", "us_m1a2sep2", "us_m1a1sa", "us_m1a2_tusk",
           "us_m1a2c", "us_m1a2sep4", "us_m1a2d", "us_m1a1fep"]
lines = u.split("\n")
n = 0
for i, ln in enumerate(lines):
    m = re.match(r"\['([a-z0-9_]+)',", ln)
    if not m or m.group(1) not in targets:
        continue
    if "sensLegacyT" in ln:
        continue
    if ",{" in ln:
        lines[i] = ln.replace(",{", ",{sensLegacyT:6,", 1)
        n += 1
u = "\n".join(lines)
open(UN, "w", encoding="utf-8", newline="\n").write(u)
print("已给 %d 个美系单位加 sensLegacyT:6" % n)