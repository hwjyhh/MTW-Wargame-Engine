/* ============================================================
 * MTSE kernel/los.js —— 视线遮挡（纯函数，无 DOM / 无全局）
 *
 * 输入只有"只读高程场"，输出布尔与遮挡点，不碰 G、不碰 canvas。
 * 可直接搬进 Web Worker，或平移到 C++。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).los = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SUB = 4;   // 每格采样数

  /**
   * @param {{cols:number, rows:number, hexM:number, height:number[]}} field 只读地形场
   * @param {{c:number, r:number}} a 观察者格
   * @param {{c:number, r:number}} b 目标格
   * @param {Object} [opts]
   * @param {number} [opts.hA=0]     观察者所在格高程（m）
   * @param {number} [opts.hB=0]     目标所在格高程（m）
   * @param {number} [opts.obsH=3.0] 观察高度（m）
   * @param {number} [opts.tgtH=2.0] 目标高度（m）
   * @param {number} [opts.clear=0.5] 通视余量（m）
   * @param {Function} [opts.blockOf] (c,r)=>number 该格额外遮挡高度（森林/建筑）
   * @returns {{visible:boolean, blockedAt:{c:number,r:number}|null, samples:number, margin?:number, need?:number, gap?:number}}
   */
  function visible(field, a, b, opts) {
    opts = opts || {};
    const cols = field.cols, rows = field.rows;
    const hA = opts.hA || 0, hB = opts.hB || 0;
    const obsH = opts.obsH === undefined ? 3.0 : opts.obsH;
    const tgtH = opts.tgtH === undefined ? 2.0 : opts.tgtH;
    const clear = opts.clear === undefined ? 0.5 : opts.clear;
    const blockOf = opts.blockOf || null;

    if (a.c === b.c && a.r === b.r) return { visible: true, blockedAt: null, samples: 0, margin: Infinity };

    const ax = a.c, ay = a.r, bx = b.c, by = b.r;
    const dx = bx - ax, dy = by - ay;
    const steps = Math.ceil(Math.hypot(dx, dy) * SUB) || 1;

    const eye = hA + obsH;
    const tgt = hB + tgtH;

    let minClear = Infinity;                            // 全程最小净空，用于报告
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const cx = ax + dx * t, cy = ay + dy * t;
      const c = Math.round(cx), r = Math.round(cy);
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      // 端点格不参与遮挡（否则永远挡自己）
      if ((c === ax && r === ay) || (c === bx && r === by)) continue;

      const lineY = eye + (tgt - eye) * t;               // 视线在该处的高度
      const idx = r * cols + c;
      const ground = field.height[idx] || 0;
      const blocker = blockOf ? (blockOf(c, r) || 0) : 0;
      const need = ground + blocker + clear;              // 要看见必须高过这个

      if (need > lineY) {                                 // 地形/遮挡物高过视线 → 挡住
        return { visible: false, blockedAt: { c, r }, samples: steps, need, gap: lineY - need };
      }
      const margin = lineY - need;                        // 剩余净空
      if (margin < minClear) minClear = margin;
    }
    return { visible: true, blockedAt: null, samples: steps, margin: minClear === Infinity ? Infinity : minClear };
  }

  /**
   * 扇形通视：返回在射程内、且通视的格子列表。
   * @param {Object} field @param {{c,r}} from
   * @param {Object} [opts] 额外字段：range(格)、blockOf、canEnter(cell)
   * @returns {Array<{c:number,r:number,dist:number}>}
   */
  function visibleCells(field, from, opts) {
    opts = opts || {};
    const range = opts.range || 12;
    const out = [];
    const hFrom = opts.heightOf ? opts.heightOf(from.c, from.r) : (field.height[from.r * field.cols + from.c] || 0);
    for (let r = 0; r < field.rows; r++) {
      for (let c = 0; c < field.cols; c++) {
        const d = Math.hypot(c - from.c, r - from.r);
        if (d > range || d < 1e-9) continue;
        if (opts.canEnter && !opts.canEnter(c, r)) continue;
        const hTo = opts.heightOf ? opts.heightOf(c, r) : (field.height[r * field.cols + c] || 0);
        const res = visible(field, from, { c, r }, {
          hA: hFrom, hB: hTo,
          obsH: opts.obsH, tgtH: opts.tgtH, clear: opts.clear, blockOf: opts.blockOf
        });
        if (res.visible) out.push({ c, r, dist: d });
      }
    }
    return out;
  }

  return { SUB, visible, visibleCells };
});