/* ============================================================
 * MTSE game/wego.js
 * WE-GO 实时模式：规划阶段暂停 / 双方提交命令 / 执行阶段同时推进
 *
 * 设计边界（第二版）：
 *  - 规划阶段：玩家给本方下移动/射击命令，只入队，不立即结算；
 *  - 执行阶段：双方命令按固定 10Hz 推进，默认 20 秒，不能改命令；
 *  - 直射与面打击在同一 tick 快照内同时结算，统一写回；
 *  - 移动有同格碰撞仲裁；
 *  - 红方由简单 AI 在提交时生成命令，玩家看不到红方命令；
 *  - 不接管渲染、不接管原有回合制；只在本模式激活时工作。
 *
 * 依赖：state / geometry / movement / combat / turn / shell（运行时）
 * ============================================================ */
(function () {
  'use strict';

  var SIM_DT = 0.1;
  var DEFAULT_DURATION = 20;
  var AI_MEMORY_TURNS = 2;

  var origPerformMove = window.performMove;
  var origOrderFire = window.orderFire;
  var origExecuteAreaFire = window.executeAreaFire;
  var origTickMovement = window.tickMovement;
  var origEndTurn = window.endTurn;
  var origMacroTick = window.executeMacroTick;

  function $(id) { return document.getElementById(id); }

  function active() {
    return typeof G !== 'undefined' && !!G && !!G.wego && !!G.wego.active;
  }

  function phase() {
    return (G && G.wego && G.wego.phase) || null;
  }

  function isPlanning() {
    return active() && phase() === 'planning';
  }

  function isExecuting() {
    return active() && phase() === 'executing';
  }

  function logSafe(msg, cls) {
    try { if (typeof log === 'function') log(msg, cls || 'lg-sys'); } catch (e) {}
  }

  function refreshDraw() {
    try { if (typeof draw === 'function') draw(); } catch (e) {}
    try { if (typeof updateUI === 'function') updateUI(); } catch (e) {}
  }

  function unitByUid(uid) {
    if (!G || !G.units) return null;
    for (var i = 0; i < G.units.length; i++) {
      if (G.units[i] && G.units[i].uid === uid) return G.units[i];
    }
    return null;
  }

  function enemyUnits(side) {
    return (G.units || []).filter(function (u) {
      return u && !u.dead && u.side !== side;
    });
  }

  function nearestEnemy(u, visibleOnly) {
    var best = null, bd = Infinity;
    enemyUnits(u.side).forEach(function (e) {
      if (visibleOnly && G.opt && G.opt.fog) {
        if (!e.spotted || !e.spotted[u.side]) return;
      }
      var d = hexDist(u, e);
      if (d < bd) { bd = d; best = e; }
    });
    return best;
  }

  function memoryFresh(lk) {
    if (!lk) return false;
    if (lk.turn == null) return true; // 旧存档没有时间戳，按未知处理
    return ((G.turn || 0) - lk.turn) <= AI_MEMORY_TURNS;
  }

  function nearestMemoryPoint(u, side) {
    var best = null, bd = Infinity;
    enemyUnits(side).forEach(function (e) {
      var lk = e.lastKnown && e.lastKnown[side];
      if (!memoryFresh(lk)) return;
      var d = hexDist(u, lk);
      if (d < bd) { bd = d; best = { c: lk.c, r: lk.r, turn: lk.turn }; }
    });
    return best;
  }

  function isReconUnit(u) {
    var d = (u && u.def) || {};
    if (d.cat === 'RECON') return true;
    var caps = d.cap;
    var text = Array.isArray(caps) ? caps.join(' ') : String(caps || '');
    return /侦察|观察|特种/.test(text);
  }

  function nearestObjectivePoint(u, side) {
    if (!G.objectives || !G.objectives.length) return null;
    var best = null, bd = Infinity;
    G.objectives.forEach(function (o) {
      if (!o || !inBounds(o.c, o.r)) return;
      var d = hexDist(u, o);
      // 已方目标点不作为搜索方向；没有敌方目标点时再退回最近点
      if (o.owner === side && G.objectives.some(function (q) { return q.owner !== side; })) return;
      if (d < bd) { bd = d; best = { c: o.c, r: o.r }; }
    });
    return best;
  }

  function aiFallbackPoint(u, side) {
    return nearestMemoryPoint(u, side) ||
           nearestObjectivePoint(u, side) ||
           (G.map ? { c: Math.floor(G.map.cols / 2), r: Math.floor(G.map.rows / 2) } : null);
  }

  /* ---------------- 状态 ---------------- */

  function resetSideForPlanning(side) {
    (G.units || []).forEach(function (u) {
      if (!u || u.dead || u.side !== side) return;
      u.mp = u.def.mp;
      u.moved = 0;
      u.fired = (u.def.weapons || []).map(function () { return 0; });
      u.sup = clamp((u.sup || 0) - 2, 0, 20);
      u.apsShots = 3;
      u.mainGunFired = false;
      u.reload = Math.max(0, (u.reload || 0) - 1);
      u.rangedUsedThisTurn = false;
      if (u.ewActive) {
        u.ewActive.turnsLeft--;
        if (u.ewActive.turnsLeft <= 0) u.ewActive = null;
      }
      if (u.shieldTurns && u.shieldTurns > 0) u.shieldTurns--;
      if (u.sensorDown && u.sensorDown > 0) u.sensorDown--;
      u.moving = false;
      u.movePath = null;
      u.moveTarget = null;
      u.moveProgress = 0;
      u._wegoOrder = null;
    });
  }

  function resetBothSides() {
    resetSideForPlanning(0);
    resetSideForPlanning(1);
  }

  function createState() {
    var st = {
      kind: 'wego',
      active: true,
      phase: 'planning',
      playerSide: 0,
      round: (G.turn || 1),
      duration: DEFAULT_DURATION,
      elapsed: 0,
      acc: 0,
      orders: [],
      nextOrderId: 1,
      frozenMoves: null,
      lastResult: null
    };
    G.wego = st;
    resetBothSides();
    return st;
  }

  function ensureState() {
    if (!G) return null;
    if (!G.wego || G.wego.kind !== 'wego') createState();
    var st = G.wego;
    st.active = true;
    st.playerSide = st.playerSide === 1 ? 1 : 0;
    st.duration = st.duration || DEFAULT_DURATION;
    st.orderSeq = st.orderSeq || 1;
    // 从其它页面切回来时，执行中的模拟必须停住，避免“切页面还在跑”。
    if (st.phase === 'executing') st.phase = 'paused';
    G.sandbox = false;
    G.side = st.playerSide;
    G.aiRunning = false;
    refreshPanel();
    return st;
  }

  function enterWorld() {
    ensureState();
    thawWegoMovement();
    mount();
    refreshPanel();
    refreshDraw();
  }

  /** 页面切换：离开 WE-GO 页就停住，避免在编辑器/沙盒里继续推进模拟。 */
  function onPage(p) {
    if (p === 'wego') {
      enterWorld();
      return;
    }
    if (active()) leaveWorld();
  }

  function freezeWegoMovement() {
    var st = G.wego;
    if (!st) return;
    var frozen = {};
    (G.units || []).forEach(function (u) {
      if (!u || !u.moving || !u.movePath || u.movePath.length < 2) return;
      frozen[u.uid] = {
        c: u.c, r: u.r,
        progress: u.moveProgress || 0,
        path: u.movePath.map(function (p) { return { c: p.c, r: p.r }; }),
        target: u.moveTarget ? { c: u.moveTarget.c, r: u.moveTarget.r, cost: u.moveTarget.cost } : null
      };
      u.moving = false;
      u.movePath = null;
      u.moveTarget = null;
      u.moveProgress = 0;
    });
    st.frozenMoves = frozen;
  }

  function thawWegoMovement() {
    var st = G.wego;
    if (!st || !st.frozenMoves) return;
    Object.keys(st.frozenMoves).forEach(function (uid) {
      var u = unitByUid(Number(uid));
      var m = st.frozenMoves[uid];
      if (!u || u.dead || !m || !m.path || m.path.length < 2) return;
      // 编辑器里如果挪过这个单位，旧路径作废，避免瞬移。
      if (u.c !== m.c || u.r !== m.r) return;
      u.movePath = m.path.map(function (p) { return { c: p.c, r: p.r }; });
      u.moveProgress = m.progress || 0;
      u.moveTarget = m.target ? { c: m.target.c, r: m.target.r, cost: m.target.cost } : null;
      u.moving = true;
    });
    st.frozenMoves = null;
  }

  function leaveWorld() {
    if (!active()) return;
    if (G.wego.phase === 'executing') G.wego.phase = 'paused';
    // 离开 WE-GO 页面时冻结行军：编辑器/沙盒不会继续跑 WE-GO 的移动，
    // 回来时再按原路径恢复，避免两个模式抢同一批单位。
    freezeWegoMovement();
    G.wego.active = false;
    G.wego.acc = 0;
    G.aiRunning = false;
  }

  /* ---------------- 命令队列 ---------------- */

  function removeOrder(unitUid, type) {
    var st = G.wego;
    st.orders = st.orders.filter(function (o) {
      return !(o.unitUid === unitUid && (!type || o.type === type));
    });
  }

  function setOrderMark(u, kind) {
    if (!u) return;
    u._wegoOrder = kind;
  }

  function queueMove(unit, target) {
    if (!isPlanning()) {
      logSafe('WE-GO：只有规划阶段可以下命令', 'lg-warn');
      return false;
    }
    if (G.gameOver) return false;
    if (!unit || unit.dead || unit.side !== G.wego.playerSide || !target) return false;
    if (unit.carriedBy) return false;
    if (typeof reachableCells !== 'function') return false;

    var cells;
    try { cells = reachableCells(unit, unit.mp); } catch (e) { return false; }
    var info = cells.get(target.c + ',' + target.r);
    if (!info || info.cost <= 0.001) return false;

    var path = [];
    var cur = { c: info.c, r: info.r };
    var guard = 0;
    while (cur && guard++ < 200) {
      path.unshift({ c: cur.c, r: cur.r });
      var cc = cells.get(cur.c + ',' + cur.r);
      cur = cc && cc.prev ? cc.prev : null;
    }
    if (path.length < 2) return false;

    removeOrder(unit.uid, 'move');
    var st = G.wego;
    st.orders.push({
      id: st.nextOrderId++,
      side: unit.side,
      unitUid: unit.uid,
      type: 'move',
      path: path,
      cost: info.cost,
      done: false
    });
    setOrderMark(unit, 'move');
    logSafe('WE-GO 计划：' + unit.def.name + ' 移动 ' + (path.length - 1) + ' 格', 'lg-sys');
    refreshPanel();
    refreshDraw();
    return true;
  }

  function queueFire(shooter, target, wIndices, mode) {
    if (!isPlanning()) {
      logSafe('WE-GO：只有规划阶段可以下命令', 'lg-warn');
      return false;
    }
    if (G.gameOver) return false;
    if (!shooter || !target || shooter.dead || target.dead) return false;
    if (shooter.side !== G.wego.playerSide || target.side === shooter.side) return false;

    var ws = (wIndices || []).filter(function (i) {
      return shooter.def.weapons && shooter.def.weapons[i];
    });
    if (!ws.length) return false;

    var maxR = 0;
    ws.forEach(function (i) { maxR = Math.max(maxR, shooter.def.weapons[i].r || 0); });
    if (hexDist(shooter, target) > maxR) {
      logSafe('WE-GO：目标超出射程，命令未加入', 'lg-warn');
      return false;
    }
    try {
      if (typeof hasLOS === 'function' && !hasLOS(shooter, target)) {
        logSafe('WE-GO：没有视线，命令未加入', 'lg-warn');
        return false;
      }
    } catch (e) {}

    removeOrder(shooter.uid, 'fire');
    var st = G.wego;
    st.orders.push({
      id: st.nextOrderId++,
      side: shooter.side,
      unitUid: shooter.uid,
      targetUid: target.uid,
      type: 'fire',
      wIndices: ws.slice(),
      mode: mode || 'attack',
      at: 0.75,
      done: false
    });
    setOrderMark(shooter, 'fire');
    logSafe('WE-GO 计划：' + shooter.def.name + ' 瞄准 ' + target.def.name, 'lg-sys');
    refreshPanel();
    refreshDraw();
    return true;
  }

  function queueAreaFire(shooter, center, wIndices, mode) {
    if (!isPlanning()) {
      logSafe('WE-GO：只有规划阶段可以下命令', 'lg-warn');
      return false;
    }
    if (G.gameOver) return false;
    if (!shooter || shooter.dead || !center || shooter.side !== G.wego.playerSide) return false;
    var ws = (wIndices || []).filter(function (i) {
      return shooter.def.weapons && shooter.def.weapons[i];
    });
    if (!ws.length) return false;
    var d = hexDist(shooter, center);
    var maxR = 0;
    ws.forEach(function (i) { maxR = Math.max(maxR, shooter.def.weapons[i].r || 0); });
    if (d > maxR) {
      logSafe('WE-GO：目标超出射程，命令未加入', 'lg-warn');
      return false;
    }
    removeOrder(shooter.uid, 'area');
    var st = G.wego;
    st.orders.push({
      id: st.nextOrderId++,
      side: shooter.side,
      unitUid: shooter.uid,
      type: 'area',
      center: { c: center.c, r: center.r },
      wIndices: ws.slice(),
      mode: mode || 'attack',
      at: 0.8,
      done: false
    });
    setOrderMark(shooter, 'area');
    logSafe('WE-GO 计划：' + shooter.def.name + ' 面打击 (' + center.c + ',' + center.r + ')', 'lg-sys');
    refreshPanel();
    refreshDraw();
    return true;
  }

  function clearOrders() {
    if (!isPlanning()) return;
    G.wego.orders = [];
    (G.units || []).forEach(function (u) { if (u) u._wegoOrder = null; });
    logSafe('WE-GO：已清空本方规划命令', 'lg-sys');
    refreshPanel();
    refreshDraw();
  }

  /* ---------------- 红方 AI 计划 ---------------- */

  function aiChooseWeapon(u, target) {
    if (!u.def.weapons) return -1;
    var d = hexDist(u, target);
    var best = -1, bestPen = -Infinity;
    u.def.weapons.forEach(function (w, i) {
      if (!w || w.r < d) return;
      var need = Math.max(1, Math.round(w.rof || 1));
      if (!u.ammo || u.ammo[i] < need) return;
      if (w.band && u.jammedBands && u.jammedBands.has(w.band)) return;
      if (target.def.mob === 'air' && typeof canEngageAir === 'function' && !canEngageAir(w)) return;
      var pen = (w.pen || 0) + (w.sup || 0) * 10 - d;
      if (pen > bestPen) { bestPen = pen; best = i; }
    });
    return best;
  }

  function aiChooseAreaWeapon(u, target, aiSide) {
    if (!u.def.weapons) return -1;
    var d = hexDist(u, target);
    var best = -1, bestScore = -Infinity;
    u.def.weapons.forEach(function (w, i) {
      if (!w || w.r < d) return;
      if (typeof canAreaFire === 'function' && !canAreaFire(w)) return;
      if (typeof isIndirectWeapon === 'function' && !isIndirectWeapon(w)) return; // AI 只让曲射/间瞄做面打击
      var need = Math.max(1, Math.round(w.rof || 1));
      if (!u.ammo || u.ammo[i] < need) return;
      if (w.band && u.jammedBands && u.jammedBands.has(w.band)) return;
      if (typeof isCellObserved === 'function' && !isCellObserved(target.c, target.r, aiSide)) return;

      // 不向有友军的目标格/邻格覆盖，避免 AI 炮兵自杀。
      var affected = [{ c: target.c, r: target.r }].concat(hexNeighbors(target.c, target.r));
      var friendly = affected.some(function (ac) {
        var f = unitAt(ac.c, ac.r);
        return f && !f.dead && f.side === u.side;
      });
      if (friendly) return;

      var score = (w.sup || 0) * 10 + (w.pen || 0) - d * 0.2;
      if (score > bestScore) { bestScore = score; best = i; }
    });
    return best;
  }

  function aiPlanMove(u, target) {
    if (typeof reachableCells !== 'function') return null;
    var cells;
    try { cells = reachableCells(u, u.mp); } catch (e) { return null; }
    var best = null, bestD = hexDist(u, target);
    cells.forEach(function (info) {
      if (!info || info.cost <= 0.001) return;
      var d = hexDist({ c: info.c, r: info.r }, target);
      if (d < bestD - 0.01) { bestD = d; best = info; }
    });
    if (!best) return null;

    var path = [];
    var cur = { c: best.c, r: best.r };
    var guard = 0;
    while (cur && guard++ < 200) {
      path.unshift({ c: cur.c, r: cur.r });
      var cc = cells.get(cur.c + ',' + cur.r);
      cur = cc && cc.prev ? cc.prev : null;
    }
    if (path.length < 2) return null;
    return { path: path, cost: best.cost };
  }

  function planAI() {
    var st = G.wego;
    var aiSide = 1 - st.playerSide;
    var enemies = enemyUnits(aiSide);
    if (!enemies.length) return;

    (G.units || []).forEach(function (u) {
      if (!u || u.dead || u.side !== aiSide) return;
      // 红方只对“已经侦察到”的目标开火；没有接触时去最近记忆点/目标点/地图中心搜索。
      var target = nearestEnemy(u, true);
      if (!target) {
        var mem = nearestMemoryPoint(u, aiSide);
        var fallback = null;
        if (mem && !isReconUnit(u)) {
          // 非侦察单位不追过期记忆；有目标点就去目标点，否则原地待命。
          fallback = nearestObjectivePoint(u, aiSide);
        } else {
          fallback = aiFallbackPoint(u, aiSide);
        }
        if (fallback) {
          var fmv = aiPlanMove(u, fallback);
          if (fmv) {
            st.orders.push({
              id: st.nextOrderId++,
              side: aiSide,
              unitUid: u.uid,
              type: 'move',
              path: fmv.path,
              cost: fmv.cost,
              done: false
            });
          }
        }
        return;
      }

      var aw = aiChooseAreaWeapon(u, target, aiSide);
      if (aw >= 0) {
        st.orders.push({
          id: st.nextOrderId++,
          side: aiSide,
          unitUid: u.uid,
          type: 'area',
          center: { c: target.c, r: target.r },
          wIndices: [aw],
          mode: 'attack',
          at: 0.7 + (st.orders.length % 4) * 0.1,
          done: false
        });
        return;
      }

      var w = aiChooseWeapon(u, target);
      if (w >= 0) {
        var los = true;
        try { los = typeof hasLOS !== 'function' || hasLOS(u, target); } catch (e) { los = false; }
        if (los) {
          st.orders.push({
            id: st.nextOrderId++,
            side: aiSide,
            unitUid: u.uid,
            targetUid: target.uid,
            type: 'fire',
            wIndices: [w],
            mode: 'attack',
            at: 0.6 + (st.orders.length % 5) * 0.1,
            done: false
          });
          return;
        }
      }

      var mv = aiPlanMove(u, target);
      if (mv) {
        st.orders.push({
          id: st.nextOrderId++,
          side: aiSide,
          unitUid: u.uid,
          type: 'move',
          path: mv.path,
          cost: mv.cost,
          done: false
        });
      }
    });
  }

  /* ---------------- 执行 ---------------- */

  function startExecution() {
    if (!active() || G.wego.phase !== 'planning' || G.gameOver) return;
    var st = G.wego;
    st.frozenMoves = null;
    planAI();

    st.orders.forEach(function (o) {
      var u = unitByUid(o.unitUid);
      if (!u || u.dead) return;
      o.done = false;
      if (o.type === 'move') {
        u.movePath = o.path.map(function (p) { return { c: p.c, r: p.r }; });
        u.moving = true;
        u.moveProgress = 0;
        u.moveTarget = { c: o.path[o.path.length - 1].c, r: o.path[o.path.length - 1].r, cost: o.cost };
        u.attackingMove = false;
        u.mp = Math.max(0, u.mp - o.cost);
      }
    });

    st.phase = 'executing';
    st.elapsed = 0;
    st.acc = 0;
    st.lastResult = null;
    G.mode = 'select';
    G.aiRunning = false;
    logSafe('WE-GO：双方命令锁定，开始执行 ' + st.duration + ' 秒', 'lg-ok');
    refreshPanel();
    refreshDraw();
  }

  /* ---------------- 同时弹着：先算全部，再统一写回 ---------------- */

  function cloneForShot(u) {
    var c = {};
    Object.keys(u).forEach(function (k) { c[k] = u[k]; });
    c.ammo = (u.ammo || []).slice();
    c.fired = (u.fired || []).slice();
    c.jammedBands = new Set(u.jammedBands ? Array.from(u.jammedBands) : []);
    return c;
  }

  function buildDirectFireTasks(due) {
    var tasks = [];
    var shotKeys = {};
    due.forEach(function (o) {
      o.done = true;
      var shooter = unitByUid(o.unitUid);
      var target = unitByUid(o.targetUid);
      if (!shooter || !target || shooter.dead || target.dead) return;
      (o.wIndices || []).forEach(function (wi) {
        var w = shooter.def.weapons && shooter.def.weapons[wi];
        if (!w) return;
        if ((shooter.fired || [])[wi] >= 1) return;
        var shotKey = shooter.uid + ':' + wi;
        if (shotKeys[shotKey]) return;
        shotKeys[shotKey] = true;
        var cost = Math.max(1, Math.round(w.rof));
        if ((shooter.ammo || [])[wi] < cost) return;

        // 每发都对着本 tick 开始时的同一份快照结算；
        // 先不写回真实单位，所以先后顺序不会再影响“被先打死的人还能不能开火”。
        var sc = cloneForShot(shooter);
        var tc = cloneForShot(target);
        var sSup0 = sc.sup || 0;
        var tSup0 = tc.sup || 0;
        var tMor0 = tc.morale || 0;
        var hp0 = tc.hp;

        var res = null;
        try { res = resolveShot(sc, tc, wi, o.mode); } catch (e) { res = null; }
        if (!res || !res.ok) return;

        if (typeof addEffect === 'function') {
          if (window.MTSE_3D && window.MTSE_3D.notifyAttack) {
            try { window.MTSE_3D.notifyAttack(shooter, target); } catch (e) {}
          }
          addEffect('muzzle', shooter.c, shooter.r, { dur: 10, color: '#ffcc44' });
          if (!isIndirectWeapon(w)) {
            addEffect('tracer', target.c, target.r, { dur: 15, ox: shooter.c - target.c, oy: shooter.r - target.r });
          } else {
            addEffect('shell', target.c, target.r, {
              dur: 18, fromC: shooter.c, fromR: shooter.r, color: '#ffd07a'
            });
          }
        }
        tasks.push({
          order: o, shooter: shooter, target: target, w: w, wi: wi, res: res,
          sc: sc, tc: tc, cost: cost, sSup0: sSup0, tSup0: tSup0, tMor0: tMor0, hp0: hp0
        });
      });
    });

    return tasks;
  }

  function addFireDelta(deltas, target, dmg, sup, mor, aps, dead, by, areaKilled) {
    if (!target) return;
    var r = deltas[target.uid] || (deltas[target.uid] = {
      target: target, dmg: 0, sup: 0, mor: 0, aps: 0, dead: false, by: by || '火力', areaKilled: false
    });
    r.dmg += Math.max(0, dmg || 0);
    r.sup += sup || 0;
    r.mor += mor || 0;
    r.aps += Math.max(0, aps || 0);
    if (dead) r.dead = true;
    if (by) r.by = by;
    if (areaKilled) r.areaKilled = true;
  }

  function applyDirectFireTasks(tasks, deltas) {
    tasks.forEach(function (t) {
      var s = t.shooter, target = t.target, r = t.res;

      // 射手写回：弹药、本回合已射、主炮装填
      s.ammo[t.wi] = Math.max(0, (s.ammo[t.wi] || 0) - t.cost);
      s.fired[t.wi] = 1;
      if (t.w.t === 'cannon') {
        s.mainGunFired = true;
        if (t.sc.reload !== undefined) s.reload = t.sc.reload;
      }
      s.sup = clamp((s.sup || 0) + ((t.sc.sup || 0) - t.sSup0), 0, 20);

      // 目标只累计，等直射/面打击全部算完再一起写回
      var dmg = t.tc ? Math.max(0, t.hp0 - t.tc.hp) : 0;
      var sup = t.tc ? (t.tc.sup || 0) - t.tSup0 : 0;
      var mor = t.tc ? (t.tc.morale || 0) - t.tMor0 : 0;
      addFireDelta(deltas, target, dmg, sup, mor, r.apsFired ? 1 : 0, !!(t.tc && t.tc.dead), s.def.name);

      if (typeof addEffect === 'function' && r.effectiveHits > 0) {
        var hitOpts = { dur: 20 };
        if (typeof isIndirectWeapon === 'function' && isIndirectWeapon(t.w)) hitOpts.delay = 13;
        addEffect('hit', target.c, target.r, hitOpts);
      }
      if (r.effectiveHits > 0) {
        log('🎯 ' + s.def.name + ' ' + t.w.n + ' 命中 ' + target.def.name, 'lg-ok');
      } else if (r.blocked > 0) {
        log('🛡 ' + target.def.name + ' ' + (r.apsFired ? 'APS' : 'ERA') + ' 拦截了 ' + t.w.n, 'lg-aps');
      } else {
        log(s.def.name + ' ' + t.w.n + ' 未命中 ' + target.def.name, 'lg-sys');
      }
    });
  }

  function cloneForArea(u) {
    var c = {};
    Object.keys(u).forEach(function (k) { c[k] = u[k]; });
    c.ammo = (u.ammo || []).slice();
    c.fired = (u.fired || []).slice();
    c.jammedBands = new Set(u.jammedBands ? Array.from(u.jammedBands) : []);
    c.spotted = (u.spotted || [false, false]).slice();
    c.lastKnown = {
      0: u.lastKnown && u.lastKnown[0] ? { c: u.lastKnown[0].c, r: u.lastKnown[0].r } : null,
      1: u.lastKnown && u.lastKnown[1] ? { c: u.lastKnown[1].c, r: u.lastKnown[1].r } : null
    };
    return c;
  }

  // 面打击同时弹着：每个武器在独立的克隆战场里结算，只收集差异；
// 直射和面打击都算完后，由 applyFireDeltas 一起写回。
  function buildAreaFireBatch(area, baseUnits) {
    var pack = { shots: [], results: {} };
    if (!area || !area.length || typeof origExecuteAreaFire !== 'function') return pack;

    var base = baseUnits || (G.units || []).map(cloneForArea);
    var baseByUid = {};
    base.forEach(function (c) { baseByUid[c.uid] = c; });

    area.forEach(function (o) {
      o.done = true;
      var startShooter = baseByUid[o.unitUid];
      if (!startShooter || startShooter.dead) return;

      (o.wIndices || []).forEach(function (wi) {
        var w = startShooter.def.weapons && startShooter.def.weapons[wi];
        if (!w) return;
        if ((startShooter.fired || [])[wi] >= 1) return;

        // 每次都从 tick 开始时的 base 克隆，保证同 tick 的面打击互不影响。
        var clones = base.map(cloneForArea);
        var byUid = {};
        clones.forEach(function (c) { byUid[c.uid] = c; });
        var cs = byUid[startShooter.uid];
        if (!cs || cs.dead) return;

        var realUnits = G.units;
        var wrecksBefore = G.wrecks.length;
        var realLog = window.log;
        var capturedLogs = [];
        var ok = false;
        G.units = clones;
        if (typeof realLog === 'function') {
          window.log = function (msg, cls) { capturedLogs.push({ msg: msg, cls: cls }); };
        }
        try {
          ok = origExecuteAreaFire(cs, o.center, [wi], o.mode);
        } catch (e) {
          ok = false;
        } finally {
          if (typeof realLog === 'function') window.log = realLog;
          G.units = realUnits;
          if (G.wrecks.length > wrecksBefore) G.wrecks.length = wrecksBefore;
        }
        // 克隆战场里的“摧毁N”会被最终写回统一记录，这里先去掉，避免多门炮重复报摧毁。
        if (typeof realLog === 'function') {
          capturedLogs.forEach(function (entry) {
            var msg = String(entry.msg == null ? '' : entry.msg).replace(/\s*摧毁\s*\d+/g, '');
            realLog(msg, entry.cls);
          });
        }
        if (!ok) return;

        var realShooter = unitByUid(o.unitUid) || startShooter;
        var cost = Math.max(0, ((startShooter.ammo || [])[wi] || 0) - ((cs.ammo || [])[wi] || 0));
        pack.shots.push({ shooter: realShooter, wi: wi, cost: cost });

        base.forEach(function (b) {
          var c = byUid[b.uid];
          if (!c) return;
          var target = unitByUid(b.uid);
          if (!target) return;
          var dmg = Math.max(0, (b.hp || 0) - (c.hp || 0));
          var sup = (c.sup || 0) - (b.sup || 0);
          var mor = (c.morale || 0) - (b.morale || 0);
          var aps = Math.max(0, (b.apsShots || 0) - (c.apsShots || 0));
          if (dmg <= 1e-9 && Math.abs(sup) <= 1e-9 && Math.abs(mor) <= 1e-9 && aps <= 0 && !(c.dead && !b.dead)) return;

          addFireDelta(pack.results, target, dmg, sup, mor, aps, !!(c.dead && !b.dead), startShooter.def.name, !!(c.dead && !b.dead));
        });
      });
    });

    return pack;
  }

  function applyAreaFireShots(shots) {
    (shots || []).forEach(function (s) {
      if (!s.shooter) return;
      s.shooter.ammo[s.wi] = Math.max(0, (s.shooter.ammo[s.wi] || 0) - s.cost);
      s.shooter.fired[s.wi] = (s.shooter.fired[s.wi] || 0) + 1;
      s.shooter.rangedUsedThisTurn = true;
    });
  }

  function applyFireDeltas(deltas) {
    Object.keys(deltas).forEach(function (uid) {
      var r = deltas[uid], t = r.target;
      if (!t) return;
      var wasDead = !!t.dead;
      t.hp = (t.hp || 0) - r.dmg;
      t.sup = clamp((t.sup || 0) + r.sup, 0, 20);
      t.morale = clamp((t.morale || 0) + r.mor, 1, 10);
      if (r.aps > 0) t.apsShots = Math.max(0, (t.apsShots || 0) - r.aps);

      if (!wasDead && (t.hp <= 0 || r.dead)) {
        t.dead = true;
        t.morale = 0;
        if (typeof spawnWreck === 'function') spawnWreck(t);
        // 面打击克隆战场的“摧毁N”已被剥离，这里统一记录一次摧毁。
        log('💀 ' + (r.by || '火力') + ' 摧毁了 ' + t.def.name, 'lg-hit');
      }
    });
  }

  function processFireOrders() {
    var st = G.wego;
    var due = [];
    st.orders.forEach(function (o) {
      if (o.done || o.at > st.elapsed) return;
      if (o.type !== 'fire' && o.type !== 'area') return;
      due.push(o);
    });
    var direct = due.filter(function (o) { return o.type === 'fire'; });
    var area = due.filter(function (o) { return o.type === 'area'; });
    if (!direct.length && !area.length) return;

    try {
      // 同一 tick 的直射/面打击都从这份快照出发，全部算完再统一写回。
      var baseUnits = (G.units || []).map(cloneForArea);
      var directTasks = buildDirectFireTasks(direct);
      var areaPack = buildAreaFireBatch(area, baseUnits);
      var deltas = {};

      applyDirectFireTasks(directTasks, deltas);
      applyAreaFireShots(areaPack.shots);
      Object.keys(areaPack.results).forEach(function (uid) {
        var r = areaPack.results[uid];
        addFireDelta(deltas, r.target, r.dmg, r.sup, r.mor, r.aps, r.dead, r.by, r.areaKilled);
      });
      applyFireDeltas(deltas);

      try { if (typeof recalcVisibility === 'function') recalcVisibility(); } catch (e) {}
      try { if (typeof updateUI === 'function') updateUI(); } catch (e) {}
      try { if (typeof draw === 'function') draw(); } catch (e) {}
    } catch (e) {}
  }

  /* ---------------- 碰撞仲裁 ---------------- */

  function snapshotMoveState() {
    var m = {};
    (G.units || []).forEach(function (u) {
      if (!u || u.dead) return;
      m[u.uid] = { c: u.c, r: u.r, moving: !!u.moving };
    });
    return m;
  }

  function cellOccupiedByOther(c, r, self) {
    return (G.units || []).some(function (u) {
      return u && u !== self && !u.dead && !u.carriedBy && u.c === c && u.r === r;
    });
  }

  function findFreeCellNear(c, r, self) {
    if (!inBounds(c, r)) return null;
    if (!cellOccupiedByOther(c, r, self)) return { c: c, r: r };
    var nb = hexNeighbors(c, r);
    for (var i = 0; i < nb.length; i++) {
      var n = nb[i];
      if (!inBounds(n.c, n.r)) continue;
      if (cellOccupiedByOther(n.c, n.r, self)) continue;
      if (self.def.mob !== 'air') {
        var cell = cellAt(n.c, n.r);
        if (moveCost(cell, self.def.mob) === Infinity) continue;
      }
      return { c: n.c, r: n.r };
    }
    return null;
  }

  function resolveMovementCollisions(pre) {
    var groups = {};
    (G.units || []).forEach(function (u) {
      if (!u || u.dead || u.carriedBy) return;
      if (u.def && u.def.mob === 'air') return;
      var k = u.c + ',' + u.r;
      (groups[k] || (groups[k] = [])).push(u);
    });

    var changed = false;
    Object.keys(groups).forEach(function (k) {
      var arr = groups[k];
      if (arr.length < 2) return;
      // 已停在格内的优先；都在移动时用 uid 稳定裁决。
      arr.sort(function (a, b) {
        var am = a.moving ? 1 : 0, bm = b.moving ? 1 : 0;
        if (am !== bm) return am - bm;
        return a.uid - b.uid;
      });
      for (var i = 1; i < arr.length; i++) {
        var u = arr[i], p = pre[u.uid];
        if (!p) continue;
        if (!u.moving && !p.moving) continue; // 编辑器里原本就叠着，不强行拆
        var dest = findFreeCellNear(p.c, p.r, u);
        if (dest) { u.c = dest.c; u.r = dest.r; }
        else { u.c = p.c; u.r = p.r; }
        u.moving = false;
        u.movePath = [];
        u.moveProgress = 0;
        u.moveTarget = null;
        u.attackingMove = false;
        changed = true;
        logSafe('WE-GO：' + u.def.name + ' 在 (' + p.c + ',' + p.r + ') 遇阻，停止行军', 'lg-warn');
      }
    });
    if (changed) {
      try { if (typeof recalcVisibility === 'function') recalcVisibility(); } catch (e) {}
    }
  }

  function step(dt) {
    var st = G.wego;
    if (!st || st.phase !== 'executing') return;
    var pre = snapshotMoveState();
    try { if (origTickMovement) origTickMovement(dt); } catch (e) {}
    resolveMovementCollisions(pre);
    st.elapsed += dt;
    processFireOrders();
    if (st.elapsed >= st.duration) finishExecution(false);
  }

  function onFrame(dt) {
    var st = G.wego;
    if (!st || st.phase !== 'executing') return;
    var d = Number(dt);
    if (!isFinite(d) || d <= 0) return;
    st.acc += Math.min(d, 0.1);
    var guard = 0;
    while (st.acc >= SIM_DT && st.phase === 'executing' && guard++ < 12) {
      step(SIM_DT);
      st.acc -= SIM_DT;
    }
    if (st.phase === 'executing' && (!st._uiAt || Date.now() - st._uiAt > 200)) {
      st._uiAt = Date.now();
      refreshPanel();
    }
  }

  function finishExecution(manual) {
    var st = G.wego;
    if (!st || (st.phase !== 'executing' && st.phase !== 'paused')) return;

    st.phase = 'planning';
    st.elapsed = st.duration;
    st.acc = 0;
    st.lastResult = manual ? '手动结束' : '执行时间到';

    (G.units || []).forEach(function (u) {
      if (!u) return;
      if (u.moving) u.moving = false;
      u.movePath = null;
      u.moveTarget = null;
      u.moveProgress = 0;
      u._wegoOrder = null;
    });

    st.orders = [];
    st.frozenMoves = null;
    st.round++;
    G.turn = (G.turn || 1) + 1;
    resetBothSides();

    try { if (typeof computeEW === 'function') computeEW(); } catch (e) {}
    try { if (typeof recalcVisibility === 'function') recalcVisibility(); } catch (e) {}
    try { if (typeof checkVictory === 'function') checkVictory(); } catch (e) {}
    if (G.gameOver) st.phase = 'ended';
    logSafe('WE-GO：回合 ' + st.round + ' 结束（' + st.lastResult + '），进入下一轮规划', 'lg-ok');
    refreshPanel();
    refreshDraw();
  }

  function togglePause() {
    var st = G.wego;
    if (!st) return;
    if (st.phase === 'executing') {
      st.phase = 'paused';
      st.acc = 0;
      logSafe('WE-GO：执行已暂停', 'lg-sys');
    } else if (st.phase === 'paused') {
      st.phase = 'executing';
      logSafe('WE-GO：继续执行', 'lg-sys');
    }
    refreshPanel();
    refreshDraw();
  }

  /* ---------------- UI ---------------- */

  function buildPanelHTML() {
    return '' +
      '<div class="wego-panel">' +
      '  <div class="wego-head">' +
      '    <span id="wegoPhase" class="wego-badge">规划</span>' +
      '    <span class="wego-round">第 <b id="wegoRound">1</b> 回合</span>' +
      '    <span id="wegoClock" class="wego-clock">00:00</span>' +
      '  </div>' +
      '  <div class="wego-progress"><i id="wegoProgress"></i></div>' +
      '  <div class="wego-meta">' +
      '    <span>红方 <b id="wegoAI">AI</b></span>' +
      '    <span>命令 <b id="wegoOrderCount">0</b></span>' +
      '  </div>' +
      '  <div id="wegoHint" class="hint wego-hint"></div>' +
      '  <div class="wego-actions">' +
      '    <button id="wegoStart" class="sm primary">▶ 开始执行</button>' +
      '    <button id="wegoPause" class="sm">⏸ 暂停</button>' +
      '    <button id="wegoEnd" class="sm">■ 提前结束</button>' +
      '    <button id="wegoClear" class="sm">清空命令</button>' +
      '  </div>' +
      '  <div class="wego-note">规划阶段暂停下命令；执行阶段双方同时行动，默认不能改命令。</div>' +
      '</div>';
  }

  function mount() {
    var box = $('pn_wego');
    if (!box) return false;
    if (!box.querySelector('.wego-panel')) box.innerHTML = buildPanelHTML();

    var start = $('wegoStart');
    var pause = $('wegoPause');
    var end = $('wegoEnd');
    var clear = $('wegoClear');
    if (start) start.onclick = startExecution;
    if (pause) pause.onclick = togglePause;
    if (end) end.onclick = function () { finishExecution(true); };
    if (clear) clear.onclick = clearOrders;
    refreshPanel();
    return true;
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function refreshPanel() {
    if (!active()) return;
    var st = G.wego;
    var phaseEl = $('wegoPhase');
    if (!phaseEl) return;

    var names = { planning: '规划', executing: '执行', paused: '暂停', ended: '结束' };
    phaseEl.textContent = names[st.phase] || st.phase;
    phaseEl.className = 'wego-badge phase-' + st.phase;

    var roundEl = $('wegoRound');
    if (roundEl) roundEl.textContent = st.round;
    var clockEl = $('wegoClock');
    if (clockEl) clockEl.textContent = fmtTime(st.elapsed) + ' / ' + fmtTime(st.duration);
    var progEl = $('wegoProgress');
    if (progEl) progEl.style.width = Math.max(0, Math.min(100, st.elapsed / st.duration * 100)) + '%';
    var cntEl = $('wegoOrderCount');
    if (cntEl) cntEl.textContent = st.orders.filter(function (o) {
      return o.side === st.playerSide;
    }).length;
    var aiEl = $('wegoAI');
    if (aiEl) aiEl.textContent = (G.ai && G.ai[1 - st.playerSide]) ? 'AI 规划' : '玩家';

    var hint = $('wegoHint');
    if (hint) {
      if (st.phase === 'planning') {
        hint.textContent = G.gameOver ? '战斗已结束。' : '规划阶段：选择蓝方单位下移动/射击命令；红方 AI 只对已侦察目标开火，无接触时向最近记忆/目标点搜索。';
      } else if (st.phase === 'executing') {
        hint.textContent = '执行阶段：双方同时推进，不能修改命令。可暂停或提前结束。';
      } else if (st.phase === 'paused') {
        hint.textContent = '已暂停。继续执行，或提前结束进入下一轮规划。';
      } else {
        hint.textContent = '战斗已结束，WE-GO 模拟停止。';
      }
    }

    var start = $('wegoStart');
    var pause = $('wegoPause');
    var end = $('wegoEnd');
    var clear = $('wegoClear');
    if (start) start.disabled = st.phase !== 'planning' || G.gameOver;
    if (pause) {
      pause.disabled = !(st.phase === 'executing' || st.phase === 'paused');
      pause.textContent = st.phase === 'paused' ? '▶ 继续' : '⏸ 暂停';
    }
    if (end) end.disabled = !(st.phase === 'executing' || st.phase === 'paused');
    if (clear) clear.disabled = st.phase !== 'planning';
  }

  /* ---------------- 绘制命令线 ---------------- */

  function draw(ctx) {
    if (!active() || !G.map || !ctx) return;
    if (document.body && document.body.dataset.page !== 'wego') return;
    var st = G.wego;
    if (!st.orders || !st.orders.length) return;

    ctx.save();
    ctx.lineWidth = 1.6;
    ctx.font = '10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    st.orders.forEach(function (o) {
      if (o.side !== st.playerSide) return;
      if (o.type === 'move') {
        var u = unitByUid(o.unitUid);
        if (!u || u.dead || !o.path || o.path.length < 2) return;
        var pts = [];
        pts.push(hexCenter(u.c, u.r, HS));
        o.path.forEach(function (p) { pts.push(hexCenter(p.c, p.r, HS)); });
        ctx.strokeStyle = 'rgba(121,192,255,.85)';
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        pts.forEach(function (p, i) {
          var s = worldToScreen(p.x, p.y);
          if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
        });
        ctx.stroke();
        var last = pts[pts.length - 1];
        var ls = worldToScreen(last.x, last.y);
        ctx.setLineDash([]);
        ctx.fillStyle = '#79c0ff';
        ctx.beginPath();
        ctx.arc(ls.x, ls.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(230,240,255,.9)';
        ctx.fillText('M', ls.x, ls.y - 12);
      } else if (o.type === 'fire' && !o.done) {
        var su = unitByUid(o.unitUid);
        var tu = unitByUid(o.targetUid);
        if (!su || !tu || su.dead || tu.dead) return;
        var a = hexCenter(su.c, su.r, HS);
        var b = hexCenter(tu.c, tu.r, HS);
        var sa = worldToScreen(a.x, a.y);
        var sb = worldToScreen(b.x, b.y);
        ctx.strokeStyle = 'rgba(255,95,85,.9)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(255,95,85,.9)';
        ctx.beginPath();
        ctx.arc(sb.x, sb.y, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,160,150,.95)';
        ctx.fillText('F', sb.x, sb.y - 14);
      } else if (o.type === 'area' && !o.done) {
        var au = unitByUid(o.unitUid);
        if (!au || au.dead || !o.center) return;
        var aa = hexCenter(au.c, au.r, HS);
        var ac = hexCenter(o.center.c, o.center.r, HS);
        var as = worldToScreen(aa.x, aa.y);
        var asc = worldToScreen(ac.x, ac.y);
        ctx.strokeStyle = 'rgba(255,190,80,.9)';
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(as.x, as.y);
        ctx.lineTo(asc.x, asc.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(asc.x, asc.y, 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,210,130,.95)';
        ctx.fillText('A', asc.x, asc.y - 16);
      }
    });

    ctx.restore();
  }

  /* ---------------- 钩子 ---------------- */

  if (typeof origPerformMove === 'function') {
    window.performMove = function (unit, target) {
      if (active()) {
        if (G.wego.phase === 'planning') return queueMove(unit, target);
        logSafe('WE-GO：执行阶段不能改命令，请等下一轮规划', 'lg-warn');
        return false;
      }
      return origPerformMove.apply(this, arguments);
    };
  }

  if (typeof origOrderFire === 'function') {
    window.orderFire = function (shooter, target, wIndices, mode) {
      if (active()) {
        if (G.wego.phase === 'planning') return queueFire(shooter, target, wIndices, mode);
        // 执行阶段锁命令。AI 的射击走 processFireOrders 的 build/apply 流程，
        // 不经过这里；这里只拦玩家手动开火。
        logSafe('WE-GO：执行/暂停阶段不能开火，请等下一轮规划', 'lg-warn');
        return false;
      }
      return origOrderFire.apply(this, arguments);
    };
  }

  if (typeof origExecuteAreaFire === 'function') {
    window.executeAreaFire = function (shooter, center, wIndices, mode) {
      if (active()) {
        if (G.wego.phase === 'planning') return queueAreaFire(shooter, center, wIndices, mode);
        logSafe('WE-GO：执行/暂停阶段不能改命令', 'lg-warn');
        return false;
      }
      return origExecuteAreaFire.apply(this, arguments);
    };
  }

  if (typeof origTickMovement === 'function') {
    window.tickMovement = function (dt) {
      if (active()) {
        onFrame(dt);
        return;
      }
      return origTickMovement.apply(this, arguments);
    };
  }

  if (typeof origEndTurn === 'function') {
    window.endTurn = function () {
      if (active()) {
        if (G.wego.phase === 'planning') { startExecution(); return; }
        if (G.wego.phase === 'executing' || G.wego.phase === 'paused') { finishExecution(true); return; }
        return;
      }
      return origEndTurn.apply(this, arguments);
    };
  }

  if (typeof origMacroTick === 'function') {
    window.executeMacroTick = function () {
      if (active()) return;
      return origMacroTick.apply(this, arguments);
    };
  }

  window.MTSE_WEGO = {
    enterWorld: enterWorld,
    leaveWorld: leaveWorld,
    onPage: onPage,
    ensureState: ensureState,
    mount: mount,
    refreshPanel: refreshPanel,
    startExecution: startExecution,
    finishExecution: finishExecution,
    togglePause: togglePause,
    clearOrders: clearOrders,
    queueMove: queueMove,
    queueFire: queueFire,
    queueAreaFire: queueAreaFire,
    isLocked: function () {
      if (!active()) return false;
      if (document.body && document.body.dataset.page !== 'wego') return false;
      return phase() === 'executing' || phase() === 'paused';
    },
    draw: draw,
    get phase() { return phase(); },
    get active() { return active(); }
  };
})();