/* 评估环境自检：回合制与 WE-GO 的确定性、结构、tick 推进。 */
'use strict';
const sim = require('./sim.js');
const wego = require('./wego-sim.js');

let pass = 0, fail = 0;
function ok(n, c, e) { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n + (e ? '  → ' + e : '')); } }

const base = { seed: 7, turns: 6, victoryModes: ['annihilation', 'turnLimit'], turnLimit: 6 };
const a = sim.runGame(Object.assign({ mapSize: 'small', trace: true }, base));
const b = sim.runGame(Object.assign({ mapSize: 'small', trace: true }, base));
const c = sim.runGame(Object.assign({ mapSize: 'small', trace: true }, base, { seed: 8 }));

ok('结果结构完整', typeof a.turn === 'number' && Array.isArray(a.bySide) && a.bySide.length === 2);
ok('有决策轨迹', Array.isArray(a.trace) && a.trace.length >= 1);
ok('同种子可复现', JSON.stringify(a.bySide) === JSON.stringify(b.bySide) && a.fires === b.fires,
  JSON.stringify([a.bySide[0].hp, b.bySide[0].hp, a.fires, b.fires]));
ok('不同种子有差异', JSON.stringify(a.bySide) !== JSON.stringify(c.bySide) || a.fires !== c.fires);
ok('回合数受上限约束', a.turn <= 7, a.turn);

const w1 = wego.runWegoGame({ seed: 7, turns: 2, mapSize: 'small' });
const w2 = wego.runWegoGame({ seed: 7, turns: 2, mapSize: 'small' });
ok('WE-GO 可跑通', w1.engine === 'wego' && w1.rounds >= 1 && w1.ticks > 0, JSON.stringify([w1.rounds, w1.ticks]));
ok('WE-GO 同种子可复现', JSON.stringify(w1.bySide) === JSON.stringify(w2.bySide) && w1.ticks === w2.ticks,
  JSON.stringify([w1.bySide[0].hp, w2.bySide[0].hp, w1.ticks, w2.ticks]));
ok('WE-GO 双方都能下命令', w1.fires + w1.moves > 0 && w1.bySide.every(s => s.total > 0));

console.log('\n通过 ' + pass + '，失败 ' + fail);
process.exit(fail ? 1 : 0);