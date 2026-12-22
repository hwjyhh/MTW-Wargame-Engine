# -*- coding: utf-8 -*-
"""统计单位/武器数据结构，评估"拆成平台+挂件"的改造范围。"""
import io
import json
import re
import subprocess
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
ROOT = "."

# 用无头环境拿到真实结构（比正则可靠）
env = subprocess.run(
    ["node", "-e", """
const env=require('./tools/headless/env.js');
const e=env.createEnv({seed:1});
const defs=e.run('UNIT_DEFS');
const out=defs.map(d=>({id:d.id,name:d.name,nat:d.nation,cat:d.cat,men:d.men,mp:d.mp,
  armor:d.armor,era:d.era,aps:d.aps,addArmor:d.addArmor,
  weapons:d.weapons.map(w=>w.n),sens:d.sens,ew:d.ew,cap:d.cap||''}));
console.log(JSON.stringify(out));
"""],
    capture_output=True, text=True, encoding="utf-8", cwd=ROOT)

try:
    units = json.loads(env.stdout)
except Exception:
    print("读取失败:", env.stderr[:800])
    raise SystemExit(1)

print("单位总数:", len(units))
cats = {}
for u in units:
    cats[u["cat"]] = cats.get(u["cat"], 0) + 1
print("按类别:", dict(sorted(cats.items(), key=lambda x: -x[1])))

# 武器复用
wcount = {}
for u in units:
    for w in u["weapons"]:
        wcount[w] = wcount.get(w, 0) + 1
print("不同武器名:", len(wcount))
dup = {k: v for k, v in wcount.items() if v > 1}
print("被多个单位共用的武器:", len(dup))
print("复用最多的前 8 个:", sorted(dup.items(), key=lambda x: -x[1])[:8])
print("只出现在一个单位里的武器:", sum(1 for v in wcount.values() if v == 1))

# 防护字段
era = sum(1 for u in units if u["era"] > 0)
aps = sum(1 for u in units if u["aps"] > 0)
add = sum(1 for u in units if u["addArmor"] > 0)
cap = sum(1 for u in units if u["cap"])
print("\n带爆反的单位:", era, " 带 APS:", aps, " 带附加装甲:", add, " 带能力标注:", cap)
print("爆反等级分布:", {lv: sum(1 for u in units if u["era"] == lv) for lv in sorted({u["era"] for u in units})})
print("附加装甲取值:", sorted({u["addArmor"] for u in units if u["addArmor"]}))

# 传感器
sens = {}
for u in units:
    for k, v in (u["sens"] or {}).items():
        sens.setdefault(k, set()).add(v)
print("\n传感器字段:", {k: len(v) for k, v in sens.items()})
print("感知值样本:", sorted(sens.get("v", []))[:12])

# 装甲范围
arm = [u["armor"]["f"] for u in units]
print("\n正面装甲: 最小", min(arm), "最大", max(arm), "中位", sorted(arm)[len(arm) // 2])
print("有 b（底甲）字段的单位:", sum(1 for u in units if u["armor"].get("b") is not None))

print("\n装甲类别是否与单位类别绑定（举例）:")
for cat in ["ARM", "IFV", "APC", "INF", "RECON", "HELI"]:
    ex = [u for u in units if u["cat"] == cat][:2]
    for u in ex:
        print("  %-6s %-22s armor=%s era=%s add=%s" % (u["cat"], u["name"][:20], u["armor"], u["era"], u["addArmor"]))