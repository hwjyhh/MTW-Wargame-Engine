# -*- coding: utf-8 -*-
"""扫描 mods/：每个 mod 的名字、规模、覆盖了哪些核心函数。"""
import io
import json
import os
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

MODS = "mods"
CORE_FUNCS = ["computeDamage", "hitChance", "armorAt", "resolveShot", "applyProtection",
              "hasLOS", "recalcVisibility", "planAI", "runAI", "endTurn", "spawn",
              "updateUI", "draw", "genMapByType", "reachableCells", "performMove",
              "orderFire", "initGame", "checkVictory", "computeEW"]

rows = []
for name in sorted(os.listdir(MODS)):
    d = os.path.join(MODS, name)
    if not os.path.isdir(d):
        continue
    files = []
    for dp, _dn, fns in os.walk(d):
        for fn in fns:
            if fn.endswith(".js"):
                files.append(os.path.join(dp, fn))
    if not files:
        rows.append((name, 0, 0, "", [], ""))
        continue
    src = "\n".join(open(f, "r", encoding="utf-8", errors="replace").read() for f in files)
    lines = src.count("\n") + 1
    m = re.search(r"name:\s*['\"]([^'\"]+)['\"]", src)
    title = m.group(1) if m else ""
    ov = sorted(set(re.findall(r"override\(\s*['\"]([A-Za-z_$][\w$]*)['\"]", src)))
    hit = sorted({f for f in CORE_FUNCS if re.search(r"\b" + f + r"\b", src)})
    rows.append((name, len(files), lines, title, ov, hit))

print("%-26s %5s %6s  %s" % ("mod", "文件", "行数", "说明 / 覆盖"))
for name, nf, ln, title, ov, hit in rows:
    print("-" * 100)
    print("%-26s %5d %6d  %s" % (name, nf, ln, title))
    if ov:
        print("    覆盖函数: " + ", ".join(ov))
    if hit:
        print("    引用核心: " + ", ".join(hit[:12]))
print("\n共 %d 个 mod" % len(rows))