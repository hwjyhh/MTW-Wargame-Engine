/* 对比：榴弹炮 vs 火箭炮 对同一目标群的首轮命中率 */
'use strict';
const env = require('./../headless/env.js');

function trial(shooterId, seed) {
  const e = env.createEnv({ seed });
  const G = e.newGame({ seed, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
  const units = e.run('G.units');
  const shooter = units.find(u => u.def.id === shooterId);
  if (!shooter) return null;
  const wIdx = shooter.def.weapons.findIndex(w => ['howitzer', 'mortar', 'mlrs'].includes(w.t));
  if (wIdx < 0) return null;
  const w = shooter.def.weapons[wIdx];
  const foes = units.filter(u => u.side !== shooter.side && !u.dead).slice(0, 4);
  const cx = 14, cy = 10;
  foes.forEach((u, i) => { u.c = cx + (i % 2) - 1; u.r = cy + Math.floor(i / 2); });
  shooter.c = cx; shooter.r = cy - 5;
  e.run('recalcVisibility')();

  let hitRounds = 0;
  const N = 60;
  for (let i = 0; i < N; i++) {
    shooter.fired = shooter.def.weapons.map(() => 0);
    shooter.rangedUsedThisTurn = false;
    shooter.ammo = shooter.def.weapons.map(x => x.ammo || 100);
    shooter._artyAdjust = null;              // 只看首轮，排除修正加成
    foes.forEach(u => { u.hp = u.maxHp || u.def.men; u.dead = false; });
    const hp0 = foes.reduce((a, u) => a + u.hp, 0);
    e.run('executeAreaFire')(shooter, { c: cx, r: cy }, [wIdx], 'fire');
    const hp1 = foes.reduce((a, u) => a + u.hp, 0);
    if (hp1 < hp0) hitRounds++;
  }
  return { name: shooter.def.name, weapon: w.n, type: w.t, rate: hitRounds / N };
}

for (const id of ['us_m109a7', 'us_himars', 'ru_bm21', 'cn_phl03']) {
  const r = trial(id, 2001);
  console.log(r ? (r.name.padEnd(22) + r.weapon.padEnd(22) + '首轮命中率 ' + (r.rate * 100).toFixed(0) + '%')
                : (id + ' 不存在或无间接火力'));
}