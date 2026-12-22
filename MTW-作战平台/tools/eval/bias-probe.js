/* ============================================================
 * 偏置探针：同一批种子下，比较
 *   - 引擎（回合制 / WE-GO）
 *   - 单位数组顺序（正常 / 反转）
 *   - 镜像（每个种子正反各跑一次）
 * 输出按阵营与按国家的胜率，样本量足够才下结论。
 *
 *   node tools/eval/bias-probe.js --runs 24 --turns 8
 * ============================================================ */
'use strict';

const sim = require('./sim.js');
const wego = require('./wego-sim.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const RUNS = Number(arg('runs', 24));
const TURNS = Number(arg('turns', 8));
const SIZE = arg('size', 'medium');
const SEED0 = Number(arg('seed', 9000));

function batch(runner, opts) {
  let side = [0, 0], draw = 0;
  const nat = {};
  let lossSum = [0, 0];
  const N = RUNS;
  for (let i = 0; i < N; i++) {
    for (const flip of [0, 1]) {
      const nat0 = flip ? 'US' : 'CN', nat1 = flip ? 'CN' : 'US';
      const r = runner(Object.assign({ seed: SEED0 + i, nat0, nat1, turns: TURNS, mapSize: SIZE }, opts));
      nat[nat0] = nat[nat0] || [0, 0];
      nat[nat1] = nat[nat1] || [0, 0];
      nat[nat0][1]++; nat[nat1][1]++;
      lossSum[0] += r.bySide[0].lossPct; lossSum[1] += r.bySide[1].lossPct;
      if (r.winner === 0) { side[0]++; nat[nat0][0]++; }
      else if (r.winner === 1) { side[1]++; nat[nat1][0]++; }
      else draw++;
    }
    if ((i + 1) % 20 === 0) console.error('    ...' + (i + 1) + '/' + N);
  }
  const games = side[0] + side[1] + draw;
  const p = side[0] / games;
  const ci = +(1.96 * Math.sqrt(p * (1 - p) / games)).toFixed(2);
  return {
    games,
    blue: +p.toFixed(2),
    ci,
    red: +(side[1] / games).toFixed(2),
    draw,
    loss: [+(lossSum[0] / games).toFixed(1), +(lossSum[1] / games).toFixed(1)],
    nation: Object.fromEntries(Object.entries(nat).map(([k, v]) => [k, +(v[0] / v[1]).toFixed(2)]))
  };
}

const T = o => sim.runGame(Object.assign({ victoryModes: ['annihilation', 'turnLimit'], turnLimit: TURNS, turnLimitWego: TURNS }, o));
const W = o => wego.runWegoGame(o);

const rows = [
  ['回合制 原序', batch(T, {})],
  ['回合制 打乱', batch(T, { shuffleUnits: true })],
  ['WE-GO 原序', batch(W, {})],
  ['WE-GO 打乱', batch(W, { shuffleUnits: true })]
];

console.log('\n== 偏置探针（每格 ' + (RUNS * 2) + ' 局，镜像，' + SIZE + '，' + TURNS + ' 回合） ==');
console.log('配置'.padEnd(16) + '蓝胜'.padEnd(10) + '95%CI'.padEnd(14) + '红胜'.padEnd(8) + '平'.padEnd(6) + '蓝损%'.padEnd(8) + '红损%'.padEnd(8) + 'CN胜'.padEnd(8) + 'US胜');
rows.forEach(([name, s]) => {
  const ci = '±' + (s.ci * 100).toFixed(0) + 'pp';
  console.log(name.padEnd(16) + String(s.blue).padEnd(10) + ci.padEnd(14) + String(s.red).padEnd(8) + String(s.draw).padEnd(6) +
    String(s.loss[0]).padEnd(8) + String(s.loss[1]).padEnd(8) + String(s.nation.CN).padEnd(8) + s.nation.US);
});

const fs = require('fs');
const path = require('path');
const out = path.join('data', 'eval', 'bias-probe-' + Date.now() + '.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ runs: RUNS, turns: TURNS, rows: Object.fromEntries(rows) }, null, 1), 'utf8');
console.log('\n已写入 ' + out);