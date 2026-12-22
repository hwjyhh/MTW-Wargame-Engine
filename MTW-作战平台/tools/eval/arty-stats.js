/* 火炮开火测试：5 类火力 × 4 个距离 × 25 发 = 500 次，记录命中结果
 *
 *   node tools/eval/arty-stats.js
 *   → data/eval/arty-stats.json
 *
 * 命中定义：区域射击后，目标群中至少一个单位掉血。
 * 同时记录理论概率（cepFor + pLandInCell）用于对照"实测 vs 公式"。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const env = require('./../headless/env.js');

function arg(n, d) { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; }
const SHOTS_PER_CELL = Number(arg('per-cell', 25));
const MAP = arg('map', 'medium');
const TARGET = arg('target', 'ru_t72m');
const DISTS = (arg('dists', '6,10,14,18') || '').split(',').map(Number).filter(n => n > 0);
const WEAPONS = [
  { id: 'us_m109a7', label: '155mm 榴弹炮' },
  { id: 'us_m119', label: '105mm 榴弹炮' },
  { id: 'us_m120', label: '120mm 迫击炮' },
  { id: 'cn_phl03', label: '300mm 无控火箭' },
  { id: 'us_himars', label: 'GMLRS 制导火箭' }
];

function mk(def, side, c, r) {
  return { uid: side * 1000 + c * 10 + r, side, def, c, r, facing: side ? 3 : 0,
    hp: (def.hpMax || def.men), maxhp: (def.hpMax || def.men),
    mp: def.mp, sup: 0, morale: def.morale, ammo: def.weapons.map(w => w.ammo || 50),
    fired: def.weapons.map(() => 0), jammedBands: new Set(), mainGunFired: false, reload: 0,
    apsShots: 2, dead: false, stance: side ? 'defense' : 'attack',
    jamming: 0, sensorDown: 0, dugIn: 0, moved: 0, moving: false,
    spotted: [true, true], lastKnown: {}, radarOn: true };
}

const rows = [];
let seedBase = 5000;

for (const w of WEAPONS) {
  for (const dist of DISTS) {
    for (let i = 0; i < SHOTS_PER_CELL; i++) {
      // 用哈希混合种子，避免同一格连续种子带来的块状相关
      const seed = 5000 + (Math.abs((i * 7919) ^ (WEAPONS.indexOf(w) * 104729) ^ (DISTS.indexOf(dist) * 15485863)) % 900000);
      const e = env.createEnv({ seed });
      const G = e.newGame({ seed, mapType: 'encounter', mapSize: MAP, nat0: 'US', nat1: 'RU' });
      G.weather = 'clear';
      const exec = e.run('executeAreaFire');
      const recalc = e.run('recalcVisibility');
      const cepFor = e.run('cepFor');
      const pLand = e.run('pLandInCell');

      const defS = e.run('DEF_BY_ID[' + JSON.stringify(w.id) + ']');
      const defT = e.run('DEF_BY_ID[' + JSON.stringify(TARGET) + ']');
      const wIdx = defS.weapons.findIndex(x => ['howitzer', 'mortar', 'mlrs'].includes(x.t));
      if (wIdx < 0) { console.log('跳过（无间接火力）: ' + w.id); continue; }

      // 找一组"有视线、距离正好 = dist"的射位，避免地形挡住导致 0 命中
      const hasLOS = e.run('hasLOS');
      let pair = null;
      const H = G.map.cells.length, W = G.map.cells[0].length;
      outer:
      for (let r = 2; r < H - 2 && !pair; r++) {
        for (let c = 2; c < W - 2 && !pair; c++) {
          for (const [dc, dr] of [[dist, 0], [-dist, 0], [0, dist], [0, -dist]]) {
            const sc = c + dc, sr = r + dr;
            if (sc < 1 || sr < 1 || sc > W - 2 || sr > H - 2) continue;
            if (e.run('hexDist')({ c: sc, r: sr }, { c, r }) !== dist) continue;
            if (hasLOS({ c: sc, r: sr }, { c, r })) { pair = { sc, sr, c, r }; break outer; }
          }
        }
      }
      if (!pair) { console.log('找不到射位: ' + w.id + ' d=' + dist); continue; }
      const cx = pair.c, cy = pair.r;
      const shooter = mk(defS, 0, pair.sc, pair.sr);
      const targets = [mk(defT, 1, cx, cy), mk(defT, 1, cx + 1, cy), mk(defT, 1, cx - 1, cy), mk(defT, 1, cx, cy + 1)];

      /* 间接火力需要"目标被本方观察"。火炮自身传感器视距很短，
         所以放一个前观（用坦克底盘代替，视距 25 格）在射位附近，指向目标。 */
      const defObs = e.run('DEF_BY_ID["us_m1a1fep"]');
      let observer = null;
      // 观察位优先放在距目标 2 格（不在杀伤格内），其次 1 格
      outerObs:
      for (const radius of [2, 1, 3]) {
        for (let dr2 = -radius; dr2 <= radius; dr2++) {
          for (let dc2 = -radius; dc2 <= radius; dc2++) {
            const oc = cx + dc2, or = cy + dr2;
            if (oc < 1 || or < 1 || oc > W - 2 || or > H - 2) continue;
            if (e.run('hexDist')({ c: oc, r: or }, { c: cx, r: cy }) !== radius) continue;
            if (hasLOS({ c: oc, r: or }, { c: cx, r: cy })) { observer = mk(defObs, 0, oc, or); break outerObs; }
          }
        }
      }
      G.units = (observer ? [shooter, observer] : [shooter]).concat(targets);
      recalc();

      shooter.ammo[wIdx] = 50;
      e.run('MTSE_AF_DEBUG = []');
      const hp0 = targets.reduce((s, t) => s + t.hp, 0);
      const fired = exec(shooter, { c: cx, r: cy }, [wIdx], 'fire');
      const hp1 = targets.reduce((s, t) => s + (t.dead ? 0 : t.hp), 0);

      const dbg = e.run('MTSE_AF_DEBUG') || [];
      const landed = dbg.some(d => d.hit);
      const wpn = defS.weapons[wIdx];
      const cal2 = wpn.caliber || (wpn.t === 'mlrs' ? 227 : wpn.t === 'mortar' ? 120 : wpn.t === 'howitzer' ? 155 : 0);
      const cep = cepFor(cal2, dist * 100, wpn.t, wpn.n);
      const isArmoredTarget = !['INF', 'SF', 'RECON'].includes(defT.cat);
      const pTheory = (typeof e.run('pLandOnTarget') === 'function')
        ? e.run('pLandOnTarget')(cep, 0, e.run('lethalRadius')(cal2, isArmoredTarget)) : pLand(cep, 0, 100);

      rows.push({
        weapon: w.label, weaponId: w.id, distHex: dist, distM: dist * 100,
        hit: landed, fired: !!fired, damaged: hp1 < hp0, damage: +(hp0 - hp1).toFixed(2),
        cepM: +cep.toFixed(1), pTheoryCentre: +pTheory.toFixed(4)
      });
    }
  }
}

const byWeapon = {};
for (const r of rows) {
  const k = r.weapon;
  byWeapon[k] = byWeapon[k] || { label: k, cells: {} };
  const c = byWeapon[k].cells;
  c[r.distHex] = c[r.distHex] || { distHex: r.distHex, distM: r.distM, n: 0, hits: 0, dmg: 0, cep: 0, theo: 0 };
  const cell = c[r.distHex];
  cell.n++; cell.hits += r.hit ? 1 : 0; cell.refused = (cell.refused || 0) + (r.fired ? 0 : 1); cell.damaged = (cell.damaged || 0) + (r.damaged ? 1 : 0); cell.dmg += r.damage; cell.cep += r.cepM; cell.theo += r.pTheoryCentre;
}
const summary = Object.values(byWeapon).map(w => ({
  label: w.label,
  points: Object.values(w.cells).map(c => ({
    distHex: c.distHex, distM: c.distM, samples: c.n,
    hitRate: +(c.hits / c.n).toFixed(4),
    damageRate: +((c.damaged || 0) / c.n).toFixed(4),
    refusedRate: +((c.refused || 0) / c.n).toFixed(4),
    ci95: +(1.96 * Math.sqrt((c.hits / c.n) * (1 - c.hits / c.n) / c.n)).toFixed(4),
    avgDamage: +(c.dmg / c.n).toFixed(2),
    cepM: +(c.cep / c.n).toFixed(1),
    theoryCentre: +(c.theo / c.n).toFixed(4)
  })).sort((a, b) => a.distHex - b.distHex)
}));

const out = { meta: { generatedAt: new Date().toISOString(), shots: rows.length,
  perCell: SHOTS_PER_CELL, distances: DISTS, map: MAP, target: TARGET,
  targets: '4 个目标聚集在瞄准格及相邻格' }, summary, rows };
const dir = path.join('data', 'eval');
fs.mkdirSync(dir, { recursive: true });
const outName = TARGET === 'ru_t72m' ? 'arty-stats.json' : 'arty-stats-' + TARGET + '.json';
fs.writeFileSync(path.join(dir, outName), JSON.stringify(out, null, 1), 'utf8');

console.log('总射击次数 ' + rows.length);
console.log('装备'.padEnd(16) + '距离(格)  实测命中率  95%CI      理论中心概率  平均伤害');
for (const w of summary) {
  for (const p of w.points) {
    console.log(w.label.padEnd(16) + String(p.distHex).padEnd(9) +
      (p.hitRate * 100).toFixed(1).padStart(6) + '%  ' + (p.damageRate * 100).toFixed(0).padStart(3) + '%  ±' + (p.ci95 * 100).toFixed(1) + '%      ' +
      (p.theoryCentre * 100).toFixed(1).padStart(6) + '%      ' + p.avgDamage);
  }
}
console.log('→ data\\eval\\arty-stats.json');