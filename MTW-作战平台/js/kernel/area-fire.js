/* ============================================================
 * MTSE kernel/area-fire.js —— 区域射击结算（纯函数）
 *
 * 从 js/systems/area-fire.js 的受影响格循环抽出。原实现一边算一边改
 * target.hp / sup / morale / dead，还顺手放特效、写日志、刷新 UI。
 *
 * 这里只保留"算"：命中概率、中心加成、误伤折扣、压制与士气，
 * 结果以事件数组返回，谁去扣血、谁去画爆炸、谁写日志都由调用方决定。
 *
 * 注意：老代码里单位阵亡时先把 morale 置 0，紧接着又被
 *       clamp(morale - Δ, 1, 10) 覆盖成 1 —— 这里如实复刻（见 equivalence 用例）。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).areaFire = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ANTI_AIR_WEAPON_TYPES = Object.freeze(['sam', 'manpads', 'aaa']);

  /** 受影响格 = 中心 + 六个邻格（邻格由调用方给出，保持六角拓扑单一来源） */
  function affectedCells(center, neighbors) {
    return [{ c: center.c, r: center.r }].concat(neighbors || []);
  }

  /** 曲射/攻顶武器打顶甲 */
  function hitsTopArmor(weapon, isIndirect) {
    return weapon.top === 1 || !!isIndirect;
  }

  /**
   * 结算一次区域射击
   *
   * @param {Object} i
   * @param {{c:number, r:number, side:number}} i.shooter
   * @param {{c:number, r:number}} i.center
   * @param {{t:string, sup?:number, pen?:number, top?:number}} i.weapon
   * @param {'fire'|'suppress'} [i.mode='fire']
   * @param {Array} i.cells 每个受影响格：
   *        {c, r, target:{uid,side,hp,sup,morale,dead,cat,mob}|null,
   *         chance:number, blocked:number, damage:number}
   *        chance/blocked/damage 由调用方用 gunnery + armor 算好后传入
   * @param {Function} [i.rng]
   * @param {Array<string>} [i.antiAirTypes]
   * @returns {{events:Array, hits:number, kills:number, suppressed:number}}
   */
  function resolveAreaFire(i) {
    const rng = i.rng || (() => 0.5);
    const w = i.weapon;
    const mode = i.mode || 'fire';
    const antiAir = i.antiAirTypes || ANTI_AIR_WEAPON_TYPES;
    const events = [];
    let hits = 0, kills = 0, suppressed = 0;

    for (const cell of i.cells) {
      const t = cell.target;
      if (!t || t.dead) continue;
      if (t.mob === 'air' && !antiAir.includes(w.t)) continue;

      const sameSide = t.side === i.shooter.side;
      const centerBonus = (cell.c === i.center.c && cell.r === i.center.r) ? 1.0 : 0.5;
      const p = cell.chance * centerBonus;

      let hit = false, dmg = 0;
      if (rng() < p) {
        hit = true;
        hits++;
        dmg = (cell.blocked > 0) ? 0 : cell.damage;
        if (sameSide) dmg *= 0.3;
      }

      let hp = t.hp - dmg;
      const killed = hp <= 0;

      // 压制与士气：老代码对"已阵亡"单位也照常累加，故这里不提前 return
      let supAdd = (2 + (w.sup || 0) * 2 + (w.pen > 50 ? 1 : 0)) * centerBonus;
      if (mode === 'suppress') supAdd *= 1.6;
      const sup = clamp(t.sup + supAdd, 0, 20);
      const morale = clamp((killed ? 0 : t.morale) - 0.25 * centerBonus * (mode === 'suppress' ? 1.4 : 1), 1, 10);

      if (killed) kills++;
      suppressed++;
      events.push({ c: cell.c, r: cell.r, uid: t.uid, hit, dmg, hp, sup, morale, killed });
    }

    return { events, hits, kills, suppressed };
  }

  return { ANTI_AIR_WEAPON_TYPES, affectedCells, hitsTopArmor, resolveAreaFire };
});