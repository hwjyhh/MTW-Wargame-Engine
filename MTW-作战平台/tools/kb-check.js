/* 检查入库结果：各来源块数 + 三语检索抽样。 */
'use strict';
const path = require('path');
const srv = require('../agent-server/server.js');

const kb = process.env.AGENT_KB || path.join(__dirname, '..', 'data', 'kb', 'chunks.jsonl');
const n = srv.loadKB(kb);
console.log('总块数:', n);

const bySource = {};
srv.chunks.forEach(c => { bySource[c.source] = (bySource[c.source] || 0) + 1; });
Object.entries(bySource).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log('  ' + v + '  ' + k));

const queries = [
  ['red teaming definition assumptions', 2],
  ['взвод оборона позиция', 2],
  ['platoon attack squads overwatch', 2],
  ['预备队 反冲击', 2]
];
queries.forEach(([q, k]) => {
  const hits = srv.search(q, k);
  console.log('\n查询:', q, '→', hits.length, '条');
  hits.forEach(h => console.log('  [' + h.score + '] ' + h.id + ' | ' + h.text.replace(/\s+/g, ' ').slice(0, 90)));
});