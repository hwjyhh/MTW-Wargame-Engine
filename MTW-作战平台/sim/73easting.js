/* ============================================================
 * 73 Easting（sim 版，不依赖旧引擎）
 *
 *   node sim/73easting.js [--runs 10] [--weather sandstorm] [--attenuation]
 *
 * 编排：每 30 s 一个决策节拍（连续时间 + 压制按时间衰减）
 * 内核：观察链 kernel/spotting.js、直射 kernel/direct-fire.js
 * ============================================================ */
'use strict';
const path = require('path');
const fs = require('fs');
const { makeKernel } = require('./kernel/index.js');
const spotting = require('./kernel/spotting.js');
const direct = require('./kernel/direct-fire.js');
const supMath = require('./kernel/suppression.js');

function arg(n, d) { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; }
const RUNS = Number(arg('runs', 10));
const WEATHER = arg('weather', 'clear');
const ATTEN = process.argv.includes('--attenuation');
const TICK_S = 30;
const MAX_TICKS = 40;
const HALF_LIFE = 90;

function mkUnit(def, side, uid, c, r) {
  const hp = def.hpMax || def.men;
  return {
    uid, side, def, c, r, hp, maxHp: hp, alive: true, sup: 0, shots: 0, hits: 0,
    stance: side === 1 ? 'defense' : 'attack',
    distTo(o) {
      const dx = this.c - o.c, dy = this.r - o.r;
      return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dx + dy));
    }
  };
}

function runOne(seed) {
  const k = makeKernel(seed);
  const B = k.def('us_m1a1fep'), R = k.def('ru_t72m');
  const units = [];
  for (let i = 0; i < 9; i++) units.push(mkUnit(B, 0, 100 + i, 4, 4 + (i % 12)));
  for (let i = 0; i < 28; i++) units.push(mkUnit(R, 1, 200 + i, 23, 3 + (i % 16)));

  let firstSeenB = null, firstSeenR = null, killsB = 0, killsR = 0, ticks = 0;
  const opts = { weather: WEATHER, attenuation: ATTEN };

  for (let tick = 1; tick <= MAX_TICKS; tick++) {
    ticks = tick;
    for (const u of units) u.sup = supMath.decaySuppression(u.sup, TICK_S, HALF_LIFE);

    const aliveB = units.filter(u => u.alive && u.side === 0);
    const aliveR = units.filter(u => u.alive && u.side === 1);
    if (!aliveB.length || !aliveR.length) break;

    for (const b of aliveB) {
      const vis = aliveR.filter(r => r.alive && spotting.canSee(b, r, opts));
      if (vis.length) {
        vis.sort((p, q) => b.distTo(p) - b.distTo(q));
        const foe = vis[0];
        const d = b.distTo(foe);
        if (firstSeenB === null) firstSeenB = { tick, dist: d };
        const w = b.def.weapons.find(x => x.t === 'cannon');
        const res = direct.resolve(b, foe, w, d, k);
        if (res.ok) {
          b.shots++;
          if (res.hit) {
            b.hits++;
            foe.hp -= res.dmg;
            if (foe.hp <= 0) { foe.hp = 0; foe.alive = false; killsB++; }
          }
        }
      } else {
        const foe = aliveR.find(r => r.alive);
        if (foe && b.c < foe.c) b.c += 1;
      }
    }

    for (const r of units.filter(u => u.alive && u.side === 1)) {
      const vis = units.filter(u => u.alive && u.side === 0 && spotting.canSee(r, u, opts));
      if (!vis.length) continue;
      vis.sort((p, q) => r.distTo(p) - r.distTo(q));
      const foe = vis[0];
      const d = r.distTo(foe);
      if (firstSeenR === null) firstSeenR = { tick, dist: d };
      const w = r.def.weapons.find(x => x.t === 'cannon');
      const res = direct.resolve(r, foe, w, d, k);
      if (res.ok) {
        r.shots++;
        if (res.hit) {
          r.hits++;
          foe.hp -= res.dmg;
          if (foe.hp <= 0) { foe.hp = 0; foe.alive = false; killsR++; }
        }
      }
    }
  }

  return {
    seed, firstSeenB, firstSeenR, killsB, killsR, ticks,
    blueFirst: !!(firstSeenB && (!firstSeenR || firstSeenB.tick < firstSeenR.tick))
  };
}

const rows = [];
for (let i = 1; i <= RUNS; i++) rows.push(runOne(3000 + i));

const med = k => {
  const v = rows.map(x => (x[k] && x[k].dist) || 0).filter(Boolean).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
};
const avg = k => rows.reduce((s, x) => s + x[k], 0) / rows.length;
const blueFirst = rows.filter(r => r.blueFirst).length;

console.log('=== sim 73Easting（纯 sim 内核）：' + RUNS + ' 局，天气 ' + WEATHER + '，衰减 ' + (ATTEN ? '开' : '关') + ' ===');
console.log('先发现中位距离：蓝 ' + med('firstSeenB') + ' 格 / 红 ' + med('firstSeenR') + ' 格');
console.log('击毁：蓝 ' + avg('killsB').toFixed(1) + ' 辆 / 红 ' + avg('killsR').toFixed(1) + ' 辆');
console.log('平均 ' + avg('ticks').toFixed(1) + ' 个节拍（约 ' + (avg('ticks') * TICK_S).toFixed(0) + ' 秒）');
console.log('蓝方先发现：' + blueFirst + '/' + RUNS);

fs.mkdirSync(path.join('data', 'sim'), { recursive: true });
const tag = WEATHER + (ATTEN ? '-atten' : '');
fs.writeFileSync(path.join('data', 'sim', '73easting-sim-' + tag + '.json'), JSON.stringify({
  runs: RUNS, weather: WEATHER, attenuation: ATTEN, tickSeconds: TICK_S,
  summary: { seenBlue: med('firstSeenB'), seenRed: med('firstSeenR'), killsBlue: avg('killsB'), killsRed: avg('killsR'), ticks: avg('ticks'), blueFirst },
  rows
}, null, 1), 'utf8');
