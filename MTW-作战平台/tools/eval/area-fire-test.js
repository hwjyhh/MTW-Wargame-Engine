/* 面杀伤命中率自检：同一门迫击炮对同一群目标，修正前后命中数对比 */
'use strict';
const env = require('./../headless/env.js');

function trial(seed) {
  const e = env.createEnv({ seed });
  const G = e.newGame({ seed, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
  const exec = e.run('executeAreaFire');
  const recalc = e.run('recalcVisibility');
  const units = e.run('G.units');

  const shooter = units.find(u => u.def.id === 'us_m120') || units.find(u => u.def.cat === 'ARTY');
  if (!shooter) return null;
  const foes = units.filter(u => u.side !== shooter.side && !u.dead).slice(0, 6);
  if (!foes.length) return null;

  // 把目标聚到射击点周围 7 格内
  const cx = 12, cy = 10;
  foes.forEach((u, i) => { u.c = cx + (i % 3) - 1; u.r = cy + Math.floor(i / 3); });
  shooter.c = cx; shooter.r = cy - 6;
  recalc();

  const wIdx = shooter.def.weapons.findIndex(w => w.t === 'mortar' || w.t === 'howitzer');
  if (wIdx < 0) return null;
  shooter.ammo[wIdx] = 99;

  let hits = 0, shots = 0;
  for (let i = 0; i < 40; i++) {
    shooter.fired = shooter.def.weapons.map(() => 0);
    shooter.rangedUsedThisTurn = false;
    shooter.ammo[wIdx] = 99;
    foes.forEach(u => { if (!u.dead) u.hp = u.maxHp; });
    const hp0 = foes.reduce((a, u) => a + (u.dead ? 0 : u.hp), 0);
    exec(shooter, { c: cx, r: cy }, [wIdx], 'fire');
    const hp1 = foes.reduce((a, u) => a + (u.dead ? 0 : u.hp), 0);
    shots++;
    if (hp1 < hp0) hits++;
  }
  return { hitRate: hits / shots, gun: shooter.def.weapons[wIdx].n };
}

const r = trial(2001);
console.log(r ? ('迫击炮 ' + r.gun + '：中心点射击造成伤害的比例 = ' + (r.hitRate * 100).toFixed(0) + '%') : '未找到间接火力单位');
console.log('注：这是"至少命中一个目标"的比例；间接火力已改为按 CEP 表计算落点概率（core/data-cep.js）');