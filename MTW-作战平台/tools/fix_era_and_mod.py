# -*- coding: utf-8 -*-
"""两步修改：
1) 美军单位的 era 字段纠正：只有挂了 ARAT 爆反的 TUSK 保留，其余归零
   依据：Defence24 2025-05-22（TUSK 含 M19 ARAT-1 / M32 ARAT-2 爆反模块，装在炮塔与车体侧面；
   全套 TUSK 只有美陆军使用）；M1A2 系列基本型为复合装甲，不带爆反。
2) mods/true-range 只保留传感器标定，删掉射程部分（射程已由内核 js/core/data-range-true.js 接管）。
"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"
MOD = "mods/true-range/mod.js"

KEEP_ERA = {"us_m1a2_tusk": 1}   # 有据可查挂了 ARAT 的型号

# ---------- 1) era 纠正 ----------
lines = open(UN, encoding="utf-8").read().split("\n")
fixed = []
for i, line in enumerate(lines):
    m = re.match(r"\['(us_[a-z0-9_]+)',", line)
    if not m:
        continue
    uid = m.group(1)
    target = KEEP_ERA.get(uid, 0)
    cur = re.search(r"era:(\d+)", line)
    if cur and int(cur.group(1)) != target:
        lines[i] = line[:cur.start()] + "era:%d" % target + line[cur.end():]
        fixed.append("%s: era %s -> %d" % (uid, cur.group(1), target))
open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))
print("era 纠正 %d 条：" % len(fixed))
for f in fixed:
    print("  " + f)

# ---------- 2) 删 mod 的射程段 ----------
src = open(MOD, encoding="utf-8").read()
start = src.index("const TRUE_RANGE_M = {")
end = src.index("function applyTrueSensors")
stub = ("  /* 射程标定已迁入内核 js/core/data-range-true.js（2026-11-18），\n"
        "     这里不再重复实现，避免两份表各自漂移。 */\n\n  ")
src2 = src[:start] + stub + src[end:]
src2 = src2.replace("      applyTrueRanges();\n", "")
open(MOD, "w", encoding="utf-8", newline="\n").write(src2)
print("\nmod 射程段已删除，剩余 %d 行（原 %d 行）" % (src2.count("\n") + 1, src.count("\n") + 1))