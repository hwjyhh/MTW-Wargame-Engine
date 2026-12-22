# -*- coding: utf-8 -*-
"""从 mods/true-range/mod.js 抽出射程表，生成 js/core/data-range-true.js。"""
import io
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

src = open("mods/true-range/mod.js", encoding="utf-8").read()


def grab(name):
    i = src.index("const " + name + " = {")
    j = src.index("\n      };", i) if "\n      };" in src[i:] else src.index("};", i)
    # 取到与之匹配的对象结束
    depth = 0
    start = src.index("{", i)
    for k in range(start, len(src)):
        if src[k] == "{":
            depth += 1
        elif src[k] == "}":
            depth -= 1
            if depth == 0:
                return src[start:k + 1]
    raise RuntimeError("未找到 " + name)


ranges = grab("TRUE_RANGE_M")
defaults = grab("TYPE_DEFAULT_M")

out = """/* ============================================================
 * MTSE core/data-range-true.js —— 真实射程表（从 mods/true-range 迁入内核）
 *
 * 数据来源与判定见 docs/MECHANISM-GATE.md 第 4 节：
 *   C：FAS 120mm 弹药体系、Fofanov T-90 主炮与观瞄
 *   E：mod-ab --mod true-range（射程 9→30 格）
 *
 * 开关：MTSE_KERNEL.flags 'weapon.true_range'（默认开；关闭则保持旧射程）
 * 单位：表里是米，运行时换算成格（1 格 = 100 m，取整后至少 1 格）
 * ============================================================ */
(function () {
  'use strict';

  const TRUE_RANGE_M = %s;

  const TYPE_DEFAULT_M = %s;

  function trueRangeM(name, type, fallbackHex) {
    if (TRUE_RANGE_M[name] != null) return TRUE_RANGE_M[name];
    if (TYPE_DEFAULT_M[type] != null) return TYPE_DEFAULT_M[type];
    return (fallbackHex || 1) * 100;
  }

  function toHex(m) { return Math.max(1, Math.round(m / 100)); }

  function applyTrueRanges(force) {
    const K = (typeof window !== 'undefined' ? window : globalThis).MTSE_KERNEL || {};
    const flags = K.flags;
    const on = force === true || !flags || flags.get('weapon.true_range');
    if (!on) return { applied: false, weapons: 0, units: 0 };

    let weapons = 0, units = 0;
    const LIB = (typeof WEAPON_LIB !== 'undefined') ? WEAPON_LIB : (typeof window !== 'undefined' ? window.WEAPON_LIB : null);
    if (LIB) {
      LIB.forEach(w => {
        const m = trueRangeM(w[0], w[1], w[2]);
        w[2] = toHex(m);
        w.r_real_m = m;
        weapons++;
      });
    }
    const WPN = (typeof WPN_BY_NAME !== 'undefined') ? WPN_BY_NAME : (typeof window !== 'undefined' ? window.WPN_BY_NAME : null);
    if (WPN) {
      Object.keys(WPN).forEach(k => {
        const w = WPN[k];
        const m = trueRangeM(w[0], w[1], w[2]);
        w[2] = toHex(m);
        w.r_real_m = m;
      });
    }
    const DEFS = (typeof UNIT_DEFS !== 'undefined') ? UNIT_DEFS : (typeof window !== 'undefined' ? window.UNIT_DEFS : null);
    if (DEFS) {
      DEFS.forEach(def => {
        (def.weapons || []).forEach(w => {
          const m = trueRangeM(w.n, w.t, w.r);
          w.r = toHex(m);
          w.r_real_m = m;
        });
        units++;
      });
    }
    return { applied: true, weapons: weapons, units: units };
  }

  const scope = (typeof window !== 'undefined' ? window : globalThis);
  scope.TRUE_RANGE_M = TRUE_RANGE_M;
  scope.TRUE_RANGE_TYPE_DEFAULT_M = TYPE_DEFAULT_M;
  scope.trueRangeM = trueRangeM;
  scope.applyTrueRanges = applyTrueRanges;

  applyTrueRanges();
})();
""" % (ranges, defaults)

open("js/core/data-range-true.js", "w", encoding="utf-8", newline="\n").write(out)
print("已生成 js/core/data-range-true.js  %d 字符" % len(out))
print("射程条目数:", ranges.count(":") )