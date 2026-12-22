/* ============================================================
 * MTSE ui/mechanics-panel.js —— “机制”页
 *
 * 把原先散落在 mods 里的扩展机制集中成开关，挂在作战/WE-GO/沙盒
 * 的功能栏“机制”页。每个开关写 mtse_mechanics，立即生效。
 * 视觉风格与装甲机制面板一致。
 * ============================================================ */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function build(host) {
    if (!host) return;
    var M = window.MTSE_MECH;
    if (!M) {
      host.innerHTML = '<div class="hint" style="color:var(--warn)">扩展机制未加载：js/systems/mechanics.js</div>';
      return;
    }

    var flags = M.flags;
    var groups = M.groups || [];
    var h = '';
    h += '<div class="subHead" style="display:flex;align-items:center;justify-content:space-between">' +
      '<b>扩展机制</b><span class="hint" id="mechOnCount"></span></div>';
    h += '<div class="hint" style="margin-bottom:6px">关掉某项即回到该项加入之前的行为；全部写入本机 localStorage，不改存档。</div>';

    h += '<div style="display:flex;gap:5px;margin:7px 0 9px">';
    [['classic', '经典'], ['standard', '标准'], ['hardcore', '全开']].forEach(function (p) {
      h += '<button class="sm" data-mech-preset="' + p[0] + '" style="flex:1">' + p[1] + '</button>';
    });
    h += '</div>';

    groups.forEach(function (g) {
      h += '<div class="mech-group">' +
        '<div class="mech-group-title">' + esc(g.title) + '</div>';
      (g.items || []).forEach(function (it) {
        var key = it[0], label = it[1], tip = it[2] || '';
        var on = flags[key] !== false;
        h += '<label class="mech-row" title="' + esc(tip) + '">' +
          '<input type="checkbox" data-mech-flag="' + esc(key) + '"' + (on ? ' checked' : '') + '>' +
          '<span class="mech-label"><b>' + esc(label) + '</b>' +
          '<i>' + esc(tip) + '</i></span></label>';
      });
      h += '</div>';
    });

    h += '<div class="mech-foot">' +
      '<span id="mechStatus">就绪</span>' +
      '<button class="sm" id="mechArmorBtn" style="float:right">装甲机制</button>' +
      '</div>';

    host.innerHTML = h;

    function updateCount() {
      var f = M.flags, n = 0, total = 0;
      Object.keys(f).forEach(function (k) { total++; if (f[k] !== false) n++; });
      var el = host.querySelector('#mechOnCount');
      if (el) el.textContent = n + ' / ' + total + ' 开启';
    }
    function flash(t) {
      var st = host.querySelector('#mechStatus');
      if (st) st.textContent = t;
    }

    host.querySelectorAll('input[data-mech-flag]').forEach(function (el) {
      el.onchange = function () {
        var key = el.dataset.mechFlag;
        var label = el.closest('label').querySelector('.mech-label b');
        M.setFlag(key, el.checked);
        updateCount();
        flash((el.checked ? '已启用：' : '已关闭：') + (label ? label.textContent : key));
      };
    });

    host.querySelectorAll('button[data-mech-preset]').forEach(function (el) {
      el.onclick = function () {
        M.applyPreset(el.dataset.mechPreset);
        build(host);
      };
    });

    var armor = host.querySelector('#mechArmorBtn');
    if (armor) {
      armor.onclick = function () {
        var btn = document.getElementById('armorCfgBtn');
        if (btn) { btn.click(); return; }
        var panel = document.getElementById('armorCfgPanel');
        if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
      };
    }

    updateCount();
  }

  function open() {
    var rail = document.getElementById('rail');
    if (!rail) return;
    var btn = Array.prototype.find.call(rail.querySelectorAll('.rail-btn'), function (b) {
      return b.textContent.indexOf('机制') >= 0;
    });
    if (btn) btn.click();
  }

  window.MTSE_MECH_UI = { build: build, open: open };
})();