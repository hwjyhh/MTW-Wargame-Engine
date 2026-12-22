/* ============================================================
 * 逐发核对：WE-GO 下命令从“下达”到“打出”各环节的流失
 *
 *   queued   规划期该方下达的火力命令数
 *   due      进入结算窗口的条数
 *   tasks    实际生成的射击任务（每件武器一条）
 *   already  因“本回合该武器已开火”被丢弃
 *   ammo     因弹药不足被丢弃
 *   resolve  结算失败（射程/视线等）被丢弃
 *   hits     有效命中数
 *   dmg      实际伤害
 *
 *   node tools/eval/shot-audit.js --runs 10 --turns 6
 * ============================================================ */
'use strict';

const env = require('../headless/env.js');
const sim = require('./sim.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const RUNS = Number(arg('runs', 10));
const TURNS = Number(arg('turns', 6));
const SIZE = arg('size', 'medium');
const SEED0 = Number(arg('seed', 9000));

function runAudit(seed) {
  const e = env.createEnv({ seed });
  const G = e.newGame({ seed, mapSize: SIZE, nat0: 'CN', nat1: 'US' });
  const b = e.bridge();
  const wego = e.run('MTSE_WEGO');
  wego.ensureState();
  G.wego.skipAI = true;
  G.wego.anySide = true;
  G.wego.duration = 20;
  G.victory = { modes: ['annihilation', 'turnLimit'], turnLimit: TURNS, holdTurns: 3 };

  const queued = [0, 0];
  let rounds = 0;
  while (!G.gameOver && rounds < TURNS) {
    G.wego.phase = 'planning';
    G.wego.orders = [];
    sim.actSide(e, b, 0);
    sim.actSide(e, b, 1);
    G.wego.orders.forEach(o => { if (o.type === 'fire' || o.type === 'area') queued[o.side]++; });
    wego.startExecution();
    let guard = 0;
    while (G.wego.phase === 'executing' && guard++ < 600) b.tickMovement(0.1);
    rounds++;
  }
  const st = e.run('window.__WEGO_STATS') || {};
  const z = [0, 0];
  return {
    seed, rounds, queued,
    due: st.due || z, tasks: st.tasks || z,
    already: st.already || z, ammo: st.ammo || z, resolve: st.resolve || z,
    hits: st.hits || z, dmg: st.dmg || z
  };
}

const rows = [];
for (let i = 0; i < RUNS; i++) rows.push(runAudit(SEED0 + i));

const sum = key => rows.reduce((a, r) => {
  const v = r[key];
  return [a[0] + (v[0] || 0), a[1] + (v[1] || 0)];
}, [0, 0]);

const pad = (s, n) => String(s).padEnd(n);
console.log('\n== 逐发核对（' + RUNS + ' 局，' + SIZE + '，' + TURNS + ' 回合） ==');
console.log(pad('环节', 12) + pad('蓝方', 10) + '红方');
[['queued', '下达命令'], ['due', '进入结算'], ['tasks', '生成射击'], ['already', '已开火丢弃'], ['ammo', '弹药不足'], ['resolve', '结算失败'], ['hits', '有效命中'], ['dmg', '伤害']]
  .forEach(([k, label]) => {
    const v = k === 'queued' ? sum('queued') : sum(k);
    const f = k === 'dmg' ? x => x.toFixed(0) : x => x;
    console.log(pad(label, 12) + pad(f(v[0]), 10) + f(v[1]));
  });

console.log('\n蓝方有效射击率 ' + (sum('due')[0] ? (sum('tasks')[0] / sum('due')[0] * 100).toFixed(0) : '-') +
  '%  红方 ' + (sum('due')[1] ? (sum('tasks')[1] / sum('due')[1] * 100).toFixed(0) : '-') + '%');

const fs = require('fs');
const path = require('path');
const out = path.join('data', 'eval', 'shot-audit-' + Date.now() + '.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ runs: RUNS, turns: TURNS, rows }, null, 1), 'utf8');
console.log('\n已写入 ' + out);