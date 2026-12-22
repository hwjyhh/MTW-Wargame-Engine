/* ============================================================
 * MTSE kernel/terrain.js —— 地图生成 / 地块移动消耗（纯函数）
 *
 * 从 js/systems/terrain.js 抽出。原实现直接读写全局 T_IDX / TERRAIN / Math.random；
 * 现在把索引表、地形表、随机源全部作为参数传入，返回新的地图对象。
 *
 * 注意与 kernel/movecost.js 的分工：
 *   movecost.js  = 几何坡度（高程差 ÷ 100 m）换算的行动力，来自 elevation.js
 *   terrain.js   = 地块基础代价（TERRAIN[].mv）+ 量化等级差 + 雷场/道路，来自 terrain.js
 * 两者在游戏里各用一处，别混。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).terrain = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MOB_IDX = Object.freeze({ leg: 0, wheel: 1, track: 2, air: 3 });
  const ROAD_MOBS = Object.freeze(['wheel', 'track']);
  const BRIDGEABLE = Object.freeze(['water', 'sea']);
  const ROADABLE = Object.freeze(['open', 'grass', 'farm', 'desert', 'sand', 'brush', 'dune']);

  /* ---------- 空地图 ---------- */
  function makeCells(cols, rows, fillIdx) {
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        // c/r 冗余存一份：坡度要按坐标取高程，而 moveCost 只拿得到格对象
        row.push({ c, r, t: fillIdx | 0, elev: 0, fort: 0, mine: 0, road: false });
      }
      cells.push(row);
    }
    return { cols, rows, cells };
  }

  /* ---------- 移动消耗（地块模型） ---------- */
  function moveCost(cell, mob, terrainTable, elevFrom) {
    const t = terrainTable[cell.t];
    const idx = MOB_IDX[mob] === undefined ? 3 : MOB_IDX[mob];
    let cost = t.mv[idx];
    if (cost === Infinity || cost === undefined) return Infinity;
    if (elevFrom !== undefined && cell.elev > elevFrom) cost += (cell.elev - elevFrom) * 0.5;
    if (cell.mine) cost += 1;
    if (cell.road && ROAD_MOBS.includes(mob)) cost = Math.max(0.3, cost * 0.5);
    return cost;
  }

  /**
   * 按类型生成地图
   * @param {Object} i
   * @param {string} i.type
   * @param {number} i.cols @param {number} i.rows
   * @param {Object} i.T_IDX   地形名 → 索引
   * @param {Array}  i.terrain 索引 → {id, mv}
   * @param {Function} i.rnd   整数区间随机 rnd(a,b)（含下界，不含上界）
   * @param {Function} i.rng   返回 [0,1)
   */
  function genMap(i) {
    const { type, cols, rows, T_IDX, terrain, rnd, rng } = i;
    const m = makeCells(cols, rows, T_IDX.open);
    const inb = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows;
    const setT = (c, r, id) => { if (inb(c, r)) m.cells[r][c].t = T_IDX[id]; };
    const setElev = (c, r, v) => { if (inb(c, r)) m.cells[r][c].elev = v; };
    const setFort = (c, r, v) => { if (inb(c, r)) m.cells[r][c].fort = v; };
    const setMine = (c, r, v) => { if (inb(c, r)) m.cells[r][c].mine = v; };
    const area = cols * rows;
    const rI = (a, b) => Math.floor(rnd(a, b));

    switch (type) {
      case 'urban':
        for (let k = 0; k < area * 0.45; k++) setT(rI(0, cols), rI(0, rows), 'village');
        for (let k = 0; k < area * 0.18; k++) {
          const c = rI(Math.floor(cols * 0.25), Math.floor(cols * 0.75));
          const r = rI(Math.floor(rows * 0.2), Math.floor(rows * 0.8));
          const roll = rng();
          setT(c, r, roll < 0.15 ? 'capital' : (roll < 0.55 ? 'city' : 'industry'));
        }
        break;
      case 'desert':
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) setT(c, r, rng() < 0.55 ? 'desert' : 'sand');
        for (let k = 0; k < area * 0.15; k++) { const c = rI(0, cols), r = rI(0, rows); setT(c, r, 'dune'); setElev(c, r, 1); }
        break;
      case 'forest':
        for (let k = 0; k < area * 0.55; k++) {
          const c = rI(0, cols), r = rI(0, rows);
          setT(c, r, rng() < 0.5 ? 'forest' : (rng() < 0.55 ? 'dforest' : 'brush'));
        }
        break;
      case 'mountain':
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const d = Math.abs(c - cols / 2) / cols;
          if (rng() < 0.45 + d * 0.3) { setT(c, r, 'hill'); setElev(c, r, 1); }
        }
        for (let k = 0; k < area * 0.18; k++) { const c = rI(0, cols), r = rI(0, rows); setT(c, r, 'mount'); setElev(c, r, 2); }
        for (let k = 0; k < area * 0.07; k++) { const c = rI(0, cols), r = rI(0, rows); setT(c, r, 'ridge'); setElev(c, r, 3); }
        break;
      case 'plains':
        for (let k = 0; k < area * 0.6; k++) setT(rI(0, cols), rI(0, rows), rng() < 0.5 ? 'grass' : 'farm');
        break;
      case 'amphibious':
        for (let r = 0; r < rows; r++) {
          const edge = cols * 0.55 + Math.sin(r * 0.35) * 3;
          for (let c = 0; c < cols; c++) {
            if (c < edge - 3) setT(c, r, rng() < 0.6 ? 'grass' : 'open');
            else if (c < edge) setT(c, r, 'beach');
            else setT(c, r, 'sea');
          }
        }
        break;
      case 'random':
      default: {
        const pool = ['open', 'grass', 'forest', 'hill', 'brush', 'farm', 'desert', 'rocky', 'village'];
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          if (rng() < 0.78) setT(c, r, pool[rI(0, pool.length)]);
          if (rng() < 0.15) setElev(c, r, rI(0, 4));
        }
        break;
      }
    }

    // 道路系统：中线横向 + 中线纵向
    const midR = Math.floor(rows * 0.5);
    for (let c = 0; c < cols; c++) {
      const cell = m.cells[midR][c];
      if (BRIDGEABLE.includes(terrain[cell.t].id)) cell.t = T_IDX.bridge;
      else if (ROADABLE.includes(terrain[cell.t].id)) cell.t = T_IDX.road;
      cell.road = true;
    }
    const midC = Math.floor(cols * 0.5);
    for (let r = 0; r < rows; r++) {
      const cell = m.cells[r][midC];
      if (BRIDGEABLE.includes(terrain[cell.t].id)) cell.t = T_IDX.bridge;
      else if (ROADABLE.includes(terrain[cell.t].id)) cell.t = T_IDX.highway;
      cell.road = true;
    }

    // 随机工事 / 雷场
    const fortN = Math.floor(area * 0.02), mineN = Math.floor(area * 0.015);
    for (let k = 0; k < fortN; k++) setFort(rI(0, cols), rI(0, rows), rI(1, 4));
    for (let k = 0; k < mineN; k++) setMine(rI(0, cols), rI(0, rows), rI(1, 4));

    return m;
  }

  return { MOB_IDX, ROAD_MOBS, BRIDGEABLE, ROADABLE, makeCells, moveCost, genMap };
});