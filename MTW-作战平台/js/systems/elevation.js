/* ============================================================
 * MTSE systems/elevation.js
 * 地形空间几何：DEM 高程 / 3D 视线 / 坡度权重 / 遮蔽衰减
 *
 * 负责：
 *   ① 90m GeoTIFF 降采样后的 100×100 高程矩阵接入（data/terrain/*.js）
 *   ② 双线性高程采样 + 建筑物/树冠遮蔽高度
 *   ③ 沿视线的 3D 射线步进（插值高差，判定地形是否遮挡）
 *   ④ 坡度作为移动力权重（并限制各机动方式的最大爬坡）
 *   ⑤ 高地视野加成 + 森林/城市对红外、雷达的衰减
 *
 * 依赖：constants.js / geometry.js / terrain.js / state.js
 * 对外：window.MTSE_ELEV
 * 说明：没有 DEM 时全部退化为原来的 elev 等级模型，不影响既有玩法。
 * ============================================================ */
'use strict';

var MTSE_ELEV = (function () {

  const CFG = {
    HEX_M: 100,          // 每格 100 m
    LEVEL_M: 20,         // 无 DEM 时 1 个 elev 等级 = 20 m
    SUB: 4,              // 每格沿视线的子采样次数
    CLEAR: 0.5,          // 视线离地余量 m（贴地不算挡）
    OBS_H: 3.0,          // 观察者视线高 m（车长/瞄具，约在炮塔顶）
    TGT_H: 2.0,          // 目标投影高 m（车体+炮塔约 2.5 m，取其中部）

    /* 各机动方式的最大爬坡（高差/水平距离）与爬坡阻力系数 */
    MAX_GRADE: { leg: 0.90, wheel: 0.25, track: 0.55, air: 9 },
    CLIMB_K:   { leg: 1.5,  wheel: 4.0,  track: 2.5,  air: 0 },
    DESC_K:    { leg: 0.3,  wheel: 0.8,  track: 0.5,  air: 0 },

    /* 高地视野加成：每高出 100 m 视野 +25%，上限 +35% */
    HIGH_K: 0.25, HIGH_CAP: 0.35,

    /* 遮蔽物对各类探测的衰减（0 = 不衰减，1 = 完全屏蔽） */
    CANOPY: {
      forest:  { vis: 0.45, IR: 0.55, radar: 0.15 },
      dforest: { vis: 0.45, IR: 0.50, radar: 0.15 },
      brush:   { vis: 0.20, IR: 0.20, radar: 0.05 },
      village: { vis: 0.30, IR: 0.25, radar: 0.20 },
      city:    { vis: 0.45, IR: 0.40, radar: 0.30 },
      capital: { vis: 0.50, IR: 0.45, radar: 0.35 },
      industry:{ vis: 0.40, IR: 0.35, radar: 0.30 },
      dune:    { vis: 0.10, IR: 0.10, radar: 0.02 }
    }
  };

  let DEM = null;            // {cols, rows, hexM, h: Int16Array, minH, maxH, name}
  let _losCache = new Map(); // 视线缓存（每回合清）

  /* ---------------- ① DEM 接入 ---------------- */
  function install(dem) {
    if (!dem || !dem.h || !dem.cols || !dem.rows) return false;
    DEM = {
      name: dem.name || 'dem',
      cols: dem.cols, rows: dem.rows,
      hexM: dem.hexM || CFG.HEX_M,
      h: dem.h.length ? dem.h : new Int16Array(dem.h),
      minH: dem.minH, maxH: dem.maxH
    };
    applyToMap();
    _losCache.clear();
    return true;
  }

  /* 把 DEM 写回地图格子：cell.h（米）为真值，cell.elev 保留为量化等级供旧渲染使用 */
  function applyToMap() {
    if (!DEM || typeof G === 'undefined' || !G.map) return 0;
    const m = G.map;
    let n = 0, lo = Infinity, hi = -Infinity;
    // 先取一次极值，把等级换算成 0~4 的相对级（旧渲染 shadeHex 按 +10%/级 调亮度，
    // 用绝对米数/20 会到 20 级以上，直接过曝）
    for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) {
      const h = demAt(c, r);
      if (h < lo) lo = h; if (h > hi) hi = h;
    }
    const span = Math.max(CFG.LEVEL_M, hi - lo);
    const QMAX = 4;
    for (let r = 0; r < m.rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        const cell = m.cells[r][c];
        if (!cell) continue;
        const h = demAt(c, r);
        cell.h = h;
        cell.elev = Math.round((h - lo) / span * QMAX);   // 0~4 相对级
        n++;
      }
    }
    MTSE_ELEV._span = { lo, hi };
    return n;
  }

  /* 双线性采样：格子中心映射到 DEM 的 (0..cols) 区间 */
  function demAt(c, r) {
    // 公式在 js/kernel/elevation.js
    return MTSE_ADAPTER.game.demAt(MTSE_HOST, c, r);
  }

  /* ---------------- ② 格内高程 / 遮蔽物 ---------------- */
  /* 地面高程（米）：优先用 DEM 写入的 cell.h，否则回退到 elev 等级 */
  function cellElevM(c, r) {
    return MTSE_ADAPTER.game.cellElevM(MTSE_HOST, c, r);
  }

  /* 遮蔽物高度（米）：TERRAIN[].blk 是"等级"，1 级 = 20 m */
  function cellBlockM(c, r) {
    return MTSE_ADAPTER.game.cellBlockM(MTSE_HOST, c, r);
  }

  /* 地表+遮蔽物的顶面高程 */
  function cellTopM(c, r) { return cellElevM(c, r) + cellBlockM(c, r); }

  /* 浮点格坐标上的顶面高程（双线性插值地面 + 最近格遮蔽物） */
  function topAtFrac(fc, fr) {
    if (!DEM) return cellTopM(Math.round(fc), Math.round(fr));
    // 地面用双线性
    const x0 = Math.floor(fc), y0 = Math.floor(fr);
    const tx = fc - x0, ty = fr - y0;
    const g = (c, r) => cellElevM(
      Math.max(0, Math.min(G.map.cols - 1, c)),
      Math.max(0, Math.min(G.map.rows - 1, r)));
    const h = (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty)
            + (g(x0, y1v(y0)) * (1 - tx) + g(x0 + 1, y1v(y0)) * tx) * ty;
    // 遮蔽物取最近格
    return h + cellBlockM(Math.round(fc), Math.round(fr));
  }
  function y1v(y) { return Math.max(0, Math.min(G.map.rows - 1, y + 1)); }

  /* ---------------- ③ 3D 视线 ---------------- */
  /*
   * 沿六角格连线步进，逐点插值"视线高度"与"地形顶面高度"。
   * 不是直线判定：上坡挡住、翻过山脊后又能看见，都由高程插值自然得出。
   */
  function terrainLOS(a, b, opts) {
    opts = opts || {};
    const key = a.c + ',' + a.r + '>' + b.c + ',' + b.r + '|' + (opts.hA || 0) + '|' + (opts.hB || 0);
    if (_losCache.has(key)) return _losCache.get(key);

    const d = (typeof hexDist === 'function') ? hexDist(a, b) : 1;
    if (d <= 1) { _losCache.set(key, true); return true; }

    const hA = cellTopM(a.c, a.r) + (opts.hA !== undefined ? opts.hA : CFG.OBS_H);
    const hB = cellTopM(b.c, b.r) + (opts.hB !== undefined ? opts.hB : CFG.TGT_H);
    const steps = Math.max(2, Math.ceil(d * CFG.SUB));

    let ok = true;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const fc = a.c + (b.c - a.c) * t;
      const fr = a.r + (b.r - a.r) * t;
      // 端点所在格不参与遮挡判定（否则目标脚下那块地会挡住自己）
      const sc = Math.round(fc), sr = Math.round(fr);
      if ((sc === a.c && sr === a.r) || (sc === b.c && sr === b.r)) continue;
      const hLine = hA + (hB - hA) * t;
      if (topAtFrac(fc, fr) >= hLine - CFG.CLEAR) { ok = false; break; }
    }
    _losCache.set(key, ok);
    return ok;
  }

  function clearLOSCache() { _losCache.clear(); }

  /* ---------------- ④ 坡度与移动 ---------------- */
  /* 相邻格高差 ÷ 水平距离 = 坡度（无量纲，0.3 = 30% 坡） */
  function grade(from, to) {
    const dh = cellElevM(to.c, to.r) - cellElevM(from.c, from.r);
    return dh / CFG.HEX_M;
  }

  /* 坡度对移动力的修正：上坡加费，下坡略省；超过该机动方式极限则无法通行 */
  function slopeCost(from, to, mob) {
    if (!from || !to) return 0;
    const g = grade(from, to);
    const kind = mob === 'leg' ? 'leg' : mob === 'wheel' ? 'wheel' : mob === 'track' ? 'track' : 'air';
    if (Math.abs(g) > CFG.MAX_GRADE[kind]) return Infinity;
    return g > 0 ? g * CFG.CLIMB_K[kind] : g * CFG.DESC_K[kind];   // 下坡为负值 → 省力
  }

  /* ---------------- ⑤ 视野：高地加成与遮蔽衰减 ---------------- */
  function heightBonus(obs, tgt) {
    const dh = cellElevM(obs.c, obs.r) - cellElevM(tgt.c, tgt.r);
    if (dh <= 5) return 1;
    return 1 + Math.min(CFG.HIGH_CAP, dh / 100 * CFG.HIGH_K);
  }

  /* 该格地形对本方探测手段的衰减系数（0..1，乘在视程上） */
  function canopyAtten(c, r, band) {
    return MTSE_ADAPTER.game.canopyAtten(MTSE_HOST, c, r, band);
  }

  return {
    CFG, install, applyToMap, demAt, cellElevM, cellBlockM, cellTopM,
    terrainLOS, clearLOSCache, grade, slopeCost, heightBonus, canopyAtten,
    get DEM() { return DEM; }
  };
})();

if (typeof window !== 'undefined') window.MTSE_ELEV = MTSE_ELEV;

/* ============================================================
 * 与既有模块的接线（只做加法，不改原函数语义）
 * ============================================================ */
if (typeof window !== 'undefined') {

  /* ① cellHeight：返回"等级"单位，但把米制高程折算进去，保持既有阈值不变 */
  const _cellHeight = (typeof window.cellHeight === 'function') ? window.cellHeight : null;
  if (_cellHeight) window.cellHeight = function (c, r) {
    const cell = (typeof cellAt === 'function') ? cellAt(c, r) : null;
    if (cell && (typeof cell.h === 'number' || MTSE_ELEV.DEM)) {
      const t = TERRAIN[cell.t];
      return MTSE_ELEV.cellElevM(c, r) / MTSE_ELEV.CFG.LEVEL_M + (t && t.blk ? t.blk : 0);
    }
    return _cellHeight.apply(this, arguments);
  };

  /* ② hasLOS / hasLOS3D：改成沿高程插值步进 */
  const _hasLOS = (typeof window.hasLOS === 'function') ? window.hasLOS : null;
  if (_hasLOS) window.hasLOS = function (a, b) {
    if (!MTSE_ELEV.DEM) return _hasLOS.apply(this, arguments);
    return MTSE_ELEV.terrainLOS(a, b, { hA: MTSE_ELEV.CFG.OBS_H, hB: MTSE_ELEV.CFG.TGT_H });
  };
  if (window.hasLOS3D) {
    const _hasLOS3D = window.hasLOS3D;
    window.hasLOS3D = function (a, b, hA, hB) {
      if (!MTSE_ELEV.DEM) return _hasLOS3D.apply(this, arguments);
      return MTSE_ELEV.terrainLOS(a, b, { hA: hA, hB: hB });
    };
  }

  /* ③ moveCost：把高程差换成"坡度 × 阻力系数"，并挡掉爬不上去的坡。
     第四个参数现在可以传"出发格的格对象"（movement.js 已改成传格对象）。 */
  const _moveCost = (typeof window.moveCost === 'function') ? window.moveCost : null;
  if (_moveCost) window.moveCost = function (cell, mob, elevFrom) {
    const base = _moveCost.apply(this, arguments);
    if (base === Infinity) return Infinity;
    if (elevFrom && typeof elevFrom === 'object') {
      const extra = MTSE_ELEV.slopeCost(elevFrom, cell, mob);
      if (extra === Infinity) return Infinity;          // 坡度超过该机动方式极限
      return Math.max(0.4, base + extra);
    }
    return base;
  };

  /* ④ 视野：高地加成 + 林/城对红外/雷达的衰减（在地形增强版 canSee 里生效） */
  const _sensorRange = (typeof window.sensorRange === 'function') ? window.sensorRange : null;
  if (_sensorRange) window.sensorRange = function (u) {
    const base = _sensorRange.apply(this, arguments);
    if (!MTSE_ELEV.DEM) return base;
    const band = (u.def && u.def.sens && u.def.sens.radar > 0) ? 'radar' : 'vis';
    return base * MTSE_ELEV.canopyAtten(u.c, u.r, band);   // 观察者自己躲在林子里也看不清
  };

  /* ⑤ canSee 地形增强版：保留原判定顺序，补三项
       · 高地俯视低地：视程 × heightBonus
       · 目标在森林/城市：红外、雷达按波段衰减
       · 视线仍走 hasLOS（已换成高程插值步进） */
  if (window.canSee) {
    const _canSee = window.canSee;
    window.canSee = function (observer, target) {
      if (!MTSE_ELEV.DEM) return _canSee.apply(this, arguments);
      if (observer.side === target.side) return true;
      if (observer.dead || target.dead) return false;

      const d = hexDist(observer, target);
      // 高地加成：站得高看得远
      const sr = sensorRange(observer) * MTSE_ELEV.heightBonus(observer, target);
      if (d > sr) return false;
      if (!hasLOS(observer, target)) return false;

      if (target.def.mob === 'air') {
        if (typeof radarParams === 'function' && typeof radarSNR === 'function') {
          const rp = radarParams(observer);
          if (!rp) return false;
          if (observer.radarOn === false) return false;
          // 目标贴着树冠/城市低飞时雷达回波衰减
          const att = MTSE_ELEV.canopyAtten(target.c, target.r, 'radar');
          return radarSNR(observer, target) * att > 10;
        }
        return false;
      }

      const cell = cellAt(target.c, target.r);
      const band = (observer.def.sens && observer.def.sens.radar > 0) ? 'radar' : 'IR';
      // 目标所处遮蔽物对红外/雷达的额外衰减（越低频段越无视植被，这里按光学/红外处理）
      const att = MTSE_ELEV.canopyAtten(target.c, target.r, band);
      if (att < 0.55 && d > sr * 0.5) return false;          // 深林/城区内目标，中远距离直接失去接触

      let con = TERRAIN[cell.t].con + (target.def.stealth - 5) * 0.04;
      if (target.decoyActive) return false;
      if (target.stance === 'defense')     con += 0.2;
      else if (target.stance === 'attack') con -= 0.25;
      if (target.moving) con -= 0.15;
      if (target.cryptoBrokenBy != null) con -= 0.4;
      return (sr - d + 2 - con * 8) > 1;
    };
  }
}