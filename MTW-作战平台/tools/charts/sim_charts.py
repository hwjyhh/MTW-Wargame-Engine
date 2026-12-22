# -*- coding: utf-8 -*-
"""sim 结果作图（C 层：表现层的图表部分）

    set PYTHONPATH=%CD%\data\pylibs
    python tools/charts/sim_charts.py
"""
import io
import json
import os
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei"]
plt.rcParams["axes.unicode_minus"] = False

OUT = os.path.join("data", "sim", "charts")
os.makedirs(OUT, exist_ok=True)


def load(p):
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


# 图 1：压制与血量随时间（sim 场景一局）
d = load(os.path.join("data", "sim", "scenario-one-gun-one-tank.json"))
if d and d.get("series"):
    s = d["series"]
    fig, ax1 = plt.subplots(figsize=(9, 4.6))
    ax1.plot([x["t"] for x in s], [x["sup"] for x in s], color="#c53030", label="压制")
    ax1.set_xlabel("模拟时间 (s)")
    ax1.set_ylabel("压制值（0–20）", color="#c53030")
    ax1.tick_params(axis="y", labelcolor="#c53030")
    ax1.grid(alpha=0.3)

    ax2 = ax1.twinx()
    ax2.plot([x["t"] for x in s], [x["hp"] for x in s], color="#2b6cb0", label="目标血量")
    ax2.set_ylabel("目标 HP", color="#2b6cb0")
    ax2.tick_params(axis="y", labelcolor="#2b6cb0")

    fig.suptitle("sim 场景：单门 155mm 持续炮击（连续时间，压制按半衰期 90 s 衰减）")
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "01-压制与血量.png"), dpi=130)
    plt.close(fig)

# 图 2：73Easting sim vs 旧引擎
sim_clear = load(os.path.join("data", "sim", "73easting-sim-clear.json"))
sim_sand = load(os.path.join("data", "sim", "73easting-sim-sandstorm-atten.json"))
legacy_clear = load(os.path.join("data", "eval", "73easting-stats-clear.json"))
legacy_sand = load(os.path.join("data", "eval", "73easting-stats-sandstorm-atten.json"))

def num(x): return 0 if x is None else x

if sim_clear and legacy_clear:
    labels = ["晴朗", "沙暴+衰减"]
    sim_seen_b = [num(sim_clear["summary"]["seenBlue"]), num((sim_sand or {}).get("summary", {}).get("seenBlue"))]
    sim_seen_r = [num(sim_clear["summary"]["seenRed"]), num((sim_sand or {}).get("summary", {}).get("seenRed"))]
    leg_seen_b = [num(legacy_clear["summary"]["seenBlueMedian"]), num((legacy_sand or {}).get("summary", {}).get("seenBlueMedian"))]
    leg_seen_r = [num(legacy_clear["summary"]["seenRedMedian"]), num((legacy_sand or {}).get("summary", {}).get("seenRedMedian"))]

    fig, axes = plt.subplots(1, 2, figsize=(12, 4.6))
    x = range(len(labels))
    axes[0].bar([i - 0.2 for i in x], sim_seen_b, width=0.2, label="sim 蓝", color="#2b6cb0")
    axes[0].bar([i for i in x], leg_seen_b, width=0.2, label="旧引擎 蓝", color="#63b3ed")
    axes[0].bar([i + 0.2 for i in x], sim_seen_r, width=0.2, label="sim 红", color="#c53030")
    axes[0].bar([i + 0.4 for i in x], leg_seen_r, width=0.2, label="旧引擎 红", color="#fc8181")
    axes[0].set_xticks(list(x))
    axes[0].set_xticklabels(labels)
    axes[0].set_ylabel("首次发现距离（格）")
    axes[0].set_title("73Easting：先发现距离对照")
    axes[0].legend(fontsize=8)
    axes[0].grid(axis="y", alpha=0.3)

    axes[1].bar([i - 0.1 for i in x], [num(sim_clear["summary"]["killsBlue"]), num((sim_sand or {}).get("summary", {}).get("killsBlue"))],
                width=0.2, color="#2b6cb0", label="sim 蓝击毁")
    axes[1].bar([i + 0.1 for i in x], [num(legacy_clear["summary"]["killsBlue"]), num((legacy_sand or {}).get("summary", {}).get("killsBlue"))],
                width=0.2, color="#63b3ed", label="旧引擎 蓝击毁")
    axes[1].set_xticks(list(x))
    axes[1].set_xticklabels(labels)
    axes[1].set_ylabel("平均击毁（辆）")
    axes[1].set_title("73Easting：击毁数对照")
    axes[1].legend(fontsize=8)
    axes[1].grid(axis="y", alpha=0.3)

    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "02-73easting对照.png"), dpi=130)
    plt.close(fig)

print("图表输出：" + OUT)
for f in sorted(os.listdir(OUT)):
    print("  " + f)
