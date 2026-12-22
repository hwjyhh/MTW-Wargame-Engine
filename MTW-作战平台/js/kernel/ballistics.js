/* ============================================================
 * MTSE kernel/ballistics.js —— 弹种归类 / 口径 / 机制开关（纯函数）
 *
 * 从 js/systems/ballistics.js 剩下的部分抽出（装甲那半已进 armor.js）：
 *   ammoClass(:119)  弹名归一成 5 类
 *   caliberOf(:113)  从弹名取口径
 *   CFG.FLAGS / PRESETS  11 个机制开关与三档预设
 *
 * 原 setFlags 直接改模块内 CFG.FLAGS；这里返回新对象，不改入参。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).ballistics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const AMMO = Object.freeze(['APFSDS', 'APCR', 'HEAT', 'HESH', 'HE', 'AP']);

  /** 11 个机制开关（全关 = 经典弹道，全开 = 硬核） */
  const DEFAULT_FLAGS = Object.freeze({
    geom3d: true, topBelly: true, layers: true, spall: true,
    normalize: true, ammoAngle: true, ricochet: true,
    interior: true, parts: true, crew: true, reload: true
  });

  const PRESETS = Object.freeze({
    classic: Object.freeze({
      geom3d: false, topBelly: false, layers: false, spall: false,
      normalize: false, ammoAngle: false, ricochet: false,
      interior: false, parts: false, crew: false, reload: false
    }),
    standard: DEFAULT_FLAGS,
    hardcore: DEFAULT_FLAGS
  });

  /** 从武器名取口径 mm（"120mm APFSDS" → 120），取不到按 100 */
  function caliberOf(w) {
    const m = /(\d{2,3}(?:\.\d+)?)\s*mm/i.exec(String(w && w.n ? w.n : ''));
    return m ? parseFloat(m[1]) : 100;
  }

  /** 弹种归并到 5 类 */
  function ammoClass(w) {
    const n = String(w && w.n ? w.n : '');
    if (/APFSDS|APDS|脱壳穿甲/i.test(n)) return 'APFSDS';
    if (/APCR|HVAP|硬芯/i.test(n)) return 'APCR';
    if (/HEAT|破甲/i.test(n)) return 'HEAT';
    if (/HESH|碎甲/i.test(n)) return 'HESH';
    if (/\bHE\b|HE-FRAG|榴弹/i.test(n)) return 'HE';
    const t = w && w.t;
    if (t === 'rpg' || t === 'atgm') return 'HEAT';
    if (t === 'howitzer' || t === 'mortar' || t === 'mlrs') return 'HE';
    return 'AP';
  }

  /** 关掉某些机制（纯：返回新开关表） */
  function setFlags(base, patch) {
    const out = Object.assign({}, DEFAULT_FLAGS, base);
    for (const k in patch) if (k in DEFAULT_FLAGS) out[k] = !!patch[k];
    return Object.freeze(out);
  }

  /** 应用预设 */
  function applyPreset(base, name) {
    return setFlags(base, PRESETS[name] || PRESETS.standard);
  }

  return { AMMO, DEFAULT_FLAGS, PRESETS, caliberOf, ammoClass, setFlags, applyPreset };
});