/* 射程迁移自检：内核直接生效、开关可关 */
'use strict';
const env = require('./../headless/env.js');

function rangeOf(e, id) {
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  return d ? d.weapons[0].r : null;
}

const e = env.createEnv({ seed: 1 });
console.log('errors:', (e.errors || []).filter(x => /range|flags/.test(x)).join(' | ') || '无');
console.log('默认（开关开） M256:', rangeOf(e, 'us_m1a2sep3'), '格  2A46M-5:', rangeOf(e, 'ru_t90m'), '格');
console.log('表内条目:', Object.keys(e.run('TRUE_RANGE_M')).length, ' 开关 =', e.run('MTSE_KERNEL.flags.get("weapon.true_range")'));

const off = env.createEnv({ seed: 1, flags: { 'weapon.true_range': false } });
console.log('关闭后 M256:', rangeOf(off, 'us_m1a2sep3'), '格  开关 =', off.run('MTSE_KERNEL.flags.get("weapon.true_range")'));

const off2 = env.createEnv({ seed: 1, flags: { 'armor.era_equiv': false } });
function mk(e, id) {
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  return { def: d, c: 1, r: 1, facing: 0, hp: d.men, sup: 0, morale: d.mor, uid: 1, side: 1, ammo: [], fired: [], jammedBands: new Set() };
}
const aOff = off2.run('armorAt');
console.log('爆反关 T-90M 正面  动能:', aOff(mk(off2, 'ru_t90m'), 'front', false, 'kin'), ' 化学:', aOff(mk(off2, 'ru_t90m'), 'front', false, 'chem'));
const aOn = e.run('armorAt');
console.log('爆反开 T-90M 正面  动能:', aOn(mk(e, 'ru_t90m'), 'front', false, 'kin'), ' 化学:', aOn(mk(e, 'ru_t90m'), 'front', false, 'chem'));