/* 射击条件系数自检：默认不启用；显式设置后才放大 CEP */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 1 });
const cepFor = e.run('cepFor');
const setCond = e.run('setCepCondition');

const cases = [
  ['105 mm @10 km', () => cepFor(105, 10000, 'howitzer', 'M2A1 105mm')],
  ['155 mm @20 km', () => cepFor(155, 20000, 'howitzer', 'M284 155mm榴弹炮')],
  ['120 mm 迫 @5 km', () => cepFor(120, 5000, 'mortar', 'M120 120mm迫击炮')],
  ['无控火箭', () => cepFor(300, 20000, 'mlrs', '300mm远程火箭')],
  ['GMLRS', () => cepFor(227, 20000, 'mlrs', 'GMLRS制导火箭')]
];

console.log('条件       ' + cases.map(c => c[0].padEnd(16)).join(''));
for (const cond of [null, 'best', 'average', 'poor']) {
  setCond(cond);
  const row = cases.map(c => (c[1]().toFixed(1) + ' m').padEnd(16));
  console.log(String(cond || '默认').padEnd(11) + row.join(''));
}
setCond(null);
console.log('\n默认状态下系数 = ' + e.run('cepConditionMul')() + '（应与改前完全一致）');