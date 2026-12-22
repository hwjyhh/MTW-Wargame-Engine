/* ============================================================
 * MTSE render/objectives.js
 * 目标点绘制（占点胜利条件）
 * 依赖：canvas / geometry / state / victory
 * ============================================================ */
'use strict';

function renderObjectives() {
  if (!G.objectives || !G.objectives.length) return;
  // 编辑器里始终显示，方便选点；正常游戏中只有勾了“占点”才画
  if (G.mode !== 'mapedit' && (!G.victory || G.victory.modes.indexOf('objectives') < 0)) return;

  const hs = HS * G.cam.z;
  const need = Math.max(1, (G.victory && G.victory.holdTurns) || 3);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  G.objectives.forEach(o => {
    const wc = hexCenter(o.c, o.r, HS);
    const sc = worldToScreen(wc.x, wc.y);
    const col = o.owner === 0 ? '74,144,217' : (o.owner === 1 ? '217,83,79' : '139,148,158');

    ctx.fillStyle = 'rgba(' + col + ',0.10)';
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, hs * 0.92, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(' + col + ',0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, hs * 0.92, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 占领进度弧
    const h0 = o.hold ? o.hold[0] : 0;
    const h1 = o.hold ? o.hold[1] : 0;
    const best = Math.max(h0, h1);
    if (best > 0) {
      const p = Math.min(1, best / need);
      ctx.strokeStyle = h0 > h1 ? 'rgba(74,144,217,0.95)' : 'rgba(217,83,79,0.95)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, hs * 0.92, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(' + col + ',0.95)';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(o.owner === null ? 'OBJ' : 'OBJ·' + (o.owner === 0 ? '蓝' : '红'), sc.x, sc.y);
  });

  ctx.restore();
}