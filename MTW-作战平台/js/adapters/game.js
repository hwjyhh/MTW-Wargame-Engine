/* ============================================================
 * MTSE adapters/game.js —— 游戏对象 ↔ 内核纯函数（接线层）
 *
 * 与 bridge.js 的分工：
 *   bridge.js  面向"新代码"，输入输出都是纯结构体
 *   game.js    面向"旧代码"，直接吃 G / 单位 / 格子，把老函数体换成一行调用
 *
 * 所有函数都要求显式传 host —— 这样同一个适配层既能跑在浏览器里读全局，
 * 也能在 Node 里用假 host 做逐字段对账（tools/equivalence-wiring.js）。
 *
 *   host = { G, TERRAIN, cellAt, hexDist, wrecks?, commStrength(side) }
 *
 * 约定：**不写回游戏对象**。要改哪个字段，看返回值里的 patch / apsShotsLeft。
 * ============================================================ */
(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports ? requireKernelNode() : null
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_ADAPTER = root.MTSE_ADAPTER || {}).game = api;

  function requireKernelNode() {
    return {
      gunnery: require('../kernel/gunnery.js'),
      engineer: require('../kernel/engineer.js'),
      terrain: require('../kernel/terrain.js'),
      elevation: require('../kernel/elevation.js'),
      hexgeo: require('../kernel/hexgeo.js')
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (injected) {
  'use strict';

  function K() {
    if (injected) return injected;
    const M = (typeof globalThis !== 'undefined' ? globalThis : window).MTSE_KERNEL || {};
    return M;
  }

  /* ---------------- 命中率 ---------------- */

  /** 把游戏对象压成 gunnery.hitChance 要的形状（只读） */
  function hitInputs(host, shooter, target, w, dist) {
    const cell = host.cellAt(target.c, target.r);
    const terr = host.TERRAIN[cell.t] || { cov: 0, con: 0 };
    const d = target.def;
    return {
      shooter: {
        training: d0(shooter.def.training), sup: d0(shooter.sup), morale: d0(shooter.morale),
        stance: shooter.stance, jamming: d0(shooter.jamming), side: shooter.side
      },
      target: {
        c: target.c, r: target.r, cat: d.cat, mob: d.mob,
        stance: target.stance, dugIn: d0(target.dugIn), moved: d0(target.moved),
        moving: !!target.moving, pulseStunned: d0(target.pulseStunned),
        jamming: d0(target.jamming), decoyActive: !!target.decoyActive,
        cryptoBrokenBy: target.cryptoBrokenBy, ew: d.ew
      },
      weapon: { t: w.t, n: w.n, acc: w.acc, r: w.r, guid: w.guid },
      terrain: { cov: terr.cov || 0, con: terr.con || 0, fort: d0(cell.fort) },
      ctx: {
        dist,
        commStrength: commStrengthOf(host, shooter.side),
        wreckOnTarget: !!(host.wrecks || host.G.wrecks || []).some(wk => wk.c === target.c && wk.r === target.r)
      }
    };
  }

  function hitChance(host, shooter, target, w, dist) {
    return K().gunnery.hitChance(hitInputs(host, shooter, target, w, dist));
  }

  /* ---------------- 主动防护 ---------------- */

  /**
   * @returns {{blocked:number, apsFired:boolean, eraFired:boolean, apsShotsLeft:number}}
   *          调用方需自己写回：if (r.apsFired) target.apsShots = r.apsShotsLeft;
   */
  function applyProtection(host, target, w, hits, rng) {
    return K().gunnery.applyProtection({
      weapon: { t: w.t, n: w.n },
      hits,
      aps: d0(target.def.aps),
      apsShots: d0(target.apsShots),
      era: d0(target.def.era),
      rng
    });
  }

  /* ---------------- 工兵 ---------------- */

  function engineerClear(host, eng, c, r) {
    const res = K().engineer.clear(eng, host.cellAt(c, r), host.hexDist(eng, { c, r }));
    return res;
  }

  function engineerMine(host, eng, c, r, mineType) {
    const cell = host.cellAt(c, r);
    const tid = cell ? (host.TERRAIN[cell.t] || {}).id : '';
    return K().engineer.mine(eng, cell, host.hexDist(eng, { c, r }), tid, mineType);
  }

  function engineerFortify(host, eng) {
    return K().engineer.fortify(eng, host.cellAt(eng.c, eng.r));
  }

  function engineerRepair(host, eng, veh) {
    return K().engineer.repair(eng, veh, host.hexDist(eng, veh));
  }

  /* ---------------- 地块代价 ---------------- */

  function tileCost(host, cell, mob, elevFrom) {
    return K().terrain.moveCost(cell, mob, host.TERRAIN, elevFrom);
  }

  /* ---------------- 高程 ---------------- */

  function demAt(host, c, r) {
    const dem = host.dem && host.dem();
    if (!dem) return 0;
    const m = host.G.map;
    return K().elevation.demAt(dem, c, r, m ? m.cols : dem.cols, m ? m.rows : dem.rows);
  }

  function cellElevM(host, c, r) {
    const cell = host.cellAt(c, r);
    const m = host.G.map;
    const dem = host.dem && host.dem();
    return K().elevation.cellElevM(cell, dem || null, c, r, m ? m.cols : 0, m ? m.rows : 0, 20);
  }

  function cellBlockM(host, c, r) {
    const cell = host.cellAt(c, r);
    const terr = cell ? host.TERRAIN[cell.t] : null;
    return K().elevation.cellBlockM(terr, 20);
  }

  function canopyAtten(host, c, r, band) {
    const cell = host.cellAt(c, r);
    const tid = cell ? (host.TERRAIN[cell.t] || {}).id : '';
    return K().elevation.canopyAtten(tid, band);
  }

  /* ---------------- 小工具 ---------------- */

  function d0(v) { return v === undefined || v === null ? 0 : v; }

  function commStrengthOf(host, side) {
    if (typeof host.commStrength === 'function') return host.commStrength(side);
    const links = (host.G && host.G.commLinks) || {};
    const l = links[side];
    return l && l.strength !== undefined ? l.strength : 100;
  }

  return {
    hitInputs, hitChance, applyProtection,
    engineerClear, engineerMine, engineerFortify, engineerRepair,
    tileCost, demAt, cellElevM, cellBlockM, canopyAtten
  };
});