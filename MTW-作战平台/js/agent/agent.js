/* ============================================================
 * MTSE 核心：多级指挥 Agent 框架 v0.1
 *
 * 定位：平台核心的“指挥层”，不是 mod。
 *   观察（按营/连/排/单车裁剪态势）→ 检索（RAG 条令）→ 规划（LLM 或规则）
 *   → 校验（白名单 + 前置检查）→ 执行（核心动作函数）→ 决策日志
 *
 * 依赖：G、performMove、orderFire、executeAreaFire、endTurn、hexDist、updateUI
 * 可选：/rag/query 服务（agent-server），本地或云端 OpenAI 兼容接口
 * ============================================================ */
(function () {
  'use strict';

  if (typeof window === 'undefined') return;

  /* ============================================================
   * 1. 配置
   * ============================================================ */
  var LS = {
    rag: 'mtse_agent_rag',
    mode: 'mtse_agent_mode',
    level: 'mtse_agent_level'
  };

  var CFG = {
    ragUrl: 'http://127.0.0.1:8137',   // 空 = 不检索
    drlUrl: 'http://127.0.0.1:8137',   // DRL 策略服务（同进程可复用检索服务端口）
    mode: 'suggest',     // suggest | execute
    level: 'BN',         // BN | CO | PLT | UNIT
    timeoutMs: 20000,
    ragTimeoutMs: 3000,
    maxLog: 300
  };

  function lsGet(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, v); } catch (e) {}
  }

  CFG.ragUrl = lsGet(LS.rag) || CFG.ragUrl;
  CFG.mode = lsGet(LS.mode) || CFG.mode;
  CFG.level = lsGet(LS.level) || CFG.level;

  function saveCfg(patch) {
    patch = patch || {};
    if (patch.ragUrl != null) CFG.ragUrl = String(patch.ragUrl);
    if (patch.mode != null) CFG.mode = patch.mode === 'execute' ? 'execute' : 'suggest';
    if (patch.level != null) CFG.level = String(patch.level).toUpperCase();
    lsSet(LS.rag, CFG.ragUrl);
    lsSet(LS.mode, CFG.mode);
    lsSet(LS.level, CFG.level);
    return { mode: CFG.mode, level: CFG.level, ragUrl: CFG.ragUrl };
  }

  /* ============================================================
   * 2. 决策日志
   * ============================================================ */
  var LOG = [];

  function record(rec) {
    rec.ts = rec.ts || Date.now();
    LOG.push(rec);
    if (LOG.length > CFG.maxLog) LOG.shift();
    if (window.MTSE && typeof MTSE.fire === 'function') {
      try { MTSE.fire('agent:decision', rec); } catch (e) {}
    }
    return rec;
  }

  function exportLog() { return JSON.stringify(LOG, null, 2); }
  function clearLog() { LOG.length = 0; }

  /* ============================================================
   * 2b. 跨回合记忆（最近决策 / 重规划）
   * ============================================================ */
  var LS_MEM = 'mtse_agent_mem';
  var MEM = [];
  (function () {
    try {
      var raw = lsGet(LS_MEM);
      if (raw) MEM = JSON.parse(raw) || [];
    } catch (e) { MEM = []; }
  })();

  function memSave() {
    try { lsSet(LS_MEM, JSON.stringify(MEM.slice(-60))); } catch (e) {}
  }
  function memAdd(rec) {
    MEM.push({
      turn: rec.turn, level: rec.level, formation: rec.formation,
      input: rec.input, mode: rec.mode, source: rec.source,
      citations: (rec.citations || []).slice(0, 3),
      ncmd: (rec.commands || []).length,
      ok: (rec.results || []).filter(function (x) { return x.ok; }).length,
      ts: rec.ts
    });
    if (MEM.length > 60) MEM.shift();
    memSave();
  }
  function memRecent(n) { return MEM.slice(-(n || 5)); }
  function memText(n) {
    var list = memRecent(n);
    if (!list.length) return '（无）';
    return list.map(function (m) {
      return 'T' + m.turn + ' [' + m.level + '] ' + String(m.input).slice(0, 40) +
        ' → ' + m.ncmd + ' 条指令/成功 ' + m.ok;
    }).join('\n');
  }
  function clearMemory() { MEM.length = 0; memSave(); }

  /* ============================================================
   * 3. 态势与编队
   * ============================================================ */
  function aliveUnits(side) {
    return (G.units || []).filter(function (u) { return u && !u.dead && (side == null || u.side === side); });
  }
  function visibleEnemies(side) {
    side = side == null ? G.side : side;
    var fog = !G.opt || G.opt.fog !== false;
    return (G.units || []).filter(function (u) {
      return u && !u.dead && u.side !== side && (!fog || (u.spotted && u.spotted[side]));
    });
  }
  function brief(u) {
    return {
      uid: u.uid,
      n: u.def ? u.def.name : '?',
      cat: u.def ? u.def.cat : '?',
      c: u.c, r: u.r,
      hp: Math.round(100 * u.hp / Math.max(1, u.maxHp || u.hp || 1)),
      mp: u.mp != null ? +Number(u.mp).toFixed(1) : undefined
    };
  }
  function inMap(c, r) {
    return !!(G.map && c >= 0 && r >= 0 && c < G.map.cols && r < G.map.rows);
  }
  function toCube(c, r) {
    var x = c - Math.floor((r - (r & 1)) / 2);
    var z = r;
    return { x: x, y: -x - z, z: z };
  }
  function dist(a, b) {
    if (!a || !b) return 999;
    if (typeof hexDist === 'function') {
      try { return hexDist(a, b); } catch (e) {}
    }
    var A = toCube(a.c, a.r), B = toCube(b.c, b.r);
    return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y), Math.abs(A.z - B.z));
  }

  function formationList() {
    return Array.isArray(G.formations) ? G.formations : [];
  }
  function formationById(id) {
    var list = formationList();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function childrenOf(f) {
    if (!f) return [];
    return formationList().filter(function (x) { return x.parentId === f.id; });
  }
  function unitsOfFormation(f) {
    if (!f) return [];
    var out = [], seen = {};
    (function walk(node) {
      if (!node) return;
      (node.unitUids || []).forEach(function (uid) {
        if (seen[uid]) return;
        seen[uid] = 1;
        var u = (G.units || []).filter(function (x) { return x.uid === uid; })[0];
        if (u && !u.dead) out.push(u);
      });
      childrenOf(node).forEach(walk);
    })(f);
    return out;
  }
  function tree(side) {
    var roots = formationList().filter(function (f) { return (side == null || f.side === side) && !f.parentId; });
    function node(f) {
      return {
        id: f.id, echelon: f.echelon, name: f.name || f.id,
        units: (f.unitUids || []).length,
        children: childrenOf(f).map(node)
      };
    }
    return roots.map(node);
  }

  function contextFor(level, formationId, side) {
    side = side == null ? G.side : side;
    level = String(level || CFG.level).toUpperCase();
    var f = formationId ? formationById(formationId) : null;
    var own = f ? unitsOfFormation(f) : aliveUnits(side);
    var foes = visibleEnemies(side);
    var scope = { level: level, turn: G.turn, side: side, formation: f ? { id: f.id, echelon: f.echelon, name: f.name || f.id } : null };
    if (level === 'UNIT') {
      own = own.slice(0, 1);
    } else if (level === 'PLT') {
      own = own.slice(0, 12);
    } else if (level === 'CO') {
      own = own.slice(0, 20);
    } else {
      own = own.slice(0, 30);
    }
    scope.units = own.map(brief);
    scope.enemies = foes.slice(0, 20).map(brief);
    if (level === 'BN' || level === 'CO') scope.tree = tree(side);
    scope.nearest_enemy = foes.length
      ? (function () {
          var base = own[0] || foes[0];
          var t = foes.slice().sort(function (a, b) { return dist(base, a) - dist(base, b); })[0];
          return { uid: t.uid, n: t.def.name, c: t.c, r: t.r, d: dist(base, t) };
        })()
      : null;
    return scope;
  }

  /* ============================================================
   * 4. Mission 协议（上级 → 下级的任务式命令）
   * ============================================================ */
  var TASKS = ['attack', 'defend', 'recon', 'screen', 'support', 'withdraw'];

  function makeMission(o) {
    o = o || {};
    return {
      type: 'mission',
      id: o.id || ('m-' + Date.now().toString(36)),
      from: o.from || null,
      to: o.to || null,
      intent: o.intent || '',
      task: o.task || 'attack',
      ao: o.ao || null,
      window: o.window || null,
      constraints: o.constraints || {},
      priority: o.priority || 2
    };
  }

  function validateMission(m) {
    if (!m || m.type !== 'mission') return { ok: false, reason: '不是 mission' };
    if (!m.to) return { ok: false, reason: '缺少下级编队' };
    if (!formationById(m.to)) return { ok: false, reason: '下级编队不存在: ' + m.to };
    if (m.ao && (!inMap(m.ao.c, m.ao.r))) return { ok: false, reason: '任务区域越界' };
    if (TASKS.indexOf(m.task) < 0) return { ok: false, reason: '任务类型非法: ' + m.task };
    return { ok: true };
  }

  /* ============================================================
   * 5. 白名单与前置检查
   * ============================================================ */
  var ACTIONS = ['select', 'clearselection', 'move', 'attack', 'areafire', 'defend',
    'stance', 'recon', 'retreat', 'board', 'unload', 'supply', 'engineer', 'ew', 'face', 'endturn'];

  function checkCommand(cmd) {
    if (!cmd || typeof cmd.action !== 'string') return { ok: false, reason: '缺少 action' };
    var a = cmd.action.toLowerCase();
    if (ACTIONS.indexOf(a) < 0) return { ok: false, reason: '动作不在白名单: ' + cmd.action };
    if (a === 'move' || a === 'attack' || a === 'areafire' || a === 'recon' || a === 'ew') {
      if (!cmd.target || typeof cmd.target.c !== 'number' || typeof cmd.target.r !== 'number') {
        return { ok: false, reason: a + ' 缺少目标坐标' };
      }
      if (!inMap(cmd.target.c, cmd.target.r)) return { ok: false, reason: '目标越界 (' + cmd.target.c + ',' + cmd.target.r + ')' };
    }
    if (a === 'face' && !(cmd.dir >= 0 && cmd.dir <= 5)) return { ok: false, reason: 'face.dir 必须是 0-5' };
    if (a === 'stance' && !cmd.stance) return { ok: false, reason: 'stance 缺少姿态值' };
    return { ok: true };
  }

  /* ============================================================
   * 6. 动作适配（核心函数）
   * ============================================================ */
  function maxWeaponRange(u) {
    var ws = (u.def && u.def.weapons) || [];
    var m = 0;
    ws.forEach(function (w) { if (w && w.r > m) m = w.r; });
    return m;
  }

  function resolveUnits(cmd, side) {
    side = side == null ? G.side : side;
    if (cmd.useSelection) return (G.selectedUnits || []).slice();
    var list = aliveUnits(side);
    // 没有显式过滤条件时，默认只作用于当前选择，避免“一句话调动全营”
    if (!cmd.filter && (G.selectedUnits || []).length) return (G.selectedUnits || []).slice();
    if (cmd.units && cmd.units.length) {
      var want = cmd.units.map(Number);
      list = list.filter(function (u) { return want.indexOf(u.uid) >= 0; });
    }
    var f = cmd.filter || {};
    if (f.cats && f.cats.length) list = list.filter(function (u) { return f.cats.indexOf(u.def.cat) >= 0; });
    if (f.nameLike) {
      var kw = String(f.nameLike);
      list = list.filter(function (u) { return u.def.name.indexOf(kw) >= 0; });
    }
    if (f.near) {
      list = list.slice().sort(function (a, b) { return dist(a, f.near) - dist(b, f.near); });
      if (f.maxCount) list = list.slice(0, f.maxCount);
    }
    return list;
  }

  var ADAPTERS = {
    select: function (cmd) {
      var list = resolveUnits(cmd);
      if (!list.length) return { ok: false, msg: '没有匹配单位' };
      G.selectedUnits = list.slice();
      G.sel = list[list.length - 1];
      if (typeof updateUI === 'function') updateUI();
      return { ok: true, msg: '已选择 ' + list.length + ' 个单位' };
    },
    clearselection: function () {
      G.selectedUnits = [];
      G.sel = null;
      if (typeof updateUI === 'function') updateUI();
      return { ok: true, msg: '已取消选择' };
    },
    move: function (cmd) {
      var units = resolveUnits(cmd);
      if (!units.length) return { ok: false, msg: '没有可移动单位' };
      var t = cmd.target;
      var moved = 0, failed = [];
      units.forEach(function (u) {
        if (u.dead) return;
        if (typeof performMove === 'function') {
          try { performMove(u, { c: t.c, r: t.r }); moved++; } catch (e) { failed.push(u.def.name); }
        } else { failed.push(u.def.name); }
      });
      if (moved && typeof updateUI === 'function') updateUI();
      return moved ? { ok: true, msg: moved + ' 个单位向 (' + t.c + ',' + t.r + ') 移动' }
        : { ok: false, msg: '移动失败: ' + failed.join('、') };
    },
    attack: function (cmd) {
      var units = resolveUnits(cmd);
      if (!units.length) return { ok: false, msg: '没有可攻击单位' };
      var target = null;
      if (cmd.targetUid != null) target = (G.units || []).filter(function (u) { return u.uid === +cmd.targetUid && !u.dead; })[0];
      if (!target && cmd.target) {
        target = (G.units || []).filter(function (u) {
          return !u.dead && u.c === cmd.target.c && u.r === cmd.target.r && u.side !== G.side;
        })[0];
      }
      if (!target) return { ok: false, msg: '目标格没有敌军' };
      if (G.opt && G.opt.fog && !(target.spotted && target.spotted[G.side])) return { ok: false, msg: '目标未被侦察' };
      var fired = 0;
      units.forEach(function (u) {
        if (u.dead) return;
        var d = dist(u, target);
        if (maxWeaponRange(u) < d) return;
        if (typeof hasLOS === 'function' && !hasLOS(u, target)) return;
        var idx = [];
        ((u.def && u.def.weapons) || []).forEach(function (w, i) { if (w.r >= d) idx.push(i); });
        if (!idx.length) return;
        if (typeof orderFire === 'function') { orderFire(u, target, idx, cmd.mode === 'suppress' ? 'suppress' : 'attack'); fired++; }
      });
      if (fired && typeof updateUI === 'function') updateUI();
      return fired ? { ok: true, msg: fired + ' 个单位向 ' + target.def.name + ' 开火' }
        : { ok: false, msg: '射程/视线不足，无法开火' };
    },
    areafire: function (cmd) {
      var units = resolveUnits(cmd);
      if (!units.length) return { ok: false, msg: '没有可射击单位' };
      var fired = 0;
      units.forEach(function (u) {
        if (u.dead) return;
        var d = dist(u, cmd.target);
        if (maxWeaponRange(u) < d) return;
        var idx = ((u.def && u.def.weapons) || []).map(function (w, i) { return i; }).filter(function (i) { return u.def.weapons[i].r >= d; });
        if (!idx.length) return;
        if (typeof executeAreaFire === 'function') { executeAreaFire(u, cmd.target, idx, cmd.mode === 'suppress' ? 'suppress' : 'attack'); fired++; }
      });
      if (fired && typeof updateUI === 'function') updateUI();
      return fired ? { ok: true, msg: fired + ' 个单位对 (' + cmd.target.c + ',' + cmd.target.r + ') 区域射击' }
        : { ok: false, msg: '没有可用面打击武器或距离不够' };
    },
    stance: function (cmd) {
      var units = resolveUnits(cmd);
      if (!units.length) return { ok: false, msg: '没有单位' };
      units.forEach(function (u) { u.stance = cmd.stance; });
      if (typeof updateUI === 'function') updateUI();
      return { ok: true, msg: units.length + ' 个单位姿态设为 ' + cmd.stance };
    },
    retreat: function (cmd) {
      var units = resolveUnits(cmd);
      if (!units.length) return { ok: false, msg: '没有单位' };
      var foes = visibleEnemies();
      var moved = 0;
      units.forEach(function (u) {
        var away = { c: u.c, r: u.r };
        if (foes.length) {
          var t = foes.slice().sort(function (a, b) { return dist(u, a) - dist(u, b); })[0];
          away = { c: u.c + (u.c - t.c ? Math.sign(u.c - t.c) : 0) * 2, r: u.r + (u.r - t.r ? Math.sign(u.r - t.r) : 0) * 2 };
        } else { away = { c: u.c, r: Math.max(0, u.r - 3) }; }
        if (!inMap(away.c, away.r)) away = { c: Math.max(0, Math.min(G.map.cols - 1, away.c)), r: Math.max(0, Math.min(G.map.rows - 1, away.r)) };
        if (typeof performMove === 'function') { try { performMove(u, away); moved++; } catch (e) {} }
      });
      if (typeof updateUI === 'function') updateUI();
      return moved ? { ok: true, msg: moved + ' 个单位后撤' } : { ok: false, msg: '无法后撤' };
    },
    endturn: function () {
      if (typeof endTurn === 'function') { endTurn(); return { ok: true, msg: '回合结束' }; }
      return { ok: false, msg: 'endTurn 不可用' };
    },
    recon: function (cmd) {
      var units = resolveUnits(cmd);
      if (!units.length) return { ok: false, msg: '没有可侦察单位' };
      var t = cmd.target;
      var used = 0;
      units.forEach(function (u) {
        if (u.def.cat === 'RECON' && u.mp >= 1 && typeof executeEWRecon === 'function') {
          try { if (executeEWRecon(u, t.c, t.r)) used++; } catch (e) {}
        }
      });
      if (used) {
        if (typeof updateUI === 'function') updateUI();
        return { ok: true, msg: used + ' 个侦察单位实施电子侦察' };
      }
      var moved = 0;
      units.forEach(function (u) {
        if (u.mp <= 0) return;
        var reach = (typeof reachableCells === 'function') ? reachableCells(u, u.mp) : [];
        var best = null, bs = Infinity;
        reach.forEach(function (v) {
          var s = Math.abs(dist({ c: v.c, r: v.r }, t) - 4);
          if (s < bs) { bs = s; best = v; }
        });
        if (best && (best.c !== u.c || best.r !== u.r)) { performMove(u, best); moved++; }
        else if (dist(u, t) <= 5) moved++;
      });
      if (typeof updateUI === 'function') updateUI();
      return moved ? { ok: true, msg: moved + ' 个单位向侦察位机动' } : { ok: false, msg: '无法到达侦察位置' };
    },
    defend: function (cmd) {
      var units = resolveUnits(cmd);
      if (!units.length) return { ok: false, msg: '没有单位' };
      var dug = 0;
      units.forEach(function (u) {
        u.stance = 'defense';
        if (u.def.cat === 'ENG' && u.mp >= 2 && typeof engineerFortify === 'function') {
          try { if (engineerFortify(u)) dug++; } catch (e) {}
        }
      });
      if (typeof updateUI === 'function') updateUI();
      return { ok: true, msg: units.length + ' 个单位转入防御' + (dug ? '，' + dug + ' 个工兵构筑工事' : '') };
    },
    ew: function (cmd) {
      var units = resolveUnits(cmd);
      units = units.filter(function (u) { return u.def.ew && u.def.ew.jam > 0; });
      if (!units.length) return { ok: false, msg: '没有电子战装备的单位' };
      if (!cmd.target) return { ok: false, msg: 'ew 缺少目标坐标' };
      var t = cmd.target;
      var mode = cmd.mode === 'hack' ? 'hack' : 'jam';
      var band = cmd.band || 'VHF';
      var okN = 0, why = '';
      units.forEach(function (u) {
        if (mode === 'hack') {
          if (typeof executeHack !== 'function') { why = '电子战模块未启用'; return; }
          try { if (executeHack(u, t.c, t.r)) okN++; } catch (e) { why = e.message; }
        } else {
          if (typeof executeJamming !== 'function') { why = '电子战模块未启用'; return; }
          try { if (executeJamming(u, t.c, t.r, band)) okN++; } catch (e) { why = e.message; }
        }
      });
      if (typeof updateUI === 'function') updateUI();
      return okN
        ? { ok: true, msg: okN + ' 个单位实施' + (mode === 'hack' ? '网络攻击' : '电磁干扰') }
        : { ok: false, msg: why || '干扰条件不满足（距离/MP/装备）' };
    }
  };

  function dispatch(cmds) {
    return cmds.map(function (cmd) {
      var a = String(cmd.action).toLowerCase();
      var fn = ADAPTERS[a];
      if (!fn) return { action: cmd.action, ok: false, msg: '核心暂未接该动作' };
      try {
        var r = fn(cmd) || { ok: false, msg: '无返回' };
        return { action: cmd.action, ok: !!r.ok, msg: r.msg || '' };
      } catch (e) {
        return { action: cmd.action, ok: false, msg: '异常: ' + e.message };
      }
    });
  }

  /* ============================================================
   * 7. RAG 检索
   * ============================================================ */
  function ragQuery(q, k) {
    if (!CFG.ragUrl || typeof fetch !== 'function') return Promise.resolve([]);
    var url = CFG.ragUrl.replace(/\/+$/, '') + '/rag/query?q=' + encodeURIComponent(q) + '&k=' + (k || 4);
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var to = ctl ? setTimeout(function () { ctl.abort(); }, CFG.ragTimeoutMs) : null;
    return fetch(url, { signal: ctl ? ctl.signal : undefined })
      .then(function (res) { if (!res.ok) return { hits: [] }; return res.json(); })
      .then(function (j) {
        return (j.hits || []).map(function (h) {
          return { id: h.id, text: h.text || '', source: h.source || '', page: h.page || 0, score: h.score || 0 };
        });
      })
      .catch(function () { return []; })
      .then(function (r) { if (to) clearTimeout(to); return r; });
  }

  /* ============================================================
   * 8. LLM 调用（复用平台 mtse_llm_* 配置）
   * ============================================================ */
  function llmCfg() {
    return {
      endpoint: lsGet('mtse_llm_endpoint') || '',
      key: lsGet('mtse_llm_key') || '',
      model: lsGet('mtse_llm_model') || 'gpt-4o-mini',
      temp: parseFloat(lsGet('mtse_llm_temp') || '0.2') || 0.2
    };
  }
  function hasLLM() {
    var c = llmCfg();
    return !!(c.endpoint && c.key);
  }
  function chat(messages, opts) {
    opts = opts || {};
    var c = llmCfg();
    if (!c.endpoint || !c.key) return Promise.reject(new Error('未配置 LLM'));
    var body = {
      model: c.model,
      temperature: opts.temp != null ? opts.temp : c.temp,
      max_tokens: opts.maxTok || 900,
      messages: messages
    };
    if (opts.json) body.response_format = { type: 'json_object' };
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var to = ctl ? setTimeout(function () { ctl.abort(); }, opts.timeoutMs || CFG.timeoutMs) : null;
    return fetch(c.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.key },
      body: JSON.stringify(body),
      signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (j) {
      if (to) clearTimeout(to);
      var txt = j && j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
      if (!txt) throw new Error('空响应');
      return txt;
    }).catch(function (e) { if (to) clearTimeout(to); throw e; });
  }

  function extractJSON(raw) {
    if (!raw) return null;
    var s = String(raw).trim();
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) s = s.slice(a, b + 1);
    try { return JSON.parse(s); } catch (e) {}
    var a2 = s.indexOf('{'), b2 = s.lastIndexOf('}');
    return null;
  }

  /* ============================================================
   * 9. 规划
   * ============================================================ */
  var LEVEL_SYS = {
    BN: '你是合成营营长，负责主攻/助攻/预备队、火力分配与给连下达任务。只用平台注册的动作与编队，不编造单位。',
    CO: '你是连长，把营的任务分解为排的行动序列，指定队形、路线与支援。不越级指挥单兵。',
    PLT: '你是排长，把连的任务分解到班/单车，必要时把任务书交给 DRL。',
    UNIT: '你是单车车长，只执行最小动作：移动、射击、姿态、上下车。'
  };

  var SCHEMA_HINT = [
    '只输出一个 JSON 对象，不要 Markdown：',
    '{"reply":"给指挥员看的说明(≤80字)","analysis":"态势判断(≤200字)","intent":"advice|order",',
    ' "missions":[{"to":"CO-2","task":"attack|defend|recon|screen|support|withdraw","intent":"...","ao":{"c":12,"r":8,"radius":6},"window":{"start":3,"end":6},"constraints":{"roe":"fire_only_seen"},"priority":2}],',
    ' "commands":[{"action":"move","target":{"c":12,"r":8}},{"action":"attack","targetUid":201}],',
    ' "citations":["doc_07#3"],"confidence":0.7}',
    '动作白名单：select/clearselection/move/attack/areafire/defend/stance/recon/retreat/board/unload/supply/engineer/ew/face/endturn。',
    '没有坐标就不要猜；信息不足时 commands 返回 []。'
  ].join('\n');

  function buildMessages(ctx, docs, userText) {
    var sys = (LEVEL_SYS[ctx.level] || LEVEL_SYS.BN) + '\n\n' + SCHEMA_HINT;
    var docText = docs.length
      ? docs.map(function (d) { return '[' + d.id + '] ' + String(d.text).slice(0, 320); }).join('\n')
      : '（无检索结果）';
    var user = '当前态势：\n' + JSON.stringify(ctx) + '\n\n此前决策（最近 5 条）：\n' + memText(5) +
      '\n\n可引用条令片段：\n' + docText + '\n\n指挥员指令：' + userText;
    return [{ role: 'system', content: sys }, { role: 'user', content: user }];
  }

  function rulePlan(ctx, text) {
    var own = ctx.units || [];
    var foes = ctx.enemies || [];
    var analysis = '我方 ' + own.length + ' 个单位，可见敌 ' + foes.length + ' 个';
    if (ctx.nearest_enemy) analysis += '，最近敌 ' + ctx.nearest_enemy.n + ' 在 ' + ctx.nearest_enemy.d + ' 格';
    analysis += '，平均完好度 ' + (own.length ? Math.round(own.reduce(function (s, u) { return s + (u.hp || 0); }, 0) / own.length) : 0) + '%。';
    var commands = [];
    var intent = 'advice';
    var m = /[（(]?\s*(\d+)\s*[,，]\s*(\d+)\s*[)）]?/.exec(text);
    var hasOrderWord = /(移动|前进|推进|占领|攻击|打击|压制|撤退|防守|防御|侦察|结束回合|开火)/.test(text);
    if (hasOrderWord) intent = 'order';

    if (m) {
      var c = +m[1], r = +m[2];
      if (inMap(c, r)) {
        if (/(侦察|侦查)/.test(text)) commands.push({ action: 'recon', target: { c: c, r: r } });
        else if (/(干扰|电磁压制|电子战)/.test(text)) commands.push({ action: 'ew', mode: 'jam', target: { c: c, r: r } });
        else if (/(攻击|打击|压制|开火)/.test(text)) commands.push({ action: 'attack', target: { c: c, r: r } });
        else commands.push({ action: 'move', target: { c: c, r: r } });
      }
    }
    if (!commands.length && /(结束回合|过回合)/.test(text)) commands.push({ action: 'endturn' });
    if (!commands.length && /(撤退|后撤)/.test(text)) commands.push({ action: 'retreat' });
    if (!commands.length && /(防守|防御)/.test(text)) commands.push({ action: 'defend' });

    var reply = commands.length
      ? '按规则解析为 ' + commands.length + ' 条指令（未接大模型）'
      : '未接大模型，当前只做态势分析；配置 LLM 后可解析任意自然语言';
    if (ctx.nearest_enemy && ctx.nearest_enemy.d <= 8) reply += '；建议先处理 ' + ctx.nearest_enemy.n;
    return { reply: reply, analysis: analysis, intent: intent, commands: commands, missions: [], citations: [], confidence: 0.3, source: 'rules' };
  }

  function parsePlan(obj) {
    if (!obj || typeof obj !== 'object') return null;
    return {
      reply: String(obj.reply || ''),
      analysis: String(obj.analysis || ''),
      intent: obj.intent === 'order' ? 'order' : 'advice',
      commands: Array.isArray(obj.commands) ? obj.commands.filter(function (c) { return c && c.action; }) : [],
      missions: Array.isArray(obj.missions) ? obj.missions : [],
      citations: Array.isArray(obj.citations) ? obj.citations : [],
      confidence: typeof obj.confidence === 'number' ? obj.confidence : 0.5,
      source: 'llm'
    };
  }

  function plan(ctx, userText, docs) {
    return chat(buildMessages(ctx, docs, userText), { json: true, maxTok: 900 })
      .then(function (raw) {
        var o = extractJSON(raw);
        if (!o) throw new Error('模型输出不是 JSON');
        return parsePlan(o);
      });
  }

  /* ============================================================
   * 10. 运行时
   * ============================================================ */
  function ask(text, opts) {
    opts = opts || {};
    var level = String(opts.level || CFG.level).toUpperCase();
    var formationId = opts.formationId || null;
    var ctx = contextFor(level, formationId, G.side);
    var docsP = ragQuery(text, 4);
    return docsP.then(function (docs) {
      var planP = (opts.plan || hasLLM())
        ? plan(ctx, text, docs).catch(function () { return rulePlan(ctx, text); })
        : Promise.resolve(rulePlan(ctx, text));
      return planP.then(function (p) {
        var checked = (p.commands || []).map(function (c) { return { cmd: c, res: checkCommand(c) }; });
        var valid = checked.filter(function (x) { return x.res.ok; }).map(function (x) { return x.cmd; });
        var rejected = checked.filter(function (x) { return !x.res.ok; }).map(function (x) {
          return { action: x.cmd && x.cmd.action, reason: x.res.reason };
        });
        var missions = (p.missions || []).map(function (m) {
          var mm = makeMission(m);
          return { mission: mm, valid: validateMission(mm) };
        });
        var execute = opts.execute != null ? !!opts.execute : CFG.mode === 'execute';
        var executed = [];
        if (execute && valid.length) executed = dispatch(valid);
        var rec = record({
          level: level,
          formation: formationId || (ctx.formation && ctx.formation.id) || null,
          side: G.side,
          turn: G.turn,
          input: text,
          mode: execute ? 'execute' : 'suggest',
          source: p.source,
          citations: (p.citations && p.citations.length ? p.citations : docs.map(function (d) { return d.id; })),
          analysis: p.analysis,
          missions: missions.map(function (m) { return m.mission; }),
          commands: valid,
          rejected: rejected,
          results: executed,
          latency_ms: 0
        });
        memAdd(rec);
        return {
          reply: p.reply, analysis: p.analysis, intent: p.intent,
          citations: rec.citations, commands: valid, rejected: rejected,
          missions: missions, executed: executed, source: p.source,
          confidence: p.confidence, record: rec
        };
      });
    });
  }

  function analyze(opts) {
    opts = opts || {};
    return ask(opts.text || '分析当前态势并给出战术建议', {
      level: opts.level || CFG.level,
      formationId: opts.formationId || null,
      execute: false
    });
  }

  function planLevel(level, formationId, opts) {
    opts = opts || {};
    var ctx = contextFor(level, formationId, G.side);
    return ragQuery(opts.text || '结合条令给出本级行动建议', 4).then(function (docs) {
      var p = hasLLM() ? plan(ctx, opts.text || '结合条令给出本级行动建议', docs).catch(function () { return rulePlan(ctx, opts.text || ''); })
        : Promise.resolve(rulePlan(ctx, opts.text || ''));
      return p.then(function (pl) {
        var out = (pl.missions || []).map(function (m) {
          var mm = makeMission(m);
          return { mission: mm, valid: validateMission(mm) };
        });
        return { level: level, formation: formationId, missions: out, analysis: pl.analysis };
      });
    });
  }

  function replan(opts) {
    opts = opts || {};
    var last = MEM[MEM.length - 1];
    if (!last) return Promise.resolve(null);
    if (!opts.force && last.turn === G.turn) return Promise.resolve(null);
    return ask(last.input, {
      level: opts.level || last.level,
      formationId: opts.formationId || last.formation,
      execute: opts.execute != null ? opts.execute : true
    });
  }

  /* ============================================================
   * 10b. DRL 接口：观测编码 / 动作回填 / 单步
   * ============================================================ */
  var DRL_ACTIONS = ['move', 'attack', 'areafire', 'defend', 'stance', 'recon', 'retreat', 'ew', 'endturn'];

  function findUnit(uid) {
    var list = G.units || [];
    for (var i = 0; i < list.length; i++) if (list[i].uid === uid) return list[i];
    return null;
  }

  function packDrlUnit(b) {
    var u = findUnit(b.uid);
    return {
      uid: b.uid, c: b.c, r: b.r, hp: b.hp, mp: b.mp, cat: b.cat,
      rng: u ? maxWeaponRange(u) : 0,
      jam: u && u.def && u.def.ew ? u.def.ew.jam : 0
    };
  }

  function drlObservation(opts) {
    opts = opts || {};
    var level = String(opts.level || CFG.level).toUpperCase();
    var ctx = opts.ctx || contextFor(level, opts.formationId || null, G.side);
    return {
      schema: 'mtw-drl/1',
      turn: G.turn, side: G.side, level: level,
      map: G.map ? { cols: G.map.cols, rows: G.map.rows } : null,
      units: (ctx.units || []).map(packDrlUnit),
      enemies: (ctx.enemies || []).map(packDrlUnit),
      mission: opts.mission || null,
      legal_actions: DRL_ACTIONS.slice()
    };
  }

  function drlApply(actions, opts) {
    opts = opts || {};
    if (!Array.isArray(actions)) actions = actions ? [actions] : [];
    var cmds = actions.map(function (a) {
      if (!a) return null;
      return {
        action: a.type || a.action, target: a.target, units: a.units,
        stance: a.stance, mode: a.mode, band: a.band
      };
    }).filter(function (c) { return c && c.action; });

    var checked = cmds.map(function (c) { return { cmd: c, res: checkCommand(c) }; });
    var valid = checked.filter(function (x) { return x.res.ok; }).map(function (x) { return x.cmd; });
    var rejected = checked.filter(function (x) { return !x.res.ok; }).map(function (x) {
      return { action: x.cmd.action, reason: x.res.reason };
    });
    var execute = opts.execute != null ? !!opts.execute : CFG.mode === 'execute';
    var executed = execute && valid.length ? dispatch(valid) : [];
    var rec = record({
      level: String(opts.level || CFG.level).toUpperCase(),
      formation: opts.formationId || null,
      side: G.side, turn: G.turn,
      input: '[drl]', mode: execute ? 'execute' : 'suggest',
      source: 'drl', citations: [],
      analysis: '', missions: [], commands: valid, rejected: rejected,
      results: executed, latency_ms: 0
    });
    memAdd(rec);
    return { commands: valid, rejected: rejected, executed: executed, record: rec };
  }

  function drlStep(opts) {
    opts = opts || {};
    var obs = drlObservation(opts);
    var base = (CFG.drlUrl || '').replace(/\/+$/, '');
    if (!base || typeof fetch !== 'function') {
      return Promise.resolve({ error: '未配置 DRL 服务', obs: obs });
    }
    return fetch(base + '/drl/step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ obs: obs })
    }).then(function (r) { return r.json(); }).then(function (j) {
      var out = drlApply(j.actions || [], { level: obs.level, formationId: opts.formationId, execute: opts.execute });
      out.policy = j.policy || '';
      out.obs = obs;
      return out;
    }).catch(function (e) { return { error: e.message, obs: obs }; });
  }

  /* ============================================================
   * 11. 极简面板（按需创建，默认不占界面）
   * ============================================================ */
  var panel = null;
  function openPanel() {
    if (typeof document === 'undefined') return null;
    if (panel) { panel.style.display = 'block'; return panel; }
    panel = document.createElement('div');
    panel.id = 'mtse-agent-panel';
    panel.style.cssText = 'position:fixed;right:14px;bottom:14px;width:360px;max-height:60vh;overflow:auto;' +
      'background:rgba(13,17,23,.95);border:1px solid #30363d;border-radius:8px;padding:10px;z-index:9999;' +
      'font:12px/1.5 Menlo,Consolas,monospace;color:#c9d1d9;box-shadow:0 8px 24px rgba(0,0,0,.5)';
    panel.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
      '<b style="color:#58a6ff">指挥 Agent</b>' +
      '<span id="mtse-agent-close" style="cursor:pointer;color:#8b949e">×</span></div>' +
      '<textarea id="mtse-agent-in" rows="3" style="width:100%;box-sizing:border-box;background:#0d1117;color:#c9d1d9;' +
      'border:1px solid #30363d;border-radius:4px;padding:6px" placeholder="自然语言：把二连移到(12,8)…"></textarea>' +
      '<div style="margin:6px 0;display:flex;gap:6px">' +
      '<button id="mtse-agent-go" style="flex:1;background:#238636;color:#fff;border:0;border-radius:4px;padding:5px">执行</button>' +
      '<button id="mtse-agent-adv" style="flex:1;background:#1f6feb;color:#fff;border:0;border-radius:4px;padding:5px">分析</button>' +
      '</div>' +
      '<pre id="mtse-agent-out" style="white-space:pre-wrap;word-break:break-word;margin:0;color:#c9d1d9"></pre>';
    document.body.appendChild(panel);
    panel.querySelector('#mtse-agent-close').onclick = function () { panel.style.display = 'none'; };
    var out = panel.querySelector('#mtse-agent-out');
    function show(r) {
      var lines = [];
      if (r.analysis) lines.push('【态势】' + r.analysis);
      if (r.reply) lines.push('【建议】' + r.reply);
      if (r.commands && r.commands.length) lines.push('【指令】' + JSON.stringify(r.commands));
      if (r.rejected && r.rejected.length) lines.push('【驳回】' + JSON.stringify(r.rejected));
      if (r.executed && r.executed.length) lines.push('【执行】' + JSON.stringify(r.executed));
      if (r.citations && r.citations.length) lines.push('【依据】' + r.citations.join(', '));
      out.textContent = lines.join('\n') || '（无输出）';
    }
    panel.querySelector('#mtse-agent-go').onclick = function () {
      var t = panel.querySelector('#mtse-agent-in').value.trim();
      if (!t) return;
      ask(t, { execute: true }).then(show).catch(function (e) { out.textContent = '错误: ' + e.message; });
    };
    panel.querySelector('#mtse-agent-adv').onclick = function () {
      var t = panel.querySelector('#mtse-agent-in').value.trim() || '分析当前态势并给出战术建议';
      analyze({ text: t }).then(show).catch(function (e) { out.textContent = '错误: ' + e.message; });
    };
    return panel;
  }

  /* ============================================================
   * 12. 对外接口
   * ============================================================ */
  var API = {
    version: '0.1.0',
    cfg: CFG,
    saveCfg: saveCfg,
    tree: tree,
    context: contextFor,
    ask: ask,
    analyze: analyze,
    planLevel: planLevel,
    missions: { make: makeMission, validate: validateMission },
    log: function () { return LOG.slice(); },
    exportLog: exportLog,
    clearLog: clearLog,
    memory: function () { return MEM.slice(); },
    clearMemory: clearMemory,
    replan: replan,
    drl: { observation: drlObservation, apply: drlApply, step: drlStep, actions: DRL_ACTIONS },
    openPanel: openPanel,
    hasLLM: hasLLM,
    ragQuery: ragQuery
  };

  window.MTSE_AGENT = API;
  window.AGENT = API;

  console.log('[agent] 多级指挥 Agent v' + API.version + ' 就绪（' + CFG.mode + ' / ' + CFG.level + '）');
})();