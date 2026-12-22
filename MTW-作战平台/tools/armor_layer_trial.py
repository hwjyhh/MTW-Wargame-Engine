# -*- coding: utf-8 -*-
"""方案 D 试验版：把 5 个有公开锚点的型号改成"分层反推"数值。

- 原值写入 armorLegacy / legacyAddArmor，可用开关 armor.layer_trial 关掉回到旧值
- 备份原文件到 data/backup/
- 侧/顶/底按正面比例缩放，保持 f≥s≥t 的自洽
"""
import io
import os
import re
import shutil
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

UN = "js/core/data-units.js"
BAK = "data/backup"

TRIALS = {
    # id: 新的正面基甲（总防护 − 爆反层），爆反等级保持不变
    "us_m1a2sep3": 855,   # 750–960 中值 855，era 0
    "ru_t90m": 400,       # 650 − 250
    "cn_99a": 515,        # 765 − 250
    "cn_96b": 550,        # 550，轻爆反对动能无等效
}

os.makedirs(BAK, exist_ok=True)
shutil.copyfile(UN, os.path.join(BAK, "data-units.pre-layer-trial.js"))
print("已备份 -> " + os.path.join(BAK, "data-units.pre-layer-trial.js"))

lines = open(UN, encoding="utf-8").read().split("\n")
changed = []
for i, line in enumerate(lines):
    m = re.match(r"\['([a-z0-9_]+)',", line)
    if not m or m.group(1) not in TRIALS:
        continue
    uid = m.group(1)
    newF = TRIALS[uid]

    am = re.search(r"\[\[?(\d+),(\d+),(\d+)(?:,(\d+))?\]", line)   # 装甲数组
    if not am:
        print("  %s 未找到装甲数组，跳过" % uid)
        continue
    f, s, t = int(am.group(1)), int(am.group(2)), int(am.group(3))
    b = int(am.group(4)) if am.group(4) else round(t * 0.45)
    ratio = newF / f if f else 1
    ns, nt, nb = round(s * ratio), round(t * ratio), round(b * ratio)

    # 旧值写进 opt；新值写回装甲数组
    newArmor = "[%d,%d,%d,%d]" % (newF, ns, nt, nb)
    line = line[:am.start()] + newArmor + line[am.end():]

    addm = re.search(r"addArmor:(\d+)", line)
    addOld = int(addm.group(1)) if addm else 0
    if addm:
        line = line[:addm.start()] + "addArmor:0" + line[addm.end():]

    legacy = "armorLegacy:[%d,%d,%d,%d],legacyAddArmor:%d," % (f, s, t, b, addOld)
    line = line.replace(",{", "," + "{" + legacy, 1) if ",{" in line else line
    lines[i] = line
    changed.append("%s: [%d,%d,%d,%d]+add%d -> [%d,%d,%d,%d]+add0" % (uid, f, s, t, b, addOld, newF, ns, nt, nb))

open(UN, "w", encoding="utf-8", newline="\n").write("\n".join(lines))
print("已改 %d 个：" % len(changed))
for c in changed:
    print("  " + c)