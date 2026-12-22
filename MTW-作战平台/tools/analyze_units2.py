# -*- coding: utf-8 -*-
"""补充统计：爆反/APS 按国别分布、传感器与动力字段现状。"""
import io
import json
import subprocess
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

r = subprocess.run(
    ["node", "-e", """
const env=require('./tools/headless/env.js');
const e=env.createEnv({seed:1});
const d=e.run('UNIT_DEFS');
console.log(JSON.stringify(d.map(u=>({id:u.id,nat:u.nation,cat:u.cat,era:u.era,aps:u.aps,add:u.addArmor,arm:u.armor,sens:u.sens,ew:u.ew,men:u.men,mp:u.mp,pts:u.pts}))));
"""],
    capture_output=True, text=True, encoding="utf-8")

units = json.loads(r.stdout)
by_nat = {}
for u in units:
    n = by_nat.setdefault(u["nat"], {"n": 0, "era": 0, "aps": 0, "add": 0})
    n["n"] += 1
    n["era"] += u["era"] > 0
    n["aps"] += u["aps"] > 0
    n["add"] += u["add"] > 0
print("国别 单位数 带爆反 带APS 带附加")
for k, v in sorted(by_nat.items()):
    print("  %-4s %4d %4d %4d %4d" % (k, v["n"], v["era"], v["aps"], v["add"]))

print("\n美国/中国带爆反的装甲单位（可疑）：")
for u in units:
    if u["nat"] in ("US", "CN") and u["era"] > 0:
        print("  %-22s %-4s era=%d add=%d armor=%s" % (u["name"][:20] if u.get("name") else u["id"], u["nat"], u["era"], u["add"], u["arm"]["f"]))

print("\n有爆反但没有附加装甲的单位数:", sum(1 for u in units if u["era"] > 0 and u["add"] == 0))
print("传感器 v 值分布:", {v: sum(1 for u in units if u["sens"]["v"] == v) for v in sorted({u["sens"]["v"] for u in units})})
print("电子战 jam 值分布:", {v: sum(1 for u in units if u["ew"]["jam"] == v) for v in sorted({u["ew"]["jam"] for u in units})})
print("机动 mp 范围:", min(u["mp"] for u in units), "-", max(u["mp"] for u in units))
print("点数 pts 范围:", min(u["pts"] for u in units), "-", max(u["pts"] for u in units))