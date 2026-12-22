/* ============================================================
 * 想定评估集：固定种子批量跑局，输出胜率 / 交换比 / 决策轨迹
 *
 * 用法：
 *   node tools/eval/run-eval.js --runs 20 --turns 12
 *   node tools/eval/run-eval.js --runs 8 --mirror 1 --order alternate
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const sim = require('./sim.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}
function num(name, def) { const v = arg(name); return v == null ? def : Number(v); }

const RUNS = num('runs', 10);
const TURNS = num('turns', 12);
const MAP = arg('map', 'encounter');
const SIZE = arg('size', 'medium');
const SEED0 = num('seed', 1000);
const NAT_A = arg('nat0', 'CN');
const NAT_B = arg('nat1', 'US');
const MIRROR = String(arg('mirror', '0')) === '1';
const ORDER = arg('order', 'fixed');
const OUT = arg('out', path.join('data', 'eval', 'eval-' + Date.now() + '.json'));

const entries = [];
function play(seed, nat0, nat1, tag) {
  const r = sim.runGame({
    seed, turns: TURNS, mapType: MAP, mapSize: SIZE, nat0, nat1,
    victoryModes: ['annihilation', 'turnLimit'], turnLimit: TURNS, trace: true, order: ORDER
  });
  entries.push({ seed, nat0, nat1, tag, r });
  const winName = r.winner == null ? '平' : (r.winner === 0 ? nat0 : nat1);
  process.stdout.write('  ' + tag + ' seed=' + seed + '  ' + nat0 + ' vs ' + nat1 +
    '  turn=' + r.turn + '  胜=' + winName +
    '  损失 ' + r.bySide[0].lossPct + '%/' + r.bySide[1].lossPct + '%  ' + r.ms + 'ms\n');
}

for (let i = 0; i < RUNS; i++) {
  const seed = SEED0 + i;
  play(seed, NAT_A, NAT_B, '正向');
  if (MIRROR) play(seed, NAT_B, NAT_A, '镜像');
}

const avg = arr => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);

/* 按“国家”聚合（消掉阵营侧偏） */
const nation = {};
entries.forEach(({ nat0, nat1, r }) => {
  nation[nat0] = nation[nat0] || { wins: 0, games: 0, loss: 0 };
  nation[nat1] = nation[nat1] || { wins: 0, games: 0, loss: 0 };
  nation[nat0].games++; nation[nat1].games++;
  nation[nat0].loss += r.bySide[0].lossPct;
  nation[nat1].loss += r.bySide[1].lossPct;
  if (r.winner === 0) nation[nat0].wins++;
  else if (r.winner === 1) nation[nat1].wins++;
});
const perNation = {};
Object.keys(nation).forEach(k => {
  const n = nation[k];
  perNation[k] = { winRate: +(n.wins / Math.max(1, n.games)).toFixed(3), avgLossPct: +(n.loss / Math.max(1, n.games)).toFixed(1), games: n.games };
});

const loss0 = avg(entries.map(e => e.r.bySide[0].lossPct));
const loss1 = avg(entries.map(e => e.r.bySide[1].lossPct));
const win0 = entries.filter(e => e.r.winner === 0).length;
const win1 = entries.filter(e => e.r.winner === 1).length;

const summary = {
  config: { runs: RUNS, turns: TURNS, map: MAP, size: SIZE, nat0: NAT_A, nat1: NAT_B, seed0: SEED0, mirror: MIRROR, order: ORDER, games: entries.length },
  bySide: {
    side0: { winRate: +(win0 / entries.length).toFixed(3), avgLossPct: +loss0.toFixed(1) },
    side1: { winRate: +(win1 / entries.length).toFixed(3), avgLossPct: +loss1.toFixed(1) }
  },
  byNation: perNation,
  exchangeRatio: loss1 > 0 ? +(loss0 / loss1).toFixed(2) : null,
  avgFires: +avg(entries.map(e => e.r.fires)).toFixed(1),
  avgMoves: +avg(entries.map(e => e.r.moves)).toFixed(1),
  avgMs: +avg(entries.map(e => e.r.ms)).toFixed(1),
  avgTurns: +avg(entries.map(e => e.r.turn)).toFixed(1)
};

console.log('\n== 汇总（' + entries.length + ' 局' + (MIRROR ? '，含镜像' : '') + '，先手 ' + ORDER + '） ==');
console.log('  按阵营   蓝 ' + (summary.bySide.side0.winRate * 100).toFixed(0) + '%  /  红 ' + (summary.bySide.side1.winRate * 100).toFixed(0) + '%');
Object.keys(perNation).forEach(k => {
  const p = perNation[k];
  console.log('  按国家   ' + k + ' 胜率 ' + (p.winRate * 100).toFixed(0) + '%  损失 ' + p.avgLossPct + '%  (' + p.games + ' 局)');
});
console.log('  交换比    蓝损/红损 = ' + summary.exchangeRatio);
console.log('  场均      开火 ' + summary.avgFires + '  机动 ' + summary.avgMoves + '  回合 ' + summary.avgTurns + '  耗时 ' + summary.avgMs + 'ms');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ summary, games: entries }, null, 1), 'utf8');
console.log('\n结果已写入: ' + OUT);