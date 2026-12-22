/* ============================================================
 * MTSE kernel/movecost.js —— 机动代价（纯函数）
 *
 * 坡度 → 行动力消耗。机动剖面（履带/轮式/徒步/空中）作为
 * 参数结构传入，不在函数里读单位定义。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).movecost = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * struct Mobility {
   *   float maxGrade;   // 能爬的最大坡度（0.55 = 55%）
   *   float climb;      // 上坡每 10% 坡度额外消耗
   *   float descend;    // 下坡减免系数（0 = 不减）
   * }
   */
  const MOB = Object.freeze({
    track: Object.freeze({ maxGrade: 0.55, climb: 0.90, descend: 0.30 }),
    wheel: Object.freeze({ maxGrade: 0.25, climb: 1.40, descend: 0.25 }),
    leg: Object.freeze({ maxGrade: 0.90, climb: 1.20, descend: 0.35 }),
    air: Object.freeze({ maxGrade: 9.00, climb: 0.00, descend: 0.00 })
  });

  /** 坡度：相邻格每 100 m 的高差比 */
  function grade(fromM, toM, hexM) {
    return (toM - fromM) / (hexM || 100);
  }

  /**
   * 走一步的行动力消耗
   * @param {number} fromM 出发格高程 m
   * @param {number} toM   到达格高程 m
   * @param {number} hexM  格边长 m
   * @param {{maxGrade:number,climb:number,descend:number}} mob 机动剖面
   * @param {number} [base=1] 该地形的平坦消耗
   * @returns {number} 消耗；Infinity = 爬不上去
   */
  function slopeCost(fromM, toM, hexM, mob, base) {
    const m = mob || MOB.track;
    const b = base === undefined ? 1 : base;
    if (!isFinite(b)) return Infinity;
    const g = grade(fromM, toM, hexM);
    if (g > m.maxGrade) return Infinity;                  // 太陡
    if (g > 0) return b * (1 + m.climb * (g / 0.10));     // 上坡
    if (g < 0) return b * Math.max(0.35, 1 + g * m.descend / 0.10);  // 下坡略省
    return b;
  }

  /** 高地视野加成：站在高处看多远（倍率） */
  function heightBonus(elevM, refM, perM) {
    const d = (elevM || 0) - (refM || 0);
    return 1 + Math.max(0, d) / (perM || 50) * 0.15;
  }

  return { MOB, grade, slopeCost, heightBonus };
});