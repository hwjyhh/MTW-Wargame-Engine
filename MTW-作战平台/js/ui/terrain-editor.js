/* ============================================================
 * MTSE ui/terrain-editor.js
 * 沙盒地形编辑器：直接在六角格地图上绘制地形 / 高程 / 工事 / 雷场
 * 入口：沙盒 / 编辑器 → 功能栏「地形编辑」
 * 依赖：constants(TERRAIN,T_IDX,HS) / geometry / canvas / state / elevation
 * ============================================================ */
(function () {
  'use strict';

  var S = {
    active: false,
    prop: 'terr',       // terr | elev | fort | mine
    mode: 'brush',      // brush | rect | line
    brush: 1,
    terr: 'forest',
    elev: 1,
    fort: 1,
    mine: 1,
    drawing: false,
    start: null,
    last: null,
    hover: null,
    panning: false,
    panStart: null,
    history: [],
    historyMap: null
  };

  var panelBody = null;
  var built = false;
  var layer = null;
  var tcv = null;
  var tctx = null;
  var raf = 0;

  var FORT_NAMES = ['无', '散兵坑', '战壕', '掩体', '加固', '观察哨', '碉堡'];
  var MINE_NAMES = ['无', '反步兵', '反装甲', '混合'];

  function $(id) { return document.getElementById(String(id).replace(/^#/, '')); }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clampInt(v, a, b) { v = parseInt(v, 10); if (!isFinite(v)) v = a; return v < a ? a : v > b ? b : v; }
  function levelM() {
    try { return (window.MTSE_ELEV && MTSE_ELEV.CFG && MTSE_ELEV.CFG.LEVEL_M) || 20; } catch (e) { return 20; }
  }

  /* ---------------- 面板 ---------------- */

  function build(body) {
    if (built || !body) return;
    panelBody = body;
    built = true;

    var opts = (typeof TERRAIN !== 'undefined' ? TERRAIN : []).map(function (t) {
      return '<option value="' + t.id + '">' + t.n + '</option>';
    }).join('');
    var quick = ['open', 'grass', 'forest', 'dforest', 'hill', 'mount', 'water',
      'lake', 'swamp', 'village', 'city', 'road', 'desert', 'rocky', 'snow'];
    var pal = quick.map(function (id) {
      var t = (typeof TERRAIN !== 'undefined') ? TERRAIN[T_IDX[id]] : null;
      if (!t) return '';
      return '<button class="te-pal" data-terr="' + id + '" title="' + t.n + '">' +
        '<i style="background:' + t.col + '"></i><span>' + t.n + '</span></button>';
    }).join('');
    var forts = FORT_NAMES.map(function (n, i) { return '<option value="' + i + '">' + n + '</option>'; }).join('');
    var mines = MINE_NAMES.map(function (n, i) { return '<option value="' + i + '">' + n + '</option>'; }).join('');

    body.innerHTML = [
      '<div class="te-live"><span><i></i><b id="teState">绘制中</b></span>',
      '<button id="teDone" class="sm">完成</button></div>',

      '<div class="te-sec">绘制属性</div>',
      '<div class="te-grid" id="teProps">',
      '<button class="sm active" data-prop="terr">地形</button>',
      '<button class="sm" data-prop="elev">高程</button>',
      '<button class="sm" data-prop="fort">工事</button>',
      '<button class="sm" data-prop="mine">雷场</button>',
      '</div>',

      '<div class="te-sec">绘制方式</div>',
      '<div class="te-grid three" id="teModes">',
      '<button class="sm active" data-mode="brush">笔刷</button>',
      '<button class="sm" data-mode="rect">矩形</button>',
      '<button class="sm" data-mode="line">直线</button>',
      '</div>',

      '<div class="te-brush" id="teBrushRow">',
      '<label>笔刷半径 <b id="teBrushLabel">1</b></label>',
      '<input type="range" id="teBrush" min="1" max="5" value="1">',
      '</div>',

      '<div class="te-val" id="teValTerr">',
      '<label>地形类型 <span class="te-name"><b id="teTerrName">林地</b><span class="te-swatch" id="teSwatch"></span></span></label>',
      '<select id="teTerr">' + opts + '</select>',
      '</div>',

      '<div class="te-sec" id="tePaletteSec">常用地形</div>',
      '<div class="te-palette" id="tePalette">' + pal + '</div>',

      '<div class="te-val" id="teValElev" style="display:none">',
      '<label>高程等级 <b id="teElevLabel">1</b></label>',
      '<input type="range" id="teElev" min="0" max="5" value="1">',
      '</div>',

      '<div class="te-val" id="teValFort" style="display:none">',
      '<label>工事等级</label>',
      '<select id="teFort">' + forts + '</select>',
      '</div>',

      '<div class="te-val" id="teValMine" style="display:none">',
      '<label>雷场类型</label>',
      '<select id="teMine">' + mines + '</select>',
      '</div>',

      '<div class="te-sec">批量</div>',
      '<div class="te-actions">',
      '<button id="teUndo" class="sm" disabled>撤销</button>',
      '<button id="teFill" class="sm">全图填充</button>',
      '<button id="teContour" class="sm">等高线</button>',
      '</div>',

      '<div class="te-coord"><span>悬停格</span><b id="teCoord">—</b></div>',
      '<div class="te-actions"><button id="teMapGen" class="sm">地图尺寸 / 生成</button></div>',
      '<div class="te-hint">左键拖拽绘制；右键拖拽平移；滚轮缩放；Ctrl+Z 撤销；Esc 退出。</div>'
    ].join('');

    bindPanel();
    syncControls();
  }

  function bindPanel() {
    all('#teProps button', panelBody).forEach(function (b) {
      b.onclick = function () { S.prop = b.dataset.prop; syncControls(); };
    });
    all('#teModes button', panelBody).forEach(function (b) {
      b.onclick = function () { S.mode = b.dataset.mode; syncControls(); drawPreview(); };
    });
    $('#teBrush').oninput = function () {
      S.brush = clampInt(this.value, 1, 5);
      $('#teBrushLabel').textContent = String(S.brush);
      drawPreview();
    };
    $('#teTerr').onchange = function () {
      S.terr = this.value;
      syncSwatch();
      drawPreview();
    };
    all('#tePalette .te-pal', panelBody).forEach(function (b) {
      b.onclick = function () {
        S.prop = 'terr';
        S.terr = b.dataset.terr;
        syncControls();
        drawPreview();
      };
    });
    $('#teElev').oninput = function () {
      S.elev = clampInt(this.value, 0, 5);
      $('#teElevLabel').textContent = String(S.elev);
    };
    $('#teFort').onchange = function () { S.fort = clampInt(this.value, 0, 6); };
    $('#teMine').onchange = function () { S.mine = clampInt(this.value, 0, 3); };

    $('#teUndo').onclick = undo;
    $('#teFill').onclick = fillProperty;
    $('#teContour').onclick = makeContour;
    $('#teMapGen').onclick = function () {
      var b = $('btnMapEd');
      if (b) b.click();
    };
    $('#teDone').onclick = function () {
      if (window.MTSE_SHELL && MTSE_SHELL.showPanel) MTSE_SHELL.showPanel('status', true);
    };
  }

  function syncSwatch() {
    var el = $('#teSwatch');
    var t = (typeof TERRAIN !== 'undefined') ? TERRAIN[T_IDX[S.terr]] : null;
    if (el) {
      el.style.background = t ? t.col : '#94a06a';
      el.title = t ? t.n : '';
    }
    var name = $('#teTerrName');
    if (name) name.textContent = t ? t.n : S.terr;
    if (panelBody) {
      all('#tePalette .te-pal', panelBody).forEach(function (b) {
        b.classList.toggle('on', b.dataset.terr === S.terr);
      });
    }
  }

  function syncControls() {
    if (!built) return;
    all('#teProps button', panelBody).forEach(function (b) {
      b.classList.toggle('active', b.dataset.prop === S.prop);
    });
    all('#teModes button', panelBody).forEach(function (b) {
      b.classList.toggle('active', b.dataset.mode === S.mode);
    });
    ['terr', 'elev', 'fort', 'mine'].forEach(function (p) {
      var el = $('#teVal' + p.charAt(0).toUpperCase() + p.slice(1));
      if (el) el.style.display = S.prop === p ? 'block' : 'none';
    });
    var palSec = $('#tePaletteSec'), palBox = $('#tePalette');
    if (palSec) palSec.style.display = S.prop === 'terr' ? 'block' : 'none';
    if (palBox) palBox.style.display = S.prop === 'terr' ? 'grid' : 'none';
    var br = $('#teBrushRow');
    if (br) br.style.display = S.mode === 'brush' ? 'flex' : 'none';
    var st = $('#teState');
    if (st) st.textContent = S.active ? '绘制中' : '已暂停';
    var und = $('#teUndo');
    if (und) und.disabled = !S.history.length;
    if ($('#teTerr')) $('#teTerr').value = S.terr;
    if ($('#teElev')) $('#teElev').value = String(S.elev);
    if ($('#teElevLabel')) $('#teElevLabel').textContent = String(S.elev);
    if ($('#teFort')) $('#teFort').value = String(S.fort);
    if ($('#teMine')) $('#teMine').value = String(S.mine);
    if ($('#teBrush')) $('#teBrush').value = String(S.brush);
    if ($('#teBrushLabel')) $('#teBrushLabel').textContent = String(S.brush);
    syncSwatch();
  }

  /* ---------------- 覆盖层 ---------------- */

  function ensureLayer() {
    if (layer) return;
    var stage = $('stage');
    if (!stage) return;
    layer = document.createElement('div');
    layer.id = 'teLayer';
    layer.innerHTML = '<canvas id="teCanvas"></canvas>';
    stage.appendChild(layer);
    tcv = $('teCanvas');
    tctx = tcv.getContext('2d');
    bindLayer();
    window.addEventListener('resize', function () {
      if (!S.active) return;
      resizeLayer();
      drawPreview();
    });
  }

  function resizeLayer() {
    if (!tcv) return;
    var stage = $('stage');
    if (!stage) return;
    var dpr = window.devicePixelRatio || 1;
    var w = stage.clientWidth, h = stage.clientHeight;
    var pw = Math.max(1, Math.round(w * dpr));
    var ph = Math.max(1, Math.round(h * dpr));
    if (tcv.width !== pw || tcv.height !== ph) {
      tcv.width = pw;
      tcv.height = ph;
    }
    tcv.style.width = w + 'px';
    tcv.style.height = h + 'px';
    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function activate(on) {
    ensureLayer();
    var want = !!on;
    if (want === S.active && layer) {
      if (want) { resizeLayer(); drawPreview(); }
      return;
    }
    S.active = want;
    document.body.classList.toggle('terrain-editing', want);
    if (layer) layer.style.display = want ? 'block' : 'none';
    if (want) {
      if (window.keys) Object.keys(window.keys).forEach(function (k) { window.keys[k] = false; });
      resizeLayer();
      drawPreview();
    } else {
      S.drawing = false;
      S.start = null;
      S.last = null;
      clearPreview();
    }
    syncControls();
  }

  function clearPreview() {
    if (!tctx || !tcv) return;
    tctx.save();
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.clearRect(0, 0, tcv.width, tcv.height);
    tctx.restore();
  }

  function getHex(e) {
    var cv = $('cv');
    if (!cv) return null;
    var rect = cv.getBoundingClientRect();
    var w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    var h = pixelToHex(w.x, w.y, HS);
    return inBounds(h.c, h.r) ? { c: h.c, r: h.r } : null;
  }

  function bindLayer() {
    layer.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    window.addEventListener('keydown', function (e) {
      if (!S.active) return;
      var ae = document.activeElement;
      var typing = ae && ['INPUT', 'TEXTAREA', 'SELECT'].indexOf(ae.tagName) >= 0;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (window.MTSE_SHELL && MTSE_SHELL.showPanel) MTSE_SHELL.showPanel('status', true);
      } else if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'z') {
        e.preventDefault();
        e.stopImmediatePropagation();
        undo();
      } else if (!typing) {
        // 绘制时不把 WASD / 空格 / 模式热键传给战场
        e.stopPropagation();
      }
    }, true);

    layer.addEventListener('pointerdown', function (e) {
      if (!S.active) return;
      e.preventDefault();
      if (e.button === 2) {
        S.panning = true;
        S.panStart = { x: e.clientX, y: e.clientY, camX: G.cam.x, camY: G.cam.y };
        if (layer.setPointerCapture) { try { layer.setPointerCapture(e.pointerId); } catch (err) {} }
        return;
      }
      if (e.button !== 0) return;
      var h = getHex(e);
      if (!h) return;
      if (layer.setPointerCapture) { try { layer.setPointerCapture(e.pointerId); } catch (err) {} }

      S.hover = h;
      G.hover = h;
      S.drawing = true;
      S.start = h;
      S.last = null;
      pushHistory();
      if (S.mode === 'brush') {
        applyBrush(h.c, h.r);
        S.last = { c: h.c, r: h.r };
      }
      drawSoon();
      drawPreview();
    });

    layer.addEventListener('pointermove', function (e) {
      if (!S.active) return;
      if (S.panning && S.panStart) {
        G.cam.x = S.panStart.camX - (e.clientX - S.panStart.x) / G.cam.z;
        G.cam.y = S.panStart.camY - (e.clientY - S.panStart.y) / G.cam.z;
        if (typeof draw === 'function') draw();
        drawPreview();
        return;
      }
      var h = getHex(e);
      S.hover = h;
      G.hover = h;
      updateCoord(h);
      if (S.drawing && h) {
        if (S.mode === 'brush') interpolate(h.c, h.r);
        else if (S.mode === 'rect' || S.mode === 'line') { /* 预览由 drawPreview 处理 */ }
        if (S.mode === 'brush') drawSoon();
      }
      drawPreview();
    });

    layer.addEventListener('pointerup', function (e) {
      if (!S.active) return;
      if (S.panning) {
        S.panning = false;
        S.panStart = null;
        return;
      }
      if (!S.drawing) return;
      var h = getHex(e);
      S.drawing = false;
      if (h && S.start && (S.mode === 'rect' || S.mode === 'line')) applyShape(S.start, h);
      S.start = null;
      S.last = null;
      afterEdit();
      drawPreview();
    });

    layer.addEventListener('pointercancel', function () {
      if (!S.active) return;
      S.drawing = false;
      S.panning = false;
      S.panStart = null;
      S.start = null;
      S.last = null;
      drawPreview();
    });

    layer.addEventListener('wheel', function (e) {
      if (!S.active) return;
      e.preventDefault();
      var cv = $('cv');
      var rect = cv.getBoundingClientRect();
      var sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      var before = screenToWorld(sx, sy);
      G.cam.z = clamp(G.cam.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 0.5, 2.6);
      var after = screenToWorld(sx, sy);
      G.cam.x += before.x - after.x;
      G.cam.y += before.y - after.y;
      if (typeof draw === 'function') draw();
      drawPreview();
    }, { passive: false });
  }

  function drawSoon() {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      if (typeof draw === 'function') draw();
    });
  }

  /* ---------------- 绘制核心 ---------------- */

  function pushHistory() {
    if (!G.map) return;
    if (S.historyMap !== G.map) {
      S.history = [];
      S.historyMap = G.map;
    }
    var cells = [];
    for (var r = 0; r < G.map.rows; r++) {
      var row = [];
      for (var c = 0; c < G.map.cols; c++) {
        var cell = G.map.cells[r][c];
        row.push({ t: cell.t, elev: cell.elev, fort: cell.fort, mine: cell.mine, h: cell.h });
      }
      cells.push(row);
    }
    S.history.push({ map: G.map, rows: G.map.rows, cols: G.map.cols, cells: cells });
    if (S.history.length > 30) S.history.shift();
    if (built) syncControls();
  }

  function restoreCells(snap) {
    if (!snap || snap.map !== G.map || snap.rows !== G.map.rows || snap.cols !== G.map.cols) return false;
    for (var r = 0; r < snap.rows; r++) {
      for (var c = 0; c < snap.cols; c++) {
        var cell = G.map.cells[r][c];
        var src = snap.cells[r][c];
        cell.t = src.t;
        cell.elev = src.elev;
        cell.fort = src.fort;
        cell.mine = src.mine;
        if (src.h === undefined) delete cell.h; else cell.h = src.h;
      }
    }
    return true;
  }

  function undo() {
    var snap = S.history.pop();
    if (!snap) return;
    if (!restoreCells(snap)) {
      S.history = [];
      S.historyMap = G.map;
      if (built) syncControls();
      return;
    }
    afterEdit();
    if (typeof log === 'function') log('地形编辑：已撤销', 'lg-sys');
  }

  function setElevCell(cell, nv) {
    var level = clampInt(nv, 0, 5);
    var old = typeof cell.elev === 'number' && isFinite(cell.elev) ? cell.elev : 0;
    if (level === old) return;
    var lm = levelM();
    // DEM 存在时 cell.h 是绝对高程；按等级差修正，保留地形基准
    if (typeof cell.h === 'number' && isFinite(cell.h)) cell.h = Math.max(0, cell.h + (level - old) * lm);
    else cell.h = level * lm;
    cell.elev = level;
  }

  function setCellValue(cell, prop, val) {
    if (!cell) return;
    if (prop === 'terr') {
      if (typeof T_IDX !== 'undefined' && T_IDX[val] !== undefined) cell.t = T_IDX[val];
    } else if (prop === 'elev') {
      setElevCell(cell, val);
    } else if (prop === 'fort') {
      cell.fort = clampInt(val, 0, 6);
    } else if (prop === 'mine') {
      cell.mine = clampInt(val, 0, 3);
    }
  }

  function currentValue() {
    return S.prop === 'terr' ? S.terr : S.prop === 'elev' ? S.elev : S.prop === 'fort' ? S.fort : S.mine;
  }

  function setCell(c, r) {
    if (!inBounds(c, r)) return;
    setCellValue(G.map.cells[r][c], S.prop, currentValue());
  }

  function getBrushCells(c, r, size) {
    if (size <= 1) return [{ cc: c, rr: r }];
    var out = [{ cc: c, rr: r }], visited = {}, frontier = [{ c: c, r: r, d: 0 }];
    visited[c + ',' + r] = 1;
    while (frontier.length) {
      var cur = frontier.shift();
      if (cur.d >= size - 1) continue;
      hexNeighbors(cur.c, cur.r).forEach(function (nb) {
        var k = nb.c + ',' + nb.r;
        if (!visited[k] && inBounds(nb.c, nb.r)) {
          visited[k] = 1;
          out.push({ cc: nb.c, rr: nb.r });
          frontier.push({ c: nb.c, r: nb.r, d: cur.d + 1 });
        }
      });
    }
    return out;
  }

  function applyBrush(c, r) {
    getBrushCells(c, r, S.brush).forEach(function (b) { setCell(b.cc, b.rr); });
  }

  function interpolate(c, r) {
    if (!S.last) {
      applyBrush(c, r);
    } else {
      var steps = Math.max(Math.abs(c - S.last.c), Math.abs(r - S.last.r));
      for (var i = 1; i <= steps; i++) {
        applyBrush(
          Math.round(S.last.c + (c - S.last.c) * (i / steps)),
          Math.round(S.last.r + (r - S.last.r) * (i / steps))
        );
      }
    }
    S.last = { c: c, r: r };
  }

  function shapeCells(a, b) {
    var out = [];
    if (S.mode === 'rect') {
      var c1 = Math.min(a.c, b.c), c2 = Math.max(a.c, b.c);
      var r1 = Math.min(a.r, b.r), r2 = Math.max(a.r, b.r);
      for (var rr = r1; rr <= r2; rr++) for (var cc = c1; cc <= c2; cc++) {
        if (inBounds(cc, rr)) out.push({ cc: cc, rr: rr });
      }
    } else if (S.mode === 'line') {
      var steps = Math.max(Math.abs(b.c - a.c), Math.abs(b.r - a.r), 1);
      for (var i = 0; i <= steps; i++) {
        var c = Math.round(a.c + (b.c - a.c) * (i / steps));
        var r = Math.round(a.r + (b.r - a.r) * (i / steps));
        if (inBounds(c, r)) out.push({ cc: c, rr: r });
      }
    }
    return out;
  }

  function applyShape(a, b) {
    shapeCells(a, b).forEach(function (p) { setCell(p.cc, p.rr); });
  }

  function fillProperty() {
    if (!G.map) return;
    pushHistory();
    var v = currentValue();
    for (var r = 0; r < G.map.rows; r++) {
      for (var c = 0; c < G.map.cols; c++) setCellValue(G.map.cells[r][c], S.prop, v);
    }
    afterEdit();
    if (typeof log === 'function') log('地形编辑：全图填充 ' + S.prop, 'lg-ok');
  }

  function makeContour() {
    if (!G.map) return;
    var m = G.map, tmp = [];
    for (var r = 0; r < m.rows; r++) {
      tmp.push([]);
      for (var c = 0; c < m.cols; c++) {
        var sum = 0, cnt = 0;
        hexNeighbors(c, r).forEach(function (n) {
          if (inBounds(n.c, n.r)) { sum += (m.cells[n.r][n.c].elev || 0); cnt++; }
        });
        sum += (m.cells[r][c].elev || 0) * 2;
        cnt += 2;
        tmp[r].push(cnt ? Math.round(sum / cnt) : 0);
      }
    }
    pushHistory();
    for (var rr = 0; rr < m.rows; rr++) {
      for (var cc = 0; cc < m.cols; cc++) setElevCell(m.cells[rr][cc], tmp[rr][cc]);
    }
    afterEdit();
    if (typeof log === 'function') log('地形编辑：等高线已生成', 'lg-ok');
  }

  function afterEdit() {
    try {
      if (window.MTSE_ELEV && MTSE_ELEV.clearLOSCache) MTSE_ELEV.clearLOSCache();
      else if (window.MTSE_ELEV && MTSE_ELEV._losCache && MTSE_ELEV._losCache.clear) MTSE_ELEV._losCache.clear();
    } catch (e) {}
    try { if (typeof recalcVisibility === 'function') recalcVisibility(); } catch (e) {}
    try { if (typeof updateUI === 'function') updateUI(); } catch (e) {}
    try { if (typeof draw === 'function') draw(); } catch (e) {}
    updateCoord(S.hover);
    if (built) syncControls();
  }

  function updateCoord(h) {
    var el = $('#teCoord');
    if (!el) return;
    el.textContent = h ? '(' + h.c + ', ' + h.r + ')' : '—';
  }

  /* ---------------- 预览 ---------------- */

  function previewCells() {
    if (!G.hover) return [];
    if (S.mode === 'brush') return getBrushCells(G.hover.c, G.hover.r, S.brush);
    if (S.drawing && S.start) return shapeCells(S.start, G.hover);
    return [{ cc: G.hover.c, rr: G.hover.r }];
  }

  function rgba(hex, a) {
    if (!hex || hex.charAt(0) !== '#' || hex.length < 7) return 'rgba(98,200,212,' + a + ')';
    var r = parseInt(hex.substr(1, 2), 16);
    var g = parseInt(hex.substr(3, 2), 16);
    var b = parseInt(hex.substr(5, 2), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  function drawPreview() {
    if (!S.active || !tctx || !tcv) return;
    resizeLayer();
    clearPreview();
    if (!G || !G.map || !G.hover) return;

    var cells = previewCells();
    if (!cells.length) return;
    var hs = HS * G.cam.z;
    var stroke = 'rgba(98, 200, 212, .95)';
    var fill = 'rgba(98, 200, 212, .16)';
    if (S.prop === 'terr') {
      var t = (typeof TERRAIN !== 'undefined') ? TERRAIN[T_IDX[S.terr]] : null;
      if (t) { fill = rgba(t.col, .30); stroke = rgba(t.col, .95); }
    }

    tctx.save();
    tctx.lineWidth = Math.max(1.2, 2 * Math.min(1, G.cam.z));
    tctx.strokeStyle = stroke;
    tctx.fillStyle = fill;
    if (S.drawing && (S.mode === 'rect' || S.mode === 'line')) tctx.setLineDash([5, 4]);
    cells.forEach(function (p) {
      if (!inBounds(p.cc, p.rr)) return;
      var wc = hexCenter(p.cc, p.rr, HS);
      var sc = worldToScreen(wc.x, wc.y);
      hexPath(tctx, sc.x, sc.y, hs * 0.93);
      tctx.fill();
      tctx.stroke();
    });
    tctx.setLineDash([]);
    tctx.restore();
  }

  /* ---------------- 对外 ---------------- */
  window.MTSE_TERRAIN = {
    build: build,
    activate: activate,
    isActive: function () { return !!S.active; },
    preview: drawPreview,
    resetHistory: function () {
      S.history = [];
      S.historyMap = G.map;
      if (built) syncControls();
    },
    get state() { return S; }
  };
})();