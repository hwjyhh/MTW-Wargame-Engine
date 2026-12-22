/* ============================================================
 * 无头自检：Node 里加载 js/agent/agent.js，用假 G / 假 fetch
 * 验证 观察→检索→规划→校验→执行→留痕 + 跨回合记忆。
 * 用法：node tools/agent-selftest.js
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'js', 'agent', 'agent.js'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  → ' + extra : '')); }
}

function cube(c, r) {
  const x = c - Math.floor((r - (r & 1)) / 2);
  return { x, y: -x - r, z: r };
}
function hexDist(a, b) {
  const A = cube(a.c, a.r), B = cube(b.c, b.r);
  return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y), Math.abs(A.z - B.z));
}

function makeG() {
  const units = [
    { uid: 101, side: 0, c: 5, r: 5, hp: 90, maxHp: 100, mp: 6, stance: 'defense', dead: false,
      spotted: [true, true], def: { name: '15式', cat: 'ARM', ew: { jam: 0 }, weapons: [{ n: '105炮', r: 8, t: 'gun' }] } },
    { uid: 102, side: 0, c: 6, r: 5, hp: 80, maxHp: 100, mp: 5, stance: 'defense', dead: false,
      spotted: [true, true], def: { name: '04A', cat: 'IFV', ew: { jam: 0 }, weapons: [{ n: '30炮', r: 5, t: 'gun' }] } },
    { uid: 103, side: 0, c: 4, r: 6, hp: 70, maxHp: 100, mp: 6, stance: 'defense', dead: false,
      spotted: [true, true], def: { name: '侦察车', cat: 'RECON', ew: { jam: 6 }, weapons: [{ n: '雷达', r: 6, t: 'gun' }] } },
    { uid: 201, side: 1, c: 12, r: 8, hp: 100, maxHp: 100, mp: 6, stance: 'defense', dead: false,
      spotted: [true, true], def: { name: 'M1A2', cat: 'ARM', ew: { jam: 0 }, weapons: [{ n: '120炮', r: 9, t: 'gun' }] } },
    { uid: 202, side: 1, c: 20, r: 15, hp: 100, maxHp: 100, mp: 6, stance: 'defense', dead: false,
      spotted: [false, true], def: { name: 'M113', cat: 'APC', ew: { jam: 0 }, weapons: [{ n: '12.7', r: 3, t: 'mg' }] } }
  ];
  const formations = [
    { id: 'BN-1', side: 0, echelon: 'BN', name: '一营', parentId: null, childIds: ['CO-2'], unitUids: [] },
    { id: 'CO-2', side: 0, echelon: 'CO', name: '二连', parentId: 'BN-1', childIds: ['PLT-3'], unitUids: [101] },
    { id: 'PLT-3', side: 0, echelon: 'PLT', name: '三排', parentId: 'CO-2', childIds: [], unitUids: [102] }
  ];
  return {
    turn: 3, side: 0, map: { cols: 30, rows: 22 }, opt: { fog: true },
    units, formations, selectedUnits: [units[0]], sel: units[0], spectrumLoad: [0, 0]
  };
}

function load(opts) {
  opts = opts || {};
  const state = {
    moves: [], fires: [], areas: [], recons: [], jams: [], hacks: [], forts: [],
    ended: false, events: [], ragCalls: 0, llmCalls: 0, lastBody: null
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, AbortController, Promise,
    JSON, Math, Date, Number, String, Boolean, Array, Object, RegExp, Error,
    parseInt, parseFloat, isNaN, encodeURIComponent,
    localStorage: {
      _s: {},
      getItem(k) { return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null; },
      setItem(k, v) { this._s[k] = String(v); }
    },
    G: makeG(),
    hexDist,
    reachableCells(u) {
      const out = [];
      for (let dc = -2; dc <= 2; dc++) for (let dr = -2; dr <= 2; dr++) {
        const c = u.c + dc, r = u.r + dr;
        if (c >= 0 && r >= 0 && c < 30 && r < 22) out.push({ c, r });
      }
      return out;
    },
    performMove(u, t) { state.moves.push({ uid: u.uid, c: t.c, r: t.r }); return true; },
    orderFire(s, t, idx) { state.fires.push({ uid: s.uid, target: t.uid, idx }); return true; },
    executeAreaFire(s, t, idx) { state.areas.push({ uid: s.uid, c: t.c, r: t.r }); return true; },
    executeEWRecon(u, c, r) { state.recons.push({ uid: u.uid, c, r }); return true; },
    executeJamming(u, c, r, band) { state.jams.push({ uid: u.uid, c, r, band }); return true; },
    executeHack(u, c, r) { state.hacks.push({ uid: u.uid, c, r }); return true; },
    engineerFortify(u) { state.forts.push(u.uid); return true; },
    endTurn() { state.ended = true; },
    updateUI() {},
    hasLOS() { return true; },
    MTSE: { fire(name) { state.events.push(name); } },
    fetch: async (url, init) => {
      if (String(url).indexOf('/drl/step') >= 0) {
        state.drlCalls = (state.drlCalls || 0) + 1;
        return { ok: true, json: async () => ({
          policy: 'heuristic',
          actions: opts.drlActions || [{ type: 'move', target: { c: 7, r: 7 }, units: [101] }]
        }) };
      }
      if (String(url).indexOf('/rag/query') >= 0) {
        state.ragCalls++;
        if (opts.ragDown) throw new Error('ECONNREFUSED');
        return { ok: true, json: async () => ({ hits: [
          { id: 'ATP3-21.8#4.12', text: '排应以火力与机动结合逐次跃进', source: 'ATP 3-21.8', page: 4, score: 0.82 },
          { id: 'RTG2013#2.3', text: '红队应提出替代方案并检验假设', source: 'Red Teaming Guide', page: 2, score: 0.71 }
        ] }) };
      }
      state.llmCalls++;
      if (init && init.body) { try { state.lastBody = JSON.parse(init.body); } catch (e) {} }
      if (opts.llmDown) throw new Error('LLM down');
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(opts.llmPlan || {}) } }] }) };
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CODE, sandbox, { filename: 'agent.js' });
  return { sandbox, api: sandbox.MTSE_AGENT, G: sandbox.G, state };
}

(async function main() {
  console.log('== A. 规则回退（无 LLM） ==');
  let env = load({});
  env.api.saveCfg({ ragUrl: 'http://127.0.0.1:9999', mode: 'suggest', level: 'BN' });
  ok('接口已挂载', !!env.api && env.api.version === '0.1.0');
  ok('编制树', JSON.stringify(env.api.tree(0)).indexOf('CO-2') >= 0);

  let r = await env.api.analyze();
  ok('分析走规则回退', r.source === 'rules', r.source);
  ok('分析不执行', r.executed.length === 0);
  ok('检索被调用', env.state.ragCalls > 0, env.state.ragCalls);
  ok('检索命中进依据', r.citations.length === 2, JSON.stringify(r.citations));
  ok('决策留痕', env.api.log().length >= 1);
  ok('事件不抛错', env.state.events.length >= 1);

  r = await env.api.ask('把二连移到(12,8)', { execute: true });
  ok('坐标解析为移动', r.commands.length === 1 && r.commands[0].action === 'move', JSON.stringify(r.commands));
  ok('移动被执行', env.state.moves.length === 1 && env.state.moves[0].c === 12, JSON.stringify(env.state.moves));
  ok('执行结果 ok', r.executed[0] && r.executed[0].ok === true);

  r = await env.api.ask('攻击(12,8)', { execute: true });
  ok('坐标+攻击词 → attack', r.commands.length === 1 && r.commands[0].action === 'attack', JSON.stringify(r.commands));
  ok('开火被调用', env.state.fires.length >= 1, JSON.stringify(env.state.fires));

  console.log('== A2. 新增动作：侦察 / 电子战 / 防御 ==');
  env.G.selectedUnits = [];
  r = await env.api.ask('侦察(12,8)', { execute: true });
  ok('侦察 → recon', r.commands[0] && r.commands[0].action === 'recon', JSON.stringify(r.commands));
  ok('电子侦察被调用（侦察车）', env.state.recons.length === 1 && env.state.recons[0].uid === 103, JSON.stringify(env.state.recons));

  r = await env.api.ask('干扰(12,8)', { execute: true });
  ok('干扰 → ew', r.commands[0] && r.commands[0].action === 'ew', JSON.stringify(r.commands));
  ok('干扰被执行', env.state.jams.length === 1, JSON.stringify(env.state.jams));

  env.G.selectedUnits = [env.G.units[0]];
  r = await env.api.ask('转入防守', { execute: true });
  ok('防守 → defend', r.commands[0] && r.commands[0].action === 'defend', JSON.stringify(r.commands));
  ok('姿态已转防御', env.G.units[0].stance === 'defense');

  console.log('== A3. 跨回合记忆 ==');
  ok('记忆有记录', env.api.memory().length >= 4, env.api.memory().length);
  ok('记忆含回合号', env.api.memory().every(m => typeof m.turn === 'number'));
  env.G.turn = 4;
  const rp = await env.api.replan();
  ok('回合变化可重规划', !!rp && rp.executed.length >= 1, rp && JSON.stringify(rp.executed));
  env.api.clearMemory();
  ok('可清空记忆', env.api.memory().length === 0);

  env = load({ ragDown: true });
  env.api.saveCfg({ ragUrl: 'http://127.0.0.1:9999' });
  r = await env.api.analyze();
  ok('RAG 挂了不崩', !!r && r.source === 'rules');
  ok('RAG 挂了依据为空', r.citations.length === 0);

  console.log('== B. LLM 规划 ==');
  env = load({
    llmPlan: {
      reply: '二连沿东侧推进', analysis: '敌在(12,8)一线', intent: 'order',
      commands: [{ action: 'move', target: { c: 12, r: 8 } }, { action: 'nuke', target: { c: 1, r: 1 } }],
      missions: [{ to: 'PLT-3', task: 'attack', ao: { c: 12, r: 8 } }],
      citations: ['ATP3-21.8#4.12'], confidence: 0.77
    }
  });
  env.api.saveCfg({ ragUrl: 'http://127.0.0.1:9999', mode: 'execute' });
  env.sandbox.localStorage.setItem('mtse_llm_endpoint', 'http://x/chat');
  env.sandbox.localStorage.setItem('mtse_llm_key', 'sk-test');

  r = await env.api.ask('二连向东推进并占领(12,8)', { execute: true });
  ok('走 LLM', r.source === 'llm', r.source);
  ok('白名单驳回非法动作', r.rejected.length === 1 && r.rejected[0].action === 'nuke', JSON.stringify(r.rejected));
  ok('合法指令仅一条', r.commands.length === 1);
  ok('只执行合法指令', env.state.moves.length === 1);
  ok('模型引用被采纳', r.citations[0] === 'ATP3-21.8#4.12', JSON.stringify(r.citations));
  ok('mission 下发对象有效', r.missions[0].valid.ok === true);
  ok('日志含 mode=execute', env.api.log()[0].mode === 'execute');

  await env.api.ask('再向北推进(11,6)', { execute: true });
  ok('提示词带此前决策', !!env.state.lastBody && JSON.stringify(env.state.lastBody).indexOf('此前决策') >= 0);
  ok('记忆跨调用累积', env.api.memory().length >= 2);

  console.log('== C. Mission 协议 ==');
  const m1 = env.api.missions.make({ to: 'PLT-3', task: 'attack', ao: { c: 10, r: 9 } });
  ok('合法任务通过', env.api.missions.validate(m1).ok === true);
  const m2 = env.api.missions.make({ to: 'PLT-9', task: 'attack' });
  ok('不存在编队被拒', env.api.missions.validate(m2).ok === false);
  const m3 = env.api.missions.make({ to: 'PLT-3', task: 'nuke' });
  ok('非法任务类型被拒', env.api.missions.validate(m3).ok === false);

  console.log('== D. 日志导出 ==');
  const dump = JSON.parse(env.api.exportLog());
  ok('导出是合法 JSON 数组', Array.isArray(dump) && dump.length >= 1);
  ok('记录含 time/level', !!dump[0].ts && !!dump[0].level);

  console.log('== E. DRL 接口 ==');
  env = load({});
  env.api.saveCfg({ mode: 'execute' });
  const obs = env.api.drl.observation({ level: 'PLT' });
  ok('观测 schema 正确', obs.schema === 'mtw-drl/1');
  ok('观测含单位与射程', obs.units.length >= 1 && obs.units[0].rng > 0, JSON.stringify(obs.units[0]));
  ok('观测含敌方与地图', obs.enemies.length >= 1 && !!obs.map);
  ok('观测带合法动作表', Array.isArray(obs.legal_actions) && obs.legal_actions.indexOf('attack') >= 0);

  const ra = env.api.drl.apply([
    { type: 'move', target: { c: 7, r: 7 }, units: [101] },
    { type: 'nuke' }
  ], { execute: true });
  ok('DRL 动作被执行', env.state.moves.length === 1 && ra.executed[0].ok === true, JSON.stringify(ra.executed));
  ok('DRL 非法动作被拒', ra.rejected.length === 1 && ra.rejected[0].action === 'nuke');

  const rs = await env.api.drl.step({ level: 'PLT' });
  ok('drl.step 往返成功', !!rs && rs.commands.length === 1 && rs.policy === 'heuristic', JSON.stringify(rs && rs.commands));
  ok('DRL 决策入日志', rs.record.source === 'drl' && env.api.log().some(x => x.source === 'drl'));

  console.log('\n通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });