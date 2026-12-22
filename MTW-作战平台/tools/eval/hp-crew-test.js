/* 乘员数与结构耐久分离自检 */
'use strict';
const env = require('./../headless/env.js');
const e = env.createEnv({ seed: 1 });
const G = e.newGame({ seed: 1, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });

for (const id of ['us_m1a2sep3', 'us_m1a1fep', 'ru_t90m', 'cn_99a', 'ru_t72m']) {
  const u = G.units.find(x => x.def.id === id) || e.run('G.units').find(x => x.def.id === id);
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  console.log(id.padEnd(14) + ' 乘员 ' + String(d.men).padEnd(3) +
    ' 结构耐久 hpMax ' + String(d.hpMax).padEnd(5) +
    (u ? ' 场上 hp ' + u.hp : ''));
}