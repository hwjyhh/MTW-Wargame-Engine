/* ============================================================
 * mods/llm-ai/mod.js — 大模型指挥官 v2.0
 *
 * 相对 v1.0 的改动：
 *   1. 新增「自然语言指挥」：输入中文命令 → 大模型解析为结构化指令 →
 *      本地逐条校验执行；未配置 API / 请求失败时自动退回本地规则解析。
 *   2. 命令大幅扩充：选择、移动、框选移动、攻击移动、攻击单位/格点、
 *      区域火力、压制、防守/固守、姿态、侦察、撤退、上/下车、补给、
 *      电子战（干扰/侦察/诱饵/防护/反辐射/反炮兵/破译）、转向、结束回合。
 *   3. 框选移动：框选/多选部队后，一键点击地图目标格 → 编队就近落位，
 *      自动避让占用格、自动分配不同落点。
 *   4. 保留并增强原「自动战略」：AI 方每回合由大模型选择宏观战略，
 *      失败自动回退规则 AI。
 *
 * 依赖：MTSE Mod API、core/*、systems/*、ai/tactics.js
 * 配置：全部保存在 localStorage（mtse_llm_*），不上传。
 * ============================================================ */
(function () {
  'use strict';
  if (!window.MTSE) { console.warn('[llm-ai] MTSE 未就绪'); return; }

  /* ============================================================
   * 1. 配置
   * ============================================================ */
  const LS = {
    ep:      'mtse_llm_endpoint',
    key:     'mtse_llm_key',
    model:   'mtse_llm_model',
    temp:    'mtse_llm_temp',
    max:     'mtse_llm_max',
    enabled: 'mtse_llm_enabled',
    useLLM:  'mtse_llm_nl'
  };

  const CFG = {
    endpoint: localStorage.getItem(LS.ep)    || 'https://api.openai.com/v1/chat/completions',
    apiKey:   localStorage.getItem(LS.key)   || '',
    model:    localStorage.getItem(LS.model) || 'gpt-4o-mini',
    temp:     parseFloat(localStorage.getItem(LS.temp) || '0.2') || 0.2,
    maxTok:   parseInt(localStorage.getItem(LS.max) || '1200', 10) || 1200,
    enabled:  localStorage.getItem(LS.enabled) === '1',       // 自动战略（AI 方接管）
    useLLM:   localStorage.getItem(LS.useLLM) !== '0',        // 自然语言是否用大模型
    timeoutMs: 30000,
    thinking: false,
    lastPlan: null,
    lastReply: '',
    history: []
  };

  function saveCfg() {
    localStorage.setItem(LS.ep, CFG.endpoint);
    localStorage.setItem(LS.key, CFG.apiKey);
    localStorage.setItem(LS.model, CFG.model);
    localStorage.setItem(LS.temp, String(CFG.temp));
    localStorage.setItem(LS.max, String(CFG.maxTok));
    localStorage.setItem(LS.enabled, CFG.enabled ? '1' : '0');
    localStorage.setItem(LS.useLLM, CFG.useLLM ? '1' : '0');
  }

  /* ============================================================
   * 2. 基础工具
   * ============================================================ */
  const SIDE_NAME = ['蓝方', '红方'];
  const DEFAULT_HINT = '自然语言指挥 · 例：“框选的坦克移动到(12,8)” “所有火炮压制(18,6)” “全军防守”';

  const clampInt = (v, a, b) => Math.max(a, Math.min(b, Math.round(v)));
  const keyOf = (c, r) => c + ',' + r;
  const isAlive = u => !!u && !u.dead;

  /* 类别中文别名（按长度倒序匹配，避免“装甲”吃掉“装甲车”） */
  const CAT_ALIAS = {
    '步兵战车': 'IFV', '步战车': 'IFV', '装甲输送': 'APC', '装甲车': 'APC',
    '主战坦克': 'ARM', '坦克': 'ARM', '装甲': 'ARM',
    '步兵': 'INF', '火炮': 'ARTY', '炮兵': 'ARTY', '火箭炮': 'ARTY',
    '防空': 'AD', '侦察': 'RECON', '侦查': 'RECON', '无人机': 'UAV',
    '直升机': 'HELI', '武直': 'HELI', '固定翼': 'AIR', '飞机': 'AIR',
    '工兵': 'ENG', '工程': 'ENG', '后勤': 'LOG', '补给': 'LOG', '指挥': 'LOG',
    '电子战': 'EW', '特种兵': 'SF', '特种': 'SF', '海军': 'NAV', '两栖': 'NAV',
    '工事': 'FORT'
  };
  const CAT_ALIAS_SORTED = Object.keys(CAT_ALIAS).sort((a, b) => b.length - a.length);

  function normalizeCat(v) {
    if (!v) return null;
    const s = String(v).trim();
    if (CAT_INFO[s]) return s;
    return CAT_ALIAS[s] || null;
  }

  /* 方向 → 行列增量（奇偶行偏移，简化近似） */
  const DIR_DELTA = {
    n:  {dc: 0,  dr: -1}, s:  {dc: 0,  dr: 1},
    e:  {dc: 1,  dr: 0},  w:  {dc: -1, dr: 0},
    ne: {dc: 1,  dr: -1}, nw: {dc: -1, dr: -1},
    se: {dc: 1,  dr: 1},  sw: {dc: -1, dr: 1}
  };
  /* 方向 → 朝向索引（DIR_PIX：0=右下 … 4=上） */
  const DIR_FACING = { e: 0, se: 1, s: 1, sw: 2, w: 3, nw: 4, n: 4, ne: 5 };

  const DIR_WORDS_CN = {
    n: '北', s: '南', e: '东', w: '西', ne: '东北', nw: '西北', se: '东南', sw: '西南'
  };

  function mineUnits(side) {
    side = side == null ? G.side : side;
    return G.units.filter(u => !u.dead && u.side === side && !u.carriedBy);
  }

  function commStrength(side) {
    const l = G.commLinks && G.commLinks[side];
    return l && typeof l.strength === 'number' ? Math.round(l.strength) : 100;
  }

  function visibleEnemies(side) {
    side = side == null ? G.side : side;
    return G.units.filter(u => !u.dead && u.side !== side && (u.spotted[side] || !G.opt.fog));
  }

  /* 当前选择：框选/多选优先，其次单击单位 */
  function defaultSelection() {
    const sel = (G.selectedUnits || []).filter(u => !u.dead);
    if (sel.length) return sel.slice();
    if (G.sel && !G.sel.dead) return [G.sel];
    return [];
  }

  function nearestEnemyHex(fromHex) {
    const foes = visibleEnemies(G.side);
    if (!foes.length) return null;
    const base = fromHex || G.sel || defaultSelection()[0];
    if (!base) return {c: foes[0].c, r: foes[0].r};
    const t = foes.slice().sort((a, b) => hexDist(base, a) - hexDist(base, b))[0];
    return {c: t.c, r: t.r};
  }

  /* ============================================================
   * 3. 态势序列化
   * ============================================================ */
  function unitBrief(u, detail) {
    const o = {
      uid: u.uid, n: u.def.name, cat: u.def.cat,
      c: u.c, r: u.r, hp: Math.round(100 * u.hp / Math.max(1, u.maxHp))
    };
    if (detail) {
      o.mp = +u.mp.toFixed(1);
      o.sup = Math.round(u.sup);
      o.st = u.stance;
      if (u.cargo && u.cargo.length) o.cargo = u.cargo.length;
    }
    return o;
  }

  function snapshot(side) {
    side = side == null ? G.side : side;
    const me = mineUnits(side);
    const foes = visibleEnemies(side);
    const sel = defaultSelection();
    return {
      turn: G.turn,
      side: side,
      side_name: SIDE_NAME[side],
      map: G.map ? [G.map.cols, G.map.rows] : null,
      comm_link: commStrength(side),
      spectrum: Math.round((G.spectrumLoad && G.spectrumLoad[side]) || 0),
      selection: sel.map(u => u.uid),
      my_units: me.slice(0, 40).map(u => unitBrief(u, true)),
      enemy_units: foes.slice(0, 30).map(u => unitBrief(u, false)),
      /* 全局态势感知（由 mods/situation-awareness 提供）：只含玩家视野内信息 */
      sitrep: (typeof window.MTSE !== 'undefined' && window.MTSE.sitrep && window.MTSE.sitrep.data)
        ? window.MTSE.sitrep.data(side) : undefined
    };
  }

  /* ============================================================
   * 4. 大模型调用
   * ============================================================ */
  async function chat(messages, opts) {
    if (!CFG.apiKey) throw new Error('未配置 API Key');
    opts = opts || {};
    const body = {
      model: CFG.model,
      temperature: opts.temp != null ? opts.temp : CFG.temp,
      max_tokens: opts.maxTok || CFG.maxTok,
      messages: messages
    };
    if (opts.json) body.response_format = {type: 'json_object'};

    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), opts.timeoutMs || CFG.timeoutMs);
    const send = () => fetch(CFG.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + CFG.apiKey
      },
      body: JSON.stringify(body),
      signal: ctl.signal
    });

    let res;
    try {
      res = await send();
      // 部分兼容端点不支持 response_format
      if (res.status === 400 && body.response_format) {
        delete body.response_format;
        res = await send();
      }
    } finally {
      clearTimeout(to);
    }

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error('HTTP ' + res.status + ' ' + txt.slice(0, 160));
    }
    const j = await res.json();
    const msg = j.choices && j.choices[0] && j.choices[0].message;
    const content = msg && (msg.content || '');
    return typeof content === 'string' ? content : '';
  }

  function extractJSON(raw) {
    if (!raw) throw new Error('空响应');
    let s = String(raw).trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1].trim();
    if (s.charAt(0) !== '{' && s.charAt(0) !== '[') {
      const i = s.indexOf('{'), j = s.lastIndexOf('}');
      if (i >= 0 && j > i) s = s.slice(i, j + 1);
    }
    return JSON.parse(s);
  }

  const STRATEGY_SYS = [
    '你是现代战术兵棋的指挥官。根据战场态势，为本回合选择唯一战略。',
    '可选战略（只能选一个）：',
    '- attack  : 全面进攻（集中兵力突破）',
    '- defend  : 防守反击（固守要点）',
    '- recon   : 侦察优先（获取情报）',
    '- fire    : 火力优先（炮兵/远程打击）',
    '- ew      : 电子战优先（压制通信/雷达）',
    '- retreat : 撤退保存实力',
    '- auto    : 交给下级自主决策',
    '',
    'snapshot.sitrep 是已汇总好的态势（友军损失/击毁/新接触/命中率/敌主力方向/最近接触距离），',
    '决策时优先看它，再看 my_units/enemy_units 明细。',
    '',
    '只输出严格 JSON（不要任何其它文字）：',
    '{"macro":"attack","reasoning":"<60字以内>","focus":{"c":10,"r":5}}',
    'focus 为可选重点格；无重点时 focus:null。'
  ].join('\n');

  async function queryStrategy(side) {
    const bf = snapshot(side);
    const raw = await chat([
      {role: 'system', content: STRATEGY_SYS},
      {role: 'user', content: '战场态势:\n' + JSON.stringify(bf)}
    ], {json: true, maxTok: 400, temp: 0.3, timeoutMs: 12000});

    const p = extractJSON(raw);
    const valid = ['attack', 'defend', 'recon', 'fire', 'ew', 'retreat', 'auto'];
    if (!p || !valid.includes(p.macro)) throw new Error('非法 macro: ' + (p && p.macro));
    return {
      macro: p.macro,
      reasoning: String(p.reasoning || '').slice(0, 160),
      focus: (p.focus && typeof p.focus.c === 'number' && typeof p.focus.r === 'number')
        ? {c: p.focus.c, r: p.focus.r} : null
    };
  }

  /* ---------- 自然语言 → 指令 ---------- */
  const CMD_SYS = [
    '你是现代战术兵棋 MTSE 的“大模型指挥官”，把指挥官的自然语言命令解析为可执行的 JSON 指令。',
    '',
    '只输出一个 JSON 对象（不要 Markdown、不要注释）：',
    '{"reply":"给玩家看的中文说明（≤80字）","commands":[ ... ]}',
    '',
    '每条指令是一个对象，action 取值如下：',
    '1. select   选择单位：{"action":"select","filter":{...},"mode":"replace|add"}',
    '2. move     移动/框选移动/编队移动：{"action":"move","useSelection":true,"target":{"c":12,"r":8}}',
    '             也可 {"direction":"n|ne|e|se|s|sw|w","steps":2} 或 {"relative":{"dc":1,"dr":-1}}',
    '             可选：mode:"move|attackMove"（默认 move）、formation:"spread|column|line"、filter:{...}',
    '3. attack   攻击单位/格点：{"action":"attack","target":{"c":12,"r":8}} 或 {"targetUid":123}',
    '             可选：mode:"attack|suppress"、advance:true（射程外自动推进，默认 true）、weapons:"auto|all"',
    '4. areaFire 区域火力/炮击：{"action":"areaFire","target":{"c":18,"r":6},"mode":"attack|suppress"}',
    '5. defend   防守/驻守：{"action":"defend","digIn":true}',
    '6. stance   姿态：{"action":"stance","stance":"defense|move|attack"}',
    '7. recon    侦察：{"action":"recon"}',
    '8. retreat  撤退：{"action":"retreat"}',
    '9. board / unload / supply：上载具 / 卸载 / 补给',
    '9b. engineer 工兵作业：{"action":"engineer","op":"fortify|clear|mine|repair","target":{"c":8,"r":4}}',
    '10. ew      电子战：{"action":"ew","ewAction":"jam|recon|decoy|shield|arm|counter|hack","target":{"c":8,"r":4},"band":"VHF|UHF|HF|SATCOM|RADAR"}',
    '11. face    转向：{"action":"face","dir":0-5}',
    '12. endTurn 结束回合；wait 待命；clearSelection 取消选择；none 不执行（只回答）',
    '',
    'filter 结构：{"cats":["ARM","INF","IFV","APC","ARTY","AD","RECON","ENG","LOG","EW","HELI","UAV","SF","NAV","AIR","FORT"],',
    '               "nameLike":"","near":{"c":10,"r":5,"radius":8},"side":"self|enemy","maxCount":6}',
    '',
    '规则：',
    '- 坐标 (c,r) 为六角格：c 列 0..cols-1（向东增大），r 行 0..rows-1（向南增大）。',
    '- 只能使用态势里出现的 uid / 单位名，不要编造单位或坐标。',
    '- “框选的 / 选中的 / 这些部队”用 useSelection:true；“所有坦克 / 所有步兵”等用 filter。',
    '- useSelection 与 filter 二选一，优先 useSelection。',
    '- 没有目标坐标时不要猜：reply 中请玩家给出坐标，commands 返回 []。',
    '- “压制”用 mode:"suppress"；“攻击移动 / 边打边走”用 move + mode:"attackMove"。',
    '- 只是询问态势 / 要建议时，commands 返回 []。',
    '- 多条命令按执行顺序排列：先侦察/火力准备，再机动，最后进攻。',
    '',
    '示例：“把框选的坦克移动到(12,8)，火炮压制(18,6)”',
    '{"reply":"装甲分队机动至(12,8)，炮兵压制(18,6)。",',
    ' "commands":[{"action":"move","useSelection":true,"target":{"c":12,"r":8}},',
    '             {"action":"areaFire","filter":{"cats":["ARTY"]},"target":{"c":18,"r":6},"mode":"suppress"}]}'
  ].join('\n');

  function normalizePlan(obj, source) {
    const out = {reply: '', commands: [], source: source || 'llm'};
    if (!obj) return out;
    if (Array.isArray(obj)) { out.commands = obj.filter(x => x && typeof x === 'object'); return out; }
    out.reply = String(obj.reply || obj.answer || obj.msg || '').slice(0, 400);
    let list = obj.commands || obj.cmds || obj.orders || obj.actions;
    if (!Array.isArray(list)) list = [];
    out.commands = list.filter(x => x && typeof x === 'object');
    if (!out.commands.length && obj.action && typeof obj.action === 'string') out.commands = [obj];
    return out;
  }

  async function parseCommand(text, side) {
    if (CFG.useLLM && CFG.apiKey) {
      try {
        const snap = snapshot(side);
        const raw = await chat([
          {role: 'system', content: CMD_SYS},
          {role: 'user', content: '【指挥官命令】' + text + '\n\n【战场态势】\n' + JSON.stringify(snap) + '\n\n只输出 JSON。'}
        ], {json: true, maxTok: Math.max(CFG.maxTok, 900), temp: 0.15});
        const plan = normalizePlan(extractJSON(raw), 'llm');
        plan.text = text;
        return plan;
      } catch (e) {
        log('⚠ 大模型解析失败：' + e.message + ' → 本地规则解析', 'lg-sys');
      }
    }
    const plan = parseLocal(text);
    plan.text = text;
    return plan;
  }

  /* ============================================================
   * 5. 指令执行
   * ============================================================ */
  function filterUnits(filter, side) {
    side = side == null ? G.side : side;
    filter = filter || {};
    const enemy = filter.side === 'enemy';
    let list = G.units.filter(u => !u.dead && (enemy ? u.side !== side : u.side === side) && !u.carriedBy);
    if (enemy && filter.onlySpotted !== false && G.opt.fog) {
      list = list.filter(u => u.spotted[side]);
    }
    if (filter.cats && filter.cats.length) {
      const cats = filter.cats.map(normalizeCat).filter(Boolean);
      if (cats.length) list = list.filter(u => cats.includes(u.def.cat));
    }
    if (filter.cat) {
      const c0 = normalizeCat(filter.cat);
      if (c0) list = list.filter(u => u.def.cat === c0);
    }
    if (filter.nameLike) {
      const q = String(filter.nameLike).toLowerCase();
      list = list.filter(u => u.def.name.toLowerCase().includes(q));
    }
    if (filter.near && typeof filter.near.c === 'number') {
      const rad = filter.near.radius || 6;
      list = list.filter(u => hexDist(u, filter.near) <= rad)
        .sort((a, b) => hexDist(a, filter.near) - hexDist(b, filter.near));
    }
    if (filter.box) {
      const b = filter.box;
      list = list.filter(u => u.c >= b.c1 && u.c <= b.c2 && u.r >= b.r1 && u.r <= b.r2);
    }
    if (filter.maxCount > 0) list = list.slice(0, Math.round(filter.maxCount));
    return list;
  }

  function resolveUnits(cmd, side) {
    side = side == null ? G.side : side;
    if (Array.isArray(cmd.unitUids) && cmd.unitUids.length) {
      return cmd.unitUids
        .map(id => G.units.find(u => u.uid === +id))
        .filter(u => isAlive(u) && u.side === side);
    }
    if (cmd.useSelection) {
      const sel = defaultSelection().filter(u => u.side === side);
      if (sel.length) return sel;
    }
    if (cmd.filter) return filterUnits(cmd.filter, side);
    if (cmd.useSelection === false) return [];
    return defaultSelection().filter(u => u.side === side);
  }

  function baseHexOf(units) {
    if (!units || !units.length) return G.sel ? {c: G.sel.c, r: G.sel.r} : null;
    if (units.length === 1) return {c: units[0].c, r: units[0].r};
    let sc = 0, sr = 0;
    units.forEach(u => { sc += u.c; sr += u.r; });
    return {c: Math.round(sc / units.length), r: Math.round(sr / units.length)};
  }

  function resolveTargetHex(cmd, units) {
    if (cmd.target && isFinite(cmd.target.c) && isFinite(cmd.target.r)) {
      return {c: Math.round(+cmd.target.c), r: Math.round(+cmd.target.r)};
    }
    if (Array.isArray(cmd.hex) && cmd.hex.length >= 2) {
      return {c: Math.round(+cmd.hex[0]), r: Math.round(+cmd.hex[1])};
    }
    const base = baseHexOf(units);
    if (cmd.relative && base) {
      return {
        c: base.c + Math.round(+cmd.relative.dc || 0),
        r: base.r + Math.round(+cmd.relative.dr || 0)
      };
    }
    if (cmd.direction && base) {
      const d = DIR_DELTA[String(cmd.direction).toLowerCase()];
      if (d) {
        const steps = Math.max(1, Math.round(+cmd.steps || 1));
        return {c: base.c + d.dc * steps, r: base.r + d.dr * steps};
      }
    }
    return null;
  }

  function inMap(hex) {
    return !!hex && !!G.map && inBounds(hex.c, hex.r);
  }

  /* ---------- 编队移动（框选移动核心） ---------- */
  function groupMove(units, target, opts) {
    opts = opts || {};
    const map = G.map;
    if (!map) return {ok: false, msg: '地图未就绪'};
    if (!units || !units.length) return {ok: false, msg: '没有可移动的单位'};

    const tgt = {
      c: clampInt(target.c, 0, map.cols - 1),
      r: clampInt(target.r, 0, map.rows - 1)
    };
    let skipped = 0;
    const group = units.filter(u => {
      if (!isAlive(u) || u.carriedBy) { skipped++; return false; }
      return true;
    });
    if (!group.length) return {ok: false, msg: '所选单位无法移动（搭载中或已损失）'};

    // 非本组单位占据的格子（静态避让）
    const blocked = new Set();
    G.units.forEach(u => {
      if (!u.dead && !group.includes(u)) blocked.add(keyOf(u.c, u.r));
    });

    const claimed = new Set();
    const ordered = group.slice().sort((a, b) => hexDist(b, tgt) - hexDist(a, tgt));
    let moved = 0, partial = 0, arrived = 0;
    const failed = [];

    for (const u of ordered) {
      if (u.dead) continue;
      if (u.moving) { failed.push(u.def.name + '(移动中)'); continue; }
      if (u.c === tgt.c && u.r === tgt.r) { arrived++; moved++; continue; }
      if (u.mp <= 0) { failed.push(u.def.name + '(MP不足)'); continue; }

      const reach = reachableCells(u, u.mp);
      const cand = [];
      reach.forEach(v => {
        if (v.c === u.c && v.r === u.r) return;
        const k = keyOf(v.c, v.r);
        if (claimed.has(k) || blocked.has(k)) return;
        cand.push({c: v.c, r: v.r, cost: v.cost, d: hexDist(v, tgt)});
      });
      cand.sort((a, b) => (a.d - b.d) || (a.cost - b.cost));

      if (!cand.length) { failed.push(u.def.name + '(无路)'); continue; }
      const dest = cand[0];
      const ok = performMove(u, {c: dest.c, r: dest.r});
      if (!ok) { failed.push(u.def.name + '(移动失败)'); continue; }

      claimed.add(keyOf(dest.c, dest.r));
      u._macro = null;
      if (opts.attackMove) u.attackingMove = true;
      moved++;
      if (dest.c !== tgt.c || dest.r !== tgt.r) partial++;
    }

    if (!moved) {
      return {ok: false, msg: `无法移动：${failed.slice(0, 5).join('、') || '没有可达格子'}`};
    }

    const label = group.length === 1 ? group[0].def.name : moved + ' 个单位';
    let msg = (opts.attackMove ? '攻击移动' : '移动') + ' ' + label + ' → (' + tgt.c + ',' + tgt.r + ')';
    if (arrived) msg += `，${arrived} 个已在目标`;
    if (partial) msg += `，${partial} 个只能推进到就近位置`;
    if (skipped) msg += `；${skipped} 个因搭载/损失跳过`;
    if (failed.length) msg += `；未动：${failed.slice(0, 4).join('、')}${failed.length > 4 ? '等' : ''}`;

    return {ok: true, msg: msg, moved: moved, target: tgt};
  }

  /* 向某格推进（可选“停在相邻格”，用于上车/接近） */
  function advanceTowards(u, hex, opts) {
    if (!u || u.dead || u.mp <= 0 || u.carriedBy) return false;
    const reach = reachableCells(u, u.mp);
    const adjacent = !!(opts && opts.adjacent);
    let best = null, bs = Infinity;
    reach.forEach(v => {
      if (v.c === u.c && v.r === u.r) return;
      if (unitAt(v.c, v.r)) return;              // 不叠到其它单位格
      const d = hexDist(v, hex);
      if (adjacent && d !== 1) return;
      const s = d + v.cost * 0.01;
      if (s < bs) { bs = s; best = v; }
    });
    if (!best) return false;
    u._macro = null;
    return performMove(u, {c: best.c, r: best.r});
  }

  /* ---------- 武器筛选（target 可以是单位，也可以是格点） ---------- */
  function usableWeapons(u, target, kind) {
    const dist = hexDist(u, target);
    const isUnit = !!target.def;
    const out = [];
    u.def.weapons.forEach((w, i) => {
      if (w.r < dist) return;
      if (u.fired[i] >= 1) return;
      if (u.ammo[i] < Math.max(1, Math.round(w.rof))) return;
      if (w.band && u.jammedBands.has(w.band)) return;
      if (isUnit && target.def.mob === 'air' && !canEngageAir(w)) return;
      if (kind === 'area') {
        if (!canAreaFire(w)) return;
        if (isRangedWeapon(w) && typeof isCellObserved === 'function' &&
            !isCellObserved(target.c, target.r, u.side)) return;
      }
      out.push(i);
    });
    return out;
  }

  function bestWeapon(u, target) {
    if (typeof findBestWeapon === 'function') {
      const i = findBestWeapon(u, target);
      if (i >= 0) return i;
    }
    const list = usableWeapons(u, target);
    if (!list.length) return -1;
    return list.sort((a, b) => u.def.weapons[b].pen - u.def.weapons[a].pen)[0];
  }

  function maxWeaponRange(u) {
    return Math.max.apply(null, u.def.weapons.map(w => w.r).concat([0]));
  }

  /* ---------- 区域火力误伤检查 ---------- */
  function areaTargets(hex) {
    let friend = 0, foe = 0;
    const cells = [{c: hex.c, r: hex.r}].concat(hexNeighbors(hex.c, hex.r));
    cells.forEach(cell => {
      const u = unitAt(cell.c, cell.r);
      if (!u || u.dead) return;
      if (u.side === G.side) friend++; else foe++;
    });
    return {friend: friend, foe: foe};
  }

  /* ---------- 各指令处理器 ---------- */
  function execSelect(cmd) {
    let list;
    if (cmd.filter) list = filterUnits(cmd.filter, G.side);
    else if (Array.isArray(cmd.unitUids)) {
      list = cmd.unitUids.map(id => G.units.find(u => u.uid === +id)).filter(u => isAlive(u));
    } else list = defaultSelection();

    if (!list.length) return {ok: false, msg: '没有符合条件的单位'};
    if (cmd.mode === 'add') {
      list.forEach(u => { if (!G.selectedUnits.includes(u)) G.selectedUnits.push(u); });
    } else {
      G.selectedUnits = list.slice();
    }
    G.sel = G.selectedUnits[G.selectedUnits.length - 1] || null;
    G.selectedWeapons = [];
    updateUI();
    return {ok: true, msg: '已选择 ' + G.selectedUnits.length + ' 个单位：' +
      G.selectedUnits.slice(0, 5).map(u => u.def.name).join('、') +
      (G.selectedUnits.length > 5 ? ' 等' : '')};
  }

  function execClearSelection() {
    G.selectedUnits = [];
    G.sel = null;
    G.selectedWeapons = [];
    updateUI();
    return {ok: true, msg: '已取消选择'};
  }

  function execMove(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可移动的单位：请先框选/选择部队'};
    const tgt = resolveTargetHex(cmd, units);
    if (!tgt) return {ok: false, msg: '缺少目标：请给出坐标（如“移动到(12,8)”）或方向（如“向北2格”）'};
    if (!inMap(tgt)) return {ok: false, msg: `目标 (${tgt.c},${tgt.r}) 超出地图`};

    const occ = unitAt(tgt.c, tgt.r);
    if (occ && occ.side !== G.side) {
      return {ok: false, msg: `(${tgt.c},${tgt.r}) 有敌军，请改用攻击 / 攻击移动`};
    }

    const attackMove = cmd.mode === 'attackMove';
    const res = groupMove(units, tgt, {attackMove: attackMove});
    if (res.ok) {
      _ui.marker = {c: tgt.c, r: tgt.r, kind: attackMove ? 'attack' : 'move', until: Date.now() + 5000};
      draw();
    }
    return res;
  }

  function execAttack(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可攻击的单位'};
    const mode = cmd.mode === 'suppress' ? 'suppress' : 'attack';

    let target = null;
    if (cmd.targetUid != null) {
      target = G.units.find(u => u.uid === +cmd.targetUid && !u.dead) || null;
    }
    if (!target && cmd.targetId != null) {
      target = G.units.find(u => u.def.id === String(cmd.targetId) && !u.dead) || null;
    }
    let hex = resolveTargetHex(cmd, units);
    if (target) hex = {c: target.c, r: target.r};
    if (!target && hex) {
      const occ = unitAt(hex.c, hex.r);
      if (occ && !occ.dead && occ.side !== G.side) target = occ;
    }
    if (target && target.side === G.side) return {ok: false, msg: '不能攻击友军'};

    if (!target && !hex) {
      const foes = visibleEnemies(G.side);
      if (!foes.length) return {ok: false, msg: '没有发现可见敌军'};
      target = foes.slice().sort((a, b) => hexDist(units[0], a) - hexDist(units[0], b))[0];
      hex = {c: target.c, r: target.r};
    }
    if (target && G.opt.fog && !target.spotted[G.side]) {
      return {ok: false, msg: '目标未被侦察，无法攻击'};
    }

    // 无法直接射击而需区域压制时，避免把弹着点压在友军头上
    let areaInfo = null;
    if (!target && hex) {
      areaInfo = areaTargets(hex);
      if (!areaInfo.foe && areaInfo.friend) {
        return {ok: false, msg: `(${hex.c},${hex.r}) 周围只有友军且无敌军，已取消以避免误伤`};
      }
    }

    let fired = 0, advanced = 0;
    const failed = [];
    units.forEach(u => {
      if (u.dead || u.carriedBy) return;
      u._macro = null;

      if (target && !target.dead) {
        const dist = hexDist(u, target);
        const inRange = dist <= maxWeaponRange(u);
        const los = hasLOS(u, target);
        if (inRange && los) {
          let widx;
          if (cmd.weapons === 'all') {
            widx = usableWeapons(u, target);
          } else {
            const b = bestWeapon(u, target);
            widx = b >= 0 ? [b] : [];
          }
          if (widx.length) {
            orderFire(u, target, widx, mode);
            fired++;
            return;
          }
          // 已在射程与视线内但无可用武器（弹尽/已射击）——原地待命，不再前压
          failed.push(u.def.name + '(无可用武器)');
          return;
        }
        if (cmd.advance !== false) {
          if (advanceTowards(u, hex)) advanced++;
          else failed.push(u.def.name + '(无法接近)');
        }
      } else {
        const wl = usableWeapons(u, hex, 'area');
        if (wl.length) {
          executeAreaFire(u, hex, wl, mode);
          fired++;
          return;
        }
        if (cmd.advance !== false) {
          if (advanceTowards(u, hex)) advanced++;
          else failed.push(u.def.name + '(射程外)');
        }
      }
    });

    if (target && target.dead) {
      return {ok: true, msg: `已摧毁 ${target.def.name}（${fired} 个单位开火）`, killed: true};
    }

    if (!fired && !advanced) {
      return {ok: false, msg: '无法攻击：' + (failed.slice(0, 4).join('、') || '没有可用武器')};
    }
    let msg = (mode === 'suppress' ? '压制' : '攻击') +
      (target ? ' ' + target.def.name : ` (${hex.c},${hex.r})`) +
      `：${fired} 个单位开火`;
    if (advanced) msg += `，${advanced} 个推进接近`;
    if (failed.length) msg += `；${failed.slice(0, 3).join('、')}`;
    if (areaInfo && areaInfo.friend) msg += ` 注意：区域内有 ${areaInfo.friend} 个友军`;
    _ui.marker = {c: hex.c, r: hex.r, kind: 'attack', until: Date.now() + 5000};
    draw();
    return {ok: true, msg: msg};
  }

  function execAreaFire(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可执行炮击的单位'};
    const hex = resolveTargetHex(cmd, units);
    if (!hex) return {ok: false, msg: '请给出炮击中心坐标，如“区域火力(18,6)”'};
    if (!inMap(hex)) return {ok: false, msg: '炮击目标超出地图'};

    const mode = cmd.mode === 'suppress' ? 'suppress' : 'attack';
    const area = areaTargets(hex);
    if (!area.foe && area.friend) {
      return {ok: false, msg: `(${hex.c},${hex.r}) 周围只有友军且无敌军，已取消以避免误伤`};
    }

    let n = 0;
    const failed = [];
    units.forEach(u => {
      if (u.dead || u.carriedBy) return;
      const wl = usableWeapons(u, hex, 'area');
      if (!wl.length) { failed.push(u.def.name); return; }
      u._macro = null;
      if (executeAreaFire(u, hex, wl, mode)) n++;
      else failed.push(u.def.name);
    });

    if (!n) {
      return {ok: false, msg: '区域火力失败：' + (failed.slice(0, 5).join('、') || '无敌方观察或射程不足')};
    }
    _ui.marker = {c: hex.c, r: hex.r, kind: 'attack', until: Date.now() + 5000};
    draw();
    return {
      ok: true,
      msg: `区域火力 → (${hex.c},${hex.r})：${n} 个单位开火` +
        (failed.length ? '，未开火：' + failed.slice(0, 3).join('、') : '') +
        (area.friend ? ` 注意：区域内有 ${area.friend} 个友军` : '')
    };
  }

  function execDefend(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可防守的单位'};
    let dug = 0, forts = 0;
    units.forEach(u => {
      if (u.dead) return;
      if (['INF', 'SF', 'RECON', 'ENG'].includes(u.def.cat)) {
        u.stance = 'defense';
        u.dugIn = Math.max(1, u.dugIn || 0);
        dug++;
      }
      if (u.def.cat === 'ENG' && u.mp >= 2 && cmd.digIn === true) {
        if (engineerFortify(u)) forts++;
      }
      u._macro = null;      // 明确人工指令后不再沿用旧的宏观自动指令
    });
    return {
      ok: true,
      msg: `防守：${dug} 个单位进入防御姿态` + (forts ? `，${forts} 个工兵加固工事` : '')
    };
  }

  function execStance(cmd) {
    const units = resolveUnits(cmd);
    const st = cmd.stance || 'defense';
    if (!['defense', 'move', 'attack'].includes(st)) return {ok: false, msg: '未知姿态：' + st};
    let n = 0;
    units.forEach(u => {
      if (['INF', 'SF', 'RECON', 'ENG'].includes(u.def.cat)) { u.stance = st; n++; }
    });
    if (!n) return {ok: false, msg: '所选单位没有步兵姿态'};
    return {ok: true, msg: `姿态设为「${STANCE_INFO[st].n}」：${n} 个单位`};
  }

  function execRecon(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可侦察的单位'};
    const foes = visibleEnemies(G.side);
    let n = 0, ew = 0;
    units.forEach(u => {
      if (u.dead) return;
      u._macro = null;
      const t = foes.slice().sort((a, b) => hexDist(u, a) - hexDist(u, b))[0] || null;
      if (u.def.cat === 'RECON' && u.mp >= 1 && t && typeof executeEWRecon === 'function' && executeEWRecon(u, t.c, t.r)) ew++;
      if (u.mp > 0) {
        const reach = reachableCells(u, u.mp);
        let best = null, bs = Infinity;
        reach.forEach(v => {
          const anchor = t || {c: u.c, r: u.r};
          const d = hexDist({c: v.c, r: v.r}, anchor);
          const s = Math.abs(d - 5) + TERRAIN[cellAt(v.c, v.r).t].cov * 2 + v.cost * 0.01;
          if (s < bs) { bs = s; best = v; }
        });
        if (best && (best.c !== u.c || best.r !== u.r) && performMove(u, {c: best.c, r: best.r})) n++;
      }
      if (t) u.spotted[G.side] = true;
    });
    return {ok: true, msg: `侦察：${n} 个单位展开搜索` + (ew ? `，${ew} 个电子侦察` : '')};
  }

  function execRetreat(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可撤退的单位'};
    const foes = G.units.filter(u => !u.dead && u.side !== G.side);
    let n = 0;
    units.forEach(u => {
      if (u.dead || u.mp <= 0) return;
      const reach = reachableCells(u, u.mp);
      let best = null, bs = -Infinity;
      reach.forEach(v => {
        let s = 0;
        foes.forEach(e => { s += hexDist({c: v.c, r: v.r}, e); });
        s += v.cost * 0.01;
        if (s > bs) { bs = s; best = v; }
      });
      if (best && (best.c !== u.c || best.r !== u.r) && performMove(u, {c: best.c, r: best.r})) n++;
      u._macro = null;
    });
    if (!n) return {ok: false, msg: '撤退失败：无可用移动力或已被包围'};
    return {ok: true, msg: `撤退：${n} 个单位脱离接触`};
  }

  function execBoard(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可搭载的单位'};
    let boarded = 0, moving = 0;
    units.forEach(u => {
      if (u.dead || u.carriedBy) return;
      const veh = G.units.filter(v =>
        !v.dead && v.side === G.side && v !== u &&
        ['IFV', 'APC', 'NAV', 'HELI'].includes(v.def.cat) &&
        v.def.carry > 0 && (v.cargo ? v.cargo.length : 0) < v.def.carry
      ).sort((a, b) => hexDist(u, a) - hexDist(u, b))[0];
      if (!veh) return;
      if (hexDist(u, veh) <= 1) {
        if (loadUnit(u, veh)) boarded++;
      } else if (u.mp > 0 && advanceTowards(u, {c: veh.c, r: veh.r}, {adjacent: true})) {
        moving++;
      }
      u._macro = null;
    });
    if (!boarded && !moving) return {ok: false, msg: '附近没有可搭载的车辆'};
    return {ok: true, msg: `上载具：${boarded} 个已登车` + (moving ? `，${moving} 个正在接近车辆` : '')};
  }

  function execUnload(cmd) {
    const units = resolveUnits(cmd);
    let n = 0;
    units.forEach(v => {
      if (!v.dead && v.cargo && v.cargo.length && unloadUnit(v)) n++;
    });
    if (!n) return {ok: false, msg: '所选单位没有搭载的步兵'};
    return {ok: true, msg: `卸载：${n} 个载具放下步兵`};
  }

  function ammoNeeds(u) {
    return u.def.weapons.some((w, i) => u.ammo[i] < w.ammo);
  }

  function execSupply(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可补给的单位'};
    const isLogi = u => u.def.cat === 'LOG' || String(u.def.cap || '').includes('补给');
    let n = 0, moving = 0;

    units.forEach(u => {
      if (u.dead) return;
      u._macro = null;

      if (isLogi(u)) {
        // 补给单位：优先补给相邻友军；没有则开往最近缺弹单位
        const adj = G.units.filter(t =>
          !t.dead && t.side === u.side && t !== u && hexDist(u, t) <= 1 && ammoNeeds(t));
        if (adj.length) {
          adj.forEach(t => { if (doResupply(u, t)) n++; });
          return;
        }
        const needy = G.units.filter(t => !t.dead && t.side === u.side && t !== u && ammoNeeds(t))
          .sort((a, b) => hexDist(u, a) - hexDist(u, b))[0];
        if (needy && u.mp > 0 && advanceTowards(u, {c: needy.c, r: needy.r}, {adjacent: true})) moving++;
      } else {
        // 作战单位：找最近的补给单位，相邻则补给，否则靠拢
        const logi = G.units.filter(s => !s.dead && s.side === u.side && isLogi(s))
          .sort((a, b) => hexDist(u, a) - hexDist(u, b))[0];
        if (!logi) return;
        if (hexDist(u, logi) <= 1) {
          if (doResupply(logi, u)) n++;
        } else if (u.mp > 0 && advanceTowards(u, {c: logi.c, r: logi.r}, {adjacent: true})) {
          moving++;
        }
      }
    });

    if (!n && !moving) return {ok: false, msg: '补给失败：附近没有补给单位或弹药已满'};
    return {ok: true, msg: `补给完成 ${n} 次` + (moving ? `，${moving} 个单位正前往补给点` : '')};
  }

  function execEngineer(cmd) {
    const units = resolveUnits(cmd);
    const engineers = units.filter(u => !u.dead && u.def.cat === 'ENG');
    if (!engineers.length) return {ok: false, msg: '所选单位里没有工兵'};

    let op = String(cmd.op || '').toLowerCase();
    if (!op) {
      const a = String(cmd.action || '').toLowerCase();
      op = ['mine', 'repair', 'fortify', 'clear'].includes(a) ? a : 'fortify';
    }
    const names = {fortify: '构筑工事', clear: '破障', mine: '布雷', repair: '抢修'};
    let done = 0, moving = 0;

    engineers.forEach(u => {
      u._macro = null;

      if (op === 'fortify') {
        if (engineerFortify(u)) done++;
        return;
      }

      if (op === 'repair') {
        const veh = G.units.filter(v =>
          !v.dead && v.side === u.side && v !== u && v.hp < v.maxHp && v.def.cat !== 'ENG'
        ).sort((a, b) => hexDist(u, a) - hexDist(u, b))[0];
        if (!veh) return;
        if (hexDist(u, veh) <= 1) {
          if (engineerRepair(u, veh)) done++;
        } else if (u.mp > 0 && advanceTowards(u, {c: veh.c, r: veh.r}, {adjacent: true})) {
          moving++;
        }
        return;
      }

      // 破障 / 布雷：需要相邻格
      const hex = resolveTargetHex(cmd, [u]) || {c: u.c, r: u.r};
      if (!inMap(hex)) return;
      if (hexDist(u, hex) > 1) {
        if (u.mp > 0 && advanceTowards(u, hex, {adjacent: true})) moving++;
        return;
      }
      if (op === 'clear') {
        if (engineerClear(u, hex.c, hex.r)) done++;
      } else if (op === 'mine') {
        if (engineerMine(u, hex.c, hex.r, +cmd.mineType || 3)) done++;
      }
    });

    if (!done && !moving) {
      return {ok: false, msg: `${names[op] || op}失败：需要工兵、足够 MP 或相邻目标（该格可能无障碍）`};
    }
    return {
      ok: true,
      msg: `${names[op] || op}：${done} 个工兵完成` + (moving ? `，${moving} 个正在接近` : '')
    };
  }

  function execEW(cmd) {
    const units = resolveUnits(cmd);
    if (!units.length) return {ok: false, msg: '没有可执行电子战的单位'};
    const action = String(cmd.ewAction || 'jam').toLowerCase();
    const needHex = ['jam', 'recon', 'decoy', 'arm', 'hack'].includes(action);
    let hex = resolveTargetHex(cmd, units);
    if (needHex && !hex) hex = nearestEnemyHex(units[0]);
    if (needHex && !hex) return {ok: false, msg: '请给出电子战目标坐标'};
    const band = cmd.band || 'VHF';
    let n = 0;

    // 电子战已拆成 mod：缺席时整块动作直接返回，不能裸调
    if (typeof executeJamming !== 'function') return {ok: false, msg: '电子战模块未启用'};

    units.forEach(u => {
      if (u.dead || u.carriedBy) return;
      let ok = false;
      if (action === 'jam') {
        if (u.def.ew.jam > 0) ok = executeJamming(u, hex.c, hex.r, band);
      } else if (action === 'recon') {
        ok = executeEWRecon(u, hex.c, hex.r);
      } else if (action === 'decoy') {
        if (u.def.ew.decoy > 0) ok = executeDecoy(u, hex.c, hex.r);
      } else if (action === 'shield') {
        ok = executeShield(u);
      } else if (action === 'arm') {
        ok = executeARM(u, hex.c, hex.r);
      } else if (action === 'counter') {
        ok = executeCounterBattery(u);
      } else if (action === 'hack') {
        ok = executeHack(u, hex.c, hex.r);
      }
      if (ok) { n++; u._macro = null; }
    });

    if (!n) {
      return {ok: false, msg: '电子战未执行：单位能力/距离/MP 不足（干扰需 EW 单位，破译需干扰≥5）'};
    }
    const names = {
      jam: '软杀伤干扰', recon: '电子侦察', decoy: '电子欺骗',
      shield: '电子防护', arm: '反辐射打击', counter: '反炮兵雷达', hack: '密码破译'
    };
    return {ok: true, msg: `${names[action] || action}：${n} 个单位执行`};
  }

  function execFace(cmd) {
    const units = resolveUnits(cmd);
    const u = units[0] || G.sel;
    if (!u) return {ok: false, msg: '请先选择单位'};
    const dir = clampInt(+cmd.dir || 0, 0, 5);
    u.facing = dir % 6;
    draw();
    return {ok: true, msg: `${u.def.name} 转向 ${dir}`};
  }

  function execEndTurn() {
    if (G.gameOver) return {ok: false, msg: '战斗已结束'};
    if (G.aiRunning) return {ok: false, msg: 'AI 正在行动，无法结束回合'};
    window.endTurn();
    return {ok: true, msg: '已结束回合'};
  }

  const ACTION_ALIAS = {
    fire: 'attack', shoot: 'attack', attackmove: 'move', moveto: 'move',
    setstance: 'stance', defense: 'defend', defendstance: 'stance',
    withdraw: 'retreat', mount: 'board', dismount: 'unload', resupply: 'supply',
    jamming: 'ew', selectunits: 'select', endturn: 'endTurn',
    mine: 'engineer', repair: 'engineer', fortify: 'engineer',
    clear: 'clearSelection', deselect: 'clearSelection', noop: 'none', stop: 'wait'
  };

  function execCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return {ok: false, msg: '空指令'};
    let action = String(cmd.action || cmd.type || '').trim();
    if (!action) return {ok: false, msg: '指令缺少 action'};
    action = ACTION_ALIAS[action] || ACTION_ALIAS[action.toLowerCase()] || action;
    const name = action.toLowerCase();

    switch (name) {
      case 'select':         return execSelect(cmd);
      case 'clearselection': return execClearSelection();
      case 'move':           return execMove(cmd);
      case 'attack':         return execAttack(cmd);
      case 'areafire':       return execAreaFire(cmd);
      case 'defend':         return execDefend(cmd);
      case 'stance':         return execStance(cmd);
      case 'recon':          return execRecon(cmd);
      case 'retreat':        return execRetreat(cmd);
      case 'board':          return execBoard(cmd);
      case 'unload':         return execUnload(cmd);
      case 'supply':         return execSupply(cmd);
      case 'engineer':       return execEngineer(cmd);
      case 'ew':             return execEW(cmd);
      case 'face':           return execFace(cmd);
      case 'endturn':        return execEndTurn();
      case 'wait':           return {ok: true, msg: '待命'};
      case 'none':           return {ok: true, msg: ''};
      default:
        return {ok: false, msg: '未知指令：' + action};
    }
  }

  /* ============================================================
   * 6. 本地规则解析（无 API / 请求失败时兜底）
   * ============================================================ */
  function normalizeText(s) {
    return String(s)
      .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[，、；]/g, ',')
      .replace(/[：]/g, ':')
      .replace(/[（]/g, '(').replace(/[）]/g, ')')
      .replace(/[【]/g, '[').replace(/[】]/g, ']')
      .replace(/[－—–]/g, '-')
      .toLowerCase();
  }

  function findHex(t) {
    const pats = [
      /[(\[]\s*(\d{1,3})\s*,\s*(\d{1,3})\s*[)\]]/,
      /(?:格|坐标|位置)\s*[(\[]?\s*(\d{1,3})\s*,\s*(\d{1,3})/,
      /(\d{1,3})\s*,\s*(\d{1,3})/,
      /(\d{1,3})\s+(\d{1,3})(?!\d)/
    ];
    for (let i = 0; i < pats.length; i++) {
      const m = t.match(pats[i]);
      if (!m) continue;
      const c = parseInt(m[1], 10), r = parseInt(m[2], 10);
      if (c >= 0 && r >= 0 && (!G.map || (c < G.map.cols && r < G.map.rows))) return {c: c, r: r};
    }
    return null;
  }

  function findDirection(t) {
    const words = [
      ['东北', 'ne'], ['西北', 'nw'], ['东南', 'se'], ['西南', 'sw'],
      ['右上', 'ne'], ['左上', 'nw'], ['右下', 'se'], ['左下', 'sw'],
      ['北面', 'n'], ['南面', 's'], ['东面', 'e'], ['西面', 'w'],
      ['向北', 'n'], ['向南', 's'], ['向东', 'e'], ['向西', 'w'],
      ['朝北', 'n'], ['朝南', 's'], ['朝东', 'e'], ['朝西', 'w'],
      ['北', 'n'], ['南', 's'], ['东', 'e'], ['西', 'w'],
      ['上', 'n'], ['下', 's'], ['左', 'w'], ['右', 'e']
    ];
    for (let i = 0; i < words.length; i++) {
      if (t.includes(words[i][0])) return words[i][1];
    }
    return null;
  }

  function findSteps(t) {
    let m = t.match(/(\d{1,2})\s*(?:个)?(?:格|步|hex)/);
    if (m) return parseInt(m[1], 10);
    m = t.match(/(?:移动|移动至|前进|推进|后退|后撤|退)\s*(\d{1,2})/);
    if (m) return parseInt(m[1], 10);
    return 0;
  }

  function findFilter(t) {
    for (let i = 0; i < CAT_ALIAS_SORTED.length; i++) {
      const k = CAT_ALIAS_SORTED[i];
      if (t.includes(k)) return {cats: [CAT_ALIAS[k]]};
    }
    for (const k in CAT_INFO) {
      if (t.toUpperCase().includes(k)) return {cats: [k]};
    }
    if (/全军|所有|全体|全部|一切/.test(t)) return {};
    return null;
  }

  function findEW(t) {
    if (/(干扰|软杀伤|压制通信)/.test(t)) return 'jam';
    if (/(诱饵|电子欺骗|欺骗)/.test(t)) return 'decoy';
    if (/(反辐射)/.test(t)) return 'arm';
    if (/(反炮兵)/.test(t)) return 'counter';
    if (/(破译|破解|解码)/.test(t)) return 'hack';
    if (/(电子防护|电子屏蔽|电磁防护)/.test(t)) return 'shield';
    if (/(电子侦察|电子侦查)/.test(t)) return 'recon';
    if (/(电子战)/.test(t)) return 'jam';
    return null;
  }

  function parseLocal(text) {
    const t = normalizeText(text);
    const plan = {reply: '', commands: [], source: 'local'};
    if (!t.trim()) { plan.reply = '请输入命令'; return plan; }

    const hex = findHex(t);
    const filter = findFilter(t);
    const dir = findDirection(t);
    const steps = findSteps(t);
    const hasSel = defaultSelection().length > 0;

    /* ---- 结束回合 ---- */
    if (/(结束回合|过回合|结束行动|下一回合|end\s*turn)/.test(t)) {
      plan.commands.push({action: 'endTurn'});
      plan.reply = '结束当前回合。';
      return plan;
    }

    /* ---- 取消选择 ---- */
    if (/(取消选择|清空选择|deselect)/.test(t)) {
      plan.commands.push({action: 'clearSelection'});
      plan.reply = '已取消选择。';
      return plan;
    }

    /* ---- 电子战（先于普通攻击，避免“干扰”被吃掉） ---- */
    const ewAction = findEW(t);
    if (ewAction) {
      const cmd = {action: 'ew', ewAction: ewAction};
      const tgt = hex || nearestEnemyHex(null);
      if (tgt) cmd.target = tgt;
      if (/vhf/i.test(t)) cmd.band = 'VHF';
      else if (/uhf/i.test(t)) cmd.band = 'UHF';
      else if (/satcom/i.test(t)) cmd.band = 'SATCOM';
      else if (/radar|雷达/i.test(t)) cmd.band = 'RADAR';
      else if (/hf/.test(t)) cmd.band = 'HF';
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = `执行${{jam: '软杀伤干扰', recon: '电子侦察', decoy: '电子欺骗', shield: '电子防护', arm: '反辐射打击', counter: '反炮兵扫描', hack: '密码破译'}[ewAction]}。`;
      return plan;
    }

    /* ---- 姿态 ---- */
    if (/(姿态|行进姿态|防御姿态|攻击姿态)/.test(t)) {
      const st = /攻击/.test(t) ? 'attack' : /(行进|移动)/.test(t) ? 'move' : 'defense';
      const cmd = {action: 'stance', stance: st};
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = '调整姿态为「' + STANCE_INFO[st].n + '」。';
      return plan;
    }

    /* ---- 攻击移动 ---- */
    if (/(攻击移动|边打边走|突击前进)/.test(t)) {
      if (!hex && !dir) { plan.reply = '请给出攻击移动的目标坐标或方向。'; return plan; }
      const cmd = {action: 'move', mode: 'attackMove'};
      if (hex) cmd.target = hex;
      else { cmd.direction = dir; cmd.steps = steps || 1; }
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = hex ? `攻击移动至(${hex.c},${hex.r})。` : `按${DIR_WORDS_CN[dir] || dir}方向攻击移动${steps || 1}格。`;
      return plan;
    }

    /* ---- 攻击 / 区域火力 ---- */
    if (/(攻击|射击|开火|打击|集火|打掉|消灭|压制|轰击|炮击|火力)/.test(t)) {
      const mode = /压制/.test(t) ? 'suppress' : 'attack';
      const area = /(区域|覆盖|炮击|轰击|曲射|炮火|火力压制)/.test(t);
      const cmd = {action: area ? 'areaFire' : 'attack', mode: mode, advance: true};
      if (hex) cmd.target = hex;
      if (filter) cmd.filter = filter;
      if (!hex && !filter && !hasSel) {
        plan.reply = '请先框选部队，或指定目标坐标，如“所有坦克攻击(12,8)”。';
        return plan;
      }
      plan.commands.push(cmd);
      plan.reply = (area ? '区域火力' : (mode === 'suppress' ? '压制' : '攻击')) +
        (hex ? `目标(${hex.c},${hex.r})。` : '最近可见敌军。');
      return plan;
    }

    /* ---- 工兵作业（先于防守：避免“工兵构筑工事”落进防守分支） ---- */
    const engOp = /(破障|清障|清除障碍|排障)/.test(t) ? 'clear'
      : /(布雷|埋雷|设雷)/.test(t) ? 'mine'
      : /(修车|维修|抢修|修理)/.test(t) ? 'repair'
      : (/(工事|筑垒|加固)/.test(t) && /(工兵|工程)/.test(t)) ? 'fortify'
      : null;
    if (engOp) {
      const cmd = {action: 'engineer', op: engOp};
      if (hex) cmd.target = hex;
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = `${ {fortify: '构筑工事', clear: '破障', mine: '布雷', repair: '抢修'}[engOp] }。`;
      return plan;
    }

    /* ---- 撤退 ---- */
    if (/(撤退|撤离|脱离接触|retreat)/.test(t)) {
      const cmd = {action: 'retreat'};
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = '部队脱离接触后撤。';
      return plan;
    }

    /* ---- 移动 / 框选移动 ---- */
    if (/(移动|前进|推进|开到|开往|前往|转移|赶到|后退|移动至|移动到|框选移动)/.test(t) ||
        (hex && /(到|至|去|向)/.test(t))) {
      const cmd = {action: 'move', mode: 'move'};
      if (hex) cmd.target = hex;
      else if (dir) { cmd.direction = dir; cmd.steps = steps || 1; }
      else { plan.reply = '请给出目标坐标或方向，如“移动到(12,8)”“向北2格”。'; return plan; }
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = hex ? `移动到(${hex.c},${hex.r})。` : `向${DIR_WORDS_CN[dir] || dir}移动${steps || 1}格。`;
      return plan;
    }

    /* ---- 防守 ---- */
    if (/(防守|防御|固守|驻守|布防|守住|工事)/.test(t)) {
      if (!hasSel && !filter) { plan.reply = '请先框选部队，或说“全军防守”。'; return plan; }
      const cmd = {action: 'defend', digIn: /(工事|挖掘|构筑)/.test(t)};
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = '部队进入防御，就地固守。';
      return plan;
    }

    /* ---- 侦察 ---- */
    if (/(侦察|侦查|搜索|探明)/.test(t)) {
      if (!hasSel && !filter) { plan.reply = '请先框选部队，或说“全军侦察”。'; return plan; }
      const cmd = {action: 'recon'};
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = '部队前出侦察。';
      return plan;
    }

    /* ---- 上/下车、补给 ---- */
    if (/(上车|登车|搭载|上载具|乘车)/.test(t)) {
      const cmd = {action: 'board'};
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = '步兵就近登车。';
      return plan;
    }
    if (/(下车|卸载|放下步兵)/.test(t)) {
      const cmd = {action: 'unload'};
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = '载具放下步兵。';
      return plan;
    }
    if (/(补充弹药|补给弹药|进行补给|补给一下|补给)/.test(t)) {
      const cmd = {action: 'supply'};
      if (filter) cmd.filter = filter;
      plan.commands.push(cmd);
      plan.reply = '就近补充弹药。';
      return plan;
    }

    /* ---- 选择 ---- */
    if (/(选择|选中|选取|点选)/.test(t)) {
      if (!filter) { plan.reply = '请说明选择哪些单位，如“选择所有坦克”。'; return plan; }
      const cmd = {action: 'select', filter: filter};
      if (/(追加|加上|以及|并且)/.test(t)) cmd.mode = 'add';
      plan.commands.push(cmd);
      plan.reply = '已更新选择。';
      return plan;
    }

    /* ---- 转向 ---- */
    if (/(转向|朝向|面向)/.test(t) && dir) {
      plan.commands.push({action: 'face', dir: DIR_FACING[dir] != null ? DIR_FACING[dir] : 0});
      plan.reply = `部队转向${DIR_WORDS_CN[dir]}。`;
      return plan;
    }

    /* ---- 待命 ---- */
    if (/(待命|待机|原地|停止)/.test(t)) {
      plan.commands.push({action: 'wait'});
      plan.reply = '部队原地待命。';
      return plan;
    }

    plan.reply = '未识别该命令。可以说：移动 / 框选移动 / 攻击 / 区域火力 / 防守 / 侦察 / 撤退 / 上车 / 补给 / 干扰 / 破译 / 结束回合（需要目标时请带坐标，如“(12,8)”）。';
    return plan;
  }

  /* ============================================================
   * 7. 入口：执行 / 代打
   * ============================================================ */
  const _ui = {
    pick: null,       // null | 'move' | 'attackMove' | 'attack' | 'areaFire'
    marker: null,     // {c,r,kind,until}
    replyLines: []
  };

  function renderReply() {
    const el = document.getElementById('llmReply');
    if (el) {
      el.textContent = _ui.replyLines.join('\n');
      el.scrollTop = el.scrollHeight;
    }
  }

  function appendReply(line) {
    if (!line) return;
    _ui.replyLines.push(line);
    if (_ui.replyLines.length > 40) _ui.replyLines.shift();
    renderReply();
  }

  const HELP_LINES = [
    '【自然语言命令】',
    '· 框选的坦克移动到(12,8)    · 向东北移动2格',
    '· 所有火炮区域火力(18,6)    · 全军压制(18,6)',
    '· 全军攻击最近敌人          · 攻击(14,5)',
    '· 全军防守 / 所有步兵构筑工事固守',
    '· 全军侦察 / 全军撤退 / 上车 / 下车 / 补给',
    '· 干扰(8,4) VHF / 破译(8,4) / 反辐射打击(8,4)',
    '· 工兵布雷(5,15) / 破障(5,15) / 抢修车辆 / 构筑工事',
    '· 姿态攻击 / 转向北 / 选择所有坦克 / 结束回合',
    '【鼠标操作】',
    '· 左键拖拽框选（Shift+左键多选）→ 点「框选移动」→ 点目标格',
    '· 也可「点选攻击」「点选炮击」：先选部队，再点敌方目标',
    '【说明】',
    '· 未配置 API Key 时自动使用本地规则解析，命令同样可用',
    '· 配置后由大模型解析，能理解更自由的表述与多步命令'
  ];

  function applyPlan(plan) {
    if (!plan) return [];
    CFG.lastReply = plan.reply || '';
    if (plan.reply) appendReply('🧠 ' + plan.reply);
    if (plan.source === 'local') appendReply('（本地规则解析）');

    const results = [];
    (plan.commands || []).forEach(cmd => {
      let r;
      try { r = execCommand(cmd); }
      catch (e) { r = {ok: false, msg: '指令异常：' + (e && e.message ? e.message : e)}; }
      if (!r) r = {ok: false, msg: '指令无返回'};
      results.push(r);
      if (r.msg) {
        appendReply((r.ok ? '✔ ' : '⚠ ') + r.msg);
        log((r.ok ? '✔ ' : '⚠ ') + r.msg, r.ok ? 'lg-ok' : 'lg-sys');
      }
    });
    if (plan.commands && plan.commands.length) {
      appendReply('—— 共执行 ' + plan.commands.length + ' 条指令 ——');
    }
    updateUI();
    draw();
    return results;
  }

  async function submitCommand(text) {
    text = String(text || '').trim();
    if (!text) return;
    appendReply('👤 ' + text);
    CFG.thinking = true;
    refreshStatus();
    setHint('正在解析命令…');
    try {
      const plan = await parseCommand(text, G.side);
      applyPlan(plan);
    } catch (e) {
      log('❌ 指令失败：' + e.message, 'lg-hit');
      appendReply('❌ ' + e.message);
    } finally {
      CFG.thinking = false;
      refreshStatus();
      setHint(DEFAULT_HINT);
    }
  }

  async function autoPlay() {
    if (G.ai[G.side]) { log('当前方由规则 AI 控制，无需代打', 'lg-sys'); return; }
    if (!CFG.apiKey) { log('请先在配置中填写 API Key', 'lg-sys'); openConfigModal(); return; }
    if (G.aiRunning) { log('AI 正在行动，请稍候', 'lg-sys'); return; }

    CFG.thinking = true;
    refreshStatus();
    setHint('大模型正在制定本回合计划…');
    appendReply('🤖 正在制定本回合行动计划…');
    try {
      const raw = await chat([
        {role: 'system', content: CMD_SYS},
        {
          role: 'user',
          content: '【任务】为' + SIDE_NAME[G.side] + '制定本回合行动计划，输出 commands 数组（最多 12 条，' +
            '覆盖主要作战单位；先侦察/火力准备，再机动，最后进攻）。\n\n【战场态势】\n' + JSON.stringify(snapshot(G.side)) + '\n\n只输出 JSON。'
        }
      ], {json: true, maxTok: Math.max(CFG.maxTok, 1200), temp: 0.35});

      const plan = normalizePlan(extractJSON(raw), 'llm');
      applyPlan(plan);
    } catch (e) {
      log('❌ 代打失败：' + e.message, 'lg-hit');
      appendReply('❌ 代打失败：' + e.message);
    } finally {
      CFG.thinking = false;
      refreshStatus();
      setHint(DEFAULT_HINT);
    }
  }

  /* ============================================================
   * 8. UI
   * ============================================================ */
  function setHint(text) {
    const el = document.getElementById('llmHint');
    if (el) el.textContent = text;
    const bar = document.getElementById('llmHintBar');
    if (bar) {
      bar.textContent = text;
      bar.style.display = _ui.pick ? 'block' : 'none';
    }
  }

  /* 面板样式：只用主题变量，字号/圆角/间距对齐 theme.css 与 panels.css */
  const PANEL_CSS =
    '#llmPanel{padding:6px 9px}' +
    '#llmPanel h3{display:flex;align-items:center;gap:5px;margin-bottom:5px}' +
    '#llmPanel h3 .t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#llmStatus{font-size:9.5px;padding:0 5px;border-radius:8px;background:var(--bg-2);' +
      'color:var(--fg-dim);letter-spacing:0;text-transform:none;font-weight:400;flex-shrink:0}' +
    '#llmFold,#llmHelp{cursor:pointer;color:var(--fg-mute);font-size:11px;line-height:1;' +
      'padding:0 2px;flex-shrink:0;user-select:none}' +
    '#llmFold:hover,#llmHelp:hover{color:var(--accent)}' +
    '#llmPanel textarea{font-size:11px;min-height:32px;resize:vertical;line-height:1.4}' +
    '#llmPanel .btnrow{display:flex;gap:3px;margin-top:3px}' +
    '#llmPanel .btnrow button{flex:1;min-width:0;padding-left:2px;padding-right:2px;' +
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#llmHint{margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#llmReply{font-family:Consolas,monospace;font-size:10.5px;line-height:1.45;color:var(--fg-mute);' +
      'background:#0a0d12;border:1px solid var(--bg-2);border-radius:4px;padding:4px 6px;' +
      'margin-top:4px;max-height:96px;overflow-y:auto;white-space:pre-wrap}' +
    '#llmSel{font-size:10px;color:var(--fg-dim);margin-top:3px;line-height:1.4}' +
    '#llmHintBar{position:absolute;left:14px;bottom:14px;background:#161b22ee;border-radius:6px;' +
      'border:1px solid var(--gold);color:var(--gold);padding:5px 10px;font-size:11px;' +
      'z-index:20;display:none;pointer-events:none;max-width:70%}';

  function buildPanel() {
    const aside = document.getElementById('right');
    if (!aside || document.getElementById('llmPanel')) return;

    const p = document.createElement('div');
    p.id = 'llmPanel';
    p.className = 'panel';
    p.innerHTML =
      '<style>' + PANEL_CSS + '</style>' +
      '<h3><span class="t">🧠 大模型指挥官</span>' +
        '<span id="llmStatus">未启用</span>' +
        '<span id="llmFold" title="折叠 / 展开">▾</span>' +
        '<span id="llmHelp" title="命令示例">？</span></h3>' +
      '<div id="llmBody">' +
        '<div id="llmHint" class="hint">' + DEFAULT_HINT + '</div>' +
        '<textarea id="llmCmd" rows="2" placeholder="中文命令，Enter 执行 · Shift+Enter 换行"></textarea>' +
        '<div class="btnrow">' +
          '<button id="llmSend" class="active" style="flex:2">执行</button>' +
          '<button id="llmBoxMove" class="sm" style="flex:1.7">框选移动</button>' +
        '</div>' +
        '<div class="btnrow">' +
          '<button id="llmPickAtk" class="sm">点选攻击</button>' +
          '<button id="llmPickFire" class="sm">点选炮击</button>' +
        '</div>' +
        '<div class="btnrow">' +
          '<button id="llmQuickAtk" class="sm">进攻</button>' +
          '<button id="llmQuickDef" class="sm">防守</button>' +
          '<button id="llmQuickRec" class="sm">侦察</button>' +
          '<button id="llmQuickRet" class="sm">撤退</button>' +
          '<button id="llmQuickEnd" class="sm">结束</button>' +
        '</div>' +
        '<div class="btnrow">' +
          '<button id="llmCfgBtn" class="sm">配置</button>' +
          '<button id="llmTogBtn" class="sm">战略</button>' +
          '<button id="llmAutoBtn" class="sm">代打</button>' +
        '</div>' +
        '<div id="llmReply"></div>' +
        '<div id="llmSel"></div>' +
      '</div>';

    aside.insertBefore(p, aside.firstChild);

    const stage = document.getElementById('stage');
    if (stage && !document.getElementById('llmHintBar')) {
      const bar = document.createElement('div');
      bar.id = 'llmHintBar';
      stage.appendChild(bar);
    }

    // 折叠（记住用户选择，默认展开）
    const body = document.getElementById('llmBody');
    let folded = localStorage.getItem('mtse_llm_fold') === '1';
    const applyFold = () => {
      body.style.display = folded ? 'none' : 'block';
      document.getElementById('llmFold').textContent = folded ? '▸' : '▾';
    };
    document.getElementById('llmFold').onclick = () => {
      folded = !folded;
      localStorage.setItem('mtse_llm_fold', folded ? '1' : '0');
      applyFold();
    };
    applyFold();

    const input = document.getElementById('llmCmd');
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        const text = input.value;
        input.value = '';
        submitCommand(text);
      }
    });

    document.getElementById('llmSend').onclick = () => {
      const text = input.value;
      input.value = '';
      submitCommand(text);
    };
    document.getElementById('llmBoxMove').onclick = () => armPick('move');
    document.getElementById('llmPickAtk').onclick = () => armPick('attack');
    document.getElementById('llmPickFire').onclick = () => armPick('areaFire');
    document.getElementById('llmQuickAtk').onclick = () => submitCommand('全军攻击最近敌人');
    document.getElementById('llmQuickDef').onclick = () => submitCommand('全军防守');
    document.getElementById('llmQuickRec').onclick = () => submitCommand('全军侦察');
    document.getElementById('llmQuickRet').onclick = () => submitCommand('全军撤退');
    document.getElementById('llmQuickEnd').onclick = () => submitCommand('结束回合');
    document.getElementById('llmCfgBtn').onclick = openConfigModal;
    document.getElementById('llmHelp').onclick = () => {
      _ui.replyLines = HELP_LINES.slice();
      renderReply();
    };
    document.getElementById('llmTogBtn').onclick = () => {
      if (!CFG.apiKey) { log('请先配置 API Key', 'lg-sys'); openConfigModal(); return; }
      CFG.enabled = !CFG.enabled;
      saveCfg();
      refreshStatus();
      log('LLM 自动战略' + (CFG.enabled ? '已启用' : '已禁用'), 'lg-ew');
    };
    document.getElementById('llmAutoBtn').onclick = () => autoPlay();

    // Esc 退出选点模式（不阻断游戏自身的 Esc 处理）
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && _ui.pick) cancelPick();
    }, true);

    refreshStatus();
    setInterval(refreshStatus, 800);
  }

  function refreshStatus() {
    const st = document.getElementById('llmStatus');
    if (!st) return;
    // 用主题色令牌，避免自造色值破坏整体配色
    const setChip = (text, color, bg) => {
      st.textContent = text;
      st.style.color = color;
      st.style.background = bg;
    };
    if (CFG.thinking) setChip('思考中', 'var(--gold)', '#3a2f12');
    else if (CFG.enabled) setChip('战略·开', 'var(--good)', '#12261a');
    else if (CFG.apiKey) setChip('就绪', 'var(--accent)', '#12233a');
    else setChip('未配置', 'var(--fg-dim)', 'var(--bg-2)');

    const btn = document.getElementById('llmTogBtn');
    if (btn) {
      btn.textContent = CFG.enabled ? '战略·开' : '战略·关';
      btn.className = CFG.enabled ? 'sm active' : 'sm';
    }

    const sel = document.getElementById('llmSel');
    if (sel) {
      const n = defaultSelection().length;
      const pickName = {move: '框选移动', attackMove: '攻击移动', attack: '点选攻击', areaFire: '点选炮击'}[_ui.pick];
      sel.textContent = '已选 ' + n + ' 个单位' + (pickName ? ' · ' + pickName + '：点击地图目标格' : '') +
        (CFG.apiKey ? '' : ' · 未配置 API（用本地规则）');
    }
  }

  function armPick(kind) {
    if (_ui.pick === kind) { cancelPick(); return; }
    _ui.pick = kind;
    // 强制回到选择模式：框选拖拽只在 G.mode==='select' 时生效
    if (typeof G !== 'undefined' && G) {
      G.mode = 'select';
      if (typeof setModeBtn === 'function') setModeBtn('mSel');
    }
    const tips = {
      move: '▣ 框选移动：拖拽框选部队，再点击目标格（Esc 取消）',
      attack: '⚔ 点选攻击：点击敌方单位或格点，所选部队自动开火/推进（Esc 取消）',
      areaFire: '🎯 点选炮击：点击目标中心格，所选区火力单位执行区域射击（Esc 取消）'
    };
    setHint(tips[kind] || DEFAULT_HINT);
    ['llmBoxMove', 'llmPickAtk', 'llmPickFire'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.toggle('active',
          (id === 'llmBoxMove' && kind === 'move') ||
          (id === 'llmPickAtk' && kind === 'attack') ||
          (id === 'llmPickFire' && kind === 'areaFire'));
      }
    });
    log(tips[kind] || '', 'lg-ew');
    draw();
  }

  function cancelPick() {
    _ui.pick = null;
    setHint(DEFAULT_HINT);
    ['llmBoxMove', 'llmPickAtk', 'llmPickFire'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active');
    });
    refreshStatus();
    draw();
  }

  function openConfigModal() {
    let m = document.getElementById('llmCfgModal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'llmCfgModal';
      m.className = 'modal';
      m.innerHTML =
        '<div class="modalBox" style="max-width:660px">' +
          '<h2>🧠 大模型指挥官配置</h2>' +
          '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px">' +
            '<label>API Endpoint</label>' +
            '<input id="llm_ep" placeholder="https://api.openai.com/v1/chat/completions">' +
            '<label>API Key</label>' +
            '<input id="llm_key" type="password" placeholder="sk-...">' +
            '<label>模型</label>' +
            '<input id="llm_model" placeholder="gpt-4o-mini / deepseek-chat / qwen-plus">' +
            '<label>温度</label>' +
            '<input id="llm_temp" type="number" step="0.05" min="0" max="2" value="0.2">' +
            '<label>最大 Token</label>' +
            '<input id="llm_max" type="number" min="200" max="4000" value="1200">' +
            '<label>自然语言解析</label>' +
            '<label style="display:flex;align-items:center;gap:6px;margin:0">' +
              '<input id="llm_use" type="checkbox" style="width:auto"> 使用大模型（关闭则只用本地规则）' +
            '</label>' +
          '</div>' +
          '<div class="hint" style="margin-top:8px">' +
            '支持任意 OpenAI Chat Completions 兼容端点：OpenAI · DeepSeek · 通义千问 · Moonshot · 本地 Ollama/LM Studio。<br>' +
            '配置只保存在本机 localStorage，不会上传。' +
          '</div>' +
          '<div style="display:flex;gap:6px;margin-top:10px">' +
            '<button id="llm_ok" class="active" style="flex:1">保存</button>' +
            '<button id="llm_test" class="sm">测试连接</button>' +
            '<button id="llm_cancel" class="sm">取消</button>' +
          '</div>' +
          '<div id="llm_testOut" class="hint" style="margin-top:6px"></div>' +
        '</div>';
      document.body.appendChild(m);
    }
    m.classList.add('on');
    document.getElementById('llm_ep').value = CFG.endpoint;
    document.getElementById('llm_key').value = CFG.apiKey;
    document.getElementById('llm_model').value = CFG.model;
    document.getElementById('llm_temp').value = CFG.temp;
    document.getElementById('llm_max').value = CFG.maxTok;
    document.getElementById('llm_use').checked = CFG.useLLM;

    document.getElementById('llm_ok').onclick = () => {
      CFG.endpoint = document.getElementById('llm_ep').value.trim() || CFG.endpoint;
      CFG.apiKey = document.getElementById('llm_key').value.trim();
      CFG.model = document.getElementById('llm_model').value.trim() || 'gpt-4o-mini';
      CFG.temp = parseFloat(document.getElementById('llm_temp').value);
      if (!isFinite(CFG.temp)) CFG.temp = 0.2;
      CFG.maxTok = parseInt(document.getElementById('llm_max').value, 10) || 1200;
      CFG.useLLM = document.getElementById('llm_use').checked;
      saveCfg();
      refreshStatus();
      m.classList.remove('on');
      log('LLM 配置已保存', 'lg-ok');
    };
    document.getElementById('llm_test').onclick = () => testLLM();
    document.getElementById('llm_cancel').onclick = () => m.classList.remove('on');
  }

  async function testLLM() {
    if (!CFG.apiKey) {
      document.getElementById('llm_testOut').textContent = '❌ 请先填写 API Key';
      return;
    }
    const out = document.getElementById('llm_testOut');
    out.textContent = '测试中…';
    try {
      const plan = await queryStrategy(0);
      out.textContent = '✅ 连接成功：' + plan.macro + ' — ' + plan.reasoning;
      log('✅ LLM 测试成功：' + plan.macro + ' — ' + plan.reasoning, 'lg-ok');
    } catch (e) {
      out.textContent = '❌ 失败：' + e.message;
      log('❌ LLM 测试失败：' + e.message, 'lg-hit');
    }
  }

  /* ============================================================
   * 9. 地图点选 / 目标标记
   * ============================================================ */
  function onMapClick(c, r) {
    if (!_ui.pick) return false;
    const units = defaultSelection();
    if (!units.length) {
      log('请先左键拖拽框选部队（或 Shift+左键多选）', 'lg-sys');
      return true;
    }
    const kind = _ui.pick;

    if (kind === 'move' || kind === 'attackMove') {
      const occ = unitAt(c, r);
      if (occ && occ.side !== G.side) {
        log('目标格有敌军：请用「点选攻击」或说“攻击移动(”', 'lg-sys');
        return true;
      }
      const res = groupMove(units, {c: c, r: r}, {attackMove: kind === 'attackMove'});
      if (res.ok) _ui.marker = {c: c, r: r, kind: 'move', until: Date.now() + 5000};
      log((res.ok ? '✔ ' : '⚠ ') + res.msg, res.ok ? 'lg-ok' : 'lg-sys');
      appendReply((res.ok ? '✔ ' : '⚠ ') + res.msg);
      cancelPick();
      updateUI();
      draw();
      return true;
    }

    if (kind === 'attack') {
      const res = execAttack({target: {c: c, r: r}, useSelection: true, advance: true});
      log((res.ok ? '✔ ' : '⚠ ') + res.msg, res.ok ? 'lg-ok' : 'lg-sys');
      appendReply((res.ok ? '✔ ' : '⚠ ') + res.msg);
      cancelPick();
      return true;
    }

    if (kind === 'areaFire') {
      const res = execAreaFire({target: {c: c, r: r}, useSelection: true});
      log((res.ok ? '✔ ' : '⚠ ') + res.msg, res.ok ? 'lg-ok' : 'lg-sys');
      appendReply((res.ok ? '✔ ' : '⚠ ') + res.msg);
      cancelPick();
      return true;
    }

    return false;
  }

  function drawMarker(ev) {
    const m = _ui.marker;
    if (!m) return;
    if (Date.now() > (m.until || 0)) { _ui.marker = null; return; }
    const c2d = (ev && ev.ctx) || (typeof ctx !== 'undefined' ? ctx : null);
    if (!c2d) return;
    const p = hexCenter(m.c, m.r, HS);
    const s = worldToScreen(p.x, p.y);
    const rad = Math.max(10, HS * G.cam.z * 0.92);
    c2d.save();
    c2d.lineWidth = 2.5;
    c2d.strokeStyle = m.kind === 'attack' ? '#f85149' : '#f0b72f';
    if (c2d.setLineDash) c2d.setLineDash([6, 4]);
    hexPath(c2d, s.x, s.y, rad);
    c2d.stroke();
    if (c2d.setLineDash) c2d.setLineDash([]);
    c2d.fillStyle = m.kind === 'attack' ? '#f85149' : '#f0b72f';
    c2d.font = '11px sans-serif';
    c2d.textAlign = 'center';
    c2d.fillText('(' + m.c + ',' + m.r + ')', s.x, s.y - rad - 5);
    c2d.restore();
  }

  /* ============================================================
   * 10. 保留：自动战略（AI 方由大模型选择宏观战略）
   * ============================================================ */
  const MACRO_TO_PREF = {
    attack: 'offensive', defend: 'defensive', recon: 'maneuver',
    fire: 'firepower', ew: 'signals', retreat: 'defensive', auto: null
  };

  function applyPlanToGame(side, plan) {
    const pref = MACRO_TO_PREF[plan.macro];
    if (pref) {
      G.aiPreference[side] = pref;
      log('🧠 LLM 战略: ' + plan.macro + ' → 偏好: ' + pref, 'lg-ew');
    }
    if (plan.focus) {
      G._llmFocus = G._llmFocus || {};
      G._llmFocus[side] = plan.focus;
      log('🧠 LLM 关注格: (' + plan.focus.c + ',' + plan.focus.r + ')', 'lg-ew');
    }
    if (plan.reasoning) log('🧠 理由: ' + plan.reasoning, 'lg-ew');
  }

  const _origRunAI = window.runAI;
  let _strategyPending = false;   // 同一时刻只处理一个战略决策

  window.runAI = function (side) {
    if (G.gameOver) return;
    if (!CFG.enabled || !CFG.apiKey || !G.ai[side]) return _origRunAI(side);
    runAILlm(side);
  };

  /* 只“问战略”，真正的行动仍交给原 runAI。
   * 注意：查询期间不设置 G.aiRunning —— 那是 watchdog 的 8 秒计时开关，
   * 网络慢会被误判断线；也不阻塞规则 AI 自身的节奏。 */
  async function runAILlm(side) {
    if (G.gameOver || G.aiRunning || _strategyPending) return;
    const turn0 = G.turn;
    _strategyPending = true;
    CFG.thinking = true;
    refreshStatus();
    let plan = null;
    try {
      log(`🧠 LLM 指挥官正在为${SIDE_NAME[side]}制定战略…`, 'lg-ew');
      plan = await queryStrategy(side);
      CFG.lastPlan = {side: side, plan: plan, turn: turn0};
      CFG.history.push({turn: turn0, side: side, macro: plan.macro});
      if (CFG.history.length > 30) CFG.history.shift();
    } catch (e) {
      log('⚠ LLM 失败：' + e.message + ' → 回退规则 AI', 'lg-sys');
    } finally {
      _strategyPending = false;
      CFG.thinking = false;
      refreshStatus();
    }

    // 查询期间局面已变（换边/读档/战斗结束）→ 丢弃，避免替错误一方行动
    if (G.gameOver || G.side !== side || G.turn !== turn0) {
      log('⚠ LLM 计划已过期（局面已变化），本轮忽略', 'lg-sys');
      return;
    }
    if (plan) applyPlanToGame(side, plan);
    _origRunAI(side);
  }

  /* ============================================================
   * 11. 注册 mod
   * ============================================================ */
  MTSE.defineMod({
    id: 'llm-ai',
    name: '大模型指挥官',
    version: '2.0.0',
    setup(api) {
      api.override('initGame', orig => function (a, b) {
        const r = orig(a, b);
        _ui.marker = null;
        _ui.pick = null;
        if (CFG.lastPlan) CFG.lastPlan = null;
        return r;
      });

      api.override('handleClick', orig => function (c, r) {
        if (onMapClick(c, r)) return;
        return orig.apply(this, arguments);
      });

      api.on('postDraw', drawMarker);
    }
  });

  if (document.readyState !== 'loading') buildPanel();
  else window.addEventListener('DOMContentLoaded', buildPanel);

  /* 调试入口（浏览器控制台可用） */
  window.MTSE_LLM = {
    CFG: CFG,
    ui: _ui,
    snapshot: snapshot,
    parseLocal: parseLocal,
    parseCommand: parseCommand,
    execCommand: execCommand,
    applyPlan: applyPlan,
    submitCommand: submitCommand,
    groupMove: groupMove,
    autoPlay: autoPlay,
    buildPanel: buildPanel,
    armPick: armPick,
    cancelPick: cancelPick,
    openConfigModal: openConfigModal,
    refreshStatus: refreshStatus
  };

  console.log('[llm-ai] 大模型指挥官 v2.0 就绪');
})();