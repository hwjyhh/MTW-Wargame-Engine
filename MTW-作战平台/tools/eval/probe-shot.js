/* 探针：列出可用单位 id，并打印一次 resolveShot 的返回，用于排查评估脚本 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 7 });
const G = e.newGame({ seed: 7, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const ids = e.run('Object.keys(DEF_BY_ID)');
console.log('装甲单位 id:');
console.log(ids.filter(x => /m1a2|t90|ztz|t72|99a/.test(x)).join(', '));
console.log('可用地形关键字:', e.run('TERRAIN').slice(0, 3).map(t => t.id).join(','));
console.log('G.map.cells[10][10]:', JSON.stringify(G.map.cells[10][10]));
const defById = id => e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
const sh = (() => { const d = defById('us_m1a2sep3'); return {
  uid: 1, side: 0, def: d, c: 5, r: 10, facing: 0, hp: d.men, maxHp: d.men, mp: d.mp, sup: 0, morale: d.mor,
  ammo: d.weapons.map(w => w.ammo || 30), fired: d.weapons.map(() => 0), jammedBands: new Set(),
  mainGunFired: false, reload: 0, apsShots: 2, dead: false }; })();
const tg = (() => { const d = defById('ru_t90m'); return {
  uid: 2, side: 1, def: d, c: 25, r: 10, facing: 3, hp: d.men, maxHp: d.men, mp: d.mp, sup: 0, morale: d.mor,
  ammo: d.weapons.map(w => w.ammo || 30), fired: d.weapons.map(() => 0), jammedBands: new Set(),
  mainGunFired: false, reload: 0, apsShots: 2, dead: false }; })();
const gi = sh.def.weapons.findIndex(w => w.t === 'cannon');
console.log('主炮索引', gi, sh.def.weapons.map(w => w.n + '/' + w.t).join(' | '));
const res = e.run('resolveShot')(sh, tg, gi, null);
console.log('射击结果:', JSON.stringify({ ok: res.ok, msg: res.msg, hits: res.hits, eff: res.effectiveHits, p: res.p, dist: res.dist, face: res.hitFacing }));
console.log('hemDist', e.run('hexDist')(sh, tg), '射程', sh.def.weapons[gi].r);
console.log('hasLOS', e.run('hasLOS')(sh, tg));