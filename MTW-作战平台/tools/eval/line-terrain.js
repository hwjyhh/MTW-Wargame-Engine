/* 打印固定直线上每格的掩蔽/高程，用来判断命中率起伏是地形还是公式 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 7 });
const G = e.newGame({ seed: 7, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const TER = e.run('TERRAIN');
const c0 = 9, r0 = 2;
console.log('格'.padEnd(6) + '地形'.padEnd(10) + '掩蔽'.padEnd(8) + '高程');
for (let d = 0; d <= 9; d++) {
  const cell = G.map.cells[r0][c0 + d];
  const t = TER[cell.t];
  console.log(String(d).padEnd(6) + String(t.id).padEnd(10) + String(t.cov).padEnd(8) + String(cell.elev != null ? cell.elev : t.el));
}