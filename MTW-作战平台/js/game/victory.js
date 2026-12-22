/* ============================================================
 * MTSE game/victory.js
 * 可多选胜利条件：歼灭 / 占点 / 回合上限
 * 依赖：constants / geometry / terrain / state / log
 * 说明：任一启用条件满足即结束；回合上限按积分判定
 * ============================================================ */
'use strict';

const VICTORY_MODES = {annihilation: '歼灭', objectives: '占点', turnLimit: '回合上限'};

/* ---------- 目标点生成 ---------- */
function buildObjectives() {
  const out = [];
  const m = G.map;
  if (!m || !m.cells) return out;

  // 自定义地图预设目标点优先（地图编辑器里点的位置）
  if (Array.isArray(m.objectives) && m.objectives.length) {
    m.objectives.forEach(o => {
      if (!o) return;
      const c = Math.round(o.c), r = Math.round(o.r);
      if (!(c >= 0 && r >= 0 && c < m.cols && r < m.rows)) return;
      out.push({c: c, r: r, owner: null, hold: [0, 0]});
    });
    if (out.length) return out;
  }

  const passable = (c, r) => {
    if (c < 0 || r < 0 || c >= m.cols || r >= m.rows) return false;
    const cell = m.cells[r][c];
    if (!cell) return false;
    const t = TERRAIN[cell.t];
    return !!t && isFinite(t.mv[0]) && t.mv[0] < 90;
  };

  const anchors = [
    [Math.floor(m.cols * 0.5), Math.floor(m.rows * 0.5)],
    [Math.floor(m.cols * 0.25), Math.floor(m.rows * 0.5)],
    [Math.floor(m.cols * 0.75), Math.floor(m.rows * 0.5)]
  ];

  const used = {};
  anchors.forEach(pair => {
    const c0 = pair[0], r0 = pair[1];
    let found = null;
    for (let rad = 0; rad <= 8 && !found; rad++) {
      for (let dc = -rad; dc <= rad && !found; dc++) {
        for (let dr = -rad; dr <= rad && !found; dr++) {
          const c = c0 + dc, r = r0 + dr;
          if (!passable(c, r)) continue;
          if (used[c + ',' + r]) continue;
          found = {c: c, r: r, owner: null, hold: [0, 0]};
        }
      }
    }
    if (found) {
      used[found.c + ',' + found.r] = 1;
      out.push(found);
    }
  });
  return out;
}

/* ---------- 初始化 ---------- */
function initVictory() {
  if (!G.victory) {
    G.victory = {modes: ['annihilation', 'objectives', 'turnLimit'], turnLimit: 30, holdTurns: 3};
  }
  if (!Array.isArray(G.victory.modes)) G.victory.modes = ['annihilation'];
  if (typeof G.victory.turnLimit !== 'number') G.victory.turnLimit = 30;
  if (typeof G.victory.holdTurns !== 'number') G.victory.holdTurns = 3;
  G.objectives = buildObjectives();
  G.gameResult = null;
  if (typeof updateVictoryPanel === 'function') updateVictoryPanel();
}

/* ---------- 每方在目标点周围的兵力 ---------- */
function objectiveCount(o) {
  const n = [0, 0];
  G.units.forEach(u => {
    if (u.dead || u.carriedBy) return;
    if (hexDist(u, o) <= 1) n[u.side]++;
  });
  return n;
}

/* ---------- 占领推进（每次换边后调用） ---------- */
function updateObjectives() {
  if (!G.objectives || !G.objectives.length) return;
  if (!G.victory || G.victory.modes.indexOf('objectives') < 0) return;

  const need = Math.max(1, G.victory.holdTurns || 3);
  G.objectives.forEach(o => {
    const n = objectiveCount(o);
    if (n[0] > 0 && n[1] === 0) { o.hold[0]++; o.hold[1] = 0; }
    else if (n[1] > 0 && n[0] === 0) { o.hold[1]++; o.hold[0] = 0; }
    // 双方都在或都不在：视为争夺中，进度冻结

    if (o.hold[0] >= need && o.owner !== 0) {
      o.owner = 0; o.hold = [0, 0];
      log('🔵 蓝方占领目标点 (' + o.c + ',' + o.r + ')', 'lg-ok');
    } else if (o.hold[1] >= need && o.owner !== 1) {
      o.owner = 1; o.hold = [0, 0];
      log('🔴 红方占领目标点 (' + o.c + ',' + o.r + ')', 'lg-hit');
    }
  });
  if (typeof updateVictoryPanel === 'function') updateVictoryPanel();
}

/* ---------- 积分：存活单位 pts + 占领点 ×100 ---------- */
function victoryScore(side) {
  let s = 0;
  G.units.forEach(u => {
    if (u.dead || u.side !== side) return;
    s += (u.def && u.def.pts) || 10;
  });
  if (G.objectives) {
    G.objectives.forEach(o => { if (o.owner === side) s += 100; });
  }
  return s;
}

/* ---------- 胜负判定（每次换边后调用） ---------- */
function checkVictory() {
  if (G.sandbox || G.gameOver) return;
  const v = G.victory;
  if (!v) return;
  const modes = v.modes || [];

  const alive = side => {
    let n = 0;
    G.units.forEach(u => { if (!u.dead && u.side === side) n++; });
    return n;
  };

  const finish = (winner, reason) => {
    G.gameOver = true;
    G.gameResult = {
      winner: winner,
      reason: reason,
      score: [victoryScore(0), victoryScore(1)],
      turn: G.turn
    };
    const who = winner === null ? '平局' : (winner === 0 ? '蓝方获胜' : '红方获胜');
    log('=== ' + who + '（' + reason + '）===', winner === 1 ? 'lg-hit' : 'lg-ok');
    if (typeof updateVictoryPanel === 'function') updateVictoryPanel();
    return true;
  };

  if (modes.indexOf('annihilation') >= 0) {
    const a0 = alive(0), a1 = alive(1);
    if (a0 === 0 && a1 === 0) return finish(null, '两败俱伤');
    if (a1 === 0) return finish(0, '歼灭敌军');
    if (a0 === 0) return finish(1, '歼灭敌军');
  }

  if (modes.indexOf('objectives') >= 0 && G.objectives && G.objectives.length) {
    let o0 = 0, o1 = 0;
    G.objectives.forEach(o => { if (o.owner === 0) o0++; else if (o.owner === 1) o1++; });
    if (o0 === G.objectives.length) return finish(0, '占领全部目标点');
    if (o1 === G.objectives.length) return finish(1, '占领全部目标点');
  }

  if (modes.indexOf('turnLimit') >= 0 && G.turn > (v.turnLimit || 30)) {
    const s0 = victoryScore(0), s1 = victoryScore(1);
    if (s0 === s1) return finish(null, '回合上限');
    return finish(s0 > s1 ? 0 : 1, '回合上限');
  }
  return false;
}