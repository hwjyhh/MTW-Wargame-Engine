/* ============================================================
 * 旧引擎桥接（临时）：直射与观察链还没搬进 sim 内核
 *
 * 现状：sim/kernel 只有间接火力（CEP + 杀伤半径）。
 * 73Easting 需要 canSee / sensorRange / resolveShot / recalcVisibility，
 * 这些仍住在 js/systems 与 js/systems/combat.js 里，且依赖全局 G。
 *
 * 这个桥接做两件事，把"旧世界"塞进 sim：
 *   1) 用无头环境建一个 G，并把 sim 的单位适配成旧引擎需要的字段；
 *   2) 暴露这几个函数给编排层。
 *
 * TODO(架构)：直射与观察链搬进 sim/kernel 后，本文件应删除。
 * ============================================================ */
'use strict';
const path = require('path');
const env = require(path.join(__dirname, '..', 'tools', 'headless', 'env.js'));

/** 旧引擎要求的单位字段（见 tools/eval/73easting.js 的 mk） */
function toLegacy(u, idx) {
  const d = u.def;
  return {
    uid: u.uid !== undefined ? u.uid : idx,
    side: u.side,
    def: d,
    c: u.c, r: u.r,
    facing: u.side ? 3 : 0,
    hp: u.hp, maxhp: u.maxHp,
    men: d.men,
    mp: d.mp,
    sup: u.sup || 0,
    morale: d.morale,
    ammo: d.weapons.map(w => w.ammo || 30),
    fired: d.weapons.map(() => 0),
    jammedBands: new Set(),
    mainGunFired: false,
    reload: 0,
    apsShots: 2,
    dead: false,
    stance: u.side ? 'defense' : 'attack',
    jamming: 0, sensorDown: 0, dugIn: u.side ? 1 : 0,
    moved: 0, moving: false,
    spotted: [u.side === 0, u.side === 1],
    lastKnown: {}, radarOn: true
  };
}

function makeLegacyWorld(seed, units, weather, flags) {
  const e = env.createEnv({ seed, flags: flags || undefined });
  const G = e.newGame({ seed, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
  G.weather = weather || 'clear';

  const legacy = units.map(toLegacy);
  G.units = legacy;

  const api = {
    G,
    units: legacy,
    canSee: e.run('canSee'),
    sensorRange: e.run('sensorRange'),
    resolveShot: e.run('resolveShot'),
    hexDist: e.run('hexDist'),
    recalc: e.run('recalcVisibility'),
    /** 推进一方 1 格（与旧脚本一致：只有完全看不见时才推进） */
    advance: (u) => { u.c += 1; }
  };
  api.recalc();
  return api;
}

module.exports = { makeLegacyWorld };
