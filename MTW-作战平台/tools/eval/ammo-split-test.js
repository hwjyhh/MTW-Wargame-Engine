/* 弹种拆分自检：每个型号挂的弹与穿深 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 1 });

const ids = ['us_m1a2sep3', 'us_m1a2c', 'us_m1a2sep2', 'us_m1a2_tusk', 'us_m1a1sa', 'us_m1a1fep',
  'ru_t90m', 'ru_t90m_2023', 'ru_t72b3', 'cn_99a', 'cn_99a2', 'cn_96a', 'cn_96b'];
for (const id of ids) {
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  if (!d) { console.log(id, '不存在'); continue; }
  const w = d.weapons[0];
  console.log(id.padEnd(14) + ' 弹种 ' + String(w.n).padEnd(14) + ' 穿深 ' + w.pen + '  射程 ' + w.r + ' 格');
}

/* 打靶：同一门 120mm，换弹种后的档位 */
const dmg = e.run('computeDamage');
const armorAt = e.run('armorAt');
const t90 = e.run('DEF_BY_ID["ru_t90m"]');
const tg = { def: t90, c: 1, r: 1, facing: 0, hp: t90.men, sup: 0, morale: t90.morale, uid: 2, side: 1, ammo: [], fired: [], jammedBands: new Set() };
const arm = armorAt(tg, 'front', false, 'kin');
for (const pen of [740, 780]) {
  let sum = 0;
  const w = { t: 'cannon', n: 'test', pen, caliber: 120, rof: 6, r: 30 };
  for (let i = 0; i < 300; i++) sum += dmg(w, tg, false, 'front', false);
  console.log('穿深 ' + pen + ' 对 T-90M 正面 ' + arm + ' → 平均伤害 ' + (sum / 300).toFixed(2));
}