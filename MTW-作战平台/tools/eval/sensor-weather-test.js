/* 各天气下传感器的有效视距（格） */
'use strict';
const env = require('./../headless/env.js');

const units = ['us_m1a2sep3', 'us_m1a1fep', 'ru_t90m', 'cn_99a', 'ru_t72m'];
console.log('天气'.padEnd(10) + units.map(u => u.padEnd(16)).join(''));
for (const w of ['clear', 'haze', 'sandstorm', 'smoke', 'night']) {
  const e = env.createEnv({ seed: 1 });
  const G = e.newGame({ seed: 1, mapType: 'encounter', mapSize: 'medium', nat0: 'US', nat1: 'RU' });
  G.weather = w;
  const cells = [];
  for (const id of units) {
    const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
    const u = { def: d, side: 0, cat: d.cat, mob: d.mob, jamming: 0, sensorDown: 0, stance: 'attack' };
    cells.push(e.run('sensorRange')(u).toFixed(1).padEnd(16));
  }
  console.log(w.padEnd(10) + cells.join(''));
}