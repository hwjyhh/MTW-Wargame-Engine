/* ============================================================
 * 编排层（orchestration）：世界状态
 *
 * 只有数据与最简单的读写，不含任何规则判断。
 * 规则在 engine.js，物理在内核层，压制数学在内核层 suppression.js。
 * ============================================================ */
'use strict';
const sup = require('../kernel/suppression.js');

const DEFAULT_SUP_MAX = 20;      // 与现引擎一致；迁移到 0–100 时只改这里
const SUP_HALF_LIFE_S = 90;      // 压制半衰期（秒），未验证

function createUnit(o) {
  return {
    uid: o.uid,
    side: o.side,
    def: o.def,
    c: o.c,
    r: o.r,
    hp: o.hp,
    maxHp: o.maxHp,
    sup: o.sup || 0,
    alive: true,
    shots: 0,
    hits: 0
  };
}

function createWorld(o) {
  return {
    t: 0,
    weather: o.weather || 'clear',
    units: o.units || [],
    supMax: o.supMax || DEFAULT_SUP_MAX,
    supHalfLife: o.supHalfLife || SUP_HALF_LIFE_S,
    log: []
  };
}

function aliveUnits(world) {
  return world.units.filter(u => u.alive);
}

/** 压制衰减：委托给内核层纯函数，按模拟时间，与回合无关 */
function decaySuppression(world, dt) {
  for (const u of world.units) {
    if (u.sup > 0) u.sup = sup.decaySuppression(u.sup, dt, world.supHalfLife);
  }
}

module.exports = {
  createUnit, createWorld, aliveUnits, decaySuppression,
  DEFAULT_SUP_MAX, SUP_HALF_LIFE_S
};
