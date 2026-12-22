/* 对比"裸平台"与加载 true-range 后的射程/命中率 */
'use strict';
const env = require('./../headless/env.js');

for (const mods of [[], ['true-range']]) {
  const label = mods.length ? '加载 true-range' : '裸平台';
  const e = env.createEnv({ seed: 7, mods });
  const errs = (e.errors || []).filter(x => /mod|api\.js/.test(x));
  const defS = e.run('DEF_BY_ID["us_m1a2sep3"]');
  const defT = e.run('DEF_BY_ID["ru_t90m"]');
  const w = defS.weapons[0];
  const wT = defT.weapons[0];
  console.log('--- ' + label + ' ---');
  console.log('M256A1 射程 ' + w.r + ' 格，T-90M 2A46M-5 射程 ' + wT.r + ' 格');
  if (errs.length) console.log('加载告警: ' + errs.join(' | '));
}

/* 加载后测 1 km / 2 km 命中率 */
const e = env.createEnv({ seed: 7, mods: ['true-range'] });
const G = e.newGame({ seed: 7, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const defS = e.run('DEF_BY_ID["us_m1a2sep3"]');
const defT = e.run('DEF_BY_ID["ru_t90m"]');
const w = defS.weapons[0];
const hc = e.run('hitChance');
const hasLOS = e.run('hasLOS');
function pass(c, r) {
  const cell = G.map.cells[r] && G.map.cells[r][c];
  if (!cell) return false;
  const t = e.run('TERRAIN')[cell.t];
  return !!t && isFinite(t.mv[0]);
}
/* 找一条 10~30 格的通视直线（地形用 open 行最稳，找不到就逐行试） */
for (const d of [10, 15, 20, 30]) {
  let found = null, cov = null;
  for (let r = 2; r < 20 && !found; r++) {
    for (let c = 2; c + d < 30; c++) {
      let ok = true;
      for (let k = 0; k <= d && ok; k++) ok = pass(c + k, r);
      if (!ok) continue;
      try { if (hasLOS({ c, r }, { c: c + d, r })) { found = [c, r]; cov = e.run('TERRAIN')[G.map.cells[r][c + d].t].cov; break; } } catch (err) { }
    }
  }
  if (!found) { console.log(d * 100 + ' m：地图上找不到这么长的通视直线'); continue; }
  const a = { def: defS, c: found[0], r: found[1], facing: 0, hp: defS.men, sup: 0, morale: defS.mor, uid: 1, side: 0 };
  const b = { def: defT, c: found[0] + d, r: found[1], facing: 3, hp: defT.men, sup: 0, morale: defT.mor, uid: 2, side: 1 };
  console.log(d * 100 + ' m：命中率 ' + (100 * hc(a, b, w, d)).toFixed(1) + '%（目标格掩蔽 ' + cov + '）');
}