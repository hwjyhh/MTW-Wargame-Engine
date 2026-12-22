#!/usr/bin/env node
/* ============================================================
 * equivalence-world.js —— 工兵 / 地形 / 弹种 / 高程 等价性回归
 *
 * 老代码：tools/fixtures/world-legacy.js（逐字照抄四个系统文件）
 * 新代码：kernel/engineer.js、kernel/terrain.js、kernel/ballistics.js、kernel/elevation.js
 *
 *   node tools/equivalence-world.js
 * ============================================================ */
'use strict';

const engineer = require('../js/kernel/engineer.js');
const terrain = require('../js/kernel/terrain.js');
const ballistics = require('../js/kernel/ballistics.js');
const elevation = require('../js/kernel/elevation.js');
const hexgeo = require('../js/kernel/hexgeo.js');
const { mulberry32 } = require('../js/kernel/types.js');
const createWorldLegacy = require('./fixtures/world-legacy.js');

let pass = 0, fail = 0;
const ok = () => pass++;
const ng = (tag, detail) => { fail++; if (fail <= 8) console.log(`  NG ${tag}: ${detail}`); };
const near = (a, b) => Math.abs(a - b) < 1e-12 || (a === b);

/* ---------- 共用地形表 ---------- */
const IDS = ['open', 'grass', 'forest', 'dforest', 'brush', 'hill', 'mount', 'ridge',
  'desert', 'sand', 'dune', 'village', 'city', 'capital', 'industry',
  'farm', 'rocky', 'beach', 'sea', 'water', 'road', 'highway', 'bridge'];
const T_IDX = {};
IDS.forEach((id, i) => { T_IDX[id] = i; });
const TERRAIN = IDS.map((id, i) => ({
  id,
  mv: [id === 'water' || id === 'sea' ? Infinity : 1 + (i % 3), 2, 1.5, 1],
  blk: id === 'forest' || id === 'dforest' ? 3 : (id === 'city' ? 4 : (id === 'hill' ? 1 : 0)),
  cov: 0, con: 0
}));

const HEX_M = 100;
const CFG = {
  LEVEL_M: 20, HEX_M: 100,
  CANOPY: {
    forest: { vis: 0.45, IR: 0.55, radar: 0.15 },
    dforest: { vis: 0.45, IR: 0.50, radar: 0.15 },
    brush: { vis: 0.20, IR: 0.20, radar: 0.05 },
    village: { vis: 0.30, IR: 0.25, radar: 0.20 },
    city: { vis: 0.45, IR: 0.40, radar: 0.30 },
    capital: { vis: 0.50, IR: 0.45, radar: 0.35 },
    industry: { vis: 0.40, IR: 0.35, radar: 0.30 },
    dune: { vis: 0.10, IR: 0.10, radar: 0.02 }
  }
};

const rng = mulberry32(31337);
const pick = a => a[Math.floor(rng() * a.length) % a.length];

/* ================= 1. 工兵 ================= */
{
  const N = 240;
  for (let k = 0; k < N; k++) {
    const map = { cols: 8, rows: 8, cells: [] };
    for (let r = 0; r < 8; r++) {
      const row = [];
      for (let c = 0; c < 8; c++) row.push({ c, r, t: Math.floor(rng() * IDS.length), mine: rng() < 0.3 ? 2 : 0, fort: Math.floor(rng() * 7) });
      map.cells.push(row);
    }
    const cellAt = (c, r) => (c >= 0 && r >= 0 && c < 8 && r < 8) ? map.cells[r][c] : null;
    const hexDist = (a, b) => hexgeo.hexDistance(a, b);

    const leg = createWorldLegacy({
      G: {}, TERRAIN, T_IDX, cellAt, hexDist, log: () => {}, addEffect: () => {},
      rnd: (a, b) => a + Math.random() * (b - a), rng: () => Math.random(), DEM: null, CFG
    }).engineer;

    const action = pick(['clear', 'mine', 'fortify', 'repair']);
    const mp = Math.floor(rng() * 5);
    const ec = Math.floor(rng() * 8), er = Math.floor(rng() * 8);
    const tc = Math.max(0, Math.min(7, ec + Math.floor(rng() * 3) - 1));
    const tr = Math.max(0, Math.min(7, er + Math.floor(rng() * 3) - 1));

    const engA = { mp, c: ec, r: er, dead: rng() < 0.1, def: { cat: rng() < 0.85 ? 'ENG' : 'ARM', name: 'E' } };
    const engB = JSON.parse(JSON.stringify(engA));
    const vehHp = 5 + rng() * 10, vehMax = 10 + rng() * 10;
    const vehA = { hp: vehHp, maxHp: vehMax, c: tc, r: tr, dead: rng() < 0.15, def: { cat: pick(['ARM', 'IFV', 'APC', 'INF']), name: 'V' } };
    const vehB = JSON.parse(JSON.stringify(vehA));
    const mineType = rng() < 0.5 ? 0 : 1 + Math.floor(rng() * 3);

    // 关键：老实现会就地改格子，内核要吃"被改之前"的快照
    const cellBefore = JSON.parse(JSON.stringify(cellAt(tc, tr)));
    const selfCellBefore = JSON.parse(JSON.stringify(cellAt(ec, er)));

    let oldOk, newRes;
    if (action === 'clear') {
      oldOk = leg.engineerClear(engA, tc, tr);
      newRes = engineer.clear(engB, cellBefore, hexgeo.hexDistance(engB, { c: tc, r: tr }));
    } else if (action === 'mine') {
      oldOk = leg.engineerMine(engA, tc, tr, mineType);
      newRes = engineer.mine(engB, cellBefore, hexgeo.hexDistance(engB, { c: tc, r: tr }), TERRAIN[cellBefore.t].id, mineType);
    } else if (action === 'fortify') {
      oldOk = leg.engineerFortify(engA);
      newRes = engineer.fortify(engB, selfCellBefore);
    } else {
      oldOk = leg.engineerRepair(engA, vehA);
      newRes = engineer.repair(engB, vehB, hexgeo.hexDistance(engB, vehB));
    }

    const errs = [];
    if (!!oldOk !== !!newRes.ok) errs.push(`ok ${oldOk} vs ${newRes.ok} (${newRes.reason})`);
    else if (oldOk && newRes.ok) {
      if (engA.mp !== newRes.patches.unit.mp) errs.push(`mp ${engA.mp} vs ${newRes.patches.unit.mp}`);
      if (action === 'clear' || action === 'mine' || action === 'fortify') {
        const after = action === 'fortify' ? cellAt(ec, er) : cellAt(tc, tr);
        if (newRes.patches.cell.mine !== undefined && after.mine !== newRes.patches.cell.mine) errs.push(`mine ${after.mine} vs ${newRes.patches.cell.mine}`);
        if (newRes.patches.cell.fort !== undefined && after.fort !== newRes.patches.cell.fort) errs.push(`fort ${after.fort} vs ${newRes.patches.cell.fort}`);
      }
      if (action === 'repair') {
        if (!near(vehA.hp, newRes.patches.target.hp)) errs.push(`hp ${vehA.hp} vs ${newRes.patches.target.hp}`);
        if (vehB.hp !== vehHp) errs.push('新实现不得修改载具');
      }
    }
    if (errs.length) ng('engineer', `${action} ${errs.join(' | ')}`); else ok();
  }
}

/* ================= 2. 地块移动消耗 ================= */
{
  for (let k = 0; k < 400; k++) {
    const cell = { c: 0, r: 0, t: Math.floor(rng() * IDS.length), elev: Math.floor(rng() * 5), mine: rng() < 0.2 ? 1 : 0, road: rng() < 0.3 };
    const mob = pick(['leg', 'wheel', 'track', 'air']);
    const elevFrom = rng() < 0.5 ? undefined : Math.floor(rng() * 5);
    const leg = createWorldLegacy({
      G: {}, TERRAIN, T_IDX, cellAt: () => cell, hexDist: () => 1, log: () => {}, addEffect: () => {},
      rnd: (a, b) => a + Math.random() * (b - a), rng: () => Math.random(), DEM: null, CFG
    }).terrain;
    const a = leg.moveCost(cell, mob, elevFrom);
    const b = terrain.moveCost(cell, mob, TERRAIN, elevFrom);
    if (a === b || (a === Infinity && b === Infinity) || near(a, b)) ok();
    else ng('moveCost', `${mob} t=${cell.t} road=${cell.road} ${a} vs ${b}`);
  }
}

/* ================= 3. 地图生成 ================= */
{
  const types = ['urban', 'desert', 'forest', 'mountain', 'plains', 'amphibious', 'random'];
  const COLS = 14, ROWS = 10;
  for (const type of types) {
    for (let seed = 0; seed < 3; seed++) {
      const orig = Math.random;
      Math.random = mulberry32(9000 + seed * 17);
      let oldMap;
      try {
        oldMap = createWorldLegacy({
          G: {}, TERRAIN, T_IDX, cellAt: () => null, hexDist: () => 1, log: () => {}, addEffect: () => {},
          rnd: (a, b) => a + Math.random() * (b - a), rng: () => Math.random(), DEM: null, CFG
        }).terrain.genMapByType(type, COLS, ROWS);
      } finally { Math.random = orig; }

      const g = mulberry32(9000 + seed * 17);
      const newMap = terrain.genMap({
        type, cols: COLS, rows: ROWS, T_IDX, terrain: TERRAIN,
        rnd: (a, b) => a + g() * (b - a), rng: () => g()
      });

      const errs = [];
      for (let r = 0; r < ROWS && !errs.length; r++) {
        for (let c = 0; c < COLS; c++) {
          const a = oldMap.cells[r][c], b = newMap.cells[r][c];
          if (a.t !== b.t) { errs.push(`t(${c},${r}) ${a.t} vs ${b.t}`); break; }
          if (a.elev !== b.elev) { errs.push(`elev(${c},${r})`); break; }
          if (a.fort !== b.fort) { errs.push(`fort(${c},${r})`); break; }
          if (a.mine !== b.mine) { errs.push(`mine(${c},${r})`); break; }
          if (!!a.road !== !!b.road) { errs.push(`road(${c},${r})`); break; }
        }
      }
      if (errs.length) ng('genMap', `${type}#${seed} ${errs[0]}`); else ok();
    }
  }
}

/* ================= 4. 弹种归类 ================= */
{
  const names = ['120mm APFSDS', '105mm APDS', '90mm APCR', '125mm HEAT', '155mm HESH',
    '122mm 榴弹', '30mm AP', '', '脱壳穿甲弹', '破甲弹', '碎甲弹', 'HE-FRAG', 'HE', '标枪导弹', 'M829A3'];
  const types = ['cannon', 'atgm', 'rpg', 'howitzer', 'mortar', 'mlrs', 'mg', '', 'sam'];
  const leg = createWorldLegacy({
    G: {}, TERRAIN, T_IDX, cellAt: () => null, hexDist: () => 1, log: () => {}, addEffect: () => {},
    rnd: (a, b) => a + Math.random() * (b - a), rng: () => Math.random(), DEM: null, CFG
  }).ballistics;

  for (const n of names) {
    for (const t of types) {
      const w = { n, t };
      const a1 = leg.ammoClass(w), b1 = ballistics.ammoClass(w);
      const a2 = leg.caliberOf(w), b2 = ballistics.caliberOf(w);
      if (a1 === b1 && a2 === b2) ok();
      else ng('ammo', `"${n}"/${t} ${a1}/${a2} vs ${b1}/${b2}`);
    }
  }
}

/* ================= 5. 高程 ================= */
{
  const DEM = { cols: 8, rows: 6, hexM: 100, h: [] };
  for (let i = 0; i < 8 * 6; i++) DEM.h.push(Math.round(80 + Math.sin(i) * 60 + (i % 7) * 11));

  const G = { map: { cols: 12, rows: 10 } };
  const mapCells = [];
  for (let r = 0; r < 10; r++) {
    const row = [];
    for (let c = 0; c < 12; c++) row.push({ c, r, t: Math.floor(rng() * IDS.length), elev: Math.floor(rng() * 5) });
    mapCells.push(row);
  }
  // 一半格子写入 cell.h，一半留给 DEM
  for (let r = 0; r < 10; r++) for (let c = 0; c < 12; c++) if ((c + r) % 2 === 0) mapCells[r][c].h = 100 + r * 3 + c;
  const cellAt = (c, r) => mapCells[Math.max(0, Math.min(9, r))][Math.max(0, Math.min(11, c))];

  const leg = createWorldLegacy({
    G, TERRAIN, T_IDX, cellAt, hexDist: hexgeo.hexDistance, log: () => {}, addEffect: () => {},
    rnd: (a, b) => a + Math.random() * (b - a), rng: () => Math.random(), DEM, CFG
  }).elevation;

  for (let k = 0; k < 300; k++) {
    const c = Math.floor(rng() * 12), r = Math.floor(rng() * 10);
    const errs = [];

    const d1 = leg.demAt(c, r), d2 = elevation.demAt(DEM, c, r, G.map.cols, G.map.rows);
    if (!near(d1, d2)) errs.push(`demAt ${d1} vs ${d2}`);

    const e1 = leg.cellElevM(c, r);
    const e2 = elevation.cellElevM(cellAt(c, r), DEM, c, r, G.map.cols, G.map.rows, CFG.LEVEL_M);
    if (!near(e1, e2)) errs.push(`cellElevM ${e1} vs ${e2}`);

    const b1 = leg.cellBlockM(c, r);
    const b2 = elevation.cellBlockM(TERRAIN[cellAt(c, r).t], CFG.LEVEL_M);
    if (!near(b1, b2)) errs.push(`cellBlockM ${b1} vs ${b2}`);

    const t1 = leg.cellTopM(c, r), t2 = e2 + b2;
    if (!near(t1, t2)) errs.push(`cellTopM ${t1} vs ${t2}`);

    // topAtFrac：浮点坐标落在 [0, cols-1] 内
    const fc = rng() * 11, fr = rng() * 9;
    const f1 = leg.topAtFrac(fc, fr);
    const f2 = elevation.topAtFrac({
      fc, fr, useDem: true,
      elevAt: (cc, rr) => elevation.cellElevM(
        mapCells[Math.max(0, Math.min(9, rr))][Math.max(0, Math.min(11, cc))],
        DEM, Math.max(0, Math.min(11, cc)), Math.max(0, Math.min(9, rr)), G.map.cols, G.map.rows, CFG.LEVEL_M),
      blockAt: (cc, rr) => elevation.cellBlockM(TERRAIN[cellAt(cc, rr).t], CFG.LEVEL_M)
    });
    if (!near(f1, f2)) errs.push(`topAtFrac ${f1} vs ${f2}`);

    for (const band of ['vis', 'IR', 'radar']) {
      const a = leg.canopyAtten(c, r, band);
      const b = elevation.canopyAtten(TERRAIN[cellAt(c, r).t].id, band);
      if (!near(a, b)) errs.push(`canopy(${band}) ${a} vs ${b}`);
    }

    if (errs.length) ng('elevation', `${errs.slice(0, 2).join(' | ')}`); else ok();
  }

  // 无 DEM 时退化路径
  const legNoDem = createWorldLegacy({
    G, TERRAIN, T_IDX, cellAt, hexDist: hexgeo.hexDistance, log: () => {}, addEffect: () => {},
    rnd: (a, b) => a + Math.random() * (b - a), rng: () => Math.random(), DEM: null, CFG
  }).elevation;
  for (let k = 0; k < 100; k++) {
    const c = Math.floor(rng() * 12), r = Math.floor(rng() * 10);
    const cell = cellAt(c, r);
    const e1 = legNoDem.cellElevM(c, r);
    const e2 = elevation.cellElevM(cell, null, c, r, 12, 10, CFG.LEVEL_M);
    if (near(e1, e2)) ok(); else ng('cellElevM/noDEM', `${e1} vs ${e2}`);
  }
}

console.log(`\n等价性对比（工兵 / 地形 / 弹种 / 高程）：`);
console.log(`  通过 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);