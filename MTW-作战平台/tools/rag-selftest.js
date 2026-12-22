/* RAG 服务自检：临时库 + 随机端口，验证检索与入库。 */
'use strict';
const os = require('os');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const tmp = path.join(os.tmpdir(), 'agent-kb-' + Date.now() + '.jsonl');
process.env.AGENT_KB = tmp;

const srv = require('../agent-server/server.js');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  → ' + extra : '')); }
}

(async () => {
  console.log('== 索引与切块 ==');
  ok('空库可用', srv.loadKB(tmp) === 0);

  const longText = [
    '排的进攻战斗通常区分为冲击前、冲击和纵深战斗三个阶段。',
    '红队应当提出替代方案，检验既有假设，避免群体思维。',
    'The platoon attacks as part of the company; squad columns move under overwatch.',
    'Взвод обороняется на позиции, организуя систему огня и инженерные заграждения.'
  ].join('\n');
  const chunks = srv.chunkText(longText, 80);
  ok('长文本被切块', chunks.length >= 2, chunks.length);

  const recs = [];
  chunks.forEach((t, i) => recs.push({ id: 'docA#' + i, source: 'docA', page: 1, text: t }));
  recs.push({ id: 'docB#0', source: 'docB', page: 2, text: '红队提出替代方案，检验计划假设，识别敌军最强反击方向。' });
  ok('写入成功', srv.appendChunks(recs) === recs.length);

  console.log('== BM25 ==');
  const h1 = srv.search('红队 替代方案', 3);
  ok('中文命中', h1.length >= 1 && /红队/.test(h1[0].text), JSON.stringify(h1.map(x => x.id)));
  const h2 = srv.search('platoon attack overwatch', 3);
  ok('英文命中', h2.length >= 1, JSON.stringify(h2.map(x => x.id)));
  const h3 = srv.search('взвод оборона', 3);
  ok('俄文命中', h3.length >= 1, JSON.stringify(h3.map(x => x.id)));
  ok('检索有分数', h1.length > 0 && typeof h1[0].score === 'number');

  console.log('== HTTP ==');
  const server = srv.createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;

  let res = await fetch(base + '/health');
  let j = await res.json();
  ok('/health', res.ok && j.ok && j.chunks === recs.length, JSON.stringify(j));

  res = await fetch(base + '/rag/query?q=' + encodeURIComponent('红队') + '&k=2');
  j = await res.json();
  ok('/rag/query 返回 hits', Array.isArray(j.hits) && j.hits.length >= 1);

  res = await fetch(base + '/rag/ingest', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'docC', page: 9, text: '营长应保留预备队，用于反冲击和恢复态势。' })
  });
  j = await res.json();
  ok('/rag/ingest 入库', res.ok && j.added >= 1, JSON.stringify(j));

  res = await fetch(base + '/rag/query?q=' + encodeURIComponent('预备队') + '&k=3');
  j = await res.json();
  ok('入库后可检索', j.hits.some(h => h.source === 'docC'));

  console.log('== DRL ==');
  res = await fetch(base + '/drl/spec');
  j = await res.json();
  ok('/drl/spec 动作表', res.ok && j.actions.indexOf('attack') >= 0 && j.schema === 'mtw-drl/1', JSON.stringify(j.actions));

  const postStep = async (obs) => {
    const r = await fetch(base + '/drl/step', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ obs })
    });
    return r.json();
  };
  const mk = (u, e, mission) => ({ schema: 'mtw-drl/1', turn: 1, side: 0, level: 'PLT', map: { cols: 30, rows: 22 }, units: u, enemies: e, mission: mission || null });

  let step = await postStep(mk(
    [{ uid: 1, c: 5, r: 5, hp: 100, mp: 6, cat: 'ARM', rng: 8 }],
    [{ uid: 9, c: 8, r: 6, hp: 100, cat: 'ARM' }]
  ));
  ok('射程内 → attack', step.actions[0] && step.actions[0].type === 'attack', JSON.stringify(step.actions));

  step = await postStep(mk(
    [{ uid: 1, c: 5, r: 5, hp: 100, mp: 6, cat: 'ARM', rng: 3 }],
    [{ uid: 9, c: 25, r: 18, hp: 100, cat: 'ARM' }]
  ));
  ok('射程外 → move', step.actions[0] && step.actions[0].type === 'move', JSON.stringify(step.actions));

  step = await postStep(mk(
    [{ uid: 1, c: 5, r: 5, hp: 100, mp: 6, cat: 'ARM', rng: 8 }],
    [{ uid: 9, c: 8, r: 6, hp: 100, cat: 'ARM' }],
    { task: 'defend' }
  ));
  ok('防御任务 → defend', step.actions[0] && step.actions[0].type === 'defend', JSON.stringify(step.actions));

  ok('启发式策略可直调', srv.heuristicPolicy({ units: [], enemies: [] }).actions.length === 0);

  server.close();
  fs.unlinkSync(tmp);
  console.log('\n通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });