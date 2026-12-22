/* 修正射击自检：连续对同一格齐射，观察命中率是否随修正上升 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 2001 });
const G = e.newGame({ seed: 2001, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const exec = e.run('executeAreaFire');
const recalc = e.run('recalcVisibility');
const units = e.run('G.units');

const shooter = units.find(u => u.side === 0 && u.def.weapons.some(w => w.t === 'howitzer' || w.t === 'mortar'));
const foes = units.filter(u => u.side !== shooter.side && !u.dead).slice(0, 4);
const cx = 12, cy = 10;
foes.forEach((u, i) => { u.c = cx + (i % 2) - 1; u.r = cy + Math.floor(i / 2); });
shooter.c = cx; shooter.r = cy - 6;
recalc();

const wIdx = shooter.def.weapons.findIndex(w => w.t === 'mortar' || w.t === 'howitzer');
console.log('炮：' + shooter.def.weapons[wIdx].n + '  目标 ' + foes.length + ' 个（聚在目标点周围）');
console.log('轮次  命中数  修正次数');
let hitsSoFar = 0;
for (let i = 1; i <= 6; i++) {
  shooter.fired = shooter.def.weapons.map(() => 0);
  shooter.rangedUsedThisTurn = false;
  shooter.ammo[wIdx] = 99;
  foes.forEach(u => { if (!u.dead) u.hp = u.maxHp; u.dead = false; });
  const hp0 = foes.reduce((a, u) => a + u.hp, 0);
  exec(shooter, { c: cx, r: cy }, [wIdx], 'fire');
  const hp1 = foes.reduce((a, u) => a + u.hp, 0);
  const hit = hp1 < hp0 ? 1 : 0;
  hitsSoFar += hit;
  const adj = shooter._artyAdjust ? shooter._artyAdjust.n : 0;
  console.log(String(i).padEnd(6) + String(hit ? '命中' : '未中').padEnd(8) + adj);
}
console.log('六轮累计命中 ' + hitsSoFar + ' 次');