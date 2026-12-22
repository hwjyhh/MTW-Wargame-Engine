/* ============================================================
 * MTSE kernel/elevation.js —— 高程查询 / 遮蔽系数（纯函数）
 *
 * 从 js/systems/elevation.js 抽出（视线与坡度已分别在 los.js / movecost.js）：
 *   demAt(:95)        双线性高程采样
 *   cellElevM(:112)   格子地面高程（优先 cell.h，其次 DEM，最后 elev 等级）
 *   cellBlockM(:122)  遮蔽物高度（TERRAIN[].blk 等级 × 20 m）
 *   cellTopM(:130)    地面 + 遮蔽物
 *   topAtFrac(:133)   浮点格坐标上的顶面高程
 *   canopyAtten(:206) 植被/城市对各类探测的衰减
 *
 * 原实现靠模块内 DEM 变量 + 全局 G.map / cellAt / TERRAIN；
 * 现在三者都作为参数传入（cell 用回调取，避免内核知道地图结构）。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).elevation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const HEX_M = 100;
  const LEVEL_M = 20;

  /* 遮蔽物对各类探测的衰减（0 = 不衰减，1 = 完全屏蔽） */
  const CANOPY = Object.freeze({
    forest: Object.freeze({ vis: 0.45, IR: 0.55, radar: 0.15 }),
    dforest: Object.freeze({ vis: 0.45, IR: 0.50, radar: 0.15 }),
    brush: Object.freeze({ vis: 0.20, IR: 0.20, radar: 0.05 }),
    village: Object.freeze({ vis: 0.30, IR: 0.25, radar: 0.20 }),
    city: Object.freeze({ vis: 0.45, IR: 0.40, radar: 0.30 }),
    capital: Object.freeze({ vis: 0.50, IR: 0.45, radar: 0.35 }),
    industry: Object.freeze({ vis: 0.40, IR: 0.35, radar: 0.30 }),
    dune: Object.freeze({ vis: 0.10, IR: 0.10, radar: 0.02 })
  });

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /**
   * 双线性采样：格子中心映射到 DEM 的 (0..cols) 区间
   * @param {{cols,rows,h:ArrayLike}} dem
   * @param {number} mapCols @param {number} mapRows 地图尺寸（可与 DEM 不同）
   */
  function demAt(dem, c, r, mapCols, mapRows) {
    if (!dem) return 0;
    const mc = mapCols || dem.cols, mr = mapRows || dem.rows;
    const fx = (c + 0.5) / mc * dem.cols - 0.5;
    const fy = (r + 0.5) / mr * dem.rows - 0.5;
    const x0 = Math.max(0, Math.min(dem.cols - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(dem.rows - 1, Math.floor(fy)));
    const x1 = Math.min(dem.cols - 1, x0 + 1);
    const y1 = Math.min(dem.rows - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0));
    const ty = Math.max(0, Math.min(1, fy - y0));
    const H = (x, y) => dem.h[y * dem.cols + x] || 0;
    const a = H(x0, y0) * (1 - tx) + H(x1, y0) * tx;
    const b = H(x0, y1) * (1 - tx) + H(x1, y1) * tx;
    return a * (1 - ty) + b * ty;
  }

  /** 地面高程（米）：cell.h 优先，其次 DEM，最后 elev 等级 */
  function cellElevM(cell, dem, c, r, mapCols, mapRows, levelM) {
    if (!cell) return 0;
    if (typeof cell.h === 'number') return cell.h;
    if (dem) return demAt(dem, c, r, mapCols, mapRows);
    return (cell.elev || 0) * (levelM || LEVEL_M);
  }

  /** 遮蔽物高度米：TERRAIN[].blk 是等级，1 级 = 20 m */
  function cellBlockM(terrainEntry, levelM) {
    if (!terrainEntry) return 0;
    return (terrainEntry.blk ? terrainEntry.blk : 0) * (levelM || LEVEL_M);
  }

  function cellTopM(cell, terrainEntry, dem, c, r, mapCols, mapRows, levelM) {
    return cellElevM(cell, dem, c, r, mapCols, mapRows, levelM) + cellBlockM(terrainEntry, levelM);
  }

  /**
   * 浮点格坐标上的顶面高程（地面双线性 + 最近格遮蔽物）
   * @param {Object} i
   * @param {number} i.fc @param {number} i.fr
   * @param {Function} i.elevAt (c,r) → 地面高程，调用方按需夹取边界
   * @param {Function} i.blockAt (c,r) → 遮蔽物高度
   * @param {boolean} [i.useDem=true] 无 DEM 时退化为最近格
   */
  function topAtFrac(i) {
    const fc = i.fc, fr = i.fr;
    if (!i.useDem) return i.elevAt(Math.round(fc), Math.round(fr)) + i.blockAt(Math.round(fc), Math.round(fr));
    const x0 = Math.floor(fc), y0 = Math.floor(fr);
    const tx = fc - x0, ty = fr - y0;
    const g = (c, r) => i.elevAt(c, r);
    const y1 = y0 + 1;
    const h = (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty)
            + (g(x0, y1) * (1 - tx) + g(x0 + 1, y1) * tx) * ty;
    return h + i.blockAt(Math.round(fc), Math.round(fr));
  }

  /** 该格地形对本方探测手段的衰减系数（0..1，乘在视程上） */
  function canopyAtten(terrainId, band, table) {
    const t = table || CANOPY;
    const row = t[terrainId];
    if (!row) return 1;                     // 裸地：不衰减
    // 老实现：雷达看金属反射（衰减小），红外受热遮蔽（衰减大），其余按可见光
    const v = band === 'radar' ? (row.radar || 0) : band === 'IR' ? (row.IR || 0) : (row.vis || 0);
    return 1 - v;
  }

  return { HEX_M, LEVEL_M, CANOPY, clamp, demAt, cellElevM, cellBlockM, cellTopM, topAtFrac, canopyAtten };
});