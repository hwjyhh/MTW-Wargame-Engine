/* ============================================================
 * MTSE kernel/engineer.js —— 工兵行动（纯规则）
 *
 * 从 js/systems/engineer.js 抽出。原实现直接扣 eng.mp、改 cell.mine/fort，
 * 顺手 log + addEffect。这里只判规则、算消耗，把"改哪个字段、改成多少"
 * 以 patch 形式返回，调用方自己施加。
 *
 * handleEngineerMode（prompt / updateUI / draw）属于交互层，不迁。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).engineer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MP_COST = Object.freeze({ clear: 1, mine: 2, fortify: 2, repair: 3 });
  const FORT_MAX = 6;
  const MINE_DEFAULT = 3;
  const WATER_IDS = Object.freeze(['water', 'lake', 'sea']);
  const REPAIRABLE = Object.freeze(['ARM', 'IFV', 'APC', 'NAV', 'HELI']);
  const REPAIR_RATIO = 0.25;

  function isEngineer(u) { return !!u && !u.dead && u.def && u.def.cat === 'ENG'; }

  /** 统一返回结构：ok / reason / mpCost / patches */
  function deny(reason) { return { ok: false, reason, mpCost: 0, patches: null }; }

  /**
   * 破障：清除雷场一级 / 工事一级
   * @param {{mp:number, c:number, r:number}} eng
   * @param {{mine:number, fort:number}} cell
   * @param {number} dist 与目标格距离
   */
  function clear(eng, cell, dist) {
    if (!isEngineer(eng)) return deny('非工兵');
    if (dist > 1) return deny('必须相邻');
    if (eng.mp < MP_COST.clear) return deny('MP不足');
    if (!cell) return deny('无效格');
    const did = !!(cell.mine > 0 || cell.fort > 0);
    if (!did) return deny('该格无障碍');
    return {
      ok: true, reason: null, mpCost: MP_COST.clear,
      patches: {
        cell: { mine: 0, fort: Math.max(0, (cell.fort || 0) - 1) },
        unit: { mp: eng.mp - MP_COST.clear }
      }
    };
  }

  /**
   * 布雷
   * @param {string} terrainId 目标格地形 id
   */
  function mine(eng, cell, dist, terrainId, mineType) {
    if (!isEngineer(eng)) return deny('非工兵');
    if (dist > 1) return deny('必须相邻');
    if (eng.mp < MP_COST.mine) return deny('MP不足(2)');
    if (!cell) return deny('无效格');
    if (WATER_IDS.includes(terrainId)) return deny('无法布雷');
    const mt = mineType || MINE_DEFAULT;
    return {
      ok: true, reason: null, mpCost: MP_COST.mine,
      patches: {
        cell: { mine: Math.max(cell.mine || 0, mt) },
        unit: { mp: eng.mp - MP_COST.mine }
      }
    };
  }

  /** 修工事（本格） */
  function fortify(eng, cell) {
    if (!isEngineer(eng)) return deny('非工兵');
    if (eng.mp < MP_COST.fortify) return deny('MP不足(2)');
    if (!cell) return deny('无效格');
    if ((cell.fort || 0) >= FORT_MAX) return deny('工事已最高');
    const next = Math.min(FORT_MAX, (cell.fort || 0) + 1);
    return {
      ok: true, reason: null, mpCost: MP_COST.fortify,
      patches: { cell: { fort: next }, unit: { mp: eng.mp - MP_COST.fortify } }
    };
  }

  /**
   * 修车
   * @param {{hp:number, maxHp:number, dead:boolean, def:{cat:string}}} veh
   * @param {number} dist
   */
  function repair(eng, veh, dist) {
    if (!isEngineer(eng)) return deny('非工兵');
    if (!veh || veh.dead || !REPAIRABLE.includes(veh.def && veh.def.cat)) return deny('目标无效');
    if (dist > 1) return deny('必须相邻');
    if (eng.mp < MP_COST.repair) return deny('MP不足(3)');
    if (veh.hp >= veh.maxHp) return deny('未受损');
    const heal = Math.min(veh.maxHp - veh.hp, Math.ceil(veh.maxHp * REPAIR_RATIO));
    return {
      ok: true, reason: null, mpCost: MP_COST.repair, heal,
      patches: { unit: { mp: eng.mp - MP_COST.repair }, target: { hp: veh.hp + heal } }
    };
  }

  return { MP_COST, FORT_MAX, MINE_DEFAULT, WATER_IDS, REPAIRABLE, REPAIR_RATIO, isEngineer, clear, mine, fortify, repair };
});