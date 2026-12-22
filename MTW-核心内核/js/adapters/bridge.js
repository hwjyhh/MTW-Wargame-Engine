/* ============================================================
 * MTW adapters/game-bridge.js —— 旧世界 ↔ 核心机制层的唯一接缝
 *
 * 这是整个项目里**唯一允许**读 G / G.map / 单位对象的文件。
 * 它的职责只有三件事：
 *   1. 把游戏对象翻译成 kernel 需要的纯数据结构
 *   2. 调 kernel 的纯函数
 *   3. 把结果翻译回游戏想要的形状（不写回 G，由调用方决定）
 *
 * 渲染层 / UI 层 / 未来的 Worker 都从这里拿数据，不再各自解析单位。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTW_ADAPTER = root.MTW_ADAPTER || {}).bridge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 依赖在加载时解析一次，不再每次调用都 require（去重） */
  const K = (function () {
    if (typeof module === 'object' && module.exports) {
      return {
        types: require('../kernel/types.js'),
        hexgeo: require('../kernel/hexgeo.js'),
        armor: require('../kernel/armor.js'),
        los: require('../kernel/los.js'),
        pathfind: require('../kernel/pathfind.js'),
        movecost: require('../kernel/movecost.js')
      };
    }
    const g = typeof globalThis !== 'undefined' ? globalThis : window;
    const M = g.MTW_KERNEL || {};
    return { types: M.types, hexgeo: M.hexgeo, armor: M.armor, los: M.los, pathfind: M.pathfind, movecost: M.movecost };
  })();

  /* ============ 1. 地形：G.map → TerrainField ============ */

  /**
   * 把一局游戏的地图摊平成只读高程场。
   * @param {{cols:number, rows:number, cells:Array<Array<{h?:number, elev?:number}>>}} map
   * @param {number} [hexM=100]
   * @returns {{cols,rows,hexM,height:number[]}}
   */
  function fieldFromMap(map, hexM) {
    const types = K.types;
    const cols = map.cols, rows = map.rows;
    const height = new Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = map.cells[r][c];
        // 优先用 DEM 的真实米数，退回"高程等级 × 20 m"
        height[r * cols + c] = (typeof cell.h === 'number') ? cell.h : (cell.elev || 0) * 20;
      }
    }
    return types.makeTerrainField(cols, rows, height, hexM || 100);
  }

  /** 该格的遮挡高度（森林/城市），给 LOS 用 */
  function blockHeightOf(tid) {
    // 与 TERRAIN 表的 blk 字段同源，但这里不读全局，调用方传 id 进来
    const T = { forest: 8, dforest: 12, village: 10, city: 16, capital: 20, industry: 12, rubble: 9, hill: 3, mount: 8, ridge: 10, peak: 18, brush: 2 };
    return T[tid] || 0;
  }

  /* ============ 2. 单位 → 结构体 ============ */

  function armorFaceOf(unit, armorAt) {
    const types = K.types;
    // armorAt 由 combat.js 提供（含 addArmor 分摊），拿不到就用 def.armor
    const f = (typeof armorAt === 'function')
      ? armorAt(unit, 'front')
      : (unit.def.armor ? unit.def.armor.f : 0);
    return types.makeArmorFace(
      f,
      typeof armorAt === 'function' ? armorAt(unit, 'side') : (unit.def.armor ? unit.def.armor.s : 0),
      typeof armorAt === 'function' ? armorAt(unit, 'top') : (unit.def.armor ? unit.def.armor.t : 0),
      typeof armorAt === 'function' ? armorAt(unit, 'belly') : (unit.def.armor ? unit.def.armor.b : 0)
    );
  }

  function optOf(unit) {
    const d = unit.def || {};
    return K.types.makeArmorOption({
      addArmor: d.addArmor | 0,
      era: d.era | 0,
      spall: !!(d.spall || d.spallLiner),
      autoloader: !!d.autoloader
    });
  }

  /** @param {{ammo:string, pen:number, caliber:number}} weapon 弹种归类由调用方决定 */
  function projectileOf(weapon) {
    return K.types.makeProjectile(weapon.ammo || 'AP', weapon.pen | 0, weapon.caliber | 0);
  }

  /* ============ 3. 结算 ============ */

  /**
   * 一次命中结算（不写回目标，只返回报告）
   * @param {Object} p @param {Object} t
   * @param {Object} weapon
   * @param {{pTarget:{x,y,z}, pAtk:{x,y,z}, facing:number, flags?:Object, rng?:Function}} ctx
   */
  function resolveShot(weapon, target, ctx) {
    const { types, hexgeo, armor } = K;
    const geom = hexgeo.hitGeometry(
      types.makeVec3(ctx.pTarget.x, ctx.pTarget.y, ctx.pTarget.z || 1.2),
      types.makeVec3(ctx.pAtk.x, ctx.pAtk.y, ctx.pAtk.z || 2.0),
      ctx.facing | 0, {}
    );
    return armor.resolveHit({
      projectile: projectileOf(weapon),
      face: armorFaceOf(target, ctx.armorAt),
      opt: optOf(target),
      geom, flags: ctx.flags, rng: ctx.rng
    });
  }

  /* ============ 4. 视线 / 寻路 ============ */

  function losBetween(field, a, b, opts) {
    return K.los.visible(field, a, b, opts || {});
  }

  function pathFor(field, start, goal, mob, terrainCostOf) {
    const { movecost, pathfind } = K;
    const costOf = function (from, to) {
      const hF = field.height[from.r * field.cols + from.c] || 0;
      const hT = field.height[to.r * field.cols + to.c] || 0;
      const base = terrainCostOf ? terrainCostOf(to.c, to.r) : 1;
      return movecost.slopeCost(hF, hT, field.hexM, mob, base);
    };
    return pathfind.astar({ cols: field.cols, rows: field.rows }, start, goal, costOf);
  }

  return {
    fieldFromMap, blockHeightOf,
    armorFaceOf, optOf, projectileOf,
    resolveShot, losBetween, pathFor
  };
});