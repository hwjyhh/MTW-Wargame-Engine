/* ============================================================
 * 编排层：场景装配
 *
 * 输入一个 JSON（编成、位置、天气、时长、火力计划），输出：
 *   { world, plan } —— plan 是"要排进调度器的事"，由 engine 执行
 *
 * 场景 DSL 见 sim/scenarios/*.json：
 *   {
 *     name, weather, duration, dt,
 *     sup: { max, halfLife },
 *     units: [ { id, side, type, c, r } ],
 *     fires: [ { shooter, target, weaponType, interval, until } ]
 *   }
 * ============================================================ */
'use strict';
const fs = require('fs');
const { createUnit, createWorld } = require('./world.js');

function loadScenario(file, kernel) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const units = (raw.units || []).map(u => {
    const def = kernel.def(u.type);
    if (!def) throw new Error('未知单位类型: ' + u.type);
    const hp = u.hp != null ? u.hp : (def.hpMax || def.men);
    return createUnit({ uid: u.id, side: u.side, def, c: u.c, r: u.r, hp, maxHp: hp });
  });

  const world = createWorld({
    units,
    weather: raw.weather || 'clear',
    supMax: (raw.sup && raw.sup.max) || 20,
    supHalfLife: (raw.sup && raw.sup.halfLife) || 90
  });

  const plan = {
    duration: raw.duration != null ? raw.duration : 300,
    dt: raw.dt != null ? raw.dt : 1,
    fires: (raw.fires || []).map(f => ({
      shooter: f.shooter,
      target: f.target,
      weaponType: f.weaponType || 'howitzer',
      interval: f.interval || 10,
      until: f.until != null ? f.until : (raw.duration != null ? raw.duration : 300)
    }))
  };

  return { meta: { name: raw.name || file, note: raw.note || '', file }, world, plan };
}

module.exports = { loadScenario };
