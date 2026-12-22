# -*- coding: utf-8 -*-
"""按方案 2 反推美系热像基准视距（未验证，标注 TODO）。

推导链：
  C：Fofanov 收录 T-90 炮长 Agava-2 热像识别距离 2.5 km（二代热像锚点）
  C：FAS/M1 页：二代 FLIR 相对一代目标获取距离 +30%
  → 一代 TIS ≈ 2.5 / 1.30 ≈ 1.92 km ≈ 19 格
  → 二代 FLIR ≈ 2.5 km ≈ 25 格
该值属**推导值，未验证**：一代 TIS 的公开绝对距离在 FEP 文件里是机密（Annex A）。
"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"
M1A1 = ["us_m1a1sa", "us_m1a1fep"]
M1A2 = ["us_m1a2sep3", "us_m1a2sep2", "us_m1a2_tusk", "us_m1a2c", "us_m1a2sep4", "us_m1a2d"]
TARGET = {}
for u in M1A1:
    TARGET[u] = 19
for u in M1A2:
    TARGET[u] = 25

lines = open(UN, encoding="utf-8").read().split("\n")
changed = []
for i, line in enumerate(lines):
    m = re.match(r"\['([a-z0-9_]+)',", line)
    if not m or m.group(1) not in TARGET:
        continue
    uid = m.group(1)
    # 武器数组之后紧跟 sens 与 ew 两个数字数组
    mm = re.search(r"\],(\[\d+,\d+,\d+,\d+\]),(\[\d+,\d+,\d+\])", line)
    if not mm:
        continue
    sens = mm.group(1)
    parts = [int(x) for x in sens.strip("[]").split(",")]
    parts[1] = TARGET[uid]          # sens.t = 热像视距（格）
    newSens = "[%d,%d,%d,%d]" % tuple(parts)
    lines[i] = line[:mm.start(1)] + newSens + line[mm.end(1):]
    changed.append("%s: sens.t -> %d" % (uid, TARGET[uid]))

open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))

# 在文件头补一行说明
src = open(UN, encoding="utf-8").read()
mark = " * 【装甲数据口径】"
note = (" * 【传感器数据】sens.t 为热像视距（格，1 格=100 m），当前美系为**推导值（未验证）**：\n"
        " *   二代 FLIR 2.5 km（借 Fofanov 的 Agava-2 作二代锚点）、一代 TIS = 2.5/1.3 ≈ 1.9 km。\n"
        " *   一代 TIS 的公开绝对距离在 FEP 需求文件里属机密（Annex A），找到来源后须替换。\n")
if "【传感器数据】" not in src:
    src = src.replace(mark, note + mark, 1)
    open(UN, "w", encoding="utf-8", newline="\n").write(src)

print("已改 %d 个单位的热像视距（均标为未验证推导值）：" % len(changed))
for c in changed:
    print("  " + c)