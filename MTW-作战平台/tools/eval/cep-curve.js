/* 导出 CEP 随射程变化的曲线数据（1–30 km），供作图对比 105/155/迫击炮/火箭 */
'use strict';
const fs = require('fs');
const path = require('path');
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 1 });
const cepFor = e.run('cepFor');
const pLand = e.run('pLandInCell');

const systems = [
  { label: '105 mm 榴弹炮', caliber: 105, type: 'howitzer', name: 'M119A3 105mm榴弹炮' },
  { label: '155 mm 榴弹炮', caliber: 155, type: 'howitzer', name: 'M284 155mm榴弹炮' },
  { label: '120 mm 迫击炮', caliber: 120, type: 'mortar', name: 'M120 120mm迫击炮' },
  { label: '300 mm 无控火箭', caliber: 300, type: 'mlrs', name: '300mm远程火箭' },
  { label: 'GMLRS 制导火箭', caliber: 227, type: 'mlrs', name: 'GMLRS制导火箭' }
];

const rows = [];
for (const s of systems) {
  for (let km = 1; km <= 30; km += 1) {
    const cep = cepFor(s.caliber, km * 1000, s.type, s.name);
    rows.push({ system: s.label, km, cepM: +cep.toFixed(1), pHex: +(pLand(cep, 0, 100) * 100).toFixed(1) });
  }
}

// 三档射击条件（徐坚 2008）
const conds = [];
for (const cond of ['best', 'average', 'poor']) {
  e.run('setCepCondition')(cond);
  for (let km = 5; km <= 30; km += 5) {
    conds.push({ cond, km, cepM: +cepFor(155, km * 1000, 'howitzer', 'M284').toFixed(1) });
  }
}
e.run('setCepCondition')(null);

const out = { meta: { generatedAt: new Date().toISOString() }, rows, conditions: conds };
fs.mkdirSync(path.join('data', 'eval'), { recursive: true });
fs.writeFileSync(path.join('data', 'eval', 'cep-curve.json'), JSON.stringify(out, null, 1), 'utf8');
console.log('已导出 ' + rows.length + ' 条曲线点');