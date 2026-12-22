# -*- coding: utf-8 -*-
"""把 stats JSON 画成图（中文标注）。

用法（必须先设 PYTHONPATH 到 data/pylibs，否则找不到 matplotlib）：
    set PYTHONPATH=%CD%\data\pylibs
    python tools/charts/make_charts.py
输出：data/eval/charts/*.png
"""
import io
import json
import os
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

# 中文字体
for name in ["Microsoft YaHei", "SimHei", "SimSun"]:
    try:
        font_manager.findfont(name, fallback_to_default=False)
        plt.rcParams["font.sans-serif"] = [name]
        break
    except Exception:
        continue
plt.rcParams["axes.unicode_minus"] = False

EVAL = os.path.join("data", "eval")
OUT = os.path.join(EVAL, "charts")
os.makedirs(OUT, exist_ok=True)


def load(name):
    p = os.path.join(EVAL, name)
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


# ---------- 图 1：73 Easting 先发现距离分布 ----------
clear = load("73easting-stats-clear.json")
sand = load("73easting-stats-sandstorm-atten.json")
if clear and sand:
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.6), sharey=True)
    bins = range(0, 27, 2)
    for ax, data, title in [
        (axes[0], clear, "晴朗（无衰减）"),
        (axes[1], sand, "沙暴 + 大气衰减"),
    ]:
        b = [r["seenB"] for r in data["runs"] if r["seenB"] is not None]
        r_ = [r["seenR"] for r in data["runs"] if r["seenR"] is not None]
        ax.hist(b, bins=bins, alpha=0.75, label="蓝方 M1A1FEP", color="#2b6cb0")
        ax.hist(r_, bins=bins, alpha=0.75, label="红方 T-72M", color="#c53030")
        ax.set_title(title)
        ax.set_xlabel("首次发现距离（格，1 格 = 100 m）")
        ax.grid(alpha=0.25)
        ax.legend(fontsize=9)
    axes[0].set_ylabel("局数")
    fig.suptitle("73 Easting：%d 局先发现距离分布（蓝 9 辆 vs 红 28 辆）" % clear["meta"]["runs"])
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "01-73easting-发现距离.png"), dpi=130)
    plt.close(fig)

    # 图 2：谁先发现 + 击毁数
    fig, axes = plt.subplots(1, 2, figsize=(10, 4.2))
    labels = ["蓝方先发现", "同步/红方先发现"]
    c_cnt = clear["summary"]["blueFirstCount"]
    s_cnt = sand["summary"]["blueFirstCount"]
    n = clear["meta"]["runs"]
    x = range(2)
    axes[0].bar([0.85, 1.85], [c_cnt, s_cnt], width=0.35, color="#2b6cb0", label="蓝方先发现局数")
    axes[0].bar([1.15, 2.15], [n - c_cnt, n - s_cnt], width=0.35, color="#c53030", label="其他")
    axes[0].set_xticks([1, 2])
    axes[0].set_xticklabels(["晴朗", "沙暴+衰减"])
    axes[0].set_title("先发现率（%d 局）" % n)
    axes[0].legend(fontsize=8)
    axes[0].grid(axis="y", alpha=0.25)

    axes[1].bar([0.85, 1.85], [clear["summary"]["killsBlue"], sand["summary"]["killsBlue"]],
                width=0.35, color="#2b6cb0", label="蓝方击毁")
    axes[1].bar([1.15, 2.15], [clear["summary"]["killsRed"], sand["summary"]["killsRed"]],
                width=0.35, color="#c53030", label="红方击毁")
    axes[1].set_xticks([1, 2])
    axes[1].set_xticklabels(["晴朗", "沙暴+衰减"])
    axes[1].set_title("平均击毁数（辆/局）")
    axes[1].legend(fontsize=8)
    axes[1].grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "02-73easting-先发现与击毁.png"), dpi=130)
    plt.close(fig)

# ---------- 图 3：火炮命中率 vs 距离（实测 + 理论） ----------
arty = load("arty-stats.json")
if arty:
    fig, ax = plt.subplots(figsize=(10, 5.4))
    styles = {
        "155mm 榴弹炮": ("#2b6cb0", "o"),
        "105mm 榴弹炮": ("#2f855a", "s"),
        "120mm 迫击炮": ("#b7791f", "^"),
        "300mm 无控火箭": ("#c53030", "D"),
        "GMLRS 制导火箭": ("#6b46c1", "v"),
    }
    for w in arty["summary"]:
        color, mk = styles.get(w["label"], ("#333", "o"))
        xs = [p["distHex"] for p in w["points"]]
        ys = [p["hitRate"] * 100 for p in w["points"]]
        es = [p["ci95"] * 100 for p in w["points"]]
        ax.errorbar(xs, ys, yerr=es, marker=mk, color=color, capsize=4, label=w["label"])
    ax.set_xlabel("射击距离（格，1 格 = 100 m）")
    ax.set_ylabel("实测命中率（至少一发落在目标格）%")
    ax.set_title("火炮开火测试：%d 次实射（每点 25 发，误差棒为 95%% 置信区间）" % arty["meta"]["shots"])
    ax.grid(alpha=0.3)
    ax.legend(fontsize=9)
    ax.set_ylim(-5, 105)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "03-火炮命中率.png"), dpi=130)
    plt.close(fig)

    # 图 4：实测 vs 理论
    fig, ax = plt.subplots(figsize=(6.4, 6))
    maxv = 0
    for w in arty["summary"]:
        color, mk = styles.get(w["label"], ("#333", "o"))
        xs = [p["theoryCentre"] * 100 for p in w["points"]]
        ys = [p["hitRate"] * 100 for p in w["points"]]
        maxv = max(maxv, max(xs) if xs else 0)
        ax.scatter(xs, ys, marker=mk, color=color, label=w["label"])
    ax.plot([0, 105], [0, 105], "--", color="#888", label="y = x")
    ax.set_xlabel("理论：单发落入中心格概率 %")
    ax.set_ylabel("实测：至少一发落在目标群 %")
    ax.set_title("理论 vs 实测")
    ax.grid(alpha=0.3)
    ax.legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "04-理论对照.png"), dpi=130)
    plt.close(fig)

    # 图 5：平均伤害（命中后的毁伤能力）
    fig, ax = plt.subplots(figsize=(10, 4.8))
    for w in arty["summary"]:
        color, mk = styles.get(w["label"], ("#333", "o"))
        xs = [p["distHex"] for p in w["points"]]
        ys = [p["avgDamage"] for p in w["points"]]
        ax.plot(xs, ys, marker=mk, color=color, label=w["label"])
    ax.set_xlabel("射击距离（格）")
    ax.set_ylabel("每次齐射平均伤害（hp）")
    ax.set_title("平均伤害：命中 ≠ 击穿（迫击炮命中率最高但伤害为 0）")
    ax.grid(alpha=0.3)
    ax.legend(fontsize=9)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "05-平均伤害.png"), dpi=130)
    plt.close(fig)

print("图表输出目录：" + OUT)
for f in sorted(os.listdir(OUT)):
    print("  " + f)
