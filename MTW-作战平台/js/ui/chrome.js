/* ============================================================
 * MTSE ui/chrome.js — 系统栏 / 地图 HUD / 状态栏接线
 *
 * 只读 G，不参与任何规则计算；所有数值直接来自现有状态。
 * 依赖：constants（MAP_TYPES / HS）、G、可选 DEM_DATA
 * ============================================================ */
(function () {
  'use strict';

  var AO_NAMES = {
    huailai: '怀来盆地',
    juyongguan: '居庸关',
    zhangjiakou: '张家口',
    beijing_plain: '北京平原',
    demo_valley: '演示山谷'
  };

  var started = false;
  var lastTicker = '';

  function $(id) { return document.getElementById(id); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : d; }

  /* ---------- 时间 ---------- */
  function tickClock() {
    var el = $('sysClock');
    if (!el) return;
    var d = new Date();
    el.textContent = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  /* ---------- 想定 / 战区 ---------- */
  function updateScenario() {
    var name = '战术地域';
    var sizeTxt = '';

    if (typeof G !== 'undefined' && G) {
      var mt = (typeof MAP_TYPES !== 'undefined' && MAP_TYPES[G.mapType]) ? MAP_TYPES[G.mapType] : null;
      if (mt) name = mt.n;
      if (G.map) sizeTxt = G.map.cols + '×' + G.map.rows;
    }

    var sc = $('sysScenario');
    if (sc && name) sc.textContent = name;

    var ao = '怀来盆地';
    var hexM = 100;
    if (typeof DEM_DATA !== 'undefined' && DEM_DATA) {
      ao = AO_NAMES[DEM_DATA.name] || DEM_DATA.name || ao;
      hexM = num(DEM_DATA.hexM, 100);
    }
    var aoEl = $('hudAo');
    if (aoEl) aoEl.textContent = ao;
    var meta = $('hudAoMeta');
    if (meta) meta.textContent = (sizeTxt ? sizeTxt + ' · ' : '') + hexM + ' m/格';
  }

  /* ---------- 态势 / 兵力 ---------- */
  function updateSituation() {
    if (typeof G === 'undefined' || !G) return;

    var turnEl = $('sysTurn');
    if (turnEl) turnEl.textContent = pad2(num(G.turn, 1));

    var sideEl = $('sysSide');
    if (sideEl) {
      var txt, cls;
      if (G.gameOver) {
        txt = '推演结束'; cls = 'side-over';
      } else if (G.aiRunning) {
        txt = 'AI 裁决中'; cls = 'side-over';
      } else if (G.side === 0) {
        txt = '蓝方行动'; cls = 'side-blue';
      } else {
        txt = '红方行动'; cls = 'side-red';
      }
      if (sideEl.textContent !== txt) sideEl.textContent = txt;
      sideEl.className = cls;
    }

    document.body.classList.toggle('ai-running', !!G.aiRunning);

    var blue = 0, red = 0;
    if (G.units) {
      for (var i = 0; i < G.units.length; i++) {
        var u = G.units[i];
        if (!u || u.dead) continue;
        if (u.side === 0) blue += Math.max(0, num(u.hp, 0));
        else red += Math.max(0, num(u.hp, 0));
      }
    }
    var total = blue + red;
    var pBlue = total > 0 ? Math.round(blue / total * 100) : 0;
    var pRed = total > 0 ? 100 - pBlue : 0;

    var bEl = $('sysBlue'), rEl = $('sysRed');
    if (bEl) bEl.textContent = Math.round(blue);
    if (rEl) rEl.textContent = Math.round(red);
    var bBar = $('sysBlueBar'), rBar = $('sysRedBar');
    if (bBar) bBar.style.width = pBlue + '%';
    if (rBar) rBar.style.width = pRed + '%';
  }

  /* ---------- 悬停坐标 / 地形 ---------- */
  function colName(c) {
    var s = '';
    c += 1;
    while (c > 0) {
      var m = (c - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      c = Math.floor((c - 1) / 26);
    }
    return s;
  }

  function updateHover() {
    var grid = $('hudGrid');
    var terr = $('hudTerr');
    if (!grid || !terr) return;
    if (typeof G === 'undefined' || !G || !G.map || !G.hover) {
      grid.textContent = 'GRID —';
      terr.textContent = '悬停地图读取地形与高程';
      return;
    }

    var c = G.hover.c, r = G.hover.r;
    var cell = (G.map.cells && G.map.cells[r]) ? G.map.cells[r][c] : null;
    if (!cell) {
      grid.textContent = 'GRID —';
      terr.textContent = '悬停地图读取地形与高程';
      return;
    }

    grid.textContent = 'GRID ' + colName(c) + pad2(r + 1);

    var t = (typeof TERRAIN !== 'undefined' && TERRAIN[cell.t]) ? TERRAIN[cell.t] : null;
    var parts = [];
    parts.push(t ? t.n : '未知地形');

    var h = null;
    if (typeof MTSE_ELEV !== 'undefined' && MTSE_ELEV && MTSE_ELEV.cellElevM) {
      try { h = MTSE_ELEV.cellElevM(c, r); } catch (e) { h = null; }
    }
    if (h === null && typeof cell.h === 'number') h = cell.h;
    if (h !== null && isFinite(h)) parts.push('高程 ' + Math.round(h) + ' m');
    else if (typeof cell.elev === 'number') parts.push('高程级 ' + cell.elev);

    if (cell.fort) parts.push('工事 ' + cell.fort);
    if (cell.mine) parts.push('雷场');
    if (cell.road) parts.push('道路');
    terr.textContent = parts.join(' · ');
  }

  /* ---------- 比例尺 ---------- */
  function updateScale() {
    var bar = $('hudScaleBar');
    var label = $('hudScaleLabel');
    if (!bar || !label || typeof G === 'undefined' || !G || !G.cam) return;

    var hexPx = Math.sqrt(3) * (typeof HS === 'number' ? HS : 30) * G.cam.z;
    var hexM = (typeof DEM_DATA !== 'undefined' && DEM_DATA && DEM_DATA.hexM) ? DEM_DATA.hexM : 100;
    var pxPerM = hexPx / hexM;

    var cands = [100, 200, 500, 1000, 2000, 5000, 10000];
    var pick = cands[cands.length - 1];
    for (var i = 0; i < cands.length; i++) {
      if (cands[i] * pxPerM >= 64) { pick = cands[i]; break; }
    }
    var w = Math.round(pick * pxPerM);
    if (w > 220) w = 220;

    bar.style.width = w + 'px';
    label.textContent = pick >= 1000 ? (pick / 1000) + ' km' : pick + ' m';
  }

  /* ---------- OPS 事件条 ---------- */
  function updateTicker() {
    var box = $('logbox');
    var ticker = $('stTicker');
    if (!box || !ticker) return;
    var last = box.lastElementChild;
    if (!last) return;
    var txt = last.textContent || '';
    if (!txt || txt === lastTicker) return;
    lastTicker = txt;
    ticker.textContent = txt;
    ticker.className = last.className || '';
  }

  function tick() {
    updateSituation();
    updateHover();
    updateScale();
    updateTicker();
  }

  /* ---------- 把 Mod 直接挂在侧栏根上的面板并回对应页 ----------
   * 旧版 #right 是可滚动的长列，Mod 面板直接 append 到其中；
   * 五页式外壳用 section 占满整栏，这些游离面板会把页头顶下去。
   * 这里只搬 DOM，不改 Mod 逻辑（它们都按 id 更新内容）。
   */
  function integrateModPanels() {
    var llm = $('llmPanel');
    var llmBody = document.querySelector('#right section[data-panel="llm"] .pbody');
    if (llm && llmBody && llm.parentElement !== llmBody) {
      llmBody.appendChild(llm);
      llm.classList.add('mod-integrated');
    }

    var stats = $('combatStatsPanel');
    var statsBody = document.querySelector('#left section[data-panel="status"] .pbody');
    if (stats && statsBody && stats.parentElement !== statsBody) {
      statsBody.appendChild(stats);
      stats.classList.add('mod-integrated');
    }

    // Mod 管理是设置项，从顶栏收进「设置」页，顶栏只留战局命令
    var mm = $('btnModManager');
    var setupBody = document.querySelector('#right section[data-panel="setup"] .pbody');
    if (mm && setupBody && mm.parentElement !== setupBody) {
      setupBody.appendChild(mm);
      mm.classList.add('sm');
    }

    // 雷达 / 态势播报本来被搬进画布层，但没有定位，会落到画布下方；
    // 归到「电子信息」页，和电磁态势放在一起，开关仍然有效。
    var infoBody = document.querySelector('#left section[data-panel="c4i"] .pbody');
    if (infoBody) {
      ['radarPanel', 'sitPanel'].forEach(function (id) {
        var el = $(id);
        if (el && el.parentElement !== infoBody) {
          infoBody.appendChild(el);
          el.classList.add('mod-integrated');
        }
      });
    }
  }

  function start() {
    if (started) return;
    started = true;
    integrateModPanels();
    updateScenario();
    tickClock();
    tick();
    setInterval(tickClock, 1000);
    setInterval(tick, 250);
    // 地图/想定可能在初始化后变化，低频对齐一次
    setInterval(updateScenario, 3000);
    // Mod 是异步 fetch 注入的，前 15 秒持续接管其游离面板
    var tries = 0;
    var iv = setInterval(function () {
      integrateModPanels();
      if (++tries > 30) clearInterval(iv);
    }, 500);

    window.MTSE_CHROME = {
      tick: tick,
      updateScenario: updateScenario,
      integrateModPanels: integrateModPanels
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(start, 260); });
  } else {
    setTimeout(start, 260);
  }
})();