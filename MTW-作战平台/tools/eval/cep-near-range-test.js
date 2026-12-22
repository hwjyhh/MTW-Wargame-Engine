/* 近距 CEP 外推后的对照 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 1 });
const f = e.run('cepFor');
const p = e.run('pLandInCell');
for (const d of [600, 1200, 1800, 5000, 15000, 20000]) {
  const c105 = f(105, d, 'howitzer', 'M119A3 105mm榴弹炮');
  const c155 = f(155, d, 'howitzer', 'M284 155mm榴弹炮');
  console.log(
    String(d).padEnd(6) +
    '105mm CEP ' + c105.toFixed(1).padStart(6) + ' m (' + (p(c105, 0, 100) * 100).toFixed(0).padStart(3) + '%)   ' +
    '155mm CEP ' + c155.toFixed(1).padStart(6) + ' m (' + (p(c155, 0, 100) * 100).toFixed(0).padStart(3) + '%)'
  );
}