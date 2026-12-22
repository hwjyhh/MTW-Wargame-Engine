/* ============================================================
 * 无头对局：双方用启发式策略打完整局，输出可评估的统计
 *
 * 策略（双方相同，避免偏向）：
 *   1) 射程内且通视 → 开火
 *   2) 否则向最近可见敌机动（在可达格里选离敌最近的）
 *   3) 工兵有 MP 时构筑工事
 * ============================================================ */
'use strict';

const env = require('../headless/env.js');

function maxRange(u) {
  return Math.max(0, ...(u.def.weapons || []).map(w => w.r || 0));
}

function settle(b, u) {
  let guard = 0;
  while (u.moving && guard++ < 200) b.tickMovement(20);
}

function actSide(envObj, b, side) {
  const G = b.G;
  const foes = G.units.filter(u => !u.dead && u.side !== side && (u.spotted[side] || !G.opt.fog));
  const mine = G.units.filter(u => !u.dead && u.side === side);
  let fires = 0, moves = 0;
  // 无接触时向目标点/地图中线推进，否则中图上双方永远照面不了
  const objs = (G.objectives && G.objectives.length) ? G.objectives : [{ c: Math.floor(G.map.cols / 2), r: Math.floor(G.map.rows / 2) }];
  // 取最靠近地图中心的目标点：数组中间那个是 25% 处的点，会系统性偏袒一侧
  const mc = Math.floor(G.map.cols / 2), mr = Math.floor(G.map.rows / 2);
  let objTarget = objs[0], objBest = Infinity;
  for (const o of objs) {
    const d = (o.c - mc) * (o.c - mc) + (o.r - mr) * (o.r - mr);
    if (d < objBest) { objBest = d; objTarget = o; }
  }

  for (const u of mine) {
    if (u.mp <= 0) continue;
    let target = null, best = Infinity;
    for (const f of foes) {
      const d = b.hexDist(u, f);
      if (d < best) { best = d; target = f; }
    }
    if (!target) { target = objTarget; best = b.hexDist(u, objTarget); }
    const d = best;
    const r = maxRange(u);
    if (foes.length && d <= r) {
      const idx = [];
      u.def.weapons.forEach((w, i) => { if (w.r >= d && (u.ammo ? u.ammo[i] > 0 : true)) idx.push(i); });
      if (idx.length && b.hasLOS(u, target)) {
        b.orderFire(u, target, idx, 'attack');
        fires++;
        continue;
      }
    }
    // 机动：可达格里挑离目标最近的
    const reach = b.reachableCells(u, u.mp);
    let cell = null, cd = Infinity;
    reach.forEach(v => {
      const s = b.hexDist({ c: v.c, r: v.r }, target);
      if (s < cd) { cd = s; cell = v; }
    });
    if (cell && (cell.c !== u.c || cell.r !== u.r)) {
      if (b.performMove(u, cell)) {
        settle(b, u);
        moves++;
      }
    }
  }
  return { fires, moves };
}

function snapshotStats(G) {
  const bySide = [0, 1].map(side => {
    const us = G.units.filter(u => u.side === side);
    const alive = us.filter(u => !u.dead);
    const hp0 = us.reduce((s, u) => s + (u.maxHp || u.hp), 0);
    const hp1 = alive.reduce((s, u) => s + u.hp, 0);
    return { alive: alive.length, total: us.length, hp: +hp1.toFixed(1), hp0: +hp0.toFixed(1), lossPct: +(100 * (1 - hp1 / Math.max(1, hp0))).toFixed(1) };
  });
  return {
    turn: G.turn,
    units: G.units.length,
    bySide,
    gameOver: !!G.gameOver,
    winner: G.gameResult ? G.gameResult.winner : null,
    reason: G.gameResult ? G.gameResult.reason : null,
    score: G.gameResult ? G.gameResult.score : null
  };
}

/* 确定性打乱单位数组：数组顺序会影响占格/碰撞仲裁，评估必须随机化 */
function shuffleUnits(G, seed) {
  let a = (seed >>> 0) || 1;
  const rnd = () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = G.units.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = G.units[i]; G.units[i] = G.units[j]; G.units[j] = tmp;
  }
}

function runGame(opts) {
  opts = opts || {};
  const e = opts.env || env.createEnv({ seed: opts.seed || 1 });
  const G = e.newGame({
    seed: opts.seed || 1,
    mapType: opts.mapType || 'encounter',
    mapSize: opts.mapSize || 'small',
    nat0: opts.nat0 || 'CN',
    nat1: opts.nat1 || 'US'
  });
  const b = e.bridge();
  // 单位数组顺序会通过遍历/占格仲裁影响结果；反转它可分离“数组顺序偏置”
  if (opts.reverseUnits) G.units.reverse();
  if (opts.shuffleUnits) shuffleUnits(G, opts.seed || 1);
  G.victory = G.victory || {};
  if (opts.victoryModes) G.victory.modes = opts.victoryModes;
  // 回合上限必须和评估窗口一致，否则对局永远不结算（全判平局）
  G.victory.turnLimit = opts.turnLimit || opts.turns || G.victory.turnLimit || 30;
  const t0 = Date.now();
  const maxTurns = opts.turns || 20;
  let fireTotal = 0, moveTotal = 0;
  const trace = [];

  while (!G.gameOver && G.turn <= maxTurns) {
    // 先手：fixed = 蓝方永远先动（回合制默认）；alternate = 每回合轮换，
    // 用来判定“侧偏是否来自先后手信息差”。
    const first = (opts.order === 'alternate' && G.turn % 2 === 0) ? 1 : 0;
    const a = actSide(e, b, first);
    b.endTurn();
    const c = actSide(e, b, 1 - first);
    b.endTurn();
    fireTotal += a.fires + c.fires;
    moveTotal += a.moves + c.moves;
    b.recalcVisibility();
    if (opts.trace) {
      trace.push({
        turn: G.turn,
        alive: [G.units.filter(u => u.side === 0 && !u.dead).length, G.units.filter(u => u.side === 1 && !u.dead).length],
        hp: [0, 1].map(s => +G.units.filter(u => u.side === s && !u.dead).reduce((x, u) => x + u.hp, 0).toFixed(1))
      });
    }
  }

  const stats = snapshotStats(G);
  return {
    seed: opts.seed || 1,
    map: (opts.mapType || 'encounter') + '/' + (opts.mapSize || 'small'),
    ms: Date.now() - t0,
    fires: fireTotal,
    moves: moveTotal,
    trace: trace,
    ...stats
  };
}

module.exports = { runGame, actSide, snapshotStats, maxRange, shuffleUnits };