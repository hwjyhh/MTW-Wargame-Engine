/* ============================================================
 * tools/fixtures/world-legacy.js
 *
 * 逐字照抄自游戏里四个系统文件，只把自由变量换成工厂参数：
 *   engineer.js  —— isEngineer / engineerClear / engineerMine / engineerFortify / engineerRepair
 *   terrain.js   —— makeMap / moveCost / genMapByType
 *   ballistics.js—— caliberOf / ammoClass
 *   elevation.js —— demAt / cellElevM / cellBlockM / cellTopM / topAtFrac / canopyAtten
 *
 * 不要修改这个文件：它是基线。
 * ============================================================ */
'use strict';

module.exports = function createWorldLegacy(env) {
  const { G, TERRAIN, T_IDX, cellAt, hexDist, log, addEffect, rnd, rng, DEM, CFG } = env;

  /* ================= engineer.js ================= */
  function isEngineer(u) {
    return u && !u.dead && u.def.cat === 'ENG';
  }

  function engineerClear(eng, c, r) {
    if (!isEngineer(eng)) return false;
    if (hexDist(eng, { c, r }) > 1) { log('必须相邻', 'lg-sys'); return false; }
    if (eng.mp < 1) { log('MP不足', 'lg-sys'); return false; }

    const cell = cellAt(c, r);
    if (!cell) return false;

    let did = false;
    if (cell.mine) { cell.mine = 0; did = true; }
    if (cell.fort > 0) { cell.fort = Math.max(0, cell.fort - 1); did = true; }
    if (!did) { log('该格无障碍', 'lg-sys'); return false; }

    eng.mp -= 1;
    log(`${eng.def.name} 破障 (${c},${r})`, 'lg-ok');
    addEffect('text', c, r, { dur: 25, text: '破障', color: '#7ee787' });
    return true;
  }

  function engineerMine(eng, c, r, mineType) {
    if (!isEngineer(eng)) return false;
    if (hexDist(eng, { c, r }) > 1) { log('必须相邻', 'lg-sys'); return false; }
    if (eng.mp < 2) { log('MP不足(2)', 'lg-sys'); return false; }

    const cell = cellAt(c, r);
    if (!cell) return false;
    const tid = TERRAIN[cell.t].id;
    if (['water', 'lake', 'sea'].includes(tid)) { log('无法布雷', 'lg-sys'); return false; }

    mineType = mineType || 3;
    cell.mine = Math.max(cell.mine, mineType);
    eng.mp -= 2;
    log(`${eng.def.name} 布雷 (${c},${r})`, 'lg-ok');
    addEffect('text', c, r, { dur: 30, text: '布雷', color: '#f0883e' });
    return true;
  }

  function engineerFortify(eng) {
    if (!isEngineer(eng)) return false;
    if (eng.mp < 2) { log('MP不足(2)', 'lg-sys'); return false; }

    const cell = cellAt(eng.c, eng.r);
    if (cell.fort >= 6) { log('工事已最高', 'lg-sys'); return false; }

    cell.fort = Math.min(6, cell.fort + 1);
    eng.mp -= 2;
    log(`${eng.def.name} 修工事 Lv${cell.fort}`, 'lg-ok');
    addEffect('text', eng.c, eng.r, { dur: 30, text: 'Lv' + cell.fort, color: '#79c0ff' });
    return true;
  }

  function engineerRepair(eng, veh) {
    if (!isEngineer(eng)) return false;
    if (!veh || veh.dead || !['ARM', 'IFV', 'APC', 'NAV', 'HELI'].includes(veh.def.cat)) {
      log('目标无效', 'lg-sys'); return false;
    }
    if (hexDist(eng, veh) > 1) { log('必须相邻', 'lg-sys'); return false; }
    if (eng.mp < 3) { log('MP不足(3)', 'lg-sys'); return false; }
    if (veh.hp >= veh.maxHp) { log('未受损', 'lg-sys'); return false; }

    const heal = Math.min(veh.maxHp - veh.hp, Math.ceil(veh.maxHp * 0.25));
    veh.hp += heal;
    eng.mp -= 3;
    log(`${eng.def.name} 维修 ${veh.def.name} +${heal.toFixed(1)}HP`, 'lg-ok');
    addEffect('text', veh.c, veh.r, { dur: 35, text: '+' + heal.toFixed(0), color: '#3fb950' });
    return true;
  }

  /* ================= terrain.js ================= */
  function makeMap(cols, rows, fill) {
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        row.push({ c, r, t: T_IDX[fill || 'open'], elev: 0, fort: 0, mine: 0, road: false });
      }
      cells.push(row);
    }
    return { cols, rows, cells };
  }

  function moveCost(cell, mob, elevFrom) {
    const t = TERRAIN[cell.t];
    const idx = mob === 'leg' ? 0 : mob === 'wheel' ? 1 : mob === 'track' ? 2 : 3;
    let cost = t.mv[idx];
    if (cost === Infinity || cost === undefined) return Infinity;
    if (elevFrom !== undefined && cell.elev > elevFrom) cost += (cell.elev - elevFrom) * 0.5;
    if (cell.mine) cost += 1;
    if (cell.road && (mob === 'wheel' || mob === 'track')) cost = Math.max(0.3, cost * 0.5);
    return cost;
  }

  function genMapByType(type, cols, rows) {
    const m = makeMap(cols, rows, 'open');
    const setT = (c, r, id) => { if (c >= 0 && r >= 0 && c < cols && r < rows) m.cells[r][c].t = T_IDX[id]; };
    const setElev = (c, r, v) => { if (c >= 0 && r >= 0 && c < cols && r < rows) m.cells[r][c].elev = v; };
    const setFort = (c, r, v) => { if (c >= 0 && r >= 0 && c < cols && r < rows) m.cells[r][c].fort = v; };
    const setMine = (c, r, v) => { if (c >= 0 && r >= 0 && c < cols && r < rows) m.cells[r][c].mine = v; };
    const area = cols * rows;
    const rI = (a, b) => Math.floor(rnd(a, b));

    switch (type) {
      case 'urban':
        for (let i = 0; i < area * 0.45; i++) setT(rI(0, cols), rI(0, rows), 'village');
        for (let i = 0; i < area * 0.18; i++) {
          const c = rI(Math.floor(cols * 0.25), Math.floor(cols * 0.75));
          const r = rI(Math.floor(rows * 0.2), Math.floor(rows * 0.8));
          const roll = Math.random();
          setT(c, r, roll < 0.15 ? 'capital' : (roll < 0.55 ? 'city' : 'industry'));
        }
        break;
      case 'desert':
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) setT(c, r, Math.random() < 0.55 ? 'desert' : 'sand');
        for (let i = 0; i < area * 0.15; i++) { const c = rI(0, cols), r = rI(0, rows); setT(c, r, 'dune'); setElev(c, r, 1); }
        break;
      case 'forest':
        for (let i = 0; i < area * 0.55; i++) {
          const c = rI(0, cols), r = rI(0, rows);
          setT(c, r, Math.random() < 0.5 ? 'forest' : (Math.random() < 0.55 ? 'dforest' : 'brush'));
        }
        break;
      case 'mountain':
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const d = Math.abs(c - cols / 2) / cols;
          if (Math.random() < 0.45 + d * 0.3) { setT(c, r, 'hill'); setElev(c, r, 1); }
        }
        for (let i = 0; i < area * 0.18; i++) { const c = rI(0, cols), r = rI(0, rows); setT(c, r, 'mount'); setElev(c, r, 2); }
        for (let i = 0; i < area * 0.07; i++) { const c = rI(0, cols), r = rI(0, rows); setT(c, r, 'ridge'); setElev(c, r, 3); }
        break;
      case 'plains':
        for (let i = 0; i < area * 0.6; i++) setT(rI(0, cols), rI(0, rows), Math.random() < 0.5 ? 'grass' : 'farm');
        break;
      case 'amphibious':
        for (let r = 0; r < rows; r++) {
          const edge = cols * 0.55 + Math.sin(r * 0.35) * 3;
          for (let c = 0; c < cols; c++) {
            if (c < edge - 3) setT(c, r, Math.random() < 0.6 ? 'grass' : 'open');
            else if (c < edge) setT(c, r, 'beach');
            else setT(c, r, 'sea');
          }
        }
        break;
      case 'random':
      default: {
        const pool = ['open', 'grass', 'forest', 'hill', 'brush', 'farm', 'desert', 'rocky', 'village'];
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          if (Math.random() < 0.78) setT(c, r, pool[rI(0, pool.length)]);
          if (Math.random() < 0.15) setElev(c, r, rI(0, 4));
        }
        break;
      }
    }

    const midR = Math.floor(rows * 0.5);
    for (let c = 0; c < cols; c++) {
      const cell = m.cells[midR][c];
      if (cell.t === T_IDX['water'] || cell.t === T_IDX['sea']) cell.t = T_IDX['bridge'];
      else if (['open', 'grass', 'farm', 'desert', 'sand', 'brush', 'dune'].includes(TERRAIN[cell.t].id)) cell.t = T_IDX['road'];
      cell.road = true;
    }
    const midC = Math.floor(cols * 0.5);
    for (let r = 0; r < rows; r++) {
      const cell = m.cells[r][midC];
      if (cell.t === T_IDX['water'] || cell.t === T_IDX['sea']) cell.t = T_IDX['bridge'];
      else if (['open', 'grass', 'farm', 'desert', 'sand', 'brush', 'dune'].includes(TERRAIN[cell.t].id)) cell.t = T_IDX['highway'];
      cell.road = true;
    }

    const fortN = Math.floor(area * 0.02), mineN = Math.floor(area * 0.015);
    for (let i = 0; i < fortN; i++) setFort(rI(0, cols), rI(0, rows), rI(1, 4));
    for (let i = 0; i < mineN; i++) setMine(rI(0, cols), rI(0, rows), rI(1, 4));

    return m;
  }

  /* ================= ballistics.js ================= */
  function caliberOf(w) {
    const m = /(\d{2,3}(?:\.\d+)?)\s*mm/i.exec(String(w && w.n ? w.n : ''));
    return m ? parseFloat(m[1]) : 100;
  }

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

  /* ================= elevation.js ================= */
  const LEVEL_M = CFG.LEVEL_M;

  function demAt(c, r) {
    if (!DEM) return 0;
    const fx = (c + 0.5) / (G.map ? G.map.cols : DEM.cols) * DEM.cols - 0.5;
    const fy = (r + 0.5) / (G.map ? G.map.rows : DEM.rows) * DEM.rows - 0.5;
    const x0 = Math.max(0, Math.min(DEM.cols - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(DEM.rows - 1, Math.floor(fy)));
    const x1 = Math.min(DEM.cols - 1, x0 + 1);
    const y1 = Math.min(DEM.rows - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
    const H = (x, y) => DEM.h[y * DEM.cols + x] || 0;
    const a = H(x0, y0) * (1 - tx) + H(x1, y0) * tx;
    const b = H(x0, y1) * (1 - tx) + H(x1, y1) * tx;
    return a * (1 - ty) + b * ty;
  }

  function cellElevM(c, r) {
    if (typeof cellAt !== 'function') return 0;
    const cell = cellAt(c, r);
    if (!cell) return 0;
    if (typeof cell.h === 'number') return cell.h;
    if (DEM) return demAt(c, r);
    return (cell.elev || 0) * CFG.LEVEL_M;
  }

  function cellBlockM(c, r) {
    const cell = typeof cellAt === 'function' ? cellAt(c, r) : null;
    if (!cell) return 0;
    const t = TERRAIN[cell.t];
    return (t && t.blk ? t.blk : 0) * CFG.LEVEL_M;
  }

  function cellTopM(c, r) { return cellElevM(c, r) + cellBlockM(c, r); }

  function topAtFrac(fc, fr) {
    if (!DEM) return cellTopM(Math.round(fc), Math.round(fr));
    const x0 = Math.floor(fc), y0 = Math.floor(fr);
    const tx = fc - x0, ty = fr - y0;
    const g = (c, r) => cellElevM(
      Math.max(0, Math.min(G.map.cols - 1, c)),
      Math.max(0, Math.min(G.map.rows - 1, r)));
    const h = (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty)
      + (g(x0, y1v(y0)) * (1 - tx) + g(x0 + 1, y1v(y0)) * tx) * ty;
    return h + cellBlockM(Math.round(fc), Math.round(fr));
  }
  function y1v(y) { return Math.max(0, Math.min(G.map.rows - 1, y + 1)); }

  function canopyAtten(c, r, band) {
    const cell = typeof cellAt === 'function' ? cellAt(c, r) : null;
    if (!cell) return 1;
    const t = TERRAIN[cell.t];
    if (!t) return 1;
    const k = CFG.CANOPY[t.id];
    if (!k) return 1;
    const v = band === 'radar' ? (k.radar || 0) : band === 'IR' ? (k.IR || 0) : (k.vis || 0);
    return 1 - v;
  }

  return {
    engineer: { isEngineer, engineerClear, engineerMine, engineerFortify, engineerRepair },
    terrain: { makeMap, moveCost, genMapByType },
    ballistics: { caliberOf, ammoClass },
    elevation: { demAt, cellElevM, cellBlockM, cellTopM, topAtFrac, canopyAtten }
  };
};