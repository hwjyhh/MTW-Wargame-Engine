/* ============================================================
 * mods/armor-mechanics/mod.js
 * 装甲 / 弹道机制总开关面板
 *
 * 把 M7~M9 各阶段加进项目的装甲机制集中成 11 个独立开关：
 *   M7 基础：部位毁伤、毁伤档位
 *   F1~F13 修正：后甲取值、爆反按弹种判定、导弹统一模型、主炮一回合…
 *   M9 新增：三维法线、顶/底甲、分层装甲、转正、T/D 跳弹、车内衰减、乘员→装填
 *
 * 面板：左下角按钮 / 快捷键 F8
 * 存档：localStorage.mtse_armor_flags
 * 依赖：js/systems/ballistics.js（MTSE_BAL.FLAGS）
 * ============================================================ */
MTSE.defineMod({
  id: 'armor-mechanics',
  name: '装甲机制开关',
  version: '1.0.0',

  setup(api) {
    const LS = 'mtse_armor_flags';

    const GROUPS = [
      {
        title: '命中几何', items: [
          ['geom3d', '三维法线算倾角', '关：退回固定 正30°/侧0°/后10°'],
          ['topBelly', '顶甲 / 底甲', '关：垂直命中重映射到正/后甲']
        ]
      },
      {
        title: '装甲结构', items: [
          ['layers', '分层装甲', '爆反 / 复合 / 基甲 分别算效率'],
          ['spall', '防崩落内衬', '击穿后车内伤害 ×0.55']
        ]
      },
      {
        title: '弹种物理', items: [
          ['normalize', '转正效应', 'APFSDS 8° / AP 5° / APCR 4°'],
          ['ammoAngle', '分弹种斜厚修正', 'APFSDS 吃斜厚少、AP 吃斜厚多'],
          ['ricochet', '跳弹', 'T/D 比值 + 临界入射角']
        ]
      },
      {
        title: '车内毁伤', items: [
          ['interior', '剩余穿深衰减', '穿深不足打不到发动机/弹药架'],
          ['parts', '部位毁伤', '关：只掉总血，不记部件损伤'],
          ['crew', '乘员伤亡', '击穿乘员舱按概率减员'],
          ['reload', '装填时间', '关：永远一回合装好']
        ]
      }
    ];

    function bal() { return window.MTSE_BAL || null; }

    function loadFlags() {
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { saved = {}; }
      const B = bal();
      if (B) B.setFlags(saved);       // 没存过的项保持 CFG 默认
    }
    function saveFlags() {
      const B = bal();
      if (B) { try { localStorage.setItem(LS, JSON.stringify(B.FLAGS)); } catch (e) {} }
    }

    /* ---------- 面板 ---------- */
    let panel = null;

    function buildPanel() {
      const B = bal();
      if (!B) return;

      const btn = document.createElement('div');
      btn.id = 'armorCfgBtn';
      btn.textContent = '装甲机制';
      btn.title = 'F8 打开/关闭';
      btn.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:8000;padding:6px 12px;' +
        'background:rgba(20,26,36,.92);color:#c9d1d9;border:1px solid #30363d;border-radius:6px;' +
        'font:12px/1.2 sans-serif;cursor:pointer;user-select:none';
      btn.onclick = toggle;
      document.body.appendChild(btn);

      panel = document.createElement('div');
      panel.id = 'armorCfgPanel';
      panel.style.cssText = 'position:fixed;left:10px;bottom:52px;z-index:8001;display:none;' +
        'width:320px;max-height:70vh;overflow:auto;padding:10px 12px;background:rgba(13,17,23,.97);' +
        'color:#c9d1d9;border:1px solid #30363d;border-radius:8px;font:12px/1.5 sans-serif;' +
        'box-shadow:0 8px 24px rgba(0,0,0,.6)';

      renderPanel();
      document.body.appendChild(panel);
    }

    function renderPanel() {
      const B = bal();
      if (!panel || !B) return;
      let html = '<div style="font-weight:700;margin-bottom:6px;color:#e6edf3">装甲机制开关 ' +
        '<span style="font-weight:400;color:#8b949e;font-size:11px">ballistics.js</span></div>';

      // 预设
      html += '<div style="display:flex;gap:6px;margin-bottom:8px">';
      for (const [k, cn] of [['classic', '经典'], ['standard', '标准'], ['hardcore', '硬核']]) {
        html += `<button data-preset="${k}" style="flex:1;padding:4px 0;background:#21262d;color:#c9d1d9;` +
          `border:1px solid #30363d;border-radius:4px;cursor:pointer;font-size:11px">${cn}</button>`;
      }
      html += '</div>';

      for (const g of GROUPS) {
        html += `<div style="margin:8px 0 4px;color:#8b949e;font-size:11px;letter-spacing:.5px">${g.title}</div>`;
        for (const [key, label, tip] of g.items) {
          const on = !!B.FLAGS[key];
          html += `<label title="${tip}" style="display:flex;align-items:flex-start;gap:8px;padding:3px 0;cursor:pointer">` +
            `<input type="checkbox" data-flag="${key}" ${on ? 'checked' : ''} style="margin-top:2px;accent-color:#238636">` +
            `<span style="flex:1">${label}<span style="display:block;color:#6e7681;font-size:10.5px">${tip}</span></span></label>`;
        }
      }
      html += '<div style="margin-top:10px;padding-top:8px;border-top:1px solid #21262d;color:#6e7681;font-size:10.5px;' +
        'line-height:1.5">改动立即生效并写入 localStorage。关掉某项即退回该项加入项目之前的行为。</div>';
      panel.innerHTML = html;

      panel.querySelectorAll('input[data-flag]').forEach(el => {
        el.onchange = () => {
          const B2 = bal();
          if (!B2) return;
          B2.setFlags({ [el.dataset.flag]: el.checked });
          saveFlags();
          flash(`${el.checked ? '启用' : '关闭'}：${el.closest('label').querySelector('span').firstChild.textContent}`);
        };
      });
      panel.querySelectorAll('button[data-preset]').forEach(el => {
        el.onclick = () => {
          const B2 = bal();
          if (!B2) return;
          B2.applyPreset(el.dataset.preset);
          saveFlags();
          renderPanel();
          flash('预设：' + el.textContent);
        };
      });
    }

    function toggle() {
      if (!panel) return;
      const show = panel.style.display === 'none';
      panel.style.display = show ? 'block' : 'none';
      if (show) renderPanel();
    }

    function flash(t) {
      let el = document.getElementById('armorCfgTip');
      if (!el) {
        el = document.createElement('div');
        el.id = 'armorCfgTip';
        el.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:9000;' +
          'padding:6px 14px;border-radius:6px;background:rgba(20,26,36,.95);color:#c9d1d9;' +
          'font:13px/1.4 sans-serif;border:1px solid #30363d;pointer-events:none;transition:opacity .4s';
        document.body.appendChild(el);
      }
      el.textContent = t;
      el.style.opacity = '1';
      clearTimeout(el._t);
      el._t = setTimeout(() => { el.style.opacity = '0'; }, 1300);
    }

    window.addEventListener('keydown', e => {
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === 'F8') { e.preventDefault(); toggle(); }
    });

    /* ---------- 启动 ---------- */
    loadFlags();
    if (document.body) buildPanel();
    else document.addEventListener('DOMContentLoaded', buildPanel);

    // 暴露给控制台/其它 mod
    window.MTSE_ARMOR = {
      get flags() { return bal() ? bal().FLAGS : null; },
      set: o => { const B = bal(); if (B) { B.setFlags(o); saveFlags(); renderPanel(); } },
      preset: n => { const B = bal(); if (B) { B.applyPreset(n); saveFlags(); renderPanel(); } }
    };
  }
});