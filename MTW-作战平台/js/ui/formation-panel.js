/* ============================================================
 * MTSE ui/formation-panel.js
 * 多层编队面板：营/连/排/班/组
 * 依赖：core/formations.js / macro-panel / movement
 * ============================================================ */
'use strict';

function formationPanelEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formationPanelRoot() {
  return document.getElementById('pn_formation') || document.getElementById('formationPanelBody');
}

function formationPanelSelected() {
  return G.formationSelId ? formationById(G.formationSelId) : null;
}

function formationPanelSyncEchelon(f) {
  var sel = document.getElementById('fmEchelon');
  if (!sel) return;
  if (!f) return;
  var next = formationNextEchelon(f);
  if (next && FORMATION_RANKS[next] != null) sel.value = next;
}

function formationPanelLocked() {
  return !!(window.MTSE_WEGO && MTSE_WEGO.isLocked && MTSE_WEGO.isLocked());
}

function formationPanelOwnUnits() {
  return (G.selectedUnits || []).filter(function (u) {
    return u && !u.dead && u.side === G.side;
  });
}

function buildFormationPanel(container) {
  var box = container || formationPanelRoot();
  if (!box || box.dataset.built === '1') return;
  box.dataset.built = '1';

  box.innerHTML =
    '<div class="fm-toolbar">' +
      '<select id="fmEchelon" class="sm" title="新编队层级">' +
        '<option value="BN" selected>营</option>' +
        '<option value="CO">连</option>' +
        '<option value="PLT">排</option>' +
        '<option value="SQD">班</option>' +
        '<option value="TM">组</option>' +
      '</select>' +
      '<button id="fmFormBtn" class="sm" title="用当前选中单位编成；有选中上级时作为其下级">＋ 编成</button>' +
    '</div>' +
    '<div class="fm-toolbar" style="margin-top:3px">' +
      '<button id="fmChildBtn" class="sm" title="在当前编队下新建下一级">＋ 下级</button>' +
      '<button id="fmAttachBtn" class="sm" title="把选中单位挂入当前编队">挂入</button>' +
      '<button id="fmDetachBtn" class="sm" title="让选中单位脱离编队">脱离</button>' +
      '<button id="fmDisbandBtn" class="sm" title="解散当前编队，下级升一级、直属单位上移">解散</button>' +
      '<button id="fmClearBtn" class="sm" title="清空编队/单位选择，便于新建根编队">清空</button>' +
    '</div>' +
    '<div id="fmTree" style="max-height:260px;overflow:auto;margin-top:4px;border-top:1px solid #30363d;padding-top:3px"></div>' +
    '<label class="hint" style="display:flex;align-items:center;gap:4px;margin-top:4px;font-size:9.5px;cursor:pointer">' +
      '<input type="checkbox" id="fmShowChk" checked> 地图显示编队框' +
      '<input type="checkbox" id="fmUnitsChk" checked style="margin-left:6px"> 树内显示直属单位' +
    '</label>' +
    '<div class="hint" style="font-size:9.5px;line-height:1.4">' +
      '点编队行 = 选中整队；Shift+点行 = 只选定编队目标，保留地图上已选单位，便于「挂入/下级」。' +
      '<br>选中编队后直接左键/右键轻点地图：空地 = 整队移动，敌军 = 队内可用单位集火；右键拖拽仍是平移。' +
    '</div>';

  var form = document.getElementById('fmFormBtn');
  var child = document.getElementById('fmChildBtn');
  var attach = document.getElementById('fmAttachBtn');
  var detach = document.getElementById('fmDetachBtn');
  var disband = document.getElementById('fmDisbandBtn');
  var clear = document.getElementById('fmClearBtn');
  var show = document.getElementById('fmShowChk');
  var unitsChk = document.getElementById('fmUnitsChk');

  if (form) form.onclick = formationPanelCreate;
  if (child) child.onclick = formationPanelAddChild;
  if (attach) attach.onclick = formationPanelAttach;
  if (detach) detach.onclick = formationPanelDetach;
  if (disband) disband.onclick = formationPanelDisband;
  if (clear) clear.onclick = formationPanelClear;
  if (show) {
    show.checked = G.showFormations !== false;
    show.onchange = function () {
      G.showFormations = !!show.checked;
      draw();
    };
  }
  if (unitsChk) {
    unitsChk.checked = G._fmShowUnits !== false;
    unitsChk.onchange = function () {
      G._fmShowUnits = !!unitsChk.checked;
      renderFormationPanel();
    };
  }

  renderFormationPanel();
}

function formationPanelCreate() {
  if (formationPanelLocked()) { log('WE-GO 执行/暂停阶段不能改编队', 'lg-warn'); return; }
  var units = formationPanelOwnUnits();
  if (!units.length) { log('请先框选/多选己方单位', 'lg-sys'); return; }
  var echEl = document.getElementById('fmEchelon');
  var echelon = echEl ? echEl.value : 'PLT';
  var parent = formationPanelSelected();

  if (parent && !formationCanContain(parent, echelon)) {
    log('层级不合法：' + formationLabel(parent.echelon) + ' 不能下辖 ' + formationLabel(echelon), 'lg-warn');
    return;
  }

  var f = formationCreate({
    side: G.side,
    echelon: echelon,
    parentId: parent ? parent.id : null,
    units: units
  });
  if (!f) { log('编成失败', 'lg-warn'); return; }
  G.formationSelId = f.id;
  selectFormationUnits(f.id);
  formationPanelReveal(f);
  log('🧩 编成【' + formationPath(f) + '】' + units.length + ' 个单位', 'lg-ok');
  updateUI();
  draw();
}

function formationPanelAddChild() {
  if (formationPanelLocked()) { log('WE-GO 执行/暂停阶段不能改编队', 'lg-warn'); return; }
  var parent = formationPanelSelected();
  if (!parent) { log('请先在编队树里选中一个上级', 'lg-sys'); return; }
  var units = formationPanelOwnUnits();
  var f = formationAddChild(parent, { units: units });
  if (!f) { log('无法创建下级：层级已到底或层级不合法', 'lg-warn'); return; }
  G.formationSelId = f.id;
  selectFormationUnits(f.id);
  formationPanelReveal(f);
  log('🧩 新建下级【' + formationPath(f) + '】' + (units.length ? '并挂入 ' + units.length + ' 个单位' : '（空编）'), 'lg-ok');
  updateUI();
  draw();
}

function formationPanelAttach() {
  if (formationPanelLocked()) { log('WE-GO 执行/暂停阶段不能改编队', 'lg-warn'); return; }
  var f = formationPanelSelected();
  if (!f) { log('请先选中一个编队', 'lg-sys'); return; }
  var units = formationPanelOwnUnits();
  if (!units.length) { log('请先选中要挂入的单位', 'lg-sys'); return; }
  var n = formationAttachUnits(units, f);
  log('🧩 ' + n + ' 个单位挂入【' + formationPath(f) + '】', 'lg-ok');
  updateUI();
  draw();
}

function formationPanelDetach() {
  if (formationPanelLocked()) { log('WE-GO 执行/暂停阶段不能改编队', 'lg-warn'); return; }
  var units = formationPanelOwnUnits();
  if (!units.length) { log('请先选中要脱离的单位', 'lg-sys'); return; }
  var n = formationDetachUnits(units);
  log('🧩 ' + n + ' 个单位脱离编队', 'lg-sys');
  updateUI();
  draw();
}

function formationPanelDisband() {
  if (formationPanelLocked()) { log('WE-GO 执行/暂停阶段不能改编队', 'lg-warn'); return; }
  var f = formationPanelSelected();
  if (!f) { log('请先选中一个编队', 'lg-sys'); return; }
  var name = formationPath(f);
  formationRemove(f.id);
  log('🧩 解散【' + name + '】', 'lg-sys');
  updateUI();
  draw();
}

function formationPanelClear() {
  G.formationSelId = null;
  G.selectedUnits = [];
  G.selectedWeapons = [];
  G.sel = null;
  updateUI();
  draw();
}

function formationPanelReveal(f) {
  if (!f) return;
  if (!G._fmCollapsed) G._fmCollapsed = {};
  var cur = f, guard = 0;
  while (cur && guard++ < 32) {
    G._fmCollapsed[cur.id] = false;
    cur = cur.parentId ? formationById(cur.parentId) : null;
  }
  renderFormationPanel();
  setTimeout(function () {
    var box = document.getElementById('fmTree');
    if (!box) return;
    var rows = box.querySelectorAll('.fm-row');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].dataset.fid === f.id) {
        rows[i].scrollIntoView({block: 'nearest'});
        break;
      }
    }
  }, 0);
}

function selectFormationUnits(id) {
  var f = formationById(id);
  if (!f) { G.formationSelId = null; return []; }
  G.formationSelId = f.id;
  var units = formationUnitList(f, false);
  G.selectedUnits = units.slice();
  G.sel = units.length ? units[0] : null;
  G.selectedWeapons = [];
  formationPanelSyncEchelon(f);
  return units;
}

function renderFormationPanel() {
  var box = document.getElementById('fmTree');
  if (!box) return;
  if (!Array.isArray(G.formations)) G.formations = [];

  var roots = formationRoots(G.side).slice().sort(function (a, b) {
    return formationRank(b.echelon) - formationRank(a.echelon) || String(a.name).localeCompare(String(b.name));
  });
  var cnt = document.getElementById('fmCount');
  if (cnt) cnt.textContent = formationForSide(G.side).length;
  var chk = document.getElementById('fmShowChk');
  if (chk) chk.checked = G.showFormations !== false;
  var uchk = document.getElementById('fmUnitsChk');
  if (uchk) uchk.checked = G._fmShowUnits !== false;

  if (!roots.length) {
    box.innerHTML = '<div class="hint">还没有编队。框选己方单位，选层级后点「＋ 编成」。</div>';
    return;
  }

  function nodeHtml(f, depth) {
    var kids = formationChildren(f).slice().sort(function (a, b) {
      return formationRank(b.echelon) - formationRank(a.echelon) || String(a.name).localeCompare(String(b.name));
    });
    var alive = formationAliveCount(f);
    var total = formationTotalCount(f);
    var direct = (f.unitUids || []).length;
    var sel = G.formationSelId === f.id;
    var collapsed = !!(G._fmCollapsed && G._fmCollapsed[f.id]);
    var hasKids = kids.length > 0;
    var caret = hasKids ? (collapsed ? '▸' : '▾') : '·';
    var color = f.color || FORMATION_COLORS[f.echelon] || '#8b949e';
    var pad = 4 + depth * 13;
    var title = formationPanelEsc(formationPath(f)) + '  [' + formationPanelEsc(alive + '/' + total) + ']';
    var h = '' +
      '<div class="fm-row" data-fid="' + formationPanelEsc(f.id) + '" style="display:flex;align-items:center;gap:3px;padding:2px 2px 2px ' + pad + 'px;' +
        (sel ? 'background:rgba(74,144,217,.16);border-left:2px solid #4a90d9;' : 'border-left:2px solid transparent;') + '">' +
        '<span class="fm-caret" data-act="toggle" data-fid="' + formationPanelEsc(f.id) + '" style="width:12px;text-align:center;cursor:pointer;color:#8b949e;font-size:10px">' + caret + '</span>' +
        '<span style="font-size:9px;color:' + color + ';border:1px solid ' + color + ';border-radius:2px;padding:0 2px;white-space:nowrap">' + formationPanelEsc(formationLabel(f.echelon)) + '</span>' +
        '<b class="fm-name" title="' + title + '" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:92px">' + formationPanelEsc(f.name) + '</b>' +
        '<span style="font-size:9.5px;color:' + (alive ? '#3fb950' : '#8b949e') + ';white-space:nowrap">' + alive + '/' + total + '</span>' +
        (direct ? '<span style="font-size:9px;color:#8b949e;white-space:nowrap">直' + direct + '</span>' : '') +
        '<span style="flex:1"></span>' +
        '<span class="fm-code" style="font-size:9px;color:#6e7681;white-space:nowrap">' + formationPanelEsc(f.code || '') + '</span>' +
      '</div>';
    if (hasKids && !collapsed) {
      h += kids.map(function (k) { return nodeHtml(k, depth + 1); }).join('');
    }

    // 选中编队时，在树里展开它的“直属单位”叶子，便于拆分/挂入/脱离。
    if (sel && G._fmShowUnits !== false) {
      var upad = pad + 13;
      var directUnits = (f.unitUids || []).map(function (uid) {
        return (G.units || []).find(function (x) { return x.uid === uid; });
      }).filter(function (u) { return u && !u.dead; });
      directUnits.forEach(function (u) {
        var hpPct = u.maxHp > 0 ? Math.max(0, Math.min(100, Math.round(u.hp / u.maxHp * 100))) : 0;
        var oneSel = G.sel === u && (G.selectedUnits || []).length === 1;
        h += '' +
          '<div class="fm-unit-row" data-fid="' + formationPanelEsc(f.id) + '" data-uid="' + u.uid + '" ' +
            'title="' + formationPanelEsc(u.def.name + ' · 点击单选 · Shift+点击多选') + '" ' +
            'style="display:flex;align-items:center;gap:3px;padding:1px 2px 1px ' + upad + 'px;cursor:pointer;' +
            (oneSel ? 'background:rgba(121,192,255,.10);' : '') + '">' +
            '<span style="color:#6e7681;font-size:9px">└</span>' +
            '<span style="font-size:9px;color:#79c0ff;white-space:nowrap">单位</span>' +
            '<span style="font-size:10px;color:#c9d1d9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:118px">' + formationPanelEsc(u.def.name) + '</span>' +
            '<span style="font-size:9px;color:' + (hpPct < 35 ? '#f85149' : '#3fb950') + ';white-space:nowrap">' + hpPct + '%</span>' +
            '<span style="flex:1"></span>' +
            '<span style="font-size:8.5px;color:#6e7681">#' + u.uid + '</span>' +
          '</div>';
      });
    }
    return h;
  }

  box.innerHTML = roots.map(function (f) { return nodeHtml(f, 0); }).join('');

  box.querySelectorAll('.fm-unit-row').forEach(function (row) {
    row.onclick = function (ev) {
      var u = (G.units || []).find(function (x) { return x.uid === Number(row.dataset.uid); });
      if (!u || u.dead) return;
      G.formationSelId = row.dataset.fid;
      if (ev.shiftKey) {
        if (!G.selectedUnits) G.selectedUnits = [];
        if (G.selectedUnits.indexOf(u) < 0) G.selectedUnits.push(u);
      } else {
        G.selectedUnits = [u];
      }
      G.sel = u;
      G.selectedWeapons = [];
      updateUI();
      draw();
    };
  });

  box.querySelectorAll('.fm-row').forEach(function (row) {
    row.onclick = function (ev) {
      var act = ev.target && ev.target.dataset ? ev.target.dataset.act : null;
      if (act === 'toggle') {
        var fid = ev.target.dataset.fid;
        if (!G._fmCollapsed) G._fmCollapsed = {};
        G._fmCollapsed[fid] = !G._fmCollapsed[fid];
        renderFormationPanel();
        return;
      }
      if (ev.shiftKey) {
        G.formationSelId = row.dataset.fid;
        formationPanelSyncEchelon(formationById(row.dataset.fid));
        renderFormationPanel();
        draw();
        return;
      }
      selectFormationUnits(row.dataset.fid);
      updateUI();
      draw();
    };
  });
}

/* 让旧代码/外部面板也能刷新 */
function renderTaskForcePanelCompat() {
  if (typeof renderFormationPanel === 'function') renderFormationPanel();
}
/* ============================================================
 * 编队级命令：整队移动 / 集火
 * ============================================================ */

function formationTargetCells(c, r, maxRing) {
  var out = [];
  var seen = Object.create(null);
  var max = maxRing || 4;
  for (var rad = 0; rad <= max; rad++) {
    for (var dc = -rad; dc <= rad; dc++) {
      for (var dr = -rad; dr <= rad; dr++) {
        if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
        var cc = c + dc, rr = r + dr;
        if (!inBounds(cc, rr)) continue;
        var k = cc + ',' + rr;
        if (seen[k]) continue;
        seen[k] = 1;
        if (typeof unitAt === 'function' && unitAt(cc, rr)) continue;
        out.push({c: cc, r: rr, d: Math.abs(dc) + Math.abs(dr)});
      }
    }
  }
  out.sort(function (a, b) { return a.d - b.d; });
  return out;
}

/**
 * 目标超出本回合 MP 时，退而求其次：走到“离目标最近、且本回合可达”的格子。
 * 这样整队不会因为目标太远而集体不动，至少会向目标推进。
 */
function formationFallbackCell(u, target, used) {
  if (typeof reachableCells !== 'function') return null;
  var cells;
  try { cells = reachableCells(u, u.mp); } catch (e) { return null; }
  var curDist = hexDist(u, target);
  var best = null, bestDist = curDist;
  cells.forEach(function (info, key) {
    if (!info || info.cost <= 0.001) return;
    if (used[key]) return;
    var c = info.c, r = info.r;
    if (typeof unitAt === 'function' && unitAt(c, r)) return;
    var d = hexDist({c: c, r: r}, target);
    if (d < bestDist) {
      bestDist = d;
      best = {c: c, r: r, key: key};
    }
  });
  return best;
}

/** 编队命令优先使用当前明确选中的叶子；否则整队。 */
function formationCommandUnits(f) {
  var all = formationUnitList(f, false);
  var sel = (G.selectedUnits || []).filter(function (u) {
    return u && !u.dead && all.indexOf(u) >= 0;
  });
  return sel.length ? sel : all;
}

function formationMoveTo(c, r, attackMove) {
  if (formationPanelLocked()) {
    log('WE-GO：执行/暂停阶段不能改命令', 'lg-warn');
    return 0;
  }
  var f = formationPanelSelected();
  if (!f) return 0;
  var units = formationCommandUnits(f).filter(function (u) {
    return !u.moving && !u.carriedBy && u.mp > 0;
  });
  if (!units.length) {
    log('编队内没有可移动单位（移动中/MP 不足）', 'lg-sys');
    return 0;
  }

  var cells = formationTargetCells(c, r, Math.min(7, 2 + Math.ceil(units.length / 2)));
  var used = Object.create(null);
  var moved = 0;
  var failed = 0;

  units.forEach(function (u) {
    var ok = false;
    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      var k = cell.c + ',' + cell.r;
      if (used[k]) continue;
      if (typeof performMove !== 'function') continue;
      if (performMove(u, cell)) {
        used[k] = 1;
        ok = true;
        moved++;
        if (attackMove) u.attackingMove = true;
        break;
      }
    }
    if (!ok) {
      // 目标太远/落点被占：本回合先朝目标推进，而不是原地失败。
      var fb = formationFallbackCell(u, {c: c, r: r}, used);
      if (fb && typeof performMove === 'function' && performMove(u, {c: fb.c, r: fb.r})) {
        used[fb.key] = 1;
        moved++;
        if (attackMove) u.attackingMove = true;
      } else {
        failed++;
      }
    }
  });

  if (moved) {
    log('🧩 ' + formationPath(f) + '：' + moved + ' 个单位' + (attackMove ? '攻击移动' : '移动') +
      '至 (' + c + ',' + r + ')' + (failed ? '，' + failed + ' 个无法到达' : ''), 'lg-ok');
    updateUI();
    draw();
  } else {
    log('编队无法到达该区域', 'lg-sys');
  }
  return moved;
}

function formationFireTarget(target) {
  if (formationPanelLocked()) {
    log('WE-GO：执行/暂停阶段不能改命令', 'lg-warn');
    return 0;
  }
  if (!target || target.dead) return 0;
  var f = formationPanelSelected();
  if (!f) return 0;
  if (G.opt.fog && target.side !== G.side && !target.spotted[G.side]) {
    log('目标未被侦察', 'lg-sys');
    return 0;
  }

  var units = formationCommandUnits(f);
  var fired = 0;
  units.forEach(function (u) {
    if (u.dead || u.carriedBy) return;
    var w = typeof findBestWeapon === 'function' ? findBestWeapon(u, target) : -1;
    if (w < 0) return;
    if (hexDist(u, target) > u.def.weapons[w].r) return;
    if (typeof hasLOS === 'function' && !hasLOS(u, target)) return;
    orderFire(u, target, [w], 'attack');
    fired++;
  });

  if (fired) {
    log('🧩 ' + formationPath(f) + '：' + fired + ' 个单位集火 ' + target.def.name, 'lg-ok');
    draw();
    updateUI();
  } else {
    log('编队内无单位能射击该目标', 'lg-sys');
  }
  return fired;
}
