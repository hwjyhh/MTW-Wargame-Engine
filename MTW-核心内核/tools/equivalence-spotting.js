#!/usr/bin/env node
/* ============================================================
 * equivalence-spotting.js —— 探测/电子战 新旧实现等价性回归
 *
 * 老代码：tools/fixtures/visibility-legacy.js（逐字照抄 js/systems/visibility.js）
 * 新代码：js/kernel/spotting.js（纯函数）
 *
 * 比三项：
 *   1. sensorRange  逐位相同
 *   2. canSee       布尔相同（覆盖 空中/诱饵/姿态/移动/破译/超距 各分支）
 *   3. computeEW    干扰量、受影响频段、频谱负载、通信强度、计数器递减 全等
 *
 *   node tools/equivalence-spotting.js
 * ============================================================ */
'use strict';

const spotting = require('../js/kernel/spotting.js');
const hexgeo = require('../js/kernel/hexgeo.js');
const createLegacy = require('./fixtures/visibility-legacy.js');
const { mulberry32 } = require('../js/kernel/types.js');

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hexDist = (a, b) => hexgeo.hexDistance(a, b);
const EW_BANDS_ALL = ['VHF', 'UHF', 'HF', 'SATCOM', 'RADAR', 'IR', 'SHF'];
const TERRAIN = [
  { id: 'open', con: 0 }, { id: 'forest', con: 0.50 }, { id: 'hill', con: 0.20 },
  { id: 'city', con: 0.60 }, { id: 'brush', con: 0.30 }
];
const cellAt = (c, r) => ({ t: (c * 7 + r * 13) % TERRAIN.length });

const rng = mulberry32(777001);
const pick = a => a[Math.floor(rng() * a.length) % a.length];
const CATS = ['INF', 'SF', 'RECON', 'FORT', 'MINE', 'ARM', 'IFV', 'APC', 'LOG', 'EW', 'AD', 'UAV', 'AIR', 'HELI', 'ART'];
const MOBS = ['leg', 'track', 'wheel', 'air', 'static'];

/* ---------------- 1 & 2：sensorRange / canSee ---------------- */
const env = {
  G: { commLinks: [{ strength: 100 }, { strength: 100 }] },
  TERRAIN, cellAt, clamp, hexDist, EW_BANDS_ALL,
  window: { MTW: { modules: { isOn: () => true } } },
  hasLOS: () => live.losVal,
  radarParams: () => (live.radarOn ? {} : null),
  radarSNR: () => live.snr
};
const live = { losVal: true, radarOn: true, snr: 0 };   // 闭包读这里，避免夹具捕获旧值
const legacy = createLegacy(env);

const N = 600;
let pass = 0, fail = 0, maxRangeDiff = 0;

for (let k = 0; k < N; k++) {
  // ---- sensorRange
  const u = {
    side: Math.floor(rng() * 2),
    cat: pick(CATS), mob: pick(MOBS),
    sensorDown: rng() < 0.2 ? 1 : 0,
    jamming: Math.floor(rng() * 40),
    stance: pick(['attack', 'defense', 'move']),
    def: { cat: '', mob: '', sens: { v: 1 + rng() * 8, t: 1 + rng() * 8 } }
  };
  u.def.cat = u.cat; u.def.mob = u.mob;
  const comm = Math.floor(rng() * 101);
  env.G.commLinks[u.side].strength = comm;

  const oldR = legacy.sensorRange(u);
  const newR = spotting.sensorRange(
    { sens: u.def.sens, cat: u.cat, mob: u.mob, jamming: u.jamming, stance: u.stance, sensorDown: u.sensorDown },
    { commStrength: comm }
  );
  const dr = Math.abs(oldR - newR);
  if (dr > maxRangeDiff) maxRangeDiff = dr;

  const obs = {
    side: u.side, c: 5, r: 5, dead: rng() < 0.08,
    sensorDown: u.sensorDown, jamming: u.jamming, stance: u.stance,
    radarOn: true,
    def: { cat: u.cat, mob: u.mob, sens: u.def.sens }
  };
  const target = {
    side: 1 - u.side,
    c: 5 + Math.floor(rng() * 9), r: 5 + Math.floor(rng() * 9),
    dead: rng() < 0.08,
    decoyActive: rng() < 0.15,
    stance: pick(['attack', 'defense', 'move']),
    moving: rng() < 0.3,
    cryptoBrokenBy: rng() < 0.2 ? 0 : null,
    def: { cat: pick(CATS), mob: pick(MOBS), stealth: 1 + Math.floor(rng() * 9), name: 'T' }
  };
  const losVal = rng() > 0.25;
  live.losVal = losVal;
  const d = hexDist(obs, target);

  // radar 分支：一半用例给雷达
  const radarOn = rng() > 0.35;
  const snr = Math.floor(rng() * 30);
  live.radarOn = radarOn;
  live.snr = snr;

  const oldSee = legacy.canSee(obs, target);
  const newSee = spotting.canSee({
    observer: { side: obs.side, dead: obs.dead, sens: obs.def.sens, cat: obs.def.cat, mob: obs.def.mob, jamming: obs.jamming, stance: obs.stance, sensorDown: obs.sensorDown },
    target: { side: target.side, dead: target.dead, cat: target.def.cat, mob: target.def.mob, stealth: target.def.stealth, decoyActive: target.decoyActive, stance: target.stance, moving: target.moving, cryptoBrokenBy: target.cryptoBrokenBy },
    dist: d,
    commStrength: comm,
    losVisible: losVal,
    terrainCon: TERRAIN[cellAt(target.c, target.r).t].con,
    radar: radarOn ? { available: true, on: obs.radarOn, snr } : null
  });

  if (dr < 1e-12) pass++; else { fail++; if (fail <= 3) console.log(`  NG sensorRange #${k}: ${oldR} vs ${newR}`); }
  if (oldSee === newSee) pass++;
  else {
    fail++;
    if (fail <= 6) console.log(`  NG canSee #${k}: 老=${oldSee} 新=${newSee} 目标 ${target.def.cat}/${target.def.mob} d=${d.toFixed(2)} los=${losVal}`);
  }
}

/* ---------------- 3：computeEW ---------------- */
function makeArmy(n, seed) {
  const r2 = mulberry32(seed);
  const units = [];
  for (let i = 0; i < n; i++) {
    const cat = pick(CATS);
    const jam = pick([0, 0, 0, 6, 8, 10, 12, 15]);
    units.push({
      uid: 1000 + i,
      side: r2() < 0.5 ? 0 : 1,
      c: Math.floor(r2() * 14), r: Math.floor(r2() * 14),
      dead: r2() < 0.1, carriedBy: r2() < 0.08 ? 1000 : null,
      pulseStunned: r2() < 0.12 ? Math.floor(r2() * 3) : 0,
      freqHopped: r2() < 0.25 ? Math.floor(r2() * 3) : 0,
      cryptoBrokenBy: r2() < 0.15 ? 0 : null,
      stance: pick(['attack', 'defense', 'move']),
      def: {
        cat, mob: pick(MOBS), name: 'U' + i,
        sens: { v: 4, t: 4, radar: r2() < 0.3 ? 1 : 0 },
        ew: { jam, eccm: pick([0, 0, 1, 2]) },
        cap: r2() < 0.25 ? (r2() < 0.5 ? ['指挥'] : ['通信中继']) : [],
        echelon: r2() < 0.3 ? 'CO' : 'BN'
      }
    });
  }
  return units;
}

function freshG(units, freqHopping) {
  const ewJam = [0, 1].map(() => {
    const o = {};
    EW_BANDS_ALL.forEach(b => { o[b] = new Set(); });
    return o;
  });
  return { units, ewJam, spectrumLoad: [0, 0], commLinks: [{ strength: 100 }, { strength: 100 }], freqHopping, counterBattery: [], turn: 5 };
}

let ewPass = 0, ewFail = 0;
const EW_ROUNDS = 120;

for (let k = 0; k < EW_ROUNDS; k++) {
  const army = makeArmy(10 + Math.floor(rng() * 6), 9000 + k);
  const freqHopping = [rng() < 0.3 ? 1 : 0, rng() < 0.3 ? 1 : 0];

  const G = freshG(JSON.parse(JSON.stringify(army)), freqHopping);
  const leg = createLegacy({
    G, TERRAIN, cellAt, clamp, hexDist, EW_BANDS_ALL,
    window: { MTW: { modules: { isOn: () => true } } },
    hasLOS: () => true
  });
  leg.computeEW();

  const out = spotting.computeEW({ units: JSON.parse(JSON.stringify(army)), freqHopping, bands: EW_BANDS_ALL });

  const errs = [];
  for (const u of G.units) {
    const uid = u.uid;
    if (Math.abs(u.jamming - out.jamming[uid]) > 1e-12) errs.push(`jamming ${uid}: ${u.jamming} vs ${out.jamming[uid]}`);
    const a = [...u.jammedBands].sort().join(',');
    const b = (out.jammedBands[uid] || []).slice().sort().join(',');
    if (a !== b) errs.push(`bands ${uid}: [${a}] vs [${b}]`);
    if (u.freqHopped !== out.freqHopped[uid]) errs.push(`freqHopped ${uid}`);
    if (u.pulseStunned !== out.pulseStunned[uid]) errs.push(`pulseStunned ${uid}`);
    const ja = JSON.stringify(u.jammingBy), jb = JSON.stringify(out.jammingBy[uid]);
    if (ja !== jb) errs.push(`jammingBy ${uid}: ${ja} vs ${jb}`);
  }
  for (let s = 0; s < 2; s++) {
    EW_BANDS_ALL.forEach(band => {
      const a = [...G.ewJam[s][band]].sort((x, y) => x - y).join(',');
      const b = out.ewJam[s][band].slice().sort((x, y) => x - y).join(',');
      if (a !== b) errs.push(`ewJam[${s}][${band}]: [${a}] vs [${b}]`);
    });
    if (Math.abs(G.spectrumLoad[s] - out.spectrumLoad[s]) > 1e-12) errs.push(`spectrumLoad[${s}]`);
    if (Math.abs(G.commLinks[s].strength - out.commLinks[s].strength) > 1e-12) errs.push(`commLinks[${s}].strength`);
    if (JSON.stringify(G.commLinks[s].sources) !== JSON.stringify(out.commLinks[s].sources)) errs.push(`commLinks[${s}].sources`);
  }

  if (!errs.length) ewPass++;
  else {
    ewFail++;
    if (ewFail <= 3) console.log(`  NG EW #${k}: ${errs.slice(0, 4).join(' | ')}`);
  }
}

console.log(`\n等价性对比（探测/电子战）：`);
console.log(`  sensorRange / canSee：${N * 2} 次，最大偏差 ${maxRangeDiff.toExponential(2)}`);
console.log(`  computeEW：${EW_ROUNDS} 个随机编成`);
console.log(`  通过 ${pass + ewPass} / ${pass + fail + ewPass + ewFail}`);
process.exit(fail + ewFail ? 1 : 0);