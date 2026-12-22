/* ============================================================
 * tools/fixtures/combat-legacy.js
 *
 * 逐字照抄自 js/systems/combat.js 的 hitChance(:9) 与 applyProtection(:98)，
 * 只把自由变量改成工厂参数（G / TERRAIN / cellAt / clamp / 类型表），
 * 函数体一个字没动 —— 用来做"新旧实现等价性"回归对照。
 *
 * 不要修改这个文件：它是基线。
 * ============================================================ */
'use strict';

module.exports = function createLegacy(env) {
  const { G, TERRAIN, cellAt, clamp, ANTI_AIR_WEAPON_TYPES, SMALL_ARMS_TYPES } = env;

  /* ---------- 命中率（原样） ---------- */
  function hitChance(shooter, target, w, dist) {
    if (dist > w.r) return 0;
    const rr = dist / Math.max(1, w.r);
    let p = w.acc;
    p *= (1 - 0.62 * Math.pow(rr, 1.8));
    p *= (0.55 + 0.055 * shooter.def.training);
    p *= (1 - clamp(shooter.sup / 24, 0, 0.6));
    p *= (0.7 + 0.03 * shooter.morale);

    const cell = cellAt(target.c, target.r);
    const terr = TERRAIN[cell.t];
    let cover = terr.cov + (cell.fort ? 0.10 * cell.fort : 0);
    if (target.dugIn > 0) cover += 0.15;
    if (target.def.mob === 'static') cover += 0.10;
    p *= (1 - clamp(cover, 0, 0.85) * 0.75);
    p *= (1 - clamp(terr.con * 0.55, 0, 0.5));
    if (G.wrecks.some(wk => wk.c === target.c && wk.r === target.r)) p *= 0.88;
    if (target.moved > 0) p *= 0.85;
    if (target.moving) p *= 0.85;
    if (target.pulseStunned > 0) p *= 1.3;

    if (shooter.stance === 'attack')       p *= 1.15;
    else if (shooter.stance === 'defense') p *= 0.85;
    if (target.stance === 'defense')       p *= 0.85;
    else if (target.stance === 'attack')   p *= 1.15;

    const shooterJamPenalty = clamp(shooter.jamming * 0.02, 0, 0.35);
    p *= (1 - shooterJamPenalty);
    const shooterComm = G.commLinks[shooter.side].strength;
    if (shooterComm < 70) p *= (0.85 + 0.15 * shooterComm / 70);
    if (target.cryptoBrokenBy === shooter.side) p *= 1.2;

    if (w.guid) {
      const isInf = target.def.cat === 'INF';
      if (!isInf) {
        const jf = clamp(target.jamming * 0.02 + shooter.jamming * 0.03, 0, 0.55);
        p *= (1 - jf);
      }
      const IR_GUIDED = ['atgm', 'manpads', 'sam', 'drone'];
      if (target.def.ew.decoy > 0 && IR_GUIDED.includes(w.t)) {
        const irPenalty = [0, 0.25, 0.40, 0.55][Math.min(3, target.def.ew.decoy)];
        const distFactor = 0.7 + 0.3 * rr;
        p *= (1 - irPenalty * distFactor);
      }
      if (target.decoyActive && IR_GUIDED.includes(w.t)) p *= 0.5;
      if (w.t === 'atgm' && ['ARM', 'IFV', 'APC', 'NAV'].includes(target.def.cat)) p *= 1.25;
    }

    // 空中目标：仅防空武器有效
    if (target.def.mob === 'air') {
      if (ANTI_AIR_WEAPON_TYPES.includes(w.t))       p *= 1.15;
      else if (SMALL_ARMS_TYPES.includes(w.t))       p *= 0.12;
      else return 0;
    } else {
      if (ANTI_AIR_WEAPON_TYPES.includes(w.t)) p *= 0.25;
    }

    return clamp(p, 0.01, 0.97);
  }

  /* ---------- 主动防护（原样，含对 target.apsShots 的写入） ---------- */
  function applyProtection(target, w, hits) {
    let blocked = 0, apsFired = false, eraFired = false;
    const APS_TYPES = ['rpg', 'atgm', 'drone', 'cannon', 'mortar', 'howitzer', 'mlrs', 'manpads', 'sam'];

    const isChem = w.t === 'rpg' || w.t === 'atgm' ||
                   /HEAT|HESH|破甲|碎甲/.test(String(w.n || ''));

    if (hits <= 0) return { blocked: 0, apsFired: false, eraFired: false };

    if (target.def.aps > 0 && target.apsShots > 0 && APS_TYPES.includes(w.t)) {
      let baseChance = 0.25 + 0.18 * target.def.aps;
      if (w.t === 'rpg' || w.t === 'drone') baseChance *= 1.2;
      const apsChance = clamp(baseChance, 0.1, 0.9);
      for (let i = 0; i < hits; i++) {
        if (Math.random() < apsChance) { blocked++; apsFired = true; }
      }
      if (apsFired) target.apsShots = Math.max(0, target.apsShots - 1);
    }

    if (blocked < hits && target.def.era > 0 && isChem) {
      const eraChance = clamp(0.15 + 0.15 * target.def.era, 0, 0.65);
      for (let i = blocked; i < hits; i++) {
        if (Math.random() < eraChance) { blocked++; eraFired = true; }
      }
    }

    return { blocked, apsFired, eraFired };
  }

  return { hitChance, applyProtection };
};