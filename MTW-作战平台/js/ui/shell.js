/* ============================================================
 * js/ui/shell.js v3 —— 四模式外壳 + 功能栏 + 独立面板
 *
 * 页面：编辑器 / 作战推演 / WE-GO 实时 / 沙盒
 * 作战推演、WE-GO 实时与沙盒各自持有独立世界快照；AI 指挥官、战术复盘、手册从功能栏进入。
 * 原则：不改 mod，也不重写 mod 的面板；只把它们"搬"进对应面板里。
 * ============================================================ */
(function () {
  'use strict';

  var PAGES = ['edit', 'battle', 'wego', 'sandbox'];
  var page = 'battle';
  var panel = null;
  var fieldCache = { map: null, field: null };
  var reconToken = 0;
  var claimed = {};
  var currentWorld = 'battle';
  var WORLDS = { battle: null, sandbox: null, wego: null };

  var BATTLE = [
    { id: 'status', icon: '📊', label: '战况', panel: 'status' },
    { id: 'sel', icon: '🔍', label: '单位', panel: 'sel' },
    { id: 'formation', icon: '🧩', label: '编队', panel: 'formation' },
    { id: 'combat', icon: '⚔', label: '作战', panel: 'combat' },
    { id: 'move', icon: '🚶', label: '移动', panel: 'move' },
    { id: 'c4i', icon: '📡', label: '信息', panel: 'c4i' },
    { id: 'ew', icon: '🛰', label: '控制台', panel: 'ew' },
    { id: 'recon', icon: '👁', label: '侦察', panel: 'recon' },
    { id: 'mechanics', icon: '⚙', label: '机制', panel: 'mechanics' },
    { id: 'log', icon: '📜', label: '日志', panel: 'log' },
    { id: 'llm', icon: '🤖', label: 'AI 指挥', panel: 'llm' },
    { id: 'replay', icon: '🎬', label: '复盘', panel: 'replay' },
    { id: 'manual', icon: '📖', label: '手册', act: 'manual' },
    { id: 'setup', icon: '⚙', label: '设置', panel: 'setup' }
  ];
  var WEGO = [{ id: 'wego', icon: '⏱', label: 'WE-GO', panel: 'wego' }].concat(BATTLE);
  var EDIT_TOOLS = [
    { id: 'pieces', icon: '♟', label: '棋子库', panel: 'pieces' },
    { id: 'unitEd', icon: '✏', label: '编棋子', modal: 'btnUnitEd' },
    { id: 'terrain', icon: '🏔', label: '地形编辑', panel: 'terrain' },
    { id: 'wpn', icon: '🔫', label: '武器', modal: 'btnWpnLib' },
    { id: 'db', icon: '📚', label: '资料', modal: 'btnDatabase' }
  ];

  var ITEMS = {
    edit: [
      { id: 'pieces', icon: '♟', label: '棋子', panel: 'pieces' },
      { id: 'unitEd', icon: '✏', label: '编棋子', modal: 'btnUnitEd' },
      { id: 'formation', icon: '🧩', label: '编队', panel: 'formation' },
      { id: 'terrain', icon: '🏔', label: '地形编辑', panel: 'terrain' },
      { id: 'wpn', icon: '🔫', label: '武器', modal: 'btnWpnLib' },
      { id: 'db', icon: '📚', label: '资料', modal: 'btnDatabase' }
    ],
    battle: BATTLE,
    // WE-GO 实时 = 独立世界 + 规划/执行状态机
    wego: WEGO,
    // 沙盒 = 独立世界 + 编辑器工具：地图/棋子/武器/资料都在这里
    sandbox: BATTLE.filter(function (x) { return x.id !== 'setup' && x.id !== 'pieces'; })
      .concat(EDIT_TOOLS, [{ id: 'setup', icon: '⚙', label: '设置', panel: 'setup' }])
  };

  function $(id) { return document.getElementById(id); }
  function each(l, f) { Array.prototype.forEach.call(l, f); }
  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : (d === undefined ? 0 : d); }

  /* ---------------- ① 骨架 ---------------- */

  function mkSection(id, title) {
    var s = document.createElement('section');
    s.dataset.panel = id;
    s.innerHTML = '<div class="phead"><b>' + (title || '') + '</b>' +
      '<button class="pclose" title="收起">✕</button></div><div class="pbody"></div>';
    s.querySelector('.pbody').id = 'pn_' + id;
    s.querySelector('.pclose').onclick = function () { if (panel) showPanel(panel); };
    return s;
  }
  function body(s) { return s.querySelector('.pbody'); }
  function has(n, sel) {
    if (n.id && sel.indexOf('#' + n.id) >= 0) return true;
    return !!(n.querySelector && n.querySelector(sel));
  }
  function keep(aside, list) {
    list.forEach(function (s) { if (body(s).children.length) aside.appendChild(s); });
  }

  /** 把浮动面板搬进容器：去掉 fixed 定位与显隐控制 */
  function claim(box, el) {
    if (!el || !box) return null;
    el.style.position = 'static';
    el.style.left = el.style.right = el.style.top = el.style.bottom = '';
    el.style.width = 'auto';
    el.style.maxHeight = 'none';
    el.style.zIndex = 'auto';
    el.style.boxShadow = 'none';
    el.style.background = 'transparent';
    el.style.border = '0';
    el.style.padding = '0';
    el.style.display = 'block';
    box.appendChild(el);
    return el;
  }

  /** 按标题找面板（mod 面板多半没稳定 id） */
  function byTitle(txt) {
    var all = document.querySelectorAll('div,section,form');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.closest && el.closest('section[data-panel]') && claimed.__done) { /* 已搬过 */ }
      var h = el.querySelector(':scope > h3, :scope > b, :scope > .ph');
      if (!h) continue;
      if (h.textContent.replace(/\s+/g, '').indexOf(txt) >= 0) return el;
    }
    return null;
  }

  /* ---------------- ② 左右栏分组 ---------------- */

  function bucketLeft() {
    var aside = $('left');
    if (!aside || aside.dataset.shellDone) return;
    aside.dataset.shellDone = '1';

    var status = mkSection('status', '战况');
    var sel = mkSection('sel', '单位');
    var c4i = mkSection('c4i', '电子信息通信综合');
    var log = mkSection('log', '日志');
    var misc = mkSection('misc', '其他');

    Array.prototype.slice.call(aside.children).forEach(function (n) {
      if (has(n, '#ewStatusPanel')) { body(c4i).appendChild(n); return; }
      if (has(n, '#selInfo')) { body(sel).appendChild(n); return; }
      if (has(n, '#logbox')) { body(log).appendChild(n); return; }
      if (has(n, '#iTurn, #iP0, #iScore0')) { body(status).appendChild(n); return; }
      if (n.classList && n.classList.contains('panel')) { body(misc).appendChild(n); return; }
      body(status).appendChild(n);
    });

    var se = $('pn_selExtra');
    if (!se) { se = document.createElement('div'); se.id = 'pn_selExtra'; body(sel).appendChild(se); }
    var lb = $('logbox');
    if (lb) lb.style.flex = '1';

    keep(aside, [status, sel, c4i, log, misc]);
  }

  function bucketRight() {
    var aside = $('right');
    if (!aside || aside.dataset.shellDone) return;
    aside.dataset.shellDone = '1';

    var setup = mkSection('setup', '设置');
    var combat = mkSection('combat', '作战');
    var move = mkSection('move', '移动');
    var pieces = mkSection('pieces', '棋子库');
    var miscR = mkSection('miscR', '其他');

    Array.prototype.slice.call(aside.children).forEach(function (n) {
      if (!n.querySelector) { body(miscR).appendChild(n); return; }
      if (n.id === 'unitlist' || n.querySelector('#unitlist')) body(pieces).appendChild(n);
      else if (n.querySelector('#wpnSelBox, #btnAttack')) body(combat).appendChild(n);
      else if (n.querySelector('#stDef')) body(move).appendChild(n);
      else if (n.querySelector('#mSel')) body(move).appendChild(n);
      else body(setup).appendChild(n);
    });

    var cx = $('pn_combatExtra');
    if (!cx) { cx = document.createElement('div'); cx.id = 'pn_combatExtra'; body(combat).appendChild(cx); }
    var mv = $('pn_moveBody');
    if (!mv) { mv = document.createElement('div'); mv.id = 'pn_moveBody'; body(move).appendChild(mv); }

    keep(aside, [setup, combat, move, pieces, miscR]);
  }

  /** 模式按钮拆分：射击→作战，攻击移动/放置→隐藏 */
  function splitModes() {
    ['mAttackMove', 'mPlace'].forEach(function (id) {
      var b = $(id);
      if (b) b.style.display = 'none';
    });
    var fire = $('mFire');
    var combat = document.querySelector('#right > section[data-panel="combat"] .pbody');
    if (fire && combat && fire.parentNode) {
      var row = document.createElement('div');
      row.className = 'modeRow';
      combat.insertBefore(row, combat.firstChild);
      row.appendChild(fire);
      fire.className = 'active sm';
    }
    // 选择/移动留在"移动"面板
    var mv = document.querySelector('#right > section[data-panel="move"] .pbody');
    ['mSel', 'mMove'].forEach(function (id) {
      var b = $(id);
      if (b && mv) mv.insertBefore(b, mv.firstChild);
    });
  }

  /** 新面板：侦察 / AI / 复盘 */
  function ensurePanels() {
    var aside = $('right');
    if (!aside) return;
    [['wego', 'WE-GO 实时'], ['terrain', '地形编辑'], ['formation', '编队'], ['recon', '侦察 / 视线'], ['mechanics', '扩展机制'], ['llm', 'AI 指挥官'], ['replay', '战术复盘'], ['ew', '电子战']].forEach(function (p) {
      if ($('pn_' + p[0])) return;
      var s = mkSection(p[0], p[1]);
      body(s).id = 'pn_' + p[0];
      aside.insertBefore(s, aside.firstChild);
      if (p[0] === 'terrain') {
        var pb = body(s);
        if (window.MTSE_TERRAIN) MTSE_TERRAIN.build(pb);
        else setTimeout(function () { if (window.MTSE_TERRAIN) MTSE_TERRAIN.build(pb); }, 0);
      }
      if (p[0] === 'formation' && typeof buildFormationPanel === 'function') {
        buildFormationPanel(body(s));
      }
    });
  }

  var HIDDEN = {};   // 用户手动关掉的浮动面板，恢复时不能弹回来

  /** 把浮动面板放回战场，只清一次内联样式 */
  function restoreToStage(el) {
    if (!el) return;
    var stage = $('stage') || document.querySelector('#stage');
    if (!el.dataset.restored) {
      ['position', 'left', 'right', 'top', 'bottom', 'width', 'minWidth', 'maxHeight',
        'zIndex', 'boxShadow', 'background', 'border', 'padding'].forEach(function (k) {
        el.style[k] = '';
      });
      el.dataset.restored = '1';
    }
    if (stage && el.parentNode !== stage) stage.appendChild(el);
    el.style.display = HIDDEN[el.id] ? 'none' : '';
  }

  /** 只搬该搬的：装甲机制→作战，复盘→复盘页；电子战控制台收进信息面板 */
  function mountMods() {
    var box = $('pn_combat');
    var arm = $('armorCfgPanel');
    if (box && arm && !box.contains(arm)) claim(box, arm);

    var rp = $('pn_replay');
    var btn = $('btnReplay');
    if (rp && btn && !rp.contains(btn)) {
      var node = btn;
      while (node && node.parentNode && node.parentNode !== document.body &&
             !(node.classList && node.classList.contains('panel'))) node = node.parentNode;
      if (node && node.classList && node.classList.contains('panel')) claim(rp, node);
    }

    integrateEWConsole();
    buildC4IButtons();
    try { if (window.MTSE_PLACE && MTSE_PLACE.panel) MTSE_PLACE.panel(); } catch (e) {}
  }

  /** 电子战面板容器：模块缺席时也要有地方放"未加载"说明，不能只留空白。 */
  function ensureEWHost() {
    var host = $('pn_ew');
    if (host) return host;
    var aside = $('right');
    if (!aside) return null;
    aside.insertBefore(mkSection('ew', '电子战控制台'), aside.firstChild);
    return $('pn_ew');
  }

  /** 电子战模块为什么不在（给空白面板一个明确说法，而不是静默空白） */
  function ewMissingReason() {
    var mods = window.MTSE_MODS || {};
    var skipped = mods.skipped || [];
    for (var i = 0; i < skipped.length; i++) {
      if (skipped[i].id !== 'electronic-warfare') continue;
      return skipped[i].why === '已禁用'
        ? '被 Mod 管理器的禁用清单摘掉（localStorage.mtse_disabled_mods）'
        : skipped[i].why;
    }
    var failed = mods.failed || [];
    for (var j = 0; j < failed.length; j++) {
      if (failed[j].id === 'electronic-warfare') return '脚本加载失败：' + failed[j].why;
    }
    if (window.MTSE && MTSE.modules && !MTSE.modules.isOn('ew')) return '模块开关 ew 已关闭';
    if (!mods.total) return 'mod 清单没有加载（请用 启动.bat / Live Server 打开，不要直接双击 index.html）';
    return 'mods/electronic-warfare/mod.js 未执行';
  }

  function dropDisabledMod(id) {
    try {
      var list = JSON.parse(localStorage.getItem('mtse_disabled_mods') || '[]');
      if (!Array.isArray(list)) list = [];
      localStorage.setItem('mtse_disabled_mods', JSON.stringify(list.filter(function (x) { return x !== id; })));
    } catch (e) {}
  }

  function enableModAndReload(id, name) {
    dropDisabledMod(id);
    try {
      if (window.MTSE && MTSE.modules) MTSE.modules.setOn(name, true, false);
    } catch (e) {}
    location.reload();
  }

  /** "未加载"卡片：调频/干扰/破译 面板由 mod 提供，缺席时必须说明原因 + 一键恢复 */
  function buildEWOffline(reason) {
    var host = ensureEWHost();
    if (!host) return;
    var box = $('ewOffline');
    if (!box) {
      box = document.createElement('div');
      box.id = 'ewOffline';
      box.className = 'ew-offline';
      box.innerHTML =
        '<div class="ew-offline-title">📡 电子战控制台未加载</div>' +
        '<div class="ew-offline-body">调频 / 干扰 / 破译 三个面板由「电子战」模块提供，当前这个模块没有运行，所以控制台里是空的。</div>' +
        '<div class="ew-offline-why">原因：<b id="ewOfflineWhy"></b></div>' +
        '<div class="ew-offline-actions">' +
          '<button id="ewEnableBtn">✓ 启用电子战并刷新</button>' +
          '<button id="ewEnableRadarBtn">✓ 启用雷达并刷新</button>' +
        '</div>' +
        '<div class="hint">也可以在「设置 → Mod 管理」里重新勾选；雷达与电子战属于核心界面，不会再被禁用清单整体摘掉。</div>';
      host.insertBefore(box, host.firstChild);
      $('ewEnableBtn').onclick = function () { enableModAndReload('electronic-warfare', 'ew'); };
      $('ewEnableRadarBtn').onclick = function () { enableModAndReload('radar', 'radar'); };
    }
    var why = $('ewOfflineWhy');
    if (why) why.textContent = reason || '';
  }

  /** 电子战控制台整体放进右侧面板（数据、调频、干扰、破译、状态都在里面）。 */
  function integrateEWConsole() {
    var ew = $('ewConsole');
    if (!ew) {
      // 关键修复：模块被禁用/加载失败时，右栏「控制台」原本是纯空白面板，
      // 用户看不到调频、干扰、密码破译，也无从知道原因。这里必须有内容。
      buildEWOffline(ewMissingReason());
      return;
    }
    var host = ensureEWHost();
    if (!host) return;

    if (ew.parentNode !== host) {
      ew.classList.add('ew-integrated');
      ['position', 'left', 'right', 'top', 'bottom', 'width', 'minWidth', 'maxHeight',
        'zIndex', 'boxShadow', 'background', 'border', 'padding'].forEach(function (k) {
        ew.style[k] = '';
      });
      host.appendChild(ew);
    }
    delete HIDDEN.ewConsole;
    ew.style.display = '';

    // 模块开关被关掉时 CSS 会隐藏整个控制台，这里用同一张卡片说明并给出恢复入口；
    // 开关正常则移除卡片（只移除一次，避免每次刷新重建 DOM）
    if (window.MTSE && MTSE.modules && !MTSE.modules.isOn('ew')) {
      buildEWOffline('模块开关 ew 已关闭（MTSE.modules.setOn(\'ew\', false)）');
    } else {
      var off = $('ewOffline');
      if (off && off.parentNode) off.parentNode.removeChild(off);
    }
  }

  /** 信息面板三个子系统：同一时间只展开一个，避免互相挤到屏幕外 */
  var C4I_PANELS = [
    ['radarPanel', '📡 雷达'],
    ['sitPanel', '🌐 态势播报'],
    ['commPanel', '🔗 通信链']
  ];
  var c4iActive = 'radarPanel';

  function setEWOpen(open) {
    var box = $('ewConsole');
    if (!box) return;
    box.classList.toggle('collapsed', !open);
    if (window.EW_MANUAL) EW_MANUAL.panelOpen = open;
    var icon = $('ewToggleIcon');
    if (icon) icon.textContent = open ? '▼' : '▶';
  }

  function ensureRadarSelection() {
    if (typeof G === 'undefined' || !G.units) return;
    var c4i = $('pn_c4i');
    if (!c4i || !c4i.getClientRects().length) return;
    var has = G.sel && !G.sel.dead && G.sel.def && G.sel.def.sens && G.sel.def.sens.radar;
    if (has) return;
    var pick = G.units.find(function (u) {
      return !u.dead && !u.carriedBy && u.side === G.side &&
        u.def && u.def.sens && u.def.sens.radar > 0;
    });
    if (pick) {
      G.sel = pick;
      try { updateUI(); } catch (e) {}
    }
  }

  function setC4IActive(target, opts) {
    opts = opts || {};
    var prev = c4iActive;
    c4iActive = target || null;
    C4I_PANELS.forEach(function (p) {
      var id = p[0];
      var el = $(id);
      var b = $('c4i_' + id);
      var on = id === c4iActive;
      HIDDEN[id] = !on;
      if (el) el.style.display = on ? '' : 'none';
      if (b) {
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      }
    });
    if (c4iActive === 'ewConsole' && (prev !== c4iActive || opts.force)) setEWOpen(true);
    if (c4iActive === 'radarPanel') ensureRadarSelection();
    if (opts.draw !== false) {
      try { draw(); } catch (e) {}
    }
    var active = c4iActive ? $(c4iActive) : null;
    if (active && opts.scroll !== false) {
      try { active.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { active.scrollIntoView(); }
    }
  }

  function buildC4IButtons() {
    var c4i = $('pn_c4i');
    if (!c4i) return;
    // 雷达 mod 可能先在自己那一侧建了面板；统一收进信息面板，雷达页签才能看到开关/范围/扫描
    var rp0 = $('radarPanel');
    if (rp0 && rp0.parentNode !== c4i) c4i.appendChild(rp0);
    if ($('c4iBtns')) { setC4IActive(c4iActive, { scroll: false }); return; }

    // 通信链路：只读综合读数，随干扰/跳频/通信强度实时刷新
    if (!$('commPanel')) {
      var cp = document.createElement('div');
      cp.id = 'commPanel';
      cp.className = 'panel';
      cp.innerHTML = '<h3>通信链路</h3><div id="commPanelBody"></div>';
      c4i.appendChild(cp);
    }

    var row = document.createElement('div');
    row.id = 'c4iBtns';
    row.className = 'btnRow';
    C4I_PANELS.forEach(function (p) {
      var b = document.createElement('button');
      b.className = 'sm';
      b.id = 'c4i_' + p[0];
      b.textContent = p[1];
      b.onclick = function () {
        // 页签只负责切换，点当前页签也保持展开；控制台自身用标题折叠
        setC4IActive(p[0], { force: true });
      };
      row.appendChild(b);
    });
    // 入口直达：密码破译/调频/干扰 都住在右栏「控制台」，
    // 这里给一个显式跳转，省得用户在「信息」里找不到。
    if (!$('c4i_open_ew')) {
      var jump = document.createElement('button');
      jump.className = 'sm';
      jump.id = 'c4i_open_ew';
      jump.textContent = '🛰 调频/干扰/破译';
      jump.title = '打开右侧电子战控制台';
      jump.onclick = function () { showPanel('ew', true); };
      row.appendChild(jump);
    }
    c4i.insertBefore(row, c4i.firstChild);
    setC4IActive(c4iActive, { scroll: false, force: true });
  }

  function renderCommPanel() {
    var box = $('commPanelBody');
    if (!box || typeof G === 'undefined') return;
    var links = G.commLinks || [];
    function link(side) {
      var l = links[side];
      return (l && typeof l.strength === 'number') ? Math.max(0, Math.min(100, l.strength)) : 100;
    }
    function bar(v, color) {
      return '<div class="ewBar"><span style="width:58px">链路</span><div class="bar">' +
        '<i style="width:' + v.toFixed(0) + '%;background:' + color + '"></i></div>' +
        '<span style="width:34px;text-align:right">' + v.toFixed(0) + '%</span></div>';
    }
    function jamCount(side) {
      var n = 0, bands = G.ewJam && G.ewJam[side];
      if (!bands) return 0;
      Object.keys(bands).forEach(function (k) {
        var set = bands[k];
        if (set && typeof set.size === 'number') n += set.size;
      });
      return n;
    }
    var b = link(0), r = link(1);
    var h = '';
    h += '<div class="row"><span class="k">蓝方 / 红方</span><span class="v">' + b.toFixed(0) + '% / ' + r.toFixed(0) + '%</span></div>';
    h += bar(b, 'var(--side-blue)') + bar(r, 'var(--side-red)');
    h += '<div class="row"><span class="k">干扰源 蓝/红</span><span class="v">' + jamCount(0) + ' / ' + jamCount(1) + '</span></div>';
    h += '<div class="row"><span class="k">频谱负载 蓝/红</span><span class="v">' +
      num(G.spectrumLoad && G.spectrumLoad[0], 0).toFixed(1) + ' / ' +
      num(G.spectrumLoad && G.spectrumLoad[1], 0).toFixed(1) + '</span></div>';
    h += '<div class="row"><span class="k">跳频 蓝/红</span><span class="v">' +
      (num(G.freqHopping && G.freqHopping[0], 0) ? '工作中' : '待命') + ' / ' +
      (num(G.freqHopping && G.freqHopping[1], 0) ? '工作中' : '待命') + '</span></div>';
    if (b < 50 || r < 50) h += '<div class="hint" style="color:var(--warn)">通信链 < 50%：该方 MP 减半、协同延迟 +1</div>';
    h += '<div class="hint" style="margin-top:3px">地图虚线：指挥所 → 9 格内下属（最多 10 条/方）；黄/红虚线表示链路受压制。</div>';
    box.innerHTML = h;
  }

  function hideDupEntrances() {
    ['floatTools', 'btnSyntheticBtn', 'btnUltimateEditor', 'btnSandbox'].forEach(function (id) {
      var el = $(id);
      if (el) el.style.display = 'none';
    });
    var setup = document.querySelector('#right > section[data-panel="setup"] .pbody');
    if (!setup) return;
    ['btnSide0ai', 'btnSide1ai'].forEach(function (id) {
      var b = $(id);
      if (b && b.parentNode !== setup) { b.classList.add('sm'); setup.appendChild(b); }
    });
  }

  /* ---------------- ③ 功能栏 ---------------- */

  function buildRail() {
    var rail = $('rail');
    if (!rail) return;
    rail.innerHTML = '';
    var items = ITEMS[page] || [];
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.className = 'rail-btn';
      b.dataset.id = it.id;
      b.innerHTML = '<i>' + it.icon + '</i><span>' + it.label + '</span>';
      b.onclick = function () { onItem(it); };
      rail.appendChild(b);
    });
    markRail();
  }

  function onItem(it) {
    if (it.modal) { var b = $(it.modal); if (b) b.click(); markRail(it.id); return; }
    if (it.act === 'manual') { if (window.openTacticalManual) window.openTacticalManual(); markRail(it.id); return; }
    // 控制台 / WE-GO 是右侧常驻面板：再次点轨道按钮也不能把自己关掉。
    showPanel(it.panel, it.panel === 'ew' || it.panel === 'wego');
  }

  function markRail(pseudo) {
    var rail = $('rail');
    if (!rail) return;
    var items = ITEMS[page] || [];
    each(rail.children, function (b) {
      if (!b.dataset || !b.dataset.id) return;
      var it = null;
      for (var i = 0; i < items.length; i++) if (items[i].id === b.dataset.id) it = items[i];
      var on = false;
      if (pseudo) on = b.dataset.id === pseudo;
      else if (it && it.panel) on = panel === it.panel;
      b.classList.toggle('on', on);
    });
  }

  function sideOf(name) {
    var el = document.querySelector('#left > section[data-panel="' + name + '"], #right > section[data-panel="' + name + '"]');
    return el ? el.parentNode.id : null;
  }

  /* ---------------- ④ 面板开关 ---------------- */

  function showPanel(name, force) {
    // 作战推演不提供放置 UI：棋子库/放置只在编辑器与沙盒出现，避免和编辑器重复。
    if (name === 'pieces' && (page === 'battle' || page === 'wego')) return;
    var wasTerrain = panel === 'terrain';
    var wasC4I = panel === 'c4i';
    var ewSec = document.querySelector('#right > section[data-panel="ew"]');
    var wegoSec = document.querySelector('#right > section[data-panel="wego"]');
    var ewWasOn = !!(ewSec && ewSec.classList.contains('on'));
    var wegoWasOn = !!(wegoSec && wegoSec.classList.contains('on'));
    var next = (!force && panel === name) ? null : name;
    panel = next;
    var side = next ? sideOf(next) : null;
    // 右侧控制台 / WE-GO 常驻：打开左侧信息/战况时，不要把右侧面板一起折叠掉。
    var keepEW = !!(ewWasOn && next && side === 'left');
    var keepWego = !!(wegoWasOn && next && side === 'left');

    ['left', 'right'].forEach(function (s) {
      var a = $(s);
      if (!a) return;
      var any = false;
      each(a.querySelectorAll(':scope > section[data-panel]'), function (sec) {
        var on = !!next && s === side && sec.dataset.panel === next;
        sec.classList.toggle('on', on);
        if (on) any = true;
      });
      a.classList.toggle('collapsed', next ? !any : true);
    });

    if (keepEW && ewSec) {
      ewSec.classList.add('on');
      var ra = $('right');
      if (ra) ra.classList.remove('collapsed');
    }
    if (keepWego && wegoSec) {
      wegoSec.classList.add('on');
      var rw = $('right');
      if (rw) rw.classList.remove('collapsed');
    }

    if (window.MTSE_TERRAIN) {
      if (next === 'terrain') MTSE_TERRAIN.activate(true);
      else if (wasTerrain) MTSE_TERRAIN.activate(false);
    }

    markRail();
    refreshPanel();
    if (wasC4I || next === 'c4i') {
      try { draw(); } catch (e) {}
    }
  }

  function refreshPanel() {
    if (panel === 'combat') renderCombat();
    else if (panel === 'recon') renderRecon();
    else if (panel === 'move') renderMove();
    else if (panel === 'sel') renderSelExtra();
    else if (panel === 'mechanics') {
      var mh = $('pn_mechanics');
      if (mh && window.MTSE_MECH_UI) MTSE_MECH_UI.build(mh);
    }
    else if (panel === 'llm') renderLLM();
    if (panel === 'c4i' || $('commPanel')) renderCommPanel();
    mountMods();
  }

  /* ---------------- ⑤ 页面 ---------------- */

  function showPage(p) {
    if (window.MTSE_PLACE && MTSE_PLACE.isActive()) MTSE_PLACE.finish();
    if (PAGES.indexOf(p) < 0) p = 'battle';
    if (p === 'battle' || p === 'sandbox' || p === 'wego') {
      if (!switchWorld(p)) return;
    }
    page = p;
    document.body.dataset.page = p;
    if (window.MTSE_WEGO && MTSE_WEGO.onPage) {
      try { MTSE_WEGO.onPage(p); } catch (e) {}
    }

    var tc = $('topContext');
    if (tc) {
      var worldName = currentWorld === 'sandbox' ? '沙盒' : currentWorld === 'wego' ? 'WE-GO 实时' : '作战推演';
      if (p === 'sandbox') tc.innerHTML = '<b>沙盒编辑器</b><i>独立世界 · 独立存档</i>';
      else if (p === 'wego') tc.innerHTML = '<b>WE-GO 实时</b><i>规划暂停 · 双方同时执行 · 独立世界</i>';
      else if (p === 'edit') tc.innerHTML = '<b>编辑器</b><i>当前世界 · ' + worldName + '</i>';
      else tc.innerHTML = '<b>作战推演</b><i>独立世界 · 手动存档</i>';
    }

    var pg = $('pages');
    if (pg) each(pg.children, function (b) { b.classList.toggle('on', b.dataset.page === p); });

    buildRail();
    if (p === 'edit') showPanel('pieces', true);
    else if (p === 'wego') {
      if (window.MTSE_WEGO && MTSE_WEGO.mount) MTSE_WEGO.mount();
      showPanel('wego', true);
    } else showPanel('status', true);
    setTimeout(mountMods, 120);
    // 作战/沙盒首屏直接把右侧控制台拉出来，避免用户以为面板不存在。
    // WE-GO 首屏直接把阶段控制面板拉出来；深链 panel=xxx 时尊重深链。
    if (!/panel=/i.test(location.hash || '')) {
      setTimeout(function () {
        if (page !== p) return;
        if ((p === 'battle' || p === 'sandbox') && document.getElementById('ewConsole')) {
          showPanel('ew', true);
        }
      }, 850);
    }
  }

  /* ---------------- ⑥ 取数 ---------------- */

  function hexDist(a, b) {
    try { return MTSE_HOST.hexDist(a, b); }
    catch (e) { return Math.max(Math.abs(a.c - b.c), Math.abs(a.r - b.r)); }
  }
  function selUnit() { return (typeof G !== 'undefined' && G.sel && !G.sel.dead) ? G.sel : null; }
  function nearestEnemy(u) {
    var best = null, bd = 1e9;
    (G.units || []).forEach(function (o) {
      if (o === u || o.dead || o.side === u.side) return;
      var d = Number(hexDist(u, o));
      if (d < bd) { bd = d; best = o; }
    });
    return best ? { unit: best, dist: bd } : null;
  }
  function elevAt(c, r) {
    try {
      var cell = (G.map && G.map.cells && G.map.cells[r]) ? G.map.cells[r][c] : null;
      if (cell && typeof cell.h === 'number' && isFinite(cell.h)) return cell.h;
      return num(MTSE_ADAPTER.game.cellElevM(MTSE_HOST, c, r), 0);
    } catch (e) { return 0; }
  }
  function buildField() {
    if (!G || !G.map) return null;
    var m = G.map, cols = m.cols, rows = m.rows;
    var height = new Array(cols * rows);
    var block = new Array(cols * rows);
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        height[r * cols + c] = elevAt(c, r);
        try { block[r * cols + c] = num(MTSE_ADAPTER.game.cellBlockM(MTSE_HOST, c, r), 0); }
        catch (e) { block[r * cols + c] = 0; }
      }
    }
    var hexM = (typeof DEM_DATA !== 'undefined' && DEM_DATA && DEM_DATA.hexM) ? DEM_DATA.hexM : 100;
    return { cols: cols, rows: rows, hexM: hexM, height: height, block: block };
  }
  function field() {
    if (!G || !G.map) return null;
    if (fieldCache.map === G.map) return fieldCache.field;
    var f = null;
    // 有的发行包没有 adapters/bridge.js，不能因此让通视永远“无法计算”
    try {
      if (typeof MTSE_ADAPTER !== 'undefined' && MTSE_ADAPTER.bridge && MTSE_ADAPTER.bridge.fieldFromMap) {
        f = MTSE_ADAPTER.bridge.fieldFromMap(G.map);
      }
    } catch (e) { f = null; }
    if (!f) f = buildField();
    // bridge.fieldFromMap 只给 height；补一份 block 数组，Worker 才能直接计算。
    if (f && !f.block && f.cols && f.rows) {
      try {
        var block = new Array(f.cols * f.rows);
        for (var rr = 0; rr < f.rows; rr++) {
          for (var cc = 0; cc < f.cols; cc++) {
            try { block[rr * f.cols + cc] = num(MTSE_ADAPTER.game.cellBlockM(MTSE_HOST, cc, rr), 0); }
            catch (e) { block[rr * f.cols + cc] = 0; }
          }
        }
        f.block = block;
      } catch (e) {}
    }
    fieldCache = { map: G.map, field: f };
    return f;
  }
  function losBetween(a, b) {
    var f = field();
    if (!f || !window.MTSE_KERNEL || !MTSE_KERNEL.los) return null;
    try {
      var opts = {
        hA: elevAt(a.c, a.r) + 2,
        hB: elevAt(b.c, b.r) + 2,
        obsH: 3,
        tgtH: 2,
        clear: 0.5,
        blockOf: function (c, r) {
          try { return MTSE_ADAPTER.game.cellBlockM(MTSE_HOST, c, r); } catch (e) { return 0; }
        }
      };
      if (window.MTSE_MECH) {
        opts.smoke = MTSE_MECH.smokeList ? MTSE_MECH.smokeList() : [];
        return MTSE_MECH.losBetween(f, { c: a.c, r: a.r }, { c: b.c, r: b.r }, opts);
      }
      return MTSE_KERNEL.los.visible(f, { c: a.c, r: a.r }, { c: b.c, r: b.r }, opts);
    } catch (e) { return null; }
  }
  function losOptions(a, b, f) {
    var opts = {
      hA: elevAt(a.c, a.r) + 2,
      hB: elevAt(b.c, b.r) + 2,
      obsH: 3,
      tgtH: 2,
      clear: 0.5
    };
    if (f && f.block) opts.block = f.block;
    else opts.blockOf = function (c, r) {
      try { return MTSE_ADAPTER.game.cellBlockM(MTSE_HOST, c, r); } catch (e) { return 0; }
    };
    if (window.MTSE_MECH && MTSE_MECH.smokeList) opts.smoke = MTSE_MECH.smokeList();
    return opts;
  }

  /* 可动内核 Worker 路径：只用于“侦察”面板这类可异步刷新、允许晚一帧的查询。
     战斗/移动/回合结算仍走主线程同步内核，避免改掉同步语义。 */
  function losBetweenAsync(a, b) {
    var f = field();
    if (!f) return Promise.resolve(null);
    var opts = losOptions(a, b, f);
    if (window.MTSE_KERNEL_WORKER && window.MTSE_KERNEL_WORKER.active) {
      return window.MTSE_KERNEL_WORKER.losVisible(f, { c: a.c, r: a.r }, { c: b.c, r: b.r }, opts);
    }
    return Promise.resolve(losBetween(a, b));
  }

  function fmtPct(p) {
    if (p === null || p === undefined) return '—';
    if (typeof p === 'number') return Math.round(p * 100) + '%';
    return Math.round(num(p.p, num(p.chance, num(p.hit, 0))) * 100) + '%';
  }

  /* ---------------- ⑦ 作战 ---------------- */

  function renderCombat() {
    var box = $('pn_combatExtra');
    if (!box) return;
    var u = selUnit();
    var h = '';

    if (!u) {
      h = '<div class="hint">先在地图上选一个单位</div>';
    } else {
      var d = u.def || {}, ar = d.armor || {};
      var tgt = nearestEnemy(u);
      h += '<div class="row"><span class="k">' + (d.name || '—') + '</span><span class="v">' + (d.cat || '') + '</span></div>';
      h += '<div class="row"><span class="k">正/侧/顶/底</span><span class="v">' +
        num(ar.f) + '/' + num(ar.s) + '/' + num(ar.t) + '/' + num(ar.b) + ' mm</span></div>';
      h += '<div class="row"><span class="k">附加/爆反/APS</span><span class="v">+' +
        num(d.addArmor) + '/' + num(d.era) + '/' + num(d.aps) + '</span></div>';
      if (window.MTSE_MECH && MTSE_MECH.isOn('tankParts') && u.parts) {
        var bad = Object.keys(u.parts).filter(function (k) { return u.parts[k].destroyed; });
        h += '<div class="row"><span class="k">部件状态</span><span class="v" style="color:' +
          (bad.length ? 'var(--bad)' : 'var(--good)') + '">' +
          (bad.length ? bad.map(function (k) { return ({ track: '履带', engine: '发动机', gun: '火炮', turret: '炮塔', ammo: '弹药架', hull: '车体' })[k] || k; }).join('、') : '完好') +
          '</span></div>';
      }
      if (window.MTSE_MECH && d.cat === 'ARTY') {
        h += '<div class="row"><span class="k">阵地</span><span class="v" style="color:' +
          (u._isDeployed ? 'var(--good)' : 'var(--warn)') + '">' +
          (u._isDeployed ? '已架设' : '未架设（移动后需 1MP）') + '</span></div>';
      }
      if (window.MTSE_MECH_UI) {
        h += '<div class="row" style="border:0;padding-top:5px"><button class="sm" style="width:100%" ' +
          'onclick="MTSE_MECH_UI.open()">扩展机制开关</button></div>';
      }

      var wps = d.weapons || [];
      if (wps.length) {
        h += '<div class="row"><span class="k">攻击目标</span><span class="v">' +
          (tgt ? (tgt.unit.def.name + ' · ' + tgt.dist + ' 格') : '无（满距）') + '</span></div>';
        h += '<table class="domTbl"><tr><th>武器</th><th class="n">射程</th><th class="n">穿深</th><th class="n">命中</th></tr>';
        wps.forEach(function (w, i) {
          var dist = tgt ? tgt.dist : num(w.r, 0);
          var oor = dist > num(w.r, 99);
          var p = null;
          if (tgt && !oor) { try { p = MTSE_ADAPTER.game.hitChance(MTSE_HOST, u, tgt.unit, w, dist); } catch (e) { p = null; } }
          var pen = num(w.pen, num(w.p, NaN));
          h += '<tr class="' + (oor ? 'off' : '') + '"><td>' + (i + 1) + '. ' + w.n + '</td>' +
            '<td class="n">' + num(w.r) + '</td><td class="n">' + (isNaN(pen) ? '—' : pen) + '</td>' +
            '<td class="n">' + fmtPct(p) + '</td></tr>';
        });
        h += '</table>';
      } else {
        h += '<div class="hint">该单位无武装</div>';
      }
    }
    box.innerHTML = h;
  }

  /* ---------------- ⑧ 移动 ---------------- */

  function renderMove() {
    var box = $('pn_moveBody');
    if (!box) return;
    var u = selUnit();
    if (!u) { box.innerHTML = '<div class="hint">先选一个单位</div>'; return; }
    var d = u.def || {};
    var h = '';
    h += '<div class="row"><span class="k">机动方式</span><span class="v">' + (d.mob || '—') + '</span></div>';
    h += '<div class="row"><span class="k">行动力</span><span class="v">' + num(u.mp, num(d.mp, 0)) + ' / ' + num(d.mp, 0) + '</span></div>';
    if (window.MTSE_MECH && u.fuel !== undefined && u.maxFuel) {
      h += '<div class="row"><span class="k">燃油</span><span class="v" style="color:' +
        (u.fuel > 25 ? 'var(--good)' : 'var(--bad)') + '">' + Math.round(u.fuel) + ' / ' + u.maxFuel + '</span></div>';
    }

    var hv = (typeof G !== 'undefined') ? G.hover : null;
    if (hv && hv.c !== undefined) {
      var cell = G.map && G.map.cells && G.map.cells[hv.r] ? G.map.cells[hv.r][hv.c] : null;
      if (cell) {
        var cost = '—';
        try { cost = MTSE_ADAPTER.game.tileCost(MTSE_HOST, cell, d.mob || 'track', null); } catch (e) { cost = '—'; }
        var terr = (window.TERRAIN && TERRAIN[cell.t]) ? TERRAIN[cell.t].name : ('#' + cell.t);
        h += '<div class="row"><span class="k">悬停格</span><span class="v">' + terr + ' (' + hv.c + ',' + hv.r + ')</span></div>';
        h += '<div class="row"><span class="k">进入代价</span><span class="v">' + cost + '</span></div>';
        h += '<div class="row"><span class="k">高程</span><span class="v">' + Math.round(elevAt(hv.c, hv.r)) + ' m</span></div>';
        if (num(cell.mine)) h += '<div class="row"><span class="k">雷场</span><span class="v" style="color:var(--bad)">有</span></div>';
      }
    } else {
      h += '<div class="hint">把鼠标移到地图上看该格代价</div>';
    }
    box.innerHTML = h;
  }

  /* ---------------- ⑨ 侦察 ---------------- */

  function targetCandidates(u) {
    var out = [];
    var s = u.def && u.def.sens;
    var rangeHex = (typeof sensorRange === 'function') ? sensorRange(u) : (s ? num(s.v, 8) : 8);
    var range = rangeHex * 100;
    (G.units || []).forEach(function (o) {
      if (o === u || o.dead || o.side === u.side) return;
      var d = Number(hexDist(u, o));
      if (d * 100 > range) return;
      out.push({ unit: o, dist: d });
    });
    out.sort(function (a, b) { return a.dist - b.dist; });
    return out;
  }

  function targetsOf(u) {
    return targetCandidates(u).filter(function (t) {
      var l = losBetween(u, t.unit);
      return l && l.visible;
    });
  }

  function bindReconRows(box) {
    each(box.querySelectorAll('tr[data-uid]'), function (tr) {
      tr.style.cursor = 'pointer';
      tr.onclick = function () {
        var uid = parseInt(tr.dataset.uid, 10);
        (G.units || []).forEach(function (o) { if (o.uid === uid) { G.sel = o; } });
      };
    });
  }

  function applyReconTargets(box, list) {
    var count = box.querySelector('#reconCount');
    if (count) count.textContent = String(list.length);
    var targetBox = box.querySelector('#reconTargets');
    if (!targetBox) return;
    if (!list.length) {
      targetBox.className = 'hint';
      targetBox.textContent = '视程内没有通视的敌方单位';
      return;
    }
    targetBox.className = '';
    var h = '<table class="domTbl"><tr><th>目标</th><th class="n">距离</th></tr>';
    list.forEach(function (t) {
      h += '<tr data-uid="' + t.unit.uid + '"><td>' + (t.unit.def.name || '—') + '</td><td class="n">' + t.dist + '</td></tr>';
    });
    h += '</table>';
    targetBox.innerHTML = h;
    bindReconRows(box);
  }

  function renderRecon() {
    var box = $('pn_recon');
    if (!box) return;
    // 地图编辑器可能原地改了 cell.h，重算一次高程场，避免沿用旧缓存
    fieldCache.map = null;
    var u = selUnit();
    if (!u) { box.innerHTML = '<div class="hint">先选一个观察单位</div>'; return; }

    var token = ++reconToken;
    var hv = (typeof G !== 'undefined') ? G.hover : null;
    var h = '';
    h += '<div class="row"><span class="k">观察者</span><span class="v">' + (u.def.name || '—') + '</span></div>';
    var sight = (typeof sensorRange === 'function') ? sensorRange(u) : (u.def.sens ? num(u.def.sens.v, 8) : 8);
    h += '<div class="row"><span class="k">实际视程</span><span class="v">' + sight.toFixed(1) + ' 格</span></div>';
    if (window.MTSE_MECH_UI) {
      h += '<div style="margin:4px 0 2px"><button class="sm" style="width:100%" ' +
        'onclick="MTSE_MECH_UI.open()">视野 / 侦察机制</button></div>';
    }

    if (hv && hv.c !== undefined) {
      // 悬停格保持同步：这是单点查询，且鼠标移动时不能等异步结果。
      var res = losBetween(u, hv);
      h += '<div class="row"><span class="k">鼠标格</span><span class="v">(' + hv.c + ',' + hv.r + ') · ' +
        hexDist(u, hv) + ' 格</span></div>';
      h += '<div class="row"><span class="k">通视</span><span class="v" style="color:' +
        (res && res.visible ? 'var(--good)' : 'var(--bad)') + '">' +
        (res ? (res.visible ? '通视' : '被挡') : '无法计算') + '</span></div>';
      if (res && res.blockedAt) {
        h += '<div class="row"><span class="k">遮挡点</span><span class="v">(' + res.blockedAt.c + ',' + res.blockedAt.r + ')</span></div>';
      }
    }

    var candidates = targetCandidates(u);
    h += '<div class="subHead"><b>已发现目标 <span id="reconCount">…</span></b></div>';
    h += '<div id="reconTargets" class="hint">' +
      (candidates.length ? '正在计算目标通视…' : '视程内没有敌方单位') + '</div>';
    box.innerHTML = h;

    if (!candidates.length) {
      applyReconTargets(box, []);
      return;
    }

    // 侦察面板的批量通视查询走 Worker；失败/超时由 client 自动回退主线程。
    var worker = window.MTSE_KERNEL_WORKER;
    if (!worker || !worker.active) {
      applyReconTargets(box, targetsOf(u));
      return;
    }

    Promise.all(candidates.map(function (t) {
      return losBetweenAsync(u, t.unit).then(function (r) {
        return { unit: t.unit, dist: t.dist, visible: !!(r && r.visible) };
      }).catch(function () {
        return { unit: t.unit, dist: t.dist, visible: false };
      });
    })).then(function (rows) {
      if (token !== reconToken) return;
      applyReconTargets(box, rows.filter(function (t) { return t.visible; }));
    }).catch(function () {
      if (token !== reconToken) return;
      applyReconTargets(box, targetsOf(u));
    });
  }

  /* ---------------- ⑩ 单位补充 ---------------- */

  function renderSelExtra() {
    var box = $('pn_selExtra');
    if (!box) return;
    var u = selUnit();
    if (!u) { box.innerHTML = ''; return; }
    var d = u.def || {}, s = d.sens || {};
    var h = '<div class="subHead"><b>视野与传感器</b></div>';
    h += '<div class="row"><span class="k">目视 / 热像</span><span class="v">' + num(s.v, 8) + ' / ' + num(s.t, 7) + ' 格</span></div>';
    h += '<div class="row"><span class="k">雷达</span><span class="v">' + (num(s.radar) ? num(s.radar) + ' 格' : '无') + '</span></div>';
    h += '<div class="row"><span class="k">电子战</span><span class="v">' +
      ((d.ew && num(d.ew.jam)) ? '干扰 ' + num(d.ew.jam) : '无') + '</span></div>';
    box.innerHTML = h;
  }

  /* ---------------- ⑪ AI 指挥官 ---------------- */

  var llmBuilt = false;
  function renderLLM() {
    var box = $('pn_llm');
    if (!box || llmBuilt) return;
    if (!window.MTSE_LLM) { box.innerHTML = '<div class="hint">未加载 mods/llm-ai</div>'; return; }
    try {
      var el = MTSE_LLM.buildPanel();
      if (el && el.nodeType === 1) box.appendChild(el);
      else if (typeof el === 'string') box.innerHTML = el;
      llmBuilt = true;
    } catch (e) { box.innerHTML = '<div class="hint">构建失败：' + e.message + '</div>'; }
  }

  /* ---------------- ⑫ 作战 / 沙盒双世界 ----------------
   * 两个世界各自持有一份完整状态快照，切换页面时交换 G；
   * 沙盒第一次进入时从当前作战世界派生，之后完全独立，存档文件名也分开。
   */

  function cloneWorldValue(v, seen, defs) {
    if (v === null || typeof v !== 'object') return v;
    if (defs && defs.has(v)) return v;
    if (typeof Node !== 'undefined' && v instanceof Node) return null;
    if (typeof Window !== 'undefined' && v instanceof Window) return null;
    if (v instanceof Date) return new Date(v.getTime());
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(v)) {
      try { return v.slice ? v.slice() : new v.constructor(v); } catch (e) { return v; }
    }
    if (seen.has(v)) return seen.get(v);

    if (v instanceof Set) {
      var s = new Set();
      seen.set(v, s);
      v.forEach(function (x) { s.add(cloneWorldValue(x, seen, defs)); });
      return s;
    }
    if (v instanceof Map) {
      var mp = new Map();
      seen.set(v, mp);
      v.forEach(function (x, k) { mp.set(cloneWorldValue(k, seen, defs), cloneWorldValue(x, seen, defs)); });
      return mp;
    }
    if (Array.isArray(v)) {
      var arr = [];
      seen.set(v, arr);
      for (var i = 0; i < v.length; i++) arr.push(cloneWorldValue(v[i], seen, defs));
      return arr;
    }

    var o = {};
    seen.set(v, o);
    Object.keys(v).forEach(function (k) {
      var val = v[k];
      if (typeof val === 'function') return;
      o[k] = cloneWorldValue(val, seen, defs);
    });
    return o;
  }

  function snapshotWorld() {
    var defs = new Set();
    if (typeof DEF_BY_ID !== 'undefined') {
      Object.keys(DEF_BY_ID).forEach(function (k) { if (DEF_BY_ID[k]) defs.add(DEF_BY_ID[k]); });
    }
    var seen = new Map();
    var payload = cloneWorldValue({ G: G, missiles: (window.MISSILES || []) }, seen, defs);
    var uid = 1;
    try { if (typeof UID === 'number') uid = UID; } catch (e) {}
    return {
      payload: payload,
      uid: uid,
      logHTML: $('logbox') ? $('logbox').innerHTML : ''
    };
  }

  function restoreWorld(snap) {
    if (!snap || !snap.payload || !snap.payload.G) return;
    if (window.MTSE_TERRAIN) MTSE_TERRAIN.activate(false);
    var g = snap.payload.G;

    Object.keys(G).forEach(function (k) { delete G[k]; });
    Object.keys(g).forEach(function (k) { G[k] = g[k]; });
    // WE-GO 状态只属于 WE-GO 世界；从 WE-GO 派生沙盒/返回作战时不能把阶段机带过去。
    if (currentWorld !== 'wego' && G.wego) delete G.wego;

    var ms = window.MISSILES || [];
    ms.length = 0;
    (snap.payload.missiles || []).forEach(function (m) { ms.push(m); });
    try { UID = snap.uid; } catch (e) {}

    G.sandbox = (currentWorld === 'sandbox');
    if (G.sandbox) { G.gameOver = false; G.gameResult = null; }
    G.mode = 'select';
    G.placeDef = null;
    G.selectedWeapons = [];
    G.attackMode = 'attack';
    G.hover = null;
    try { engineerMode = null; ewMode = null; } catch (e) {}
    ['rangedHint', 'engineerHint', 'ewHint'].forEach(function (id) {
      var el = $(id); if (el) el.classList.remove('on');
    });
    if ($('logbox')) $('logbox').innerHTML = snap.logHTML || '';

    try { if (typeof resize === 'function') resize(); } catch (e) {}
    try { if (typeof computeEW === 'function') computeEW(); } catch (e) {}
    try { if (typeof recalcVisibility === 'function') recalcVisibility(); } catch (e) {}
    try { if (typeof updateUI === 'function') updateUI(); } catch (e) {}
    try { if (typeof updateEWPanel === 'function') updateEWPanel(); } catch (e) {}
    try { if (typeof updateRadarPanel === 'function') updateRadarPanel(); } catch (e) {}
    try { if (typeof updateVictoryPanel === 'function') updateVictoryPanel(); } catch (e) {}
    try { if (currentWorld === 'wego' && window.MTSE_WEGO) MTSE_WEGO.enterWorld(); } catch (e) {}
    try { if (typeof draw === 'function') draw(); } catch (e) {}
    refreshPanel();
    if (window.MTSE_CHROME && MTSE_CHROME.tick) MTSE_CHROME.tick();
  }

  function switchWorld(target) {
    target = target === 'sandbox' ? 'sandbox' : target === 'wego' ? 'wego' : 'battle';
    if (target === currentWorld) {
      if (typeof G !== 'undefined') G.sandbox = (target === 'sandbox');
      return true;
    }
    if (typeof G !== 'undefined' && G.aiRunning) {
      log('AI 推演中，暂不能切换世界，请先结束回合', 'lg-warn');
      return false;
    }

    if (window.MTSE_WEGO) {
      try { MTSE_WEGO.leaveWorld(); } catch (e) {}
    }
    WORLDS[currentWorld] = snapshotWorld();
    // 第一次进入沙盒/WE-GO：从当前世界派生一份独立副本
    if (target === 'sandbox' && !WORLDS.sandbox) WORLDS.sandbox = snapshotWorld();
    if (target === 'wego' && !WORLDS.wego) WORLDS.wego = snapshotWorld();
    // 极少数直接深链/读档路径没有目标世界快照，以当前世界为种子
    if (!WORLDS[target]) WORLDS[target] = snapshotWorld();

    currentWorld = target;
    restoreWorld(WORLDS[target]);
    if (typeof G !== 'undefined') G.sandbox = (target === 'sandbox');
    log(target === 'sandbox'
      ? '🧪 已进入沙盒：独立世界、独立存档'
      : target === 'wego'
        ? '⏱ 已进入 WE-GO 实时：规划暂停，双方同时执行'
        : '🎯 已返回作战推演：独立世界', 'lg-sys');
    return true;
  }

  /** 读档后把当前 G 直接认作某个世界，不做快照交换 */
  function adoptWorld(mode) {
    mode = mode === 'sandbox' ? 'sandbox' : mode === 'wego' ? 'wego' : 'battle';
    currentWorld = mode;
    if (typeof G !== 'undefined') G.sandbox = (mode === 'sandbox');
    WORLDS[mode] = null;
    showPage(mode);
  }

  /* ---------------- ⑬ 初始化 ---------------- */

  function init() {
    bucketLeft();
    bucketRight();
    ensurePanels();
    if (window.MTSE_WEGO && MTSE_WEGO.mount) {
      try { MTSE_WEGO.mount(); } catch (e) {}
    }
    splitModes();
    hideDupEntrances();

    var pg = $('pages');
    if (pg) each(pg.children, function (b) {
      b.onclick = function () { showPage(b.dataset.page); };
    });

    showPage('battle');
    // 作战世界基线：第一次进沙盒时从这里派生，之后两边互不影响
    try { WORLDS.battle = snapshotWorld(); } catch (e) { WORLDS.battle = null; }
    setTimeout(mountMods, 600);
    setTimeout(mountMods, 1600);

    var hp = /page=(\w+)/i.exec(location.hash || '');
    var hn = /panel=(\w+)/i.exec(location.hash || '');
    if (hp) showPage(hp[1]);
    if (hn) setTimeout(function () { showPanel(hn[1], true); }, 90);

    setInterval(refreshPanel, 500);

    window.MTSE_SHELL = {
      showPage: showPage,
      showPanel: showPanel,
      mountMods: mountMods,
      adoptWorld: adoptWorld,
      get page() { return page; },
      get panel() { return panel; },
      get world() { return currentWorld; },
      addItem: function (pid, item) {
        if (!ITEMS[pid]) ITEMS[pid] = [];
        ITEMS[pid].push(item);
        if (pid === page) buildRail();
      }
    };
  }

  if (document.readyState === 'complete') setTimeout(init, 80);
  else window.addEventListener('load', function () { setTimeout(init, 80); });
})();