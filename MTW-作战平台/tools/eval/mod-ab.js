/* ============================================================
 * mod A/B 验证：同一 seed 下对比"裸内核"与"加载某 mod"的结果
 *
 *   node tools/eval/mod-ab.js --mod tank-damage --runs 10
 *   node tools/eval/mod-ab.js --mod true-range --runs 10 --dist 8 --verbose
 *
 * 判定"通过"的最低条件：
 *   1. mod 文件确实被加载（loaded 里出现 mods/<id>/mod.js）
 *   2. 加载与运行都不抛异常
 *   3. 指标变化只出现在该 mod 声称的范围内（人工比对）
 * ============================================================ */
'use strict';

const env = require('./../headless/env.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}

const MOD = arg('mod', '');
const RUNS = Number(arg('runs', 10));
const DIST = Number(arg('dist', 8));
const VERBOSE = process.argv.includes('--verbose');
if (!MOD) { console.log('用法: node tools/eval/mod-ab.js --mod <id> [--runs N] [--dist 格数]'); process.exit(1); }

function findLine(e, G, dist) {
  const passable = (c, r) => {
    const cell = G.map.cells[r] && G.map.cells[r][c];
    if (!cell) return false;
    const t = e.run('TERRAIN')[cell.t];
    return !!t && isFinite(t.mv[0]);
  };
  const hasLOS = e.run('hasLOS');
  for (let r = 2; r < G.map.rows - 2; r++) {
    for (let c = 2; c + dist < G.map.cols - 2; c++) {
      let ok = true;
      for (let k = 0; k <= dist && ok; k++) ok = passable(c + k, r);
      if (!ok) continue;
      try { if (hasLOS({ c, r }, { c: c + dist, r })) return [{ c, r }, { c: c + dist, r }]; } catch (err) { }
    }
  }
  return null;
}

function runOne(mods, seed) {
  const e = env.createEnv({ seed, mods });
  const G = e.newGame({ seed, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
  const line = findLine(e, G, DIST);
  const loaded = (e.loaded || []).filter(x => x.indexOf('mods/') >= 0);
  const range = e.run('DEF_BY_ID["us_m1a2sep3"].weapons[0].r');

  if (!line) return { seed, noLine: true, loaded, range };

  const pool = e.run('G.units').filter(u => !u.dead && u.def.cat === 'ARM');
  const blue = pool.filter(u => u.side === 0).slice(0, 4);
  const red = pool.filter(u => u.side === 1).slice(0, 4);
  blue.forEach((u, i) => { u.c = line[0].c; u.r = line[0].r + (i % 2); u.facing = 0; });
  red.forEach((u, i) => { u.c = line[1].c; u.r = line[1].r + (i % 2); u.facing = 3; });

  const resolveShot = e.run('resolveShot');
  const all = blue.concat(red);
  const hp0 = all.reduce((a, u) => a + u.hp, 0);
  let shots = 0, hits = 0, blocked = 0, rounds = 0;

  while (rounds < 20) {
    const alive = all.filter(u => !u.dead);
    if (alive.filter(u => u.side === 0).length === 0 || alive.filter(u => u.side === 1).length === 0) break;
    for (const u of alive) {
      const gi = u.def.weapons.findIndex(w => w.t === 'cannon');
      if (gi < 0) continue;
      const foe = alive.find(t => t.side !== u.side && !t.dead);
      if (!foe) continue;
      u.fired = u.def.weapons.map(() => 0);
      u.mainGunFired = false;
      u.reload = 0;
      u.ammo = u.def.weapons.map(w => w.ammo || 30);
      u.sup = 0;
      const r = resolveShot(u, foe, gi, null);
      if (r && r.ok) { shots++; hits += r.hits; blocked += r.blocked; }
    }
    rounds++;
  }

  const hp1 = all.filter(u => !u.dead).reduce((a, u) => a + u.hp, 0);
  return { seed, loaded, range, rounds, shots, hits, blocked, dead: all.filter(u => u.dead).length, hp0, hp1 };
}

const base = [], mod = [];
for (let i = 1; i <= RUNS; i++) {
  base.push(runOne([], 1000 + i));
  mod.push(runOne([MOD], 1000 + i));
}

function avg(a, k) { return a.reduce((s, x) => s + (x[k] || 0), 0) / a.length; }
const loadedCount = mod.filter(x => (x.loaded || []).length).length;

console.log('mod: ' + MOD + '   样本 ' + RUNS + ' 个 seed   间距 ' + DIST + ' 格');
console.log('加载成功: ' + loadedCount + '/' + RUNS + (mod[0] && mod[0].loaded ? '  (' + mod[0].loaded.join(',') + ')' : ''));
console.log('');
console.log('指标'.padEnd(14) + '裸内核'.padEnd(12) + '加载后'.padEnd(12) + '差异');
for (const [k, label] of [['range', '主炮射程(格)'], ['rounds', '平均回合'], ['shots', '射击数'], ['hits', '命中数'], ['blocked', '被拦截数'], ['dead', '击毁数'], ['hp1', '剩余总血量']]) {
  const b = avg(base, k), m = avg(mod, k);
  const d = m - b;
  console.log(label.padEnd(14) + b.toFixed(2).padEnd(12) + m.toFixed(2).padEnd(12) + (Math.abs(d) < 1e-9 ? '无变化' : (d > 0 ? '+' : '') + d.toFixed(2)));
}
if (VERBOSE) for (const x of mod.slice(0, 3)) console.log('  seed ' + x.seed + ' 射击 ' + x.shots + ' 命中 ' + x.hits + ' 击毁 ' + x.dead);