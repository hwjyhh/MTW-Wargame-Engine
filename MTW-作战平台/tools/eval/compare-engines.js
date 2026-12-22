/* ============================================================
 * 引擎对照：回合制（sim.js）vs WE-GO 同拍（wego-sim.js）
 * 同一批种子、同一启发式策略、镜像跑，比较胜率与交换比。
 *
 *   node tools/eval/compare-engines.js --runs 8 --turns 6 --mirror 1
 * ============================================================ */
'use strict';

const sim = require('./sim.js');
const wego = require('./wego-sim.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const RUNS = Number(arg('runs', 6));
const TURNS = Number(arg('turns', 6));
const SIZE = arg('size', 'medium');
const SEED0 = Number(arg('seed', 7000));
const MIRROR = String(arg('mirror', '1')) === '1';
const NAT_A = arg('nat0', 'CN');
const NAT_B = arg('nat1', 'US');
const WEGO_ORDER = arg('wego-order', 'blue');   // 同拍内先下达命令的一方

const rows = [];

function runOne(engine, seed, nat0, nat1) {
  const common = { seed, turns: TURNS, mapSize: SIZE, nat0, nat1, victoryModes: ['annihilation', 'turnLimit'] };
  const r = engine === 'wego'
    ? wego.runWegoGame(Object.assign({}, common, { planOrder: WEGO_ORDER }))
    : sim.runGame(common);
  rows.push({ engine, seed, nat0, nat1, r });
  return r;
}

for (let i = 0; i < RUNS; i++) {
  const seed = SEED0 + i;
  for (const engine of ['turn', 'wego']) {
    runOne(engine, seed, NAT_A, NAT_B);
    if (MIRROR) runOne(engine, seed, NAT_B, NAT_A);
  }
  process.stdout.write('  seed ' + seed + ' 完成\n');
}

function summarize(engine) {
  const rs = rows.filter(x => x.engine === engine).map(x => x.r);
  const n = rs.length;
  const side0 = rs.filter(r => r.winner === 0).length;
  const side1 = rs.filter(r => r.winner === 1).length;
  const draw = rs.filter(r => r.winner == null).length;
  const avg = f => rs.reduce((a, r) => a + f(r), 0) / Math.max(1, n);
  const nation = {};
  rows.filter(x => x.engine === engine).forEach(({ nat0, nat1, r }) => {
    nation[nat0] = nation[nat0] || { w: 0, g: 0, loss: 0 };
    nation[nat1] = nation[nat1] || { w: 0, g: 0, loss: 0 };
    nation[nat0].g++; nation[nat1].g++;
    nation[nat0].loss += r.bySide[0].lossPct;
    nation[nat1].loss += r.bySide[1].lossPct;
    if (r.winner === 0) nation[nat0].w++; else if (r.winner === 1) nation[nat1].w++;
  });
  return {
    games: n,
    side: [+(side0 / n).toFixed(2), +(side1 / n).toFixed(2)],
    draw,
    loss: [+avg(r => r.bySide[0].lossPct).toFixed(1), +avg(r => r.bySide[1].lossPct).toFixed(1)],
    fires: +avg(r => r.fires).toFixed(1),
    moves: +avg(r => r.moves).toFixed(1),
    ms: +avg(r => r.ms).toFixed(0),
    turns: +avg(r => r.turn).toFixed(1),
    ticks: engine === 'wego' ? +avg(r => r.ticks).toFixed(0) : null,
    nation: Object.fromEntries(Object.entries(nation).map(([k, v]) =>
      [k, { winRate: +(v.w / v.g).toFixed(2), loss: +(v.loss / v.g).toFixed(1) }]))
  };
}

const T = summarize('turn');
const W = summarize('wego');

const pad = (s, n) => String(s).padEnd(n);
console.log('\n== 对照（' + T.games + ' 局/引擎，' + SIZE + '，' + TURNS + ' 回合窗口' + (MIRROR ? '，含镜像' : '') + '） ==');
console.log(pad('引擎', 12) + pad('蓝胜', 8) + pad('红胜', 8) + pad('平', 6) + pad('蓝损%', 8) + pad('红损%', 8) + pad('开火', 8) + pad('机动', 8) + pad('ms/局', 8) + 'tick');
console.log(pad('回合制', 12) + pad(T.side[0], 8) + pad(T.side[1], 8) + pad(T.draw, 6) + pad(T.loss[0], 8) + pad(T.loss[1], 8) + pad(T.fires, 8) + pad(T.moves, 8) + pad(T.ms, 8) + '-');
console.log(pad('WE-GO', 12) + pad(W.side[0], 8) + pad(W.side[1], 8) + pad(W.draw, 6) + pad(W.loss[0], 8) + pad(W.loss[1], 8) + pad(W.fires, 8) + pad(W.moves, 8) + pad(W.ms, 8) + (W.ticks || '-'));

console.log('\n按国家：');
Object.keys(T.nation).forEach(k => {
  console.log('  ' + k + '  回合制 胜率 ' + T.nation[k].winRate + ' 损失 ' + T.nation[k].loss + '%' +
    '   |   WE-GO 胜率 ' + (W.nation[k] ? W.nation[k].winRate : '-') + ' 损失 ' + (W.nation[k] ? W.nation[k].loss : '-') + '%');
});

const fs = require('fs');
const path = require('path');
const out = path.join('data', 'eval', 'engine-compare-' + Date.now() + '.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ turn: T, wego: W, rows }, null, 1), 'utf8');
console.log('\n已写入 ' + out);