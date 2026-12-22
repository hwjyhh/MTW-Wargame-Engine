#!/usr/bin/env node
/* ============================================================
 * equivalence-wiring.js —— 接线对账：**真的加载游戏源码**
 *
 * 前面的 equivalence-*.js 比的是"抄本"；这里用 node:vm 把游戏里
 * js/systems/*.js 原文件跑起来，再让 adapters/game.js 走内核算一遍，
 * 两边结果逐字段比较。这一层过了，接线才算安全。
 *
 *   node tools/equivalence-wiring.js <游戏目录>
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const GAME = process.argv[2];
if (!GAME) {
  console.error('用法：node tools/equivalence-wiring.js <旧版游戏目录>');
  process.exit(1);
}
const adapter = require('../js/adapters/game.js');
const { mulberry32 } = require('../js/kernel/types.js');

let pass = 0, fail = 0;
const ok = () => pass++;
const ng = (tag, msg) => { fail++; if (fail <= 10) console.log(`  NG ${tag}: ${msg}`); };
const near = (a, b) => a === b || Math.abs(a - b) < 1e-12;

/* ---------------- 地形表（与游戏同构，够用即可） ---------------- */
const IDS = ['open', 'grass', 'forest', 'dforest', 'brush', 'hill', 'mount', 'ridge', 'desert',
  'sand', 'dune', 'village', 'city', 'capital', 'industry', 'farm', 'rocky', 'beach',
  'sea', 'water', 'road', 'highway', 'bridge'];
const T_IDX = {};
IDS.forEach((id, i) => { T_IDX[id] = i; });
const TERRAIN = IDS.map((id, i) => ({
  id,
  cov: [0, 0.1, 0.3, 0.35, 0.15, 0.25, 0.4, 0.45, 0, 0, 0.05, 0.3, 0.45, 0.5, 0.35, 0.05, 0.3, 0, 0, 0, 0, 0, 0][i] || 0,
  con: [0, 0.1, 0.4, 0.45, 0.2, 0.3, 0.5, 0.55, 0, 0, 0.1, 0.35, 0.5, 0.55, 0.4, 0.05, 0.35, 0, 0, 0, 0, 0, 0][i] || 0,
  blk: id === 'forest' || id === 'dforest' ? 3 : (id === 'city' ? 4 : 0),
  mv: id === 'water' || id === 'sea' ? [1, Infinity, Infinity, 1] : [1 + (i % 4) * 0.5, 2, 1.5, 1]
}));

/* ---------------- 地图 / G ---------------- */
const COLS = 12, ROWS = 10;
const rng = mulberry32(20261111);
const cells = [];
for (let r = 0; r < ROWS; r++) {
  const row = [];
  for (let c = 0; c < COLS; c++) {
    row.push({
      c, r, t: Math.floor(rng() * IDS.length), elev: Math.floor(rng() * 5),
      fort: rng() < 0.2 ? Math.floor(rng() * 4) : 0,
      mine: rng() < 0.15 ? 2 : 0, road: rng() < 0.25
    });
  }
  cells.push(row);
}
const cellAt = (c, r) => (c >= 0 && r >= 0 && c < COLS && r < ROWS) ? cells[r][c] : null;
const G = {
  map: { cols: COLS, rows: ROWS, cells },
  wrecks: [{ c: 2, r: 3 }, { c: 5, r: 7 }],
  commLinks: { blue: { strength: 88 }, red: { strength: 61 } }
};
const host = {
  G, TERRAIN, T_IDX, cellAt,
  hexDist: (a, b) => hexgeoDistance(a, b),
  wrecks: G.wrecks,
  dem: () => sandbox.MTW_ELEV && sandbox.MTW_ELEV.DEM
};
function hexOf(u) { return { c: u.c, r: u.r, d() { return 0; } }; }
const hexDist = (a, b) => hexgeoDistance(a, b);
function hexgeoDistance(a, b) {
  const ax = a.c - (a.r - (a.r & 1)) / 2, az = a.r;
  const bx = b.c - (b.r - (b.r & 1)) / 2, bz = b.r;
  const dx = ax - bx, dz = az - bz;
  return Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz));
}

/* ---------------- 沙箱：加载真实游戏源码 ---------------- */
const sandbox = {
  console, Math, JSON, Date, parseInt, parseFloat, String, Number, Object, Array, isNaN, Infinity,
  clamp: (v, a, b) => (v < a ? a : v > b ? b : v),
  cellAt, TERRAIN, T_IDX, G, hexDist,
  ANTI_AIR_WEAPON_TYPES: ['sam', 'manpads', 'aaa'],
  SMALL_ARMS_TYPES: ['rifle', 'mg', 'sniper', 'gl'],
  log: () => {}, addEffect: () => {}, prompt: () => '3',
  window: {}, rnd: (a, b) => a + Math.random() * (b - a),
  rng: () => Math.random()
};
sandbox.globalThis = sandbox;

function load(rel) {
  const p = path.join(GAME, rel);
  if (!fs.existsSync(p)) return false;
  vm.runInNewContext(fs.readFileSync(p, 'utf8'), sandbox, { filename: p });
  return true;
}

const loaded = {
  combat: load('js/systems/combat.js'),
  engineer: load('js/systems/engineer.js'),
  terrain: load('js/systems/terrain.js'),
  elevation: load('js/systems/elevation.js')
};
console.log('加载游戏源码：', Object.entries(loaded).map(([k, v]) => `${k}=${v ? '✓' : '✗'}`).join(' '));
if (!loaded.combat) { console.log('找不到游戏目录，传入参数：node tools/equivalence-wiring.js <游戏目录>'); process.exit(1); }

/* ---------------- 1. 命中率 ---------------- */
{
  const N = 800;
  for (let k = 0; k < N; k++) {
    const shooter = {
      c: Math.floor(rng() * COLS), r: Math.floor(rng() * ROWS),
      side: rng() < 0.5 ? 'blue' : 'red', sup: Math.floor(rng() * 30), morale: 20 + Math.floor(rng() * 80),
      stance: ['attack', 'defense', 'move', 'hold'][Math.floor(rng() * 4)],
      jamming: Math.floor(rng() * 20),
      def: { training: Math.floor(rng() * 10), mob: 'track', cat: 'ARM', ew: { decoy: 0 } }
    };
    const target = {
      c: Math.floor(rng() * COLS), r: Math.floor(rng() * ROWS),
      stance: ['attack', 'defense', 'move', 'hold'][Math.floor(rng() * 4)],
      dugIn: rng() < 0.3 ? 1 : 0, moved: rng() < 0.3 ? 1 : 0, moving: rng() < 0.2,
      pulseStunned: rng() < 0.1 ? 2 : 0, jamming: Math.floor(rng() * 20),
      decoyActive: rng() < 0.1, cryptoBrokenBy: rng() < 0.1 ? shooter.side : null,
      def: {
        cat: ['INF', 'ARM', 'IFV', 'APC', 'ART'][Math.floor(rng() * 5)],
        mob: ['leg', 'track', 'wheel', 'static'][Math.floor(rng() * 4)],
        aps: Math.floor(rng() * 3), era: Math.floor(rng() * 3),
        ew: { decoy: Math.floor(rng() * 4) }
      }
    };
    const w = {
      t: ['cannon', 'atgm', 'rpg', 'mg', 'mortar', 'sam'][Math.floor(rng() * 6)],
      n: ['120mm APFSDS', '标枪导弹', 'RPG-7', '12.7mm MG', '81mm 迫击炮', 'PAC-3'][Math.floor(rng() * 6)],
      acc: 0.4 + rng() * 0.5, r: 1 + Math.floor(rng() * 8),
      guid: rng() < 0.4 ? 1 : 0
    };
    const dist = Math.floor(rng() * 10);

    const a = sandbox.hitChance(shooter, target, w, dist);
    const b = adapter.hitChance(host, shooter, target, w, dist);
    if (near(a, b)) ok(); else ng('hitChance', `${a} vs ${b} (w=${w.t} dist=${dist})`);
  }
}

/* ---------------- 2. 主动防护 ---------------- */
{
  const N = 400;
  for (let k = 0; k < N; k++) {
    const tgt = {
      apsShots: Math.floor(rng() * 4),
      def: { aps: Math.floor(rng() * 3), era: Math.floor(rng() * 3) }
    };
    const w = {
      t: ['cannon', 'atgm', 'rpg', 'drone', 'mortar'][Math.floor(rng() * 5)],
      n: ['120mm APFSDS', '破甲弹', 'HEAT', 'RPG-7', '碎甲弹'][Math.floor(rng() * 5)]
    };
    const hits = Math.floor(rng() * 4);
    const seed = 5000 + k;
    // 老实现会就地扣 target.apsShots，内核要吃扣之前的快照
    const tgtB = JSON.parse(JSON.stringify(tgt));

    const orig = Math.random;
    Math.random = mulberry32(seed);
    let a;
    try { a = sandbox.applyProtection(tgt, w, hits); } finally { Math.random = orig; }
    const b = adapter.applyProtection(host, tgtB, w, hits, mulberry32(seed));

    const errs = [];
    if (a.blocked !== b.blocked) errs.push(`blocked ${a.blocked}/${b.blocked}`);
    if (a.apsFired !== b.apsFired) errs.push('apsFired');
    if (a.eraFired !== b.eraFired) errs.push('eraFired');
    if (errs.length) ng('applyProtection', errs.join(' ')); else ok();
  }
}

/* ---------------- 3. 工兵 ---------------- */
if (loaded.engineer) {
  for (let k = 0; k < 200; k++) {
    const ec = Math.floor(rng() * COLS), er = Math.floor(rng() * ROWS);
    const tc = Math.max(0, Math.min(COLS - 1, ec + Math.floor(rng() * 3) - 1));
    const tr = Math.max(0, Math.min(ROWS - 1, er + Math.floor(rng() * 3) - 1));
    const engA = { mp: Math.floor(rng() * 5), c: ec, r: er, dead: rng() < 0.1, def: { cat: rng() < 0.85 ? 'ENG' : 'ARM', name: '工兵' } };
    const engB = JSON.parse(JSON.stringify(engA));
    const cellSnap = JSON.parse(JSON.stringify(cellAt(tc, tr)));
    const selfSnap = JSON.parse(JSON.stringify(cellAt(ec, er)));
    const vehHp = 5 + rng() * 10, vehMax = 10 + rng() * 10;
    const vehA = { hp: vehHp, maxHp: vehMax, c: tc, r: tr, dead: rng() < 0.15, def: { cat: ['ARM', 'IFV', 'APC', 'INF'][Math.floor(rng() * 4)], name: '车' } };
    const vehB = JSON.parse(JSON.stringify(vehA));
    const action = Math.floor(rng() * 4);
    const mineType = rng() < 0.5 ? 0 : 1 + Math.floor(rng() * 3);

    let oldOk, res;
    if (action === 0) { res = adapter.engineerClear(host, engB, tc, tr); oldOk = sandbox.engineerClear(engA, tc, tr); }
    else if (action === 1) { res = adapter.engineerMine(host, engB, tc, tr, mineType); oldOk = sandbox.engineerMine(engA, tc, tr, mineType); }
    else if (action === 2) { res = adapter.engineerFortify(host, engB); oldOk = sandbox.engineerFortify(engA); }
    else { res = adapter.engineerRepair(host, engB, vehB); oldOk = sandbox.engineerRepair(engA, vehA); }

    const errs = [];
    if (!!oldOk !== !!res.ok) errs.push(`ok ${oldOk}/${res.ok}(${res.reason})`);
    else if (oldOk) {
      if (engA.mp !== res.patches.unit.mp) errs.push(`mp ${engA.mp}/${res.patches.unit.mp}`);
      const afterSelf = action === 2;
      const after = afterSelf ? cellAt(ec, er) : cellAt(tc, tr);
      if (res.patches.cell && res.patches.cell.mine !== undefined && after.mine !== res.patches.cell.mine) errs.push(`mine ${after.mine}/${res.patches.cell.mine}`);
      if (res.patches.cell && res.patches.cell.fort !== undefined && after.fort !== res.patches.cell.fort) errs.push(`fort ${after.fort}/${res.patches.cell.fort}`);
      if (action === 3 && !near(vehA.hp, res.patches.target.hp)) errs.push(`hp ${vehA.hp}/${res.patches.target.hp}`);
    }
    if (errs.length) ng('engineer', errs.join(' ')); else ok();
  }
}

/* ---------------- 4. 地块代价 ---------------- */
if (loaded.terrain) {
  for (let k = 0; k < 300; k++) {
    const cell = cellAt(Math.floor(rng() * COLS), Math.floor(rng() * ROWS));
    const mob = ['leg', 'wheel', 'track', 'air'][Math.floor(rng() * 4)];
    const eFrom = rng() < 0.5 ? undefined : Math.floor(rng() * 5);
    const a = sandbox.moveCost(cell, mob, eFrom);
    const b = adapter.tileCost(host, cell, mob, eFrom);
    if (near(a, b) || (a === Infinity && b === Infinity)) ok(); else ng('moveCost', `${a}/${b}`);
  }
}

/* ---------------- 5. 高程 ---------------- */
if (loaded.elevation) {
  const DEM = { cols: 8, rows: 6, h: [] };
  for (let i = 0; i < 48; i++) DEM.h.push(Math.round(90 + Math.sin(i) * 55 + (i % 5) * 13));
  sandbox.MTW_ELEV.install(DEM);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if ((c + r) % 2 === 0) cells[r][c].h = 100 + r * 2 + c * 3;

  for (let k = 0; k < 400; k++) {
    const c = Math.floor(rng() * COLS), r = Math.floor(rng() * ROWS);
    const errs = [];
    if (!near(sandbox.MTW_ELEV.demAt(c, r), adapter.demAt(host, c, r))) errs.push('demAt');
    if (!near(sandbox.MTW_ELEV.cellElevM(c, r), adapter.cellElevM(host, c, r))) errs.push('cellElevM');
    if (!near(sandbox.MTW_ELEV.cellBlockM(c, r), adapter.cellBlockM(host, c, r))) errs.push('cellBlockM');
    for (const band of ['vis', 'IR', 'radar']) {
      if (!near(sandbox.MTW_ELEV.canopyAtten(c, r, band), adapter.canopyAtten(host, c, r, band))) errs.push(`canopy/${band}`);
    }
    if (errs.length) ng('elevation', errs.join(' ')); else ok();
  }
}

console.log(`\n接线对账（真实游戏源码 ↔ 内核）：`);
console.log(`  通过 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);