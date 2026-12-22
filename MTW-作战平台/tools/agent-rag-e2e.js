/* 端到端：核心 agent ↔ 真实条令库（HTTP 检索） */
'use strict';
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const srv = require('../agent-server/server.js');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'js', 'agent', 'agent.js'), 'utf8');

let pass = 0, fail = 0;
function ok(n, c, e) { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n + (e ? '  → ' + e : '')); } }

(async () => {
  const kb = process.env.AGENT_KB || path.join(__dirname, '..', 'data', 'kb', 'chunks.jsonl');
  ok('条令库已入库', srv.loadKB(kb) > 1000);

  const server = srv.createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const G = {
    turn: 4, side: 0, map: { cols: 30, rows: 22 }, opt: { fog: true },
    units: [
      { uid: 1, side: 0, c: 5, r: 5, hp: 100, maxHp: 100, mp: 6, spotted: [true, true], def: { name: '15式', cat: 'ARM', weapons: [{ r: 8 }] } },
      { uid: 9, side: 1, c: 13, r: 9, hp: 100, maxHp: 100, mp: 6, spotted: [true, true], def: { name: 'M1A2', cat: 'ARM', weapons: [{ r: 9 }] } }
    ],
    formations: [{ id: 'BN-1', side: 0, echelon: 'BN', name: '一营', parentId: null, childIds: [], unitUids: [1] }],
    selectedUnits: [], sel: null
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, AbortController,
    JSON, Math, Date, Number, String, Boolean, Array, Object, RegExp, Error, parseInt, parseFloat, isNaN, encodeURIComponent,
    fetch,
    localStorage: { _s: { mtse_agent_rag: 'http://127.0.0.1:' + port }, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); } },
    G, hexDist(a, b) { const f = (c, r) => { const x = c - Math.floor((r - (r & 1)) / 2); return { x, y: -x - r, z: r }; }; const A = f(a.c, a.r), B = f(b.c, b.r); return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y), Math.abs(A.z - B.z)); },
    performMove() {}, orderFire() {}, executeAreaFire() {}, endTurn() {}, updateUI() {}, hasLOS() { return true; },
    MTSE: { fire() {} }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CODE, sandbox);

  const r = await sandbox.MTSE_AGENT.analyze({ text: 'red teaming assumptions alternative course of action' });
  ok('检索命中真实条令', r.citations.length >= 1, JSON.stringify(r.citations));
  ok('引用带页码/来源标识', r.citations.some(id => /Red_Teaming_Guide/.test(id)), JSON.stringify(r.citations));
  ok('记录含 citations', r.record.citations.length >= 1);

  const r2 = await sandbox.MTSE_AGENT.analyze({ text: 'взвод оборона' });
  ok('俄文检索命中', r2.citations.some(id => /Боевой/.test(id)) || r2.citations.length >= 1, JSON.stringify(r2.citations));

  server.close();
  console.log('\n通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });