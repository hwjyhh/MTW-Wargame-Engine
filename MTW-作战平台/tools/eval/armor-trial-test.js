/* 装甲分层试验版自检：开关开/关两套数值 */
'use strict';
const env = require('./../headless/env.js');

function mk(e, id) {
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  return { def: d, c: 1, r: 1, facing: 0, hp: d.men, sup: 0, morale: d.morale, uid: 1, side: 1, ammo: [], fired: [], jammedBands: new Set() };
}

const ids = ['us_m1a2sep3', 'ru_t90m', 'ru_t72b3', 'cn_99a', 'cn_96b'];
const on = env.createEnv({ seed: 1 });
const off = env.createEnv({ seed: 1, flags: { 'armor.layer_trial': false } });

console.log('型号'.padEnd(12) + '试验版(总)'.padEnd(12) + '旧值(总)'.padEnd(10) + '公开中值');
const publicMid = { us_m1a2sep3: 855, ru_t90m: 650, ru_t72b3: 650, cn_99a: 765, cn_96b: 550 };
for (const id of ids) {
  const a = on.run('armorAt')(mk(on, id), 'front', false, 'kin');
  const b = off.run('armorAt')(mk(off, id), 'front', false, 'kin');
  console.log(id.padEnd(12) + String(a).padEnd(12) + String(b).padEnd(10) + publicMid[id] +
    (a === publicMid[id] ? '  ✓' : '  ⚠ 与反推不一致'));
}
console.log('\n开关状态：试验版 =', on.run('MTSE_KERNEL.flags.get("armor.layer_trial")'),
  ' 回退版 =', off.run('MTSE_KERNEL.flags.get("armor.layer_trial")'));