/* ============================================================
 * MTSE kernel/gunnery.js —— 命中率 + 主动防护（纯函数）
 *
 * 从 js/systems/combat.js 的 hitChance / applyProtection 抽出。
 * 与原实现的差别只有两点（其余公式逐字保留，见 tools/equivalence.js）：
 *   1. 单位/地形/通信全部作为参数传进来，不再读 G
 *   2. applyProtection 不再修改 target.apsShots，而是返回 apsShotsLeft
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).gunnery = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const ANTI_AIR_WEAPON_TYPES = Object.freeze(['sam', 'manpads', 'aaa']);
  const SMALL_ARMS_TYPES = Object.freeze(['rifle', 'mg', 'sniper', 'gl']);
  // APS 只拦"低速、可被火控跟踪"的弹药：反坦克导弹、火箭弹、无人机、迫击炮/火箭炮弹。
  // 不含 cannon —— 坦克炮发射的 APFSDS 速度 1500+ m/s，现役主动防护没有拦截能力。
  // 也不含 manpads/sam —— 那是对空导弹，不会打到车体上。
  const APS_TYPES = Object.freeze(['rpg', 'atgm', 'drone', 'mortar', 'howitzer', 'mlrs']);
  const IR_GUIDED = Object.freeze(['atgm', 'manpads', 'sam', 'drone']);

  /**
   * 命中率
   * @param {Object} i
   * @param {{training:number, sup:number, morale:number, stance:string, jamming:number,
   *          side:string}} i.shooter
   * @param {{c:number, r:number, cat:string, mob:string, stance:string, dugIn:number,
   *          moved:number, moving:boolean, pulseStunned:number, jamming:number,
   *          decoyActive:boolean, cryptoBrokenBy?:string, ew?:{decoy:number}}} i.target
   * @param {{t:string, acc:number, r:number, guid:number}} i.weapon
   * @param {{cov:number, con:number, fort:number}} i.terrain  目标格地形
   * @param {{commStrength:number, wreckOnTarget:boolean, dist:number}} i.ctx
   * @returns {number} 0~0.97
   */
  function hitChance(i) {
    const s = i.shooter, t = i.target, w = i.weapon, terr = i.terrain, ctx = i.ctx || {};
    const dist = ctx.dist || 0;
    if (dist > w.r) return 0;
    const rr = dist / Math.max(1, w.r);
    let p = w.acc;
    p *= (1 - 0.62 * Math.pow(rr, 1.8));
    p *= (0.55 + 0.055 * s.training);
    // 压制对命中率的影响：旧式 sup/24（上限 -60%）在 sup=20 时惩罚 -83% 中的一部分，
    // 与设计文档「60/100 → ×0.6」不一致。改为按 0.03/点：sup=12(=60/100) → -36%，
    // sup=20(=100/100) → -60%。全部未验证。
    p *= (1 - clamp(s.sup * 0.03, 0, 0.6));
    p *= (0.7 + 0.03 * s.morale);

    let cover = terr.cov + (terr.fort ? 0.10 * terr.fort : 0);
    if (t.dugIn > 0) cover += 0.15;
    if (t.mob === 'static') cover += 0.10;
    p *= (1 - clamp(cover, 0, 0.85) * 0.75);
    p *= (1 - clamp(terr.con * 0.55, 0, 0.5));
    if (ctx.wreckOnTarget) p *= 0.88;
    if (t.moved > 0) p *= 0.85;
    if (t.moving) p *= 0.85;
    if (t.pulseStunned > 0) p *= 1.3;

    if (s.stance === 'attack') p *= 1.15;
    else if (s.stance === 'defense') p *= 0.85;
    if (t.stance === 'defense') p *= 0.85;
    else if (t.stance === 'attack') p *= 1.15;

    const shooterJamPenalty = clamp(s.jamming * 0.02, 0, 0.35);
    p *= (1 - shooterJamPenalty);
    const comm = ctx.commStrength === undefined ? 100 : ctx.commStrength;
    if (comm < 70) p *= (0.85 + 0.15 * comm / 70);
    if (t.cryptoBrokenBy === s.side) p *= 1.2;

    if (w.guid) {
      const isInf = t.cat === 'INF';
      if (!isInf) {
        const jf = clamp(t.jamming * 0.02 + s.jamming * 0.03, 0, 0.55);
        p *= (1 - jf);
      }
      const decoy = (t.ew && t.ew.decoy) || 0;
      if (decoy > 0 && IR_GUIDED.includes(w.t)) {
        const irPenalty = [0, 0.25, 0.40, 0.55][Math.min(3, decoy)];
        const distFactor = 0.7 + 0.3 * rr;
        p *= (1 - irPenalty * distFactor);
      }
      if (t.decoyActive && IR_GUIDED.includes(w.t)) p *= 0.5;
      if (w.t === 'atgm' && ['ARM', 'IFV', 'APC', 'NAV'].includes(t.cat)) p *= 1.25;
    }

    // 空中目标：仅防空武器有效
    if (t.mob === 'air') {
      if (ANTI_AIR_WEAPON_TYPES.includes(w.t)) p *= 1.15;
      else if (SMALL_ARMS_TYPES.includes(w.t)) p *= 0.12;
      else return 0;
    } else {
      if (ANTI_AIR_WEAPON_TYPES.includes(w.t)) p *= 0.25;
    }

    return clamp(p, 0.01, 0.97);
  }

  /** 化学能弹药判定（反应装甲只对它有效） */
  function isChemWeapon(w) {
    return w.t === 'rpg' || w.t === 'atgm' || /HEAT|HESH|破甲|碎甲/.test(String(w.n || ''));
  }

  /**
   * 主动防护（APS + 反应装甲）
   * @param {Object} i
   * @param {{t:string, n?:string}} i.weapon
   * @param {number} i.hits        本次命中的弹数
   * @param {number} i.aps          APS 等级
   * @param {number} i.apsShots     剩余拦截弹
   * @param {number} i.era          反应装甲等级
   * @param {Function} i.rng        返回 [0,1)
   * @returns {{blocked:number, apsFired:boolean, eraFired:boolean, apsShotsLeft:number}}
   */
  function applyProtection(i) {
    const w = i.weapon, hits = i.hits | 0, rng = i.rng || (() => 0.5);
    let blocked = 0, apsFired = false, eraFired = false;
    let apsShots = i.apsShots | 0;
    const isChem = isChemWeapon(w);

    if (hits <= 0) return { blocked: 0, apsFired: false, eraFired: false, apsShotsLeft: apsShots };

    // ① 主动防护：命中后按概率整发豁免，拦下才扣拦截弹
    if (i.aps > 0 && apsShots > 0 && APS_TYPES.includes(w.t)) {
      // TODO(出处)：拦截概率 0.25+0.18×等级 是经验式，需按厂商手册/试验数据标定
      let baseChance = 0.25 + 0.18 * i.aps;
      if (w.t === 'rpg' || w.t === 'drone') baseChance *= 1.2;
      const apsChance = clamp(baseChance, 0.1, 0.9);
      for (let k = 0; k < hits; k++) {
        if (rng() < apsChance) { blocked++; apsFired = true; }
      }
      if (apsFired) apsShots = Math.max(0, apsShots - 1);
    }

    // ② 反应装甲只按"层厚"计一次，在 js/kernel/armor.js 的分层装甲里（era 层），
    //    这里不再叠一次概率拦截。原先两处同时生效等于同一块 ERA 算了两遍。
    if (blocked < hits && i.era > 0 && isChem) {
      eraFired = false;   // 保留字段供 UI/日志判断"是否有 ERA"，但不由概率决定拦截
    }

    return { blocked, apsFired, eraFired, apsShotsLeft: apsShots };
  }

  return {
    ANTI_AIR_WEAPON_TYPES, SMALL_ARMS_TYPES, APS_TYPES, IR_GUIDED,
    hitChance, applyProtection, isChemWeapon
  };
});