#!/usr/bin/env node
/* ============================================================
 * equivalence.js —— 新旧实现等价性回归
 *
 * 老代码：tools/fixtures/combat-legacy.js（逐字照抄自 js/systems/combat.js）
 * 新代码：js/kernel/gunnery.js（纯函数，单位/地形全走参数）
 *
 * 用同一批随机场景（固定种子）各算一遍，要求：
 *   - 命中率逐位相同（|差| < 1e-12）
 *   - 主动防护的 blocked / apsFired / eraFired 完全相同
 *   - 老代码写 target.apsShots，新代码返回 apsShotsLeft，两者相等
 *
 *   node tools/equivalence.js
 * ============================================================ */
'use strict';

const gunnery = require('../js/kernel/gunnery.js');
const createLegacy = require('./fixtures/combat-legacy.js');
const { mulberry32 } = require('../js/kernel/types.js');

/* ---------- 老代码需要的环境 ---------- */
const TERRAIN = [
  { id: 'open', cov: 0, con: 0, blk: 0 },
  { id: 'forest', cov: 0.25, con: 0.50, blk: 0.8 },
  { id: 'hill', cov: 0.18, con: 0.20, blk: 0.3 },
  { id: 'city', cov: 0.50, con: 0.60, blk: 1.6 },
  { id: 'brush', cov: 0.12, con: 0.30, blk: 0.2 }
];
const G = {
  wrecks: [],
  commLinks: { blue: { strength: 100 }, red: { strength: 100 } }
};

function cellAt(c, r) {
  // 用坐标哈希决定地形与工事，保证可复现
  const t = (c * 7 + r * 13) % TERRAIN.length;
  return { t, fort: ((c + r) % 5 === 0) ? 2 : 0 };
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ANTI_AIR_WEAPON_TYPES = ['sam', 'manpads', 'aaa'];
const SMALL_ARMS_TYPES = ['rifle', 'mg', 'sniper', 'gl'];

const legacy = createLegacy({ G, TERRAIN, cellAt, clamp, ANTI_AIR_WEAPON_TYPES, SMALL_ARMS_TYPES });

/* ---------- 场景生成 ---------- */
const rng = mulberry32(20261111);
const pick = arr => arr[Math.floor(rng() * arr.length) % arr.length];
const pickN = (arr, n) => pick(arr.slice(0, n));

const CATS = ['ARM', 'IFV', 'APC', 'INF', 'SF', 'RECON', 'NAV', 'ART', 'FORT', 'MINE'];
const MOBS = ['track', 'wheel', 'leg', 'air', 'static'];
const STANCES = ['attack', 'defense', 'move'];
const WTYPES = ['cannon', 'atgm', 'rpg', 'drone', 'mortar', 'howitzer', 'mlrs', 'manpads', 'sam', 'aaa', 'mg', 'rifle', 'sniper', 'gl', 'autocannon'];
const WNAMES = ['APFSDS', 'HEAT', 'HESH', '破甲弹', '碎甲弹', '穿甲弹', '', 'AP'];

function makeCase() {
  const cat = pick(CATS), mob = pick(MOBS);
  const shooter = {
    side: pick(['blue', 'red']),
    sup: Math.floor(rng() * 30),
    morale: Math.floor(rng() * 100),
    stance: pick(STANCES),
    jamming: Math.floor(rng() * 40),
    def: { training: Math.floor(rng() * 100), cat: pick(CATS), mob: pick(MOBS), ew: { decoy: Math.floor(rng() * 4) } }
  };
  const target = {
    c: Math.floor(rng() * 30), r: Math.floor(rng() * 20),
    dugIn: rng() < 0.3 ? 1 : 0,
    moved: rng() < 0.3 ? 1 : 0,
    moving: rng() < 0.3,
    pulseStunned: rng() < 0.2 ? 1 : 0,
    jamming: Math.floor(rng() * 40),
    decoyActive: rng() < 0.3,
    cryptoBrokenBy: rng() < 0.2 ? shooter.side : null,
    stance: pick(STANCES),
    def: { cat, mob, ew: { decoy: Math.floor(rng() * 4) }, aps: Math.floor(rng() * 3), era: Math.floor(rng() * 4) },
    apsShots: Math.floor(rng() * 4)
  };
  const weapon = {
    t: pick(WTYPES),
    n: pick(WNAMES),
    acc: 0.3 + rng() * 0.6,
    r: 1 + Math.floor(rng() * 8),
    guid: rng() < 0.35 ? 1 : 0
  };
  const dist = Math.floor(rng() * 10);
  const hits = Math.floor(rng() * 3);
  return { shooter, target, weapon, dist, hits };
}

function terrainOf(t) {
  const cell = cellAt(t.c, t.r);
  const base = TERRAIN[cell.t];
  return { cov: base.cov, con: base.con, fort: cell.fort };   // fort 来自格子，不在 TERRAIN 表里
}

/* ---------- 跑对比 ---------- */
const N = 800;
let pass = 0, fail = 0, maxDiff = 0;

for (let k = 0; k < N; k++) {
  const c = makeCase();

  /* 1. 命中率 */
  const oldP = legacy.hitChance(c.shooter, c.target, c.weapon, c.dist);
  const newP = gunnery.hitChance({
    shooter: {
      training: c.shooter.def.training, sup: c.shooter.sup, morale: c.shooter.morale,
      stance: c.shooter.stance, jamming: c.shooter.jamming, side: c.shooter.side
    },
    target: {
      c: c.target.c, r: c.target.r, cat: c.target.def.cat, mob: c.target.def.mob,
      stance: c.target.stance, dugIn: c.target.dugIn, moved: c.target.moved,
      moving: c.target.moving, pulseStunned: c.target.pulseStunned,
      jamming: c.target.jamming, decoyActive: c.target.decoyActive,
      cryptoBrokenBy: c.target.cryptoBrokenBy, ew: { decoy: c.target.def.ew.decoy }
    },
    weapon: { t: c.weapon.t, acc: c.weapon.acc, r: c.weapon.r, guid: c.weapon.guid },
    terrain: terrainOf(c.target),
    ctx: {
      dist: c.dist,
      commStrength: G.commLinks[c.shooter.side].strength,
      wreckOnTarget: G.wrecks.some(wk => wk.c === c.target.c && wk.r === c.target.r)
    }
  });

  const d = Math.abs(oldP - newP);
  if (d > maxDiff) maxDiff = d;
  if (d < 1e-12) pass++;
  else {
    fail++;
    if (fail <= 3) {
      console.log(`  NG 命中率 #${k}: 老=${oldP} 新=${newP} 差=${d}`);
      console.log('     ', JSON.stringify({ w: c.weapon, dist: c.dist, cat: c.target.def.cat, mob: c.target.def.mob }));
    }
  }

  /* 2. 主动防护：两边必须吃同一串随机数 */
  const seed = 1000 + k;
  const oldTarget = JSON.parse(JSON.stringify(c.target));
  const oldApsBefore = oldTarget.apsShots;
  let oldRes;
  {
    const realRandom = Math.random;
    Math.random = mulberry32(seed);
    try { oldRes = legacy.applyProtection(oldTarget, c.weapon, c.hits); }
    finally { Math.random = realRandom; }
  }
  const newRes = gunnery.applyProtection({
    weapon: c.weapon, hits: c.hits,
    aps: c.target.def.aps, apsShots: oldApsBefore, era: c.target.def.era,
    rng: mulberry32(seed)
  });

  const same = oldRes.blocked === newRes.blocked
    && oldRes.apsFired === newRes.apsFired
    && oldRes.eraFired === newRes.eraFired
    && oldTarget.apsShots === newRes.apsShotsLeft;
  if (same) pass++;
  else {
    fail++;
    if (fail <= 6) console.log(`  NG 防护 #${k}: 老=${JSON.stringify(oldRes)}+shots${oldTarget.apsShots} 新=${JSON.stringify(newRes)}`);
  }
}

console.log(`\n等价性对比：${N} 个场景 × 2 项 = ${N * 2} 次`);
console.log(`  命中率最大偏差 ${maxDiff.toExponential(2)}（要求 < 1e-12）`);
console.log(`  通过 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);