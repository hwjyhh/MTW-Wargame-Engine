#!/usr/bin/env node
/* ============================================================
 * equivalence-salvo.js —— 导弹 / 区域射击 新旧实现等价性回归
 *
 * 老代码：fixtures/missile-legacy.js（照抄 missiles.js）
 *         fixtures/area-fire-legacy.js（照抄 area-fire.js 的格循环）
 * 新代码：kernel/missile.js、kernel/area-fire.js
 *
 * 比五项：
 *   1. getMissileDef      全部覆写 + 类别兜底
 *   2. 比例导引           500 组随机态，速度分量逐位相同
 *   3. 单帧推进           pos/vel/fuel/speed/maxG/age/dead 全等
 *   4. 拦截概率 / NEZ     概率与半径逐位相同
 *   5. 区域射击           每格 hp/sup/morale/dead + 命中/摧毁/压制计数全等
 *
 *   node tools/equivalence-salvo.js
 * ============================================================ */
'use strict';

const missile = require('../js/kernel/missile.js');
const areaFire = require('../js/kernel/area-fire.js');
const hexgeo = require('../js/kernel/hexgeo.js');
const { mulberry32 } = require('../js/kernel/types.js');
const createMslLegacy = require('./fixtures/missile-legacy.js');
const createAfLegacy = require('./fixtures/area-fire-legacy.js');

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hexDist = (a, b) => hexgeo.hexDistance(a, b);
const rng = mulberry32(424242);
const pick = a => a[Math.floor(rng() * a.length) % a.length];

let pass = 0, fail = 0;
const ok = () => pass++;
const ng = (tag, detail) => { fail++; if (fail <= 8) console.log(`  NG ${tag}: ${detail}`); };
const near = (a, b) => Math.abs(a - b) < 1e-12;

/* ---------------- 1. getMissileDef ---------------- */
{
  const G = { units: [] };
  const leg = createMslLegacy({
    G, MISSILES: [], hexToM: (c, r) => { const h = hexgeo.hexCenter(c, r, 1); return { x: h.x * 100, y: h.y * 100 }; },
    mToHex: (x, y) => ({ x: x / 100, y: y / 100 }), unitAltitudeMeters: () => 0, inBounds: () => true,
    applyMissileHit: () => {}, checkInterception: () => false,
    MSL_CLASS: missile.MSL_CLASS, MSL_OVERRIDE: missile.MSL_OVERRIDE, HEX_METER: 100, G0: 9.81, clamp, hexDist
  });
  const names = Object.keys(missile.MSL_OVERRIDE).concat(['atgm', 'sam', 'manpads', 'drone', 'aam', 'rifle', 'nope']);
  for (const n of names) {
    const wep = { n, t: n };
    const a = JSON.stringify(leg.getMissileDef(wep));
    const b = JSON.stringify(missile.getMissileDef(wep));
    if (a === b) ok(); else ng('getMissileDef', `${n}: ${a} vs ${b}`);
  }
}

/* ---------------- 2 & 3. 比例导引 / 单帧推进 ---------------- */
const missileLib = createMslLegacy({
  G: { units: [] }, MISSILES: [], hexToM: (c, r) => { const h = hexgeo.hexCenter(c, r, 1); return { x: h.x * 100, y: h.y * 100 }; },
  mToHex: (x, y) => ({ x: x / 100, y: y / 100 }), unitAltitudeMeters: (u) => u.alt || 0, inBounds: () => true,
  applyMissileHit: () => {}, checkInterception: () => false,
  MSL_CLASS: missile.MSL_CLASS, MSL_OVERRIDE: missile.MSL_OVERRIDE, HEX_METER: 100, G0: 9.81, clamp, hexDist
});

for (let k = 0; k < 500; k++) {
  const pos = { x: rng() * 20000, y: rng() * 20000, z: rng() * 3000 };
  const sp = 150 + rng() * 2000;
  const dir = { x: rng() * 2 - 1, y: rng() * 2 - 1, z: rng() * 2 - 1 };
  const dm = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const st = {
    pos: { x: pos.x, y: pos.y, z: pos.z },
    vel: { x: dir.x / dm * sp, y: dir.y / dm * sp, z: dir.z / dm * sp },
    speed: sp, maxG: 5 + rng() * 50
  };
  const tc = Math.floor(rng() * 20), tr = Math.floor(rng() * 20);
  const alt = rng() * 3000;
  const dt = 0.005 + rng() * 0.1;

  const hc = hexgeo.hexCenter(tc, tr, 1);
  const tp = { x: hc.x * 100, y: hc.y * 100, z: alt };

  const oldM = JSON.parse(JSON.stringify(st));
  missileLib.proportionalNavigation(oldM, { c: tc, r: tr, alt }, dt);

  const nw = missile.proportionalNavigation({
    pos: st.pos, vel: st.vel, speed: st.speed, maxG: st.maxG, target: tp, dt
  });

  if (near(oldM.vel.x, nw.vel.x) && near(oldM.vel.y, nw.vel.y) && near(oldM.vel.z, nw.vel.z)) ok();
  else ng('PN', `#${k} vel ${JSON.stringify(oldM.vel)} vs ${JSON.stringify(nw.vel)}`);
}

/* 单帧推进：整枚导弹状态对比 */
for (let k = 0; k < 300; k++) {
  const tgtUnit = { uid: 7, c: 3 + Math.floor(rng() * 5), r: 3 + Math.floor(rng() * 5), alt: rng() * 500, dead: false };
  const startHex = hexgeo.hexCenter(1, 1, 1);
  const st = {
    age: rng() * 10, fuel: rng() * 20 - 2, speed: 150 + rng() * 1500, maxG: 3 + rng() * 40,
    pos: { x: startHex.x * 100, y: startHex.y * 100, z: 10 }, vel: { x: 300, y: 120, z: 30 },
    targetUid: 7, dead: false
  };
  const dt = 0.01 + rng() * 0.08;
  const interceptAt = rng() < 0.15;

  const G = { units: [tgtUnit] };
  const MISSILES = [JSON.parse(JSON.stringify(st))];
  const leg = createMslLegacy({
    G, MISSILES,
    hexToM: (c, r) => { const h = hexgeo.hexCenter(c, r, 1); return { x: h.x * 100, y: h.y * 100 }; },
    mToHex: (x, y) => ({ x: x / 100, y: y / 100 }), unitAltitudeMeters: (u) => u.alt || 0,
    inBounds: () => true, applyMissileHit: () => {}, checkInterception: () => interceptAt,
    MSL_CLASS: missile.MSL_CLASS, MSL_OVERRIDE: missile.MSL_OVERRIDE, HEX_METER: 100, G0: 9.81, clamp, hexDist
  });
  leg.missileTick(dt);

  const tp = { x: hexgeo.hexCenter(tgtUnit.c, tgtUnit.r, 1).x * 100, y: hexgeo.hexCenter(tgtUnit.c, tgtUnit.r, 1).y * 100, z: tgtUnit.alt };
  const out = missile.tickMissile({
    missile: JSON.parse(JSON.stringify(st)), targetPos: tp, dt,
    inBounds: () => true, intercept: () => interceptAt
  });

  const a = MISSILES[0];
  const alive = a && !a.dead;
  const b = out.missile;
  if (!alive) {
    // 老代码已移除，新代码必须也标记 dead
    if (b.dead) ok(); else ng('tick', `#${k} 老代码已销毁但新代码仍存活 status=${out.status}`);
  } else if (near(a.pos.x, b.pos.x) && near(a.pos.y, b.pos.y) && near(a.pos.z, b.pos.z)
    && near(a.vel.x, b.vel.x) && near(a.vel.y, b.vel.y) && near(a.vel.z, b.vel.z)
    && near(a.fuel, b.fuel) && near(a.speed, b.speed) && near(a.maxG, b.maxG) && near(a.age, b.age)) {
    ok();
  } else {
    ng('tick', `#${k} pos ${JSON.stringify(a.pos)} vs ${JSON.stringify(b.pos)} fuel ${a.fuel} vs ${b.fuel}`);
  }
}

/* ---------------- 4. 拦截概率 / NEZ ---------------- */
{
  const G = { units: [{ jamming: 0 }] };
  const leg = createMslLegacy({
    G, MISSILES: [], hexToM: () => ({ x: 0, y: 0 }), mToHex: () => ({ x: 0, y: 0 }),
    unitAltitudeMeters: () => 0, inBounds: () => true, applyMissileHit: () => {}, checkInterception: () => false,
    MSL_CLASS: missile.MSL_CLASS, MSL_OVERRIDE: missile.MSL_OVERRIDE, HEX_METER: 100, G0: 9.81, clamp, hexDist
  });

  for (let k = 0; k < 400; k++) {
    const m = { vel: { x: rng() * 3000, y: rng() * 3000, z: rng() * 500 } };
    const d = 20 + rng() * 3000;
    const ad = { jamming: Math.floor(rng() * 40) };
    const a = leg.interceptProbability(m, d, ad);
    const b = missile.interceptProbability({ dist: d, relSpeed: Math.hypot(m.vel.x, m.vel.y, m.vel.z), jam: ad.jamming });
    if (near(a, b)) ok(); else ng('intercept', `#${k} ${a} vs ${b}`);
  }

  for (let k = 0; k < 200; k++) {
    const wep = { n: pick(['atgm', 'sam', '标枪导弹', 'PAC-3 MSE']), t: pick(['atgm', 'sam', 'manpads', 'drone']), r: 1 + Math.floor(rng() * 8) };
    const sh = { c: Math.floor(rng() * 10), r: Math.floor(rng() * 10) };
    const a = JSON.stringify(leg.computeNEZ(sh, wep));
    const b = JSON.stringify(missile.computeNEZ(sh, wep, missile.getMissileDef(wep)));
    if (a === b) ok(); else ng('NEZ', `${a} vs ${b}`);

    const tg = { c: Math.floor(rng() * 10), r: Math.floor(rng() * 10) };
    if (leg.isInNEZ(JSON.parse(a), tg) === missile.isInNEZ(JSON.parse(b), tg, hexDist)) ok();
    else ng('isInNEZ', `#${k}`);
  }
}

/* ---------------- 5. 区域射击 ---------------- */
const AF_CATS = ['INF', 'SF', 'RECON', 'ARM', 'IFV', 'APC'];

for (let k = 0; k < 300; k++) {
  // 中心格 + 六个邻格（用真正的六角拓扑，避免重复格）
  const cells = areaFire.affectedCells({ c: 5, r: 5 }, hexgeo.neighbors(5, 5));
  const targets = {};
  cells.forEach((cell, idx) => {
    if (rng() < 0.2) return;                      // 空格
    const t = {
      uid: 100 + idx, side: rng() < 0.2 ? 0 : 1,
      hp: 1 + rng() * 12, sup: rng() * 10, morale: 1 + rng() * 9,
      dead: rng() < 0.1,
      def: { cat: pick(AF_CATS), mob: rng() < 0.12 ? 'air' : 'track', armor: { f: rng() < 0.4 ? 10 : 60 } }
    };
    targets[`${cell.c},${cell.r}`] = t;
  });

  const chanceOf = {}; const dmgOf = {}; const blockedOf = {};
  cells.forEach(cell => {
    const key = `${cell.c},${cell.r}`;
    chanceOf[key] = rng() * 0.9;
    dmgOf[key] = rng() * 6;
    blockedOf[key] = rng() < 0.2 ? 1 : 0;
  });

  const w = { t: pick(['howitzer', 'mortar', 'mlrs', 'cannon']), sup: pick([0, 0.2, 0.5]), pen: pick([20, 60]), top: 0 };
  const mode = rng() < 0.4 ? 'suppress' : 'fire';
  const shooter = { c: 2, r: 2, side: 0 };
  const center = { c: 5, r: 5 };

  const unitAt = (c, r) => targets[`${c},${r}`];
  const hitChanceStub = (sh, t, ww, d) => {
    const key = `${t._cellC},${t._cellR}`;
    return chanceOf[key];
  };
  // 给目标补上坐标，供 hitChance 桩使用
  cells.forEach(cell => { const t = targets[`${cell.c},${cell.r}`]; if (t) { t._cellC = cell.c; t._cellR = cell.r; } });

  const legacyTargets = JSON.parse(JSON.stringify(targets));
  const origRandom = Math.random;
  const seedRng = mulberry32(5000 + k);
  Math.random = seedRng;
  let legRes;
  try {
    const leg = createAfLegacy({
      unitAt: (c, r) => legacyTargets[`${c},${r}`],
      hitChance: (sh, t, ww, d) => chanceOf[`${t._cellC},${t._cellR}`],
      applyProtection: (t, ww, hits) => ({ blocked: blockedOf[`${t._cellC},${t._cellR}`], apsFired: false, eraFired: false }),
      computeDamage: (ww, t) => dmgOf[`${t._cellC},${t._cellR}`],
      spawnWreck: () => {}, clamp, hexDist, ANTI_AIR_WEAPON_TYPES: ['sam', 'manpads', 'aaa']
    });
    legRes = leg.areaFireCells(shooter, center, w, cells, mode);
  } finally {
    Math.random = origRandom;
  }

  const out = areaFire.resolveAreaFire({
    shooter, center, weapon: w, mode, rng: mulberry32(5000 + k),
    cells: cells.map(cell => {
      const key = `${cell.c},${cell.r}`;
      const t = targets[key];
      return {
        c: cell.c, r: cell.r,
        target: t ? { uid: t.uid, side: t.side, hp: t.hp, sup: t.sup, morale: t.morale, dead: t.dead, cat: t.def.cat, mob: t.def.mob } : null,
        chance: chanceOf[key], blocked: blockedOf[key], damage: dmgOf[key]
      };
    })
  });

  const errs = [];
  if (legRes.totalHit !== out.hits) errs.push(`hits ${legRes.totalHit} vs ${out.hits}`);
  if (legRes.totalKill !== out.kills) errs.push(`kills ${legRes.totalKill} vs ${out.kills}`);
  if (legRes.suppressCount !== out.suppressed) errs.push(`supp ${legRes.suppressCount} vs ${out.suppressed}`);
  for (const ev of out.events) {
    const a = legacyTargets[`${ev.c},${ev.r}`];
    if (!a) continue;
    if (!near(a.hp, ev.hp)) errs.push(`hp (${ev.c},${ev.r}) ${a.hp} vs ${ev.hp}`);
    if (!near(a.sup, ev.sup)) errs.push(`sup (${ev.c},${ev.r}) ${a.sup} vs ${ev.sup}`);
    if (!near(a.morale, ev.morale)) errs.push(`morale (${ev.c},${ev.r}) ${a.morale} vs ${ev.morale}`);
    if (!!a.dead !== !!ev.killed) errs.push(`dead (${ev.c},${ev.r})`);
  }

  if (!errs.length) ok(); else ng('areaFire', `#${k} ${errs.slice(0, 3).join(' | ')}`);
}

console.log(`\n等价性对比（导弹 / 区域射击）：`);
console.log(`  getMissileDef + 比例导引 + 单帧推进 + 拦截概率 + NEZ + 区域射击`);
console.log(`  通过 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);