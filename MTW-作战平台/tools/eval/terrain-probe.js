/* ============================================================
 * 地形采样：按行统计地图的掩蔽/高程/通行代价，检验地图生成是否
 * 对“上半场（红方）”与“下半场（蓝方）”系统性不对称。
 *
 *   node tools/eval/terrain-probe.js --runs 200 --size medium --map encounter
 * ============================================================ */
'use strict';

const env = require('../headless/env.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const RUNS = Number(arg('runs', 200));
const SIZE = arg('size', 'medium');
const MAP = arg('map', 'encounter');

const e = env.createEnv({ seed: 1 });
const rows = {};
let cols = 0, nRows = 0;

for (let s = 0; s < RUNS; s++) {
  const G = e.newGame({ seed: 50000 + s, mapType: MAP, mapSize: SIZE });
  const m = G.map;
  cols = m.cols; nRows = m.rows;
  for (let r = 0; r < m.rows; r++) {
    const acc = rows[r] = rows[r] || { n: 0, cov: 0, el: 0, mv: 0, imp: 0 };
    for (let c = 0; c < m.cols; c++) {
      const cell = m.cells[r][c];
      const t = TERRAIN_OF(cell);
      if (!t) continue;
      acc.n++;
      acc.cov += t.cov || 0;
      acc.el += cell.elev != null ? cell.elev : (t.el || 0);
      const mv = t.mv[1]; // 履带
      if (!isFinite(mv)) acc.imp++;
      else acc.mv += mv;
    }
  }
}

function TERRAIN_OF(cell) {
  // 在该环境里 TERRAIN 是 vm 内部变量，通过 run 取一次表缓存在 ctx 上
  if (!e.__terrain) e.__terrain = e.run('TERRAIN');
  return e.__terrain[cell.t];
}

const prof = [];
for (let r = 0; r < nRows; r++) {
  const a = rows[r];
  if (!a || !a.n) continue;
  prof.push({
    r,
    cov: +(a.cov / a.n).toFixed(3),
    el: +(a.el / a.n).toFixed(2),
    mv: +(a.mv / Math.max(1, a.n - a.imp)).toFixed(2),
    imp: +(100 * a.imp / a.n).toFixed(1)
  });
}

console.log('\n== 地形按行剖面（' + RUNS + ' 张 ' + SIZE + ' 图，' + MAP + '，' + cols + '×' + nRows + '） ==');
console.log('行'.padEnd(5) + '掩蔽'.padEnd(8) + '高程'.padEnd(8) + '履带代价'.padEnd(10) + '不可通行%');
prof.forEach(p => {
  console.log(String(p.r).padEnd(5) + String(p.cov).padEnd(8) + String(p.el).padEnd(8) + String(p.mv).padEnd(10) + String(p.imp));
});

function group(lo, hi) {
  const ps = prof.filter(p => p.r >= lo && p.r <= hi);
  const avg = k => (ps.reduce((a, p) => a + p[k], 0) / ps.length).toFixed(3);
  return { cov: avg('cov'), el: avg('el'), mv: avg('mv'), imp: avg('imp') };
}

const red = group(2, 6);
const mid = group(9, 13);
const blue = group(16, 20);
console.log('\n== 部署带对比 ==');
console.log('区域'.padEnd(14) + '掩蔽'.padEnd(8) + '高程'.padEnd(8) + '履带代价'.padEnd(10) + '不可通行%');
[['红方部署 2-6', red], ['中场 9-13', mid], ['蓝方部署 16-20', blue]].forEach(([name, g]) => {
  console.log(name.padEnd(14) + String(g.cov).padEnd(8) + String(g.el).padEnd(8) + String(g.mv).padEnd(10) + String(g.imp));
});
console.log('\n差值（蓝-红）: 掩蔽 ' + (blue.cov - red.cov).toFixed(3) + '  高程 ' + (blue.el - red.el).toFixed(2) + '  履带代价 ' + (blue.mv - red.mv).toFixed(2));

const fs = require('fs');
const path = require('path');
const out = path.join('data', 'eval', 'terrain-' + Date.now() + '.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ runs: RUNS, size: SIZE, map: MAP, profile: prof, red, mid, blue }, null, 1), 'utf8');
console.log('\n已写入 ' + out);