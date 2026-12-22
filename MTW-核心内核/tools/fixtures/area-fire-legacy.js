/* ============================================================
 * tools/fixtures/area-fire-legacy.js
 *
 * 逐字照抄自 js/systems/area-fire.js 受影响格循环(:55-91)。
 * 只把自由变量改成工厂参数（unitAt / hitChance / applyProtection /
 * computeDamage / spawnWreck / clamp / hexDist / antiAir 类型表），
 * 循环体一字未改；Math.random 仍用全局，测试里会换成固定序列。
 *
 * 不要修改这个文件：它是基线。
 * ============================================================ */
'use strict';

module.exports = function createLegacy(env) {
  const { unitAt, hitChance, applyProtection, computeDamage, spawnWreck, clamp, hexDist, ANTI_AIR_WEAPON_TYPES } = env;

  function areaFireCells(shooter, center, w, affected, mode) {
    let totalHit = 0, totalKill = 0, suppressCount = 0;

    affected.forEach(ac => {
      const target = unitAt(ac.c, ac.r);
      if (!target || target.dead) return;
      if (target.def.mob === 'air' && !ANTI_AIR_WEAPON_TYPES.includes(w.t)) return;

      const sameSide = target.side === shooter.side;
      const centerBonus = (ac.c === center.c && ac.r === center.r) ? 1.0 : 0.5;
      const p = hitChance(shooter, target, w, hexDist(shooter, ac)) * centerBonus;

      if (Math.random() < p) {
        totalHit++;
        const isSoft = ['INF', 'SF', 'RECON'].includes(target.def.cat) && target.def.armor.f < 20;
        // 受击面/攻顶参数在本对照里由 computeDamage 桩吸收，不参与比较（见 equivalence-salvo.js）
        const prot = applyProtection(target, w, 1);
        let dmg = (prot.blocked > 0) ? 0 : computeDamage(w, target, isSoft);
        if (sameSide) dmg *= 0.3;
        target.hp -= dmg;
        if (target.hp <= 0) {
          target.dead = true;
          target.morale = 0;
          totalKill++;
          spawnWreck(target);
        }
      }

      let supAdd = (2 + (w.sup || 0) * 2 + (w.pen > 50 ? 1 : 0)) * centerBonus;
      if (mode === 'suppress') supAdd *= 1.6;
      target.sup = clamp(target.sup + supAdd, 0, 20);
      target.morale = clamp(target.morale - 0.25 * centerBonus * (mode === 'suppress' ? 1.4 : 1), 1, 10);
      suppressCount++;
    });

    return { totalHit, totalKill, suppressCount };
  }

  return { areaFireCells };
};