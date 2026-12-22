/* ============================================================
 * 受击方向探针：统计 WE-GO 下每侧射击命中的装甲面（正面/侧面/后部/顶部），
 * 看南侧是否系统性吃到朝向优势。
 *
 *   node tools/eval/facing-probe.js --runs 10 --turns 6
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
const NAT0 = arg('nat0', 'CN');
const NAT1 = arg('nat1', 'US');

function runOne(seed) {
  const e = env.createEnv({ seed });
  const G = e.newGame({ seed, mapSize: SIZE, nat0: NAT0, nat1: NAT1 });
  const b = e.bridge();
  const wego = e.run('MTSE_WEGO');
  wego.ensureState();
  G.wego.skipAI = true;
  G.wego.anySide = true;
  G.wego.duration = 20;
  G.victory = { modes: ['annihilation', 'turnLimit'], turnLimit: TURNS, holdTurns: 3 };
  let rounds = 0;
  while (!G.gameOver && rounds < TURNS) {
    G.wego.phase = 'planning';
    G.wego.orders = [];
    sim.actSide(e, b, 0);
    sim.actSide(e, b, 1);
    wego.startExecution();
    let guard = 0;
    while (G.wego.phase === 'executing' && guard++ < 600) b.tickMovement(0.1);
    rounds++;
  }
  const st = e.run('window.__WEGO_STATS') || {};
  return { face: st.face || {}, faceHit: st.faceHit || {} };
}

const agg = { face: {}, faceHit: {} };
for (let i = 0; i < RUNS; i++) {
  const r = runOne(9100 + i);
  for (const k of Object.keys(agg)) {
    for (const [f, n] of Object.entries(r[k] || {})) agg[k][f] = (agg[k][f] || 0) + n;
  }
}

const pad = (s, n) => String(s).padEnd(n);
console.log('\n== 受击方向（' + RUNS + ' 局，' + NAT0 + ' 蓝 / ' + NAT1 + ' 红，' + TURNS + ' 回合） ==');
console.log(pad('侧 / 方向', 16) + pad('射击数', 10) + pad('命中数', 10) + '命中率');
const faces = ['front', 'side', 'rear', 'top', 'na'];
for (const side of [0, 1]) {
  for (const f of faces) {
    const k = side + ':' + f;
    const n = agg.face[k] || 0;
    if (!n) continue;
    const h = agg.faceHit[k] || 0;
    console.log(pad((side === 0 ? '蓝' : '红') + ' · ' + f, 16) + pad(n, 10) + pad(h, 10) + (100 * h / n).toFixed(1) + '%');
  }
}