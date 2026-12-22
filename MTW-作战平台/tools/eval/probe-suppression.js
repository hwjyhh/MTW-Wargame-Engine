/* 探针：连续炮击同一辆坦克，压制值如何变化 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 1 });
const G = e.newGame({ seed: 1, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const hasLOS = e.run('hasLOS');

function mk(def, side, c, r) {
  return { uid: side * 1000 + c * 10 + r, side, def, c, r, facing: side ? 3 : 0,
    hp: (def.hpMax || def.men), maxhp: (def.hpMax || def.men), mp: def.mp, sup: 0, morale: def.morale,
    ammo: def.weapons.map(w => w.ammo || 60), fired: def.weapons.map(() => 0), jammedBands: new Set(),
    mainGunFired: false, reload: 0, apsShots: 2, dead: false, stance: side ? 'defense' : 'attack',
    jamming: 0, sensorDown: 0, dugIn: 0, moved: 0, moving: false, spotted: [true, true], lastKnown: {}, radarOn: true };
}

const defS = e.run('DEF_BY_ID["us_m109a7"]');
const defT = e.run('DEF_BY_ID["ru_t72m"]');
const wIdx = defS.weapons.findIndex(w => ['howitzer', 'mortar', 'mlrs'].includes(w.t));
const H = G.map.cells.length, W = G.map.cells[0].length;
let pair = null;
outer:
for (let r = 2; r < H - 3; r++) {
  for (let c = 3; c < W - 3; c++) {
    if (hasLOS({ c: c + 8, r }, { c, r })) { pair = { sc: c + 8, sr: r, c, r }; break outer; }
  }
}
const shooter = mk(defS, 0, pair.sc, pair.sr);
const target = mk(defT, 1, pair.c, pair.r);
const obs = mk(e.run('DEF_BY_ID["us_m1a1fep"]'), 0, pair.sc, pair.sr + 1);
G.units = [shooter, obs, target];
e.run('recalcVisibility')();

const exec = e.run('executeAreaFire');
const clamp = e.run('clamp');
console.log('回合  压制值  士气  命中率惩罚');
for (let t = 1; t <= 6; t++) {
  shooter.fired = defS.weapons.map(() => 0);
  shooter.rangedUsedThisTurn = false;
  shooter.ammo[wIdx] = 60;
  exec(shooter, { c: pair.c, r: pair.r }, [wIdx], 'fire');
  const hc = e.run('hitChance')(target, shooter, defT.weapons[0], 8);
  console.log(String(t).padEnd(5) + target.sup.toFixed(1).padStart(6) + target.morale.toFixed(1).padStart(6) +
    '    ' + (hc * 100).toFixed(1) + '%');
  // 模拟回合结束衰减（turn.js 的实现）
  target.sup = clamp(target.sup - 1.5, 0, 20);
}
console.log('\n注：每回合结束后按 turn.js 的 -1.5 衰减。');