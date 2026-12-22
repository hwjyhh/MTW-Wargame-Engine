/* ============================================================
 * MTSE ui/victory-panel.js
 * 右栏“胜利条件”面板：多选条件 + 比分
 * 依赖：state / victory
 * ============================================================ */
'use strict';

function buildVictoryPanel() {
  const right = document.getElementById('right');
  if (!right || document.getElementById('vcPanel')) return;

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.id = 'vcPanel';
  panel.innerHTML = [
    '<h3>胜利条件</h3>',
    '<label style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="vcAnnihilation" style="width:auto"> 歼灭（全灭敌军）</label>',
    '<label style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="vcObjectives" style="width:auto"> 占点（占领全部目标点）</label>',
    '<label style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="vcTurnLimit" style="width:auto"> 回合上限（按积分判定）</label>',
    '<div style="display:flex;gap:6px;align-items:center;margin-top:3px">',
    '  <span style="color:#8b949e">上限</span><input type="number" id="vcTurnLimitVal" min="1" max="999" style="width:56px">',
    '  <span style="color:#8b949e">占点回合</span><input type="number" id="vcHoldTurns" min="1" max="20" style="width:48px">',
    '</div>',
    '<div id="vcScore" style="margin-top:4px;color:#8b949e">蓝 0 : 红 0</div>'
  ].join('');

  const first = right.querySelector('.panel');
  if (first && first.parentNode === right) first.after(panel);
  else right.insertBefore(panel, right.firstChild);

  const sync = () => {
    if (!G.victory) return;
    const modes = G.victory.modes;
    const put = (k, on) => {
      const i = modes.indexOf(k);
      if (on && i < 0) modes.push(k);
      if (!on && i >= 0) modes.splice(i, 1);
    };
    const onA = document.getElementById('vcAnnihilation');
    const onO = document.getElementById('vcObjectives');
    const onT = document.getElementById('vcTurnLimit');
    if (onA) put('annihilation', onA.checked);
    if (onO) put('objectives', onO.checked);
    if (onT) put('turnLimit', onT.checked);
    const tv = document.getElementById('vcTurnLimitVal');
    if (tv && tv.value !== '') G.victory.turnLimit = Math.max(1, Math.min(999, parseInt(tv.value, 10) || 30));
    const hv = document.getElementById('vcHoldTurns');
    if (hv && hv.value !== '') G.victory.holdTurns = Math.max(1, Math.min(20, parseInt(hv.value, 10) || 3));
    updateVictoryPanel();
  };

  ['vcAnnihilation', 'vcObjectives', 'vcTurnLimit', 'vcTurnLimitVal', 'vcHoldTurns'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.onchange = sync;
    if (el) el.oninput = sync;
  });

  updateVictoryPanel();
}

function updateVictoryPanel() {
  if (!G.victory) return;
  const modes = G.victory.modes || [];
  const setCheck = (id, on) => {
    const el = document.getElementById(id);
    if (el && el.checked !== on) el.checked = on;
  };
  setCheck('vcAnnihilation', modes.indexOf('annihilation') >= 0);
  setCheck('vcObjectives', modes.indexOf('objectives') >= 0);
  setCheck('vcTurnLimit', modes.indexOf('turnLimit') >= 0);

  const tv = document.getElementById('vcTurnLimitVal');
  if (tv && document.activeElement !== tv) tv.value = String(G.victory.turnLimit);
  const hv = document.getElementById('vcHoldTurns');
  if (hv && document.activeElement !== hv) hv.value = String(G.victory.holdTurns);

  const s = document.getElementById('vcScore');
  if (s && typeof victoryScore === 'function') {
    let o0 = 0, o1 = 0;
    (G.objectives || []).forEach(o => { if (o.owner === 0) o0++; else if (o.owner === 1) o1++; });
    s.textContent = '蓝 ' + victoryScore(0) + ' : 红 ' + victoryScore(1) + '　目标 ' + o0 + ':' + o1;
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', buildVictoryPanel);
} else {
  buildVictoryPanel();
}