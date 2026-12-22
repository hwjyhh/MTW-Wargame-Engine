// 打印单位/武器/传感器对象的字段名
const env = require('./env.js');
const e = env.createEnv({ seed: 1 });
const d = e.run('UNIT_DEFS');
console.log('单位字段:', Object.keys(d[0]).join(', '));
console.log('武器字段:', Object.keys(d[0].weapons[0]).join(', '));
console.log('传感器字段:', Object.keys(d[0].sens).join(', '));
console.log('电子战字段:', Object.keys(d[0].ew).join(', '));
const w = e.run('WEAPON_LIB');
console.log('武器库条目数:', w.length, ' 单条字段:', Object.keys(w[0] || {}).join(', '));