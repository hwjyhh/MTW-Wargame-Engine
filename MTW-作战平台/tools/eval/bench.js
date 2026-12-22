/* ============================================================
 * 无头步数基准：测加载耗时、每回合耗时、每秒可跑回合数
 *
 *   node tools/eval/bench.js --turns 12 --reps 3 --size small
 * ============================================================ */
'use strict';

const env = require('../headless/env.js');
const sim = require('./sim.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const TURNS = Number(arg('turns', 12));
const REPS = Number(arg('reps', 3));
const SIZE = arg('size', 'small');
const MAP = arg('map', 'encounter');

console.log('== 加载 ==');
const t0 = Date.now();
const e = env.createEnv({ seed: 1 });
const loadMs = Date.now() - t0;
console.log('  脚本 ' + e.loaded.length + '/' + env.FILES.length + '  加载耗时 ' + loadMs + 'ms  错误 ' + e.errors.length);
if (e.errors.length) e.errors.forEach(x => console.log('   ! ' + x));

const G0 = e.newGame({ seed: 1, mapType: MAP, mapSize: SIZE });
const units = G0.units.length;
const size = G0.map.cols + 'x' + G0.map.rows;
console.log('  地图 ' + size + '  单位 ' + units);

console.log('\n== 步进 ==');
let totalMs = 0, totalTurns = 0;
for (let rep = 0; rep < REPS; rep++) {
  const t1 = Date.now();
  const r = sim.runGame({
    seed: 100 + rep,
    turns: TURNS,
    mapType: MAP,
    mapSize: SIZE,
    victoryModes: ['annihilation', 'turnLimit'],
    turnLimit: TURNS
  });
  const ms = Date.now() - t1;
  totalMs += ms; totalTurns += r.turn;
  console.log('  第 ' + (rep + 1) + ' 轮  ' + r.turn + ' 回合  ' + ms + 'ms  ' +
    (ms / Math.max(1, r.turn)).toFixed(1) + 'ms/回合  fires=' + r.fires);
}

const perTurn = totalMs / Math.max(1, totalTurns);
const turnsPerSec = 1000 / perTurn;
console.log('\n== 结果 ==');
console.log('  平均 ' + perTurn.toFixed(1) + 'ms/回合  ≈ ' + turnsPerSec.toFixed(1) + ' 回合/秒');
console.log('  一个回合 = 双方各行动一次（' + units + ' 个单位/方）');
console.log('  1080 局 × 12 回合 预计 ' + ((1080 * 12 * perTurn) / 1000 / 60).toFixed(1) + ' 分钟');