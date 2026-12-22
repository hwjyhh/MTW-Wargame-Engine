/* 保护机制自检：APS 该拦的仍要拦，不该拦的（动能弹）必须为 0 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 7 });
const G = e.newGame({ seed: 7, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const defT = e.run('DEF_BY_ID["ru_t90m"]');
const mk = () => ({
  uid: 2, side: 1, def: defT, c: 5, r: 5, facing: 0, hp: defT.men, maxHp: defT.men,
  mp: defT.mp, sup: 0, morale: defT.mor, ammo: defT.weapons.map(() => 20),
  fired: defT.weapons.map(() => 0), jammedBands: new Set(), mainGunFired: false, reload: 0,
  apsShots: 2, dead: false
});
const prot = e.run('applyProtection');
const N = 2000;
for (const t of ['cannon', 'atgm', 'rpg', 'drone', 'mortar', 'mg']) {
  let blocked = 0;
  for (let i = 0; i < N; i++) {
    const u = mk();
    const r = prot(u, { t, pen: 800, n: t, caliber: 120 }, 1);
    if (r.blocked) blocked++;
  }
  console.log(t.padEnd(8) + ' 拦截率 ' + (100 * blocked / N).toFixed(1) + '%');
}
console.log('T-90M era=' + defT.era + ' aps=' + defT.aps + ' addArmor=' + defT.addArmor +
  ' armor f/s/t/b=' + [defT.armor.f, defT.armor.s, defT.armor.t, defT.armor.b].join('/'));