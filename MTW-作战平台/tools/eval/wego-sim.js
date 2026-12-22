/* ============================================================
 * WE-GO 无头驱动：同拍（10Hz）结算，双方用同一策略下达命令
 *
 * 与 sim.js 的回合制对局对照，用来回答“换引擎后胜率/交换比怎么变”。
 * 依赖 env.js 里的 wego 补丁：skipAI + step/tick 暴露。
 * ============================================================ */
'use strict';

const env = require('../headless/env.js');
const sim = require('./sim.js');

function runWegoGame(opts) {
  opts = opts || {};
  const seed = opts.seed || 1;
  const e = opts.env || env.createEnv({ seed });
  const G = e.newGame({
    seed,
    mapType: opts.mapType || 'encounter',
    mapSize: opts.mapSize || 'medium',
    nat0: opts.nat0 || 'CN',
    nat1: opts.nat1 || 'US'
  });
  const b = e.bridge();
  if (opts.reverseUnits) G.units.reverse();
  if (opts.shuffleUnits) sim.shuffleUnits(G, seed);
  const wego = e.run('MTSE_WEGO');
  if (!wego || typeof wego.startExecution !== 'function') throw new Error('wego 未加载');

  wego.ensureState();
  const st = G.wego;
  st.skipAI = true;                    // 双方命令都由评估策略下达
  st.anySide = true;                   // 放开“只有玩家侧能下令”的限制
  st.duration = opts.duration || 20;   // 每个执行窗（秒），默认 20
  G.victory = G.victory || {};
  G.victory.modes = opts.victoryModes || ['annihilation', 'turnLimit'];
  G.victory.turnLimit = opts.turns || 10;

  const maxRounds = opts.turns || 10;
  let fires = 0, moves = 0, ticks = 0, rounds = 0;
  const trace = [];
  const t0 = Date.now();

  while (!G.gameOver && rounds < maxRounds) {
    st.phase = 'planning';
    st.orders = [];
    // 同拍内命令入队顺序：先入队者在本 tick 内先被结算（用于测仲裁顺序偏置）
    const first = opts.planOrder === 'red' ? 1 : 0;
    const r1 = sim.actSide(e, b, first);
    const r2 = sim.actSide(e, b, 1 - first);
    fires += r1.fires + r2.fires;
    moves += r1.moves + r2.moves;

    wego.startExecution();
    let guard = 0;
    while (G.wego.phase === 'executing' && guard++ < 600) {
      b.tickMovement(0.1);   // 10Hz，一次 tick 一步
      ticks++;
    }
    rounds++;
    if (opts.trace) {
      trace.push({
        round: rounds,
        alive: [0, 1].map(s => G.units.filter(u => u.side === s && !u.dead).length),
        hp: [0, 1].map(s => +G.units.filter(u => u.side === s && !u.dead).reduce((x, u) => x + u.hp, 0).toFixed(1))
      });
    }
  }

  const stats = sim.snapshotStats(G);
  return Object.assign({ seed, engine: 'wego', ms: Date.now() - t0, fires, moves, ticks, rounds, trace }, stats,
    { map: (opts.mapType || 'encounter') + '/' + (opts.mapSize || 'medium') });
}

module.exports = { runWegoGame };