/* 73 Easting 统计采集：每局记录先发现/先开火距离与击毁数，输出 JSON 供作图
 *
 *   node tools/eval/73easting-stats.js --runs 200 [--weather sandstorm] [--attenuation]
 *   → data/eval/73easting-stats-<weather><atten>.json
 */
'use strict';
const fs = require('fs');
const path = require('path');
const env = require('./../headless/env.js');

function arg(n, d) { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; }
const RUNS = Number(arg('runs', 200));
const WEATHER = arg('weather', 'clear');
const ATTEN = process.argv.includes('--attenuation');

function runOne(seed) {
  const e = env.createEnv({ seed, flags: ATTEN ? { 'sensor.attenuation': true } : undefined });
  const G = e.newGame({ seed, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
  G.weather = WEATHER;
  const canSee = e.run('canSee');
  const sensorRange = e.run('sensorRange');
  const resolveShot = e.run('resolveShot');
  const hexDist = e.run('hexDist');
  const recalc = e.run('recalcVisibility');

  const defB = e.run('DEF_BY_ID["us_m1a1fep"]');
  const defR = e.run('DEF_BY_ID["ru_t72m"]');

  function mk(def, side, c, r) {
    return { uid: side * 100 + c, side, def, c, r, facing: side ? 3 : 0,
      hp: (def.hpMax || def.men), maxhp: (def.hpMax || def.men),
      mp: def.mp, sup: 0, morale: def.morale, ammo: def.weapons.map(w => w.ammo || 30),
      fired: def.weapons.map(() => 0), jammedBands: new Set(), mainGunFired: false, reload: 0,
      apsShots: 2, dead: false, stance: side ? 'defense' : 'attack',
      jamming: 0, sensorDown: 0, dugIn: side ? 1 : 0, moved: 0, moving: false,
      spotted: [side === 0, side === 1], lastKnown: {}, radarOn: true };
  }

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
        if (foe && b.c < foe.c) b.c += 1;
      }
    }
    for (const r of red.filter(u => !u.dead)) {
      const visibleB = blue.filter(b => !b.dead && canSee(r, b));
      if (!visibleB.length) continue;
      visibleB.sort((p, q) => hexDist(r, p) - hexDist(r, q));
      const foe = visibleB[0];
      const d = hexDist(r, foe);
      if (firstSeenR === null) firstSeenR = { round: rounds, dist: d };
      const gi = r.def.weapons.findIndex(w => w.t === 'cannon');
      r.fired = r.def.weapons.map(() => 0); r.mainGunFired = false; r.reload = 0; r.sup = 0;
      const sh = resolveShot(r, foe, gi, null);
      if (sh && sh.ok) { if (firstFireR === null) firstFireR = { round: rounds, dist: d }; if (foe.dead) killsR++; }
    }
  }
  return {
    seed,
    srB: +srB.toFixed(2), srR: +srR.toFixed(2),
    seenB: firstSeenB ? firstSeenB.dist : null,
    seenR: firstSeenR ? firstSeenR.dist : null,
    seenRoundB: firstSeenB ? firstSeenB.round : null,
    seenRoundR: firstSeenR ? firstSeenR.round : null,
    killsB, killsR, rounds,
    blueFirst: !!(firstSeenB && (!firstSeenR || firstSeenB.round < firstSeenR.round))
  };
}

const rows = [];
for (let i = 1; i <= RUNS; i++) rows.push(runOne(2000 + i));

const dist = (k) => rows.map(r => r[k]).filter(v => v != null);
const mean = (a) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const median = (a) => { const s = a.slice().sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };

const out = {
  meta: { runs: RUNS, weather: WEATHER, attenuation: ATTEN, generatedAt: new Date().toISOString(),
          blue: 'us_m1a1fep ×9', red: 'ru_t72m ×28' },
  summary: {
    sensorB: rows[0].srB, sensorR: rows[0].srR,
    seenBlueMean: mean(dist('seenB')), seenBlueMedian: median(dist('seenB')),
    seenRedMean: mean(dist('seenR')), seenRedMedian: median(dist('seenR')),
    killsBlue: mean(rows.map(r => r.killsB)), killsRed: mean(rows.map(r => r.killsR)),
    rounds: mean(rows.map(r => r.rounds)),
    blueFirstCount: rows.filter(r => r.blueFirst).length
  },
  runs: rows
};

const tag = WEATHER + (ATTEN ? '-atten' : '');
const dir = path.join('data', 'eval');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, '73easting-stats-' + tag + '.json');
fs.writeFileSync(file, JSON.stringify(out, null, 1), 'utf8');

console.log('样本 ' + RUNS + ' 局  天气 ' + WEATHER + '  衰减 ' + (ATTEN ? '开' : '关'));
console.log('先发现距离（均值/中位）：蓝 ' + out.summary.seenBlueMean?.toFixed(1) + ' / ' + out.summary.seenBlueMedian +
  ' 格；红 ' + out.summary.seenRedMean?.toFixed(1) + ' / ' + out.summary.seenRedMedian + ' 格');
console.log('击毁：蓝 ' + out.summary.killsBlue.toFixed(1) + ' 辆，红 ' + out.summary.killsRed.toFixed(1) +
  ' 辆；平均 ' + out.summary.rounds.toFixed(1) + ' 回合');
console.log('蓝方先发现 ' + out.summary.blueFirstCount + '/' + RUNS + ' 局');
console.log('→ ' + file);