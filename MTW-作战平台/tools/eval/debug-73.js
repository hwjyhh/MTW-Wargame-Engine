/* 追查：73 Easting 里蓝方那 0.6 辆是怎么死的 */
'use strict';
const env = require('./../headless/env.js');

const seed = Number(process.argv[2] || 2001);
const e = env.createEnv({ seed });
const G = e.newGame({ seed, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
G.weather = 'clear';
const canSee = e.run('canSee');
const resolveShot = e.run('resolveShot');
const hexDist = e.run('hexDist');
const recalc = e.run('recalcVisibility');

const defB = e.run('DEF_BY_ID["us_m1a1fep"]');
const defR = e.run('DEF_BY_ID["ru_t72m"]');
console.log('蓝 装甲', JSON.stringify(defB.armor), 'add', defB.addArmor, 'era', defB.era);
console.log('红 装甲', JSON.stringify(defR.armor), 'add', defR.addArmor, 'era', defR.era,
  '武器', defR.weapons[0].n, defR.weapons[0].pen);

function mk(def, side, c, r) {
  return { uid: side * 100 + c, side, def, c, r, facing: side ? 3 : 0, hp: def.men, maxHp: def.men,
    mp: def.mp, sup: 0, morale: def.morale, ammo: def.weapons.map(w => w.ammo || 30),
    fired: def.weapons.map(() => 0), jammedBands: new Set(), mainGunFired: false, reload: 0,
    apsShots: 2, dead: false, stance: side ? 'defense' : 'attack',
    jamming: 0, sensorDown: 0, dugIn: side ? 1 : 0, moved: 0, moving: false,
    spotted: [side === 0, side === 1], lastKnown: {}, radarOn: true };
}

const blue = [], red = [];
for (let i = 0; i < 9; i++) blue.push(mk(defB, 0, 3, 4 + (i % 12)));
for (let i = 0; i < 28; i++) red.push(mk(defR, 1, 22, 3 + (i % 16)));
G.units = blue.concat(red);
recalc();

let rounds = 0, deaths = [];
while (rounds < 40 && blue.some(u => !u.dead) && red.some(u => !u.dead)) {
  rounds++;
  for (const b of blue.filter(u => !u.dead)) {
    const foe = red.find(r => !r.dead);
    if (!foe) break;
    if (canSee(b, foe)) {
      const gi = b.def.weapons.findIndex(w => w.t === 'cannon');
      b.fired = b.def.weapons.map(() => 0); b.mainGunFired = false; b.reload = 0; b.sup = 0;
      resolveShot(b, foe, gi, null);
    } else if (b.c < foe.c) b.c += 1;
  }
  for (const r of red.filter(u => !u.dead)) {
    const foe = blue.find(b => !b.dead);
    if (!foe) break;
    const d = hexDist(r, foe);
    if (canSee(r, foe)) {
      const gi = r.def.weapons.findIndex(w => w.t === 'cannon');
      r.fired = r.def.weapons.map(() => 0); r.mainGunFired = false; r.reload = 0; r.sup = 0;
      const before = foe.hp;
      const res = resolveShot(r, foe, gi, null);
      if (res && res.ok && foe.hp < before) {
        deaths.push({ round: rounds, dist: d, face: res.hitFacing, armor: res.armor,
          dmg: +(before - foe.hp).toFixed(2), hpAfter: +foe.hp.toFixed(2), killed: foe.dead,
          w: r.def.weapons[gi].n, pen: r.def.weapons[gi].pen });
      }
    }
  }
}
console.log('\n红方命中蓝方的记录（前 12 条）：');
deaths.slice(0, 12).forEach(x => console.log('  ' + JSON.stringify(x)));
console.log('\n蓝方阵亡 ' + blue.filter(u => u.dead).length + ' / 9，红方阵亡 ' + red.filter(u => u.dead).length + ' / 28');