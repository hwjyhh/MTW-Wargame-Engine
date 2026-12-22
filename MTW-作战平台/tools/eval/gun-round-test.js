/* 炮/弹拆分自检：口径、射程、射速来自炮；穿深来自弹 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 1 });

for (const id of ['us_m1a2sep3', 'ru_t90m', 'cn_99a']) {
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  console.log('=== ' + d.name + ' ===');
  for (const w of d.weapons) {
    console.log('  ' + String(w.n).padEnd(16) +
      ' 炮=' + String(w.gun || '-').padEnd(9) +
      ' 弹=' + String(w.round || '-').padEnd(9) +
      ' 口径=' + String(w.caliber).padEnd(5) +
      ' 射程=' + String(w.r).padEnd(3) + '格' +
      ' 射速=' + String(w.rof) +
      ' 穿深=' + w.pen);
  }
}