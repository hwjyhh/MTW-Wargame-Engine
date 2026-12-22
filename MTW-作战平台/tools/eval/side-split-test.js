/* 侧面拆分自检：开关打开但数据不全时必须回退到原值 */
'use strict';
const env = require('./../headless/env.js');

function side(e, id) {
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  const u = { def: d, c: 1, r: 1, facing: 0, hp: d.men, sup: 0, morale: d.morale, uid: 1, side: 1, ammo: [], fired: [], jammedBands: new Set() };
  return e.run('armorAt')(u, 'side', false, 'kin');
}

const on = env.createEnv({ seed: 1, flags: { 'armor.side_split': true } });
const off = env.createEnv({ seed: 1, flags: { 'armor.side_split': false } });
for (const id of ['us_m1a1fep', 'us_m1a2sep3', 'cn_99a']) {
  console.log(id.padEnd(14) + ' 开关开 ' + side(on, id) + '  开关关 ' + side(off, id));
}

/* 模拟两个分量都有值时：应取均值 */
const e3 = env.createEnv({ seed: 1, flags: { 'armor.side_split': true } });
const d = e3.run('DEF_BY_ID["us_m1a1fep"]');
d.sideTurret = 600;
console.log('两个分量齐全（车体 245 / 炮塔 600）→ 侧面 ' + side(e3, 'us_m1a1fep') + '（应≈423）');