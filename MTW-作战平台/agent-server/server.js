/* ============================================================
 * 条令检索服务（零依赖 Node）
 *
 *   GET  /health
 *   GET  /rag/query?q=...&k=4      BM25 检索
 *   POST /rag/ingest                {source,page?,text} 或 {chunks:[...]}
 *   GET  /rag/stats
 *
 * 数据：data/kb/chunks.jsonl，每行 {id,source,page,text}
 * 启动：node agent-server/server.js [--port 8137]
 * ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const DEFAULT_KB = path.join(__dirname, '..', 'data', 'kb', 'chunks.jsonl');

let KB_PATH = process.env.AGENT_KB || DEFAULT_KB;
let CHUNKS = [];
let IDX = null;

/* ---------- 分词：英文词 + 中文单字/双字 ---------- */
function tokenize(s) {
  const out = [];
  const str = String(s || '').toLowerCase();
  const re = /[a-z0-9]+|[\u4e00-\u9fff]+|[\u0400-\u04ff]+/g;
  let m;
  while ((m = re.exec(str))) {
    const t = m[0];
    if (/^[a-z0-9]+$/.test(t)) {
      if (t.length > 1) out.push(t);
    } else if (/^[\u0400-\u04ff]+$/.test(t)) {
      if (t.length > 1) out.push(t);
    } else {
      for (let i = 0; i < t.length; i++) {
        out.push(t[i]);
        if (i + 1 < t.length) out.push(t[i] + t[i + 1]);
      }
    }
  }
  return out;
}

/* ---------- 索引 ---------- */
function buildIndex() {
  const df = new Map();
  const docs = CHUNKS.map(c => {
    const tf = new Map();
    const toks = tokenize(c.text + ' ' + (c.source || ''));
    toks.forEach(t => tf.set(t, (tf.get(t) || 0) + 1));
    tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1));
    return { chunk: c, tf, len: toks.length };
  });
  const avgdl = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length);
  IDX = { df, docs, avgdl, N: docs.length };
}

function loadKB(file) {
  KB_PATH = file || KB_PATH;
  CHUNKS = [];
  try {
    const raw = fs.readFileSync(KB_PATH, 'utf8');
    raw.split(/\r?\n/).forEach(line => {
      line = line.trim();
      if (!line) return;
      try { CHUNKS.push(JSON.parse(line)); } catch (e) {}
    });
  } catch (e) { CHUNKS = []; }
  buildIndex();
  return CHUNKS.length;
}

/* ---------- BM25 ---------- */
function search(q, k) {
  if (!IDX) buildIndex();
  k = Math.max(1, Math.min(50, +k || 4));
  const qt = tokenize(q);
  if (!qt.length || !IDX.N) return [];
  const k1 = 1.5, b = 0.75;
  const qset = [...new Set(qt)];
  const scored = IDX.docs.map(d => {
    let s = 0;
    qset.forEach(t => {
      const f = d.tf.get(t);
      if (!f) return;
      const n = IDX.df.get(t) || 0;
      const idf = Math.log(1 + (IDX.N - n + 0.5) / (n + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / (IDX.avgdl || 1)));
    });
    return { c: d.chunk, s };
  }).filter(x => x.s > 0);
  scored.sort((a, b2) => b2.s - a.s);
  return scored.slice(0, k).map(x => ({
    id: x.c.id, text: x.c.text, source: x.c.source || '', page: x.c.page || 0,
    score: +x.s.toFixed(4)
  }));
}

/* ---------- 切块与写入 ---------- */
function chunkText(text, size, overlap) {
  size = size || 600; overlap = overlap == null ? 80 : overlap;
  const clean = String(text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  const paras = clean.split(/\n+/);
  const out = [];
  let buf = '';
  for (const p of paras) {
    if (!p.trim()) continue;
    if ((buf + '\n' + p).length > size && buf) { out.push(buf.trim()); buf = buf.slice(-overlap) + '\n' + p; }
    else buf = buf ? buf + '\n' + p : p;
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(t => t.length > 15);
}

function appendChunks(recs) {
  const lines = recs.map(r => JSON.stringify(r)).join('\n') + '\n';
  fs.mkdirSync(path.dirname(KB_PATH), { recursive: true });
  fs.appendFileSync(KB_PATH, lines, 'utf8');
  loadKB(KB_PATH);
  return recs.length;
}

/* ---------- DRL 接口 ---------- */
const DRL_SPEC = {
  schema: 'mtw-drl/1',
  actions: ['move', 'attack', 'areafire', 'defend', 'stance', 'recon', 'retreat', 'ew', 'endturn'],
  action_shape: {
    type: '动作名，取自 actions',
    target: '{c,r} 六角坐标（move/attack/areafire/recon/ew 需要）',
    units: '[uid] 可选，限定执行单位',
    stance: 'defend 可带姿态值，默认 defense',
    mode: 'attack:attack|suppress；ew:jam|hack',
    band: 'ew 可选波段，默认 VHF'
  },
  reward_hint: '服务端只回动作，不回报奖励；奖励由外部训练环境按战损/推进/任务完成度计算',
  step_request: '{obs:{...}}',
  step_response: '{actions:[...], policy:"heuristic|forward", source:"..."}'
};

function cubeDist(a, b) {
  const f = (c, r) => { const x = c - Math.floor((r - (r & 1)) / 2); return { x, y: -x - r, z: r }; };
  const A = f(a.c, a.r), B = f(b.c, b.r);
  return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y), Math.abs(A.z - B.z));
}

/* 没有外部策略时的启发式：保持可训练闭环跑得通 */
function heuristicPolicy(obs) {
  obs = obs || {};
  const units = obs.units || [];
  const foes = obs.enemies || [];
  const mission = obs.mission || null;

  if (mission && mission.task === 'defend') {
    return { actions: [{ type: 'defend' }], policy: 'heuristic' };
  }
  if (mission && mission.task === 'recon' && foes.length) {
    return { actions: [{ type: 'recon', target: { c: foes[0].c, r: foes[0].r } }], policy: 'heuristic' };
  }
  let best = null;
  units.forEach(u => {
    foes.forEach(f => {
      const d = cubeDist(u, f);
      if (u.rng && d <= u.rng && (!best || d < best.d)) best = { u, f, d };
    });
  });
  if (best) {
    return {
      actions: [{ type: 'attack', target: { c: best.f.c, r: best.f.r }, units: [best.u.uid] }],
      policy: 'heuristic'
    };
  }
  let goal = mission && mission.ao ? mission.ao : null;
  if (!goal && foes.length) goal = { c: foes[0].c, r: foes[0].r };
  if (goal && units.length) {
    const u = units[0];
    const step = { c: u.c + Math.sign(goal.c - u.c), r: u.r + Math.sign(goal.r - u.r) };
    return { actions: [{ type: 'move', target: step, units: [u.uid] }], policy: 'heuristic' };
  }
  return { actions: [], policy: 'heuristic' };
}

async function stepPolicy(obs) {
  const target = process.env.AGENT_DRL_URL;
  if (!target) return heuristicPolicy(obs);
  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ obs })
    });
    if (!res.ok) throw new Error('policy HTTP ' + res.status);
    const j = await res.json();
    return { actions: j.actions || [], policy: 'forward', source: target };
  } catch (e) {
    const h = heuristicPolicy(obs);
    h.policy = 'heuristic';
    h.fallback_reason = e.message;
    return h;
  }
}

/* ---------- HTTP ---------- */
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  });
  res.end(body);
}

function createServer() {
  return http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { json(res, 204, {}); return; }
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/health') { json(res, 200, { ok: true, chunks: CHUNKS.length, kb: KB_PATH }); return; }
    if (u.pathname === '/rag/stats') {
      json(res, 200, { chunks: CHUNKS.length, terms: IDX ? IDX.df.size : 0, kb: KB_PATH });
      return;
    }
    if (u.pathname === '/rag/query') {
      const q = u.searchParams.get('q') || '';
      const k = u.searchParams.get('k') || 4;
      json(res, 200, { query: q, hits: search(q, k) });
      return;
    }
    if (u.pathname === '/rag/ingest' && req.method === 'POST') {
      let body = '';
      req.on('data', d => { body += d; if (body.length > 8e6) req.destroy(); });
      req.on('end', () => {
        let j;
        try { j = JSON.parse(body || '{}'); } catch (e) { json(res, 400, { error: 'bad json' }); return; }
        let recs = [];
        if (Array.isArray(j.chunks)) recs = j.chunks.filter(c => c && c.text).map((c, i) => ({
          id: c.id || ('ing-' + Date.now().toString(36) + '-' + i),
          source: c.source || 'ingest', page: c.page || 0, text: String(c.text)
        }));
        else if (j.text) {
          const src = j.source || 'ingest';
          chunkText(j.text).forEach((t, i) => recs.push({
            id: src.replace(/\W+/g, '_').slice(0, 24) + '#' + (j.page || 0) + '-' + i,
            source: src, page: j.page || 0, text: t
          }));
        }
        if (!recs.length) { json(res, 400, { error: 'empty' }); return; }
        const n = appendChunks(recs);
        json(res, 200, { ok: true, added: n, total: CHUNKS.length });
      });
      return;
    }
    if (u.pathname === '/drl/spec') { json(res, 200, DRL_SPEC); return; }
    if (u.pathname === '/drl/step' && req.method === 'POST') {
      let body = '';
      req.on('data', d => { body += d; if (body.length > 8e6) req.destroy(); });
      req.on('end', () => {
        let j;
        try { j = JSON.parse(body || '{}'); } catch (e) { json(res, 400, { error: 'bad json' }); return; }
        if (!j.obs) { json(res, 400, { error: 'missing obs' }); return; }
        stepPolicy(j.obs).then(out => {
          json(res, 200, { schema: 'mtw-drl/1', ts: Date.now(), policy: out.policy, actions: out.actions || [], fallback_reason: out.fallback_reason });
        }).catch(e => json(res, 500, { error: e.message }));
      });
      return;
    }
    json(res, 404, { error: 'not found' });
  });
}

if (require.main === module) {
  const argPort = (process.argv.indexOf('--port') >= 0) ? +process.argv[process.argv.indexOf('--port') + 1] : 0;
  const port = argPort || +process.env.AGENT_PORT || 8137;
  const n = loadKB(process.env.AGENT_KB || DEFAULT_KB);
  createServer().listen(port, () => {
    console.log('[agent-server] http://127.0.0.1:' + port + '  chunks=' + n);
  });
}

module.exports = { createServer, loadKB, search, chunkText, appendChunks, tokenize, heuristicPolicy, DRL_SPEC, get chunks() { return CHUNKS; } };