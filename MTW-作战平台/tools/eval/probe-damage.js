/* 伤害档位自检：穿深/装甲比 → 平均伤害（动能弹与化学能弹分开看） */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 11 });
e.newGame({ seed: 11, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const defT = e.run('DEF_BY_ID["ru_t90m"]');
const tg = {
  uid: 2, side: 1, def: defT, c: 5, r: 5, facing: 0, hp: defT.men, maxHp: defT.men, mp: defT.mp,
  sup: 0, morale: defT.mor, ammo: defT.weapons.map(() => 20), fired: defT.weapons.map(() => 0),
  jammedBands: new Set(), mainGunFired: false, reload: 0, apsShots: 2, dead: false
};
const dmg = e.run('computeDamage');
const armorAt = e.run('armorAt');
const aKin = armorAt(tg, 'front', false, 'kin');
const aChem = armorAt(tg, 'front', false, 'chem');
console.log('目标 ' + defT.name + ' 正面：基甲 ' + defT.armor.f + ' + 附加 ' + defT.addArmor +
  ' + 爆反' + defT.era + '级 → 动能 ' + aKin + ' / 化学能 ' + aChem);
for (const [label, threat, type] of [['动能弹', 'kin', 'cannon'], ['化学能弹', 'chem', 'atgm']]) {
  const arm = threat === 'chem' ? aChem : aKin;
  console.log('\n【' + label + '】装甲 ' + arm);
  console.log('穿深/装甲'.padEnd(12) + '穿深'.padEnd(8) + '平均伤害'.padEnd(10) + '说明');
  for (const ratio of [0.3, 0.59, 0.61, 0.9, 1.09, 1.11, 1.5]) {
    const pen = Math.round(arm * ratio);
    const w = { t: type, n: type === 'atgm' ? 'ATGM' : 'APFSDS', pen, caliber: 120, rof: 6, r: 30 };
    let sum = 0;
    for (let i = 0; i < 300; i++) sum += dmg(w, tg, false, 'front', false);
    const avg = sum / 300;
    const note = ratio < 0.6 ? '未击穿档' : ratio < 1.1 ? '半穿透档' : '穿透档';
    console.log(String(ratio).padEnd(12) + String(pen).padEnd(8) + avg.toFixed(3).padEnd(10) + note);
  }
}