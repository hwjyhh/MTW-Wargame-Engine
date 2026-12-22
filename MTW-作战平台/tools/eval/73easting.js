/* 73 Easting 侦察—交战对照（粗粒度）
 *
 *   node tools/eval/73easting.js [--runs 20]
 *
 * 目的：不是复现 57:0，而是量化"谁先发现谁、在多少距离首次开火"。
 * 该战例的核心是观察链：美军热像仪在沙暴中先敌发现，伊军直到被打了才发现对方。
 */
'use strict';
const env = require('./../headless/env.js');

function arg(n, d) { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; }
const RUNS = Number(arg('runs', 10));
const WEATHER = arg('weather', 'clear');                       // clear | sandstorm | smoke | storm
const RED = arg('red', 'ru_t72m');                             // 红方型号：ru_t72m（1991 伊军）或 ru_t72b3
const THERMAL = Number(arg('thermal', 0));                     // 蓝方热像基准视距（格），0=用数据原值
const OPTICAL = Number(arg('optical', 0));                     // 红方光学基准视距（格），0=用数据原值
const ATTEN = process.argv.includes('--attenuation');          // 打开大气衰减开关

function runOne(seed) {
  const e = env.createEnv({ seed, flags: ATTEN ? { 'sensor.attenuation': true } : undefined });
  const G = e.newGame({ seed, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
  G.weather = WEATHER;
  const canSee = e.run('canSee');
  const sensorRange = e.run('sensorRange');
  const resolveShot = e.run('resolveShot');
  const hexDist = e.run('hexDist');
  const recalc = e.run('recalcVisibility');

  const defB0 = e.run('DEF_BY_ID["us_m1a1fep"]');
  const defR0 = e.run('DEF_BY_ID[' + JSON.stringify(RED) + ']');
  // 基准视距可覆盖（用于检验衰减机制；覆盖值本身待核，见 SENSOR-EVIDENCE.md）
  const defB = THERMAL > 0 ? Object.assign({}, defB0, { sens: Object.assign({}, defB0.sens, { t: THERMAL, v: Math.min(defB0.sens.v, 6) }) }) : defB0;
  const defR = OPTICAL > 0 ? Object.assign({}, defR0, { sens: Object.assign({}, defR0.sens, { v: OPTICAL, t: Math.min(defR0.sens.t, 2) }) }) : defR0;

  function mk(def, side, c, r) {
    return { uid: side * 100 + c, side, def, c, r, facing: side ? 3 : 0, hp: def.men, maxHp: def.men,
      mp: def.mp, sup: 0, morale: def.morale, ammo: def.weapons.map(w => w.ammo || 30),
      fired: def.weapons.map(() => 0), jammedBands: new Set(), mainGunFired: false, reload: 0,
      apsShots: 2, dead: false, stance: side ? 'defense' : 'attack',
      jamming: 0, sensorDown: 0, dugIn: side ? 1 : 0, moved: 0, moving: false,
      spotted: [side === 0, side === 1], lastKnown: {}, radarOn: true };
  }

  // 蓝 9 辆在左，红 28 辆在右（红方依托阵地，正面朝向蓝方）
  const blue = [], red = [];
  for (let i = 0; i < 9; i++) blue.push(mk(defB, 0, 3, 4 + (i % 12)));
  for (let i = 0; i < 28; i++) red.push(mk(defR, 1, 22, 3 + (i % 16)));
  G.units = blue.concat(red);
  recalc();

  const srB = sensorRange(blue[0]), srR = sensorRange(red[0]);
  let firstSeenB = null, firstSeenR = null, firstFireB = null, firstFireR = null;
  let killsB = 0, killsR = 0, rounds = 0;

  while (rounds < 40 && blue.some(u => !u.dead) && red.some(u => !u.dead)) {
    rounds++;
    for (const b of blue.filter(u => !u.dead)) {
      // 选最近的、能看见的红方目标；一个都看不见才继续推进
      const visible = red.filter(r => !r.dead && canSee(b, r));
      if (visible.length) {
        visible.sort((p, q) => hexDist(b, p) - hexDist(b, q));
        const foe = visible[0];
        const d = hexDist(b, foe);
        if (firstSeenB === null) firstSeenB = { round: rounds, dist: d };
        const gi = b.def.weapons.findIndex(w => w.t === 'cannon');
        b.fired = b.def.weapons.map(() => 0); b.mainGunFired = false; b.reload = 0; b.sup = 0;
        const r = resolveShot(b, foe, gi, null);
        if (r && r.ok) { if (firstFireB === null) firstFireB = { round: rounds, dist: d }; if (foe.dead) killsB++; }
      } else {
        const foe = red.find(r => !r.dead);
        if (foe && b.c < foe.c) b.c += 1;   // 完全看不见才向前推进
      }
    }
    for (const r of red.filter(u => !u.dead)) {
      const visibleB = blue.filter(b => !b.dead && canSee(r, b));
      if (!visibleB.length) continue;
      visibleB.sort((p, q) => hexDist(r, p) - hexDist(r, q));
      const foe = visibleB[0];
      const d = hexDist(r, foe);
      {
        if (firstSeenR === null) firstSeenR = { round: rounds, dist: d };
        const gi = r.def.weapons.findIndex(w => w.t === 'cannon');
        r.fired = r.def.weapons.map(() => 0); r.mainGunFired = false; r.reload = 0; r.sup = 0;
        const sh = resolveShot(r, foe, gi, null);
        if (sh && sh.ok) { if (firstFireR === null) firstFireR = { round: rounds, dist: d }; if (foe.dead) killsR++; }
      }
    }
  }
  return { seed, srB, srR, firstSeenB, firstSeenR, firstFireB, firstFireR, killsB, killsR, rounds };
}

const rows = [];
for (let i = 1; i <= RUNS; i++) rows.push(runOne(2000 + i));

function med(a, k) {
  const v = a.map(x => (x[k] && x[k].dist) || 0).filter(Boolean).sort((p, q) => p - q);
  return v.length ? v[Math.floor(v.length / 2)] : '-';
}

console.log('样本 ' + RUNS + ' 局（9 辆 M1A1FEP 进攻 vs 28 辆 ' + RED + ' 防御，天气 ' + WEATHER + '，衰减 ' + (ATTEN ? '开' : '关') + '）');
console.log('传感器有效视距：蓝 ' + rows[0].srB + ' 格（' + rows[0].srB * 100 + ' m） / 红 ' + rows[0].srR + ' 格（' + rows[0].srR * 100 + ' m）');
console.log('先发现中位距离：蓝 ' + med(rows, 'firstSeenB') + ' 格 / 红 ' + med(rows, 'firstSeenR') + ' 格');
console.log('先开火中位距离：蓝 ' + med(rows, 'firstFireB') + ' 格 / 红 ' + med(rows, 'firstFireR') + ' 格');
const avg = (k) => (rows.reduce((s, x) => s + x[k], 0) / rows.length).toFixed(1);
console.log('击毁：蓝 ' + avg('killsB') + ' 辆 / 红 ' + avg('killsR') + ' 辆；平均胶着 ' + avg('rounds') + ' 回合');

const asym = rows.filter(r => r.firstSeenB && r.firstSeenR && r.firstSeenB.round < r.firstSeenR.round).length;
console.log('蓝方先发现的局数：' + asym + '/' + RUNS);