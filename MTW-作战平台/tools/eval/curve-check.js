/* 在同一组位置（固定直线）上扫距离，隔离地形与距离两个变量 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 7 });
const G = e.newGame({ seed: 7, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const defS = e.run('DEF_BY_ID["us_m1a2sep3"]');
const defT = e.run('DEF_BY_ID["ru_t90m"]');
const w = defS.weapons[0];
const hasLOS = e.run('hasLOS');
const hc = e.run('hitChance');

function pass(c, r) {
  const cell = G.map.cells[r] && G.map.cells[r][c];
  if (!cell) return false;
  const t = e.run('TERRAIN')[cell.t];
  return !!t && isFinite(t.mv[0]);
}

let line = null;
for (let r = 2; r < 20 && !line; r++) {
  for (let c = 2; c < 22; c++) {
    let ok = true;
    for (let k = 0; k <= 9 && ok; k++) ok = pass(c + k, r);
    if (!ok) continue;
    try { if (hasLOS({ c, r }, { c: c + 9, r })) { line = [c, r]; break; } } catch (err) { }
  }
}
if (!line) { console.log('没有通视直线'); process.exit(0); }

console.log('固定直线起点 (' + line[0] + ',' + line[1] + ')，同一行向右延伸：');
for (let d = 2; d <= 9; d++) {
  const a = { def: defS, c: line[0], r: line[1], facing: 0, hp: defS.men, sup: 0, morale: defS.mor, uid: 1, side: 0 };
  const b = { def: defT, c: line[0] + d, r: line[1], facing: 3, hp: defT.men, sup: 0, morale: defT.mor, uid: 2, side: 1 };
  console.log(d + ' 格 ' + d * 100 + ' m  ' + (100 * hc(a, b, w, d)).toFixed(1) + '%');
}