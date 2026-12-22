/* ============================================================
 * MTSE render/draw.js
 * ★ 唯一的 draw() —— 合并原先 3 层覆盖
 * 依赖：canvas / terrain-layer / unit-layer / effects / overlays
 * ============================================================ */
'use strict';

function draw() {
  if (!G.map) return;

  // 清屏
  ctx.fillStyle = '#05070a';
  ctx.fillRect(0, 0, VW, VH);

  ctx.save();

  // 屏幕抖动（单次衰减）
  if (G.screenShake && G.screenShake > 0) {
    const sx = (Math.random() - 0.5) * G.screenShake;
    const sy = (Math.random() - 0.5) * G.screenShake;
    ctx.translate(sx, sy);
    G.screenShake *= 0.9;
    if (G.screenShake < 0.5) G.screenShake = 0;
  }

  // 地形层（含网格/工事/雷场/高程）
  renderTerrain();

  // 信息叠加层（地形之上、单位之下）
  if (G.opt.obs) renderObsRange();
  renderSelectedUnitRange();
  renderHoverHighlight();
  renderMovePath();
  renderLOSPreview();

  // 残骸
  renderWrecks();
  if (typeof renderObjectives === 'function') renderObjectives();

  // 通信链在单位之下，雷达覆盖在单位之上
  if (typeof renderC2Links === 'function') renderC2Links(ctx);

  // 单位
  drawAllUnits();

  // 单位之上：雷达覆盖 / 导弹 / NEZ / 探测条
  if (typeof renderC2Radar === 'function') renderC2Radar(ctx);
  renderMissiles();
  renderNEZ();
  renderDetectionBars();

  // 编队包围圈：有层级编队时优先画编队，否则保留旧战斗群框
  if (Array.isArray(G.formations) && G.formations.length) renderFormationEnclosures();
  else renderTaskForceEnclosures();

  // UI 叠加
  renderSelectionBox();
  renderMultiSelection();

  // 特效（最上层）
  renderEffects();

  // 战场横幅
  updateSideBanner();

  // WE-GO 规划命令线（只在本模式绘制）
  if (window.MTSE_WEGO && typeof MTSE_WEGO.draw === 'function') {
    try { MTSE_WEGO.draw(ctx); } catch (e) {}
  }

  ctx.restore();
}

/* ---------- 战场横幅（DOM 更新） ---------- */
function updateSideBanner() {
  const banner = document.getElementById('sideBanner');
  if (!banner) return;
  const overTxt = (() => {
    if (!G.gameOver) return null;
    if (!G.gameResult) return '战斗结束';
    const w = G.gameResult.winner;
    return w === null ? '平局（' + G.gameResult.reason + '）' : (w === 0 ? '蓝方获胜' : '红方获胜') + '（' + G.gameResult.reason + '）';
  })();
  banner.textContent = overTxt !== null
    ? overTxt
    : (G.side === 0
        ? `蓝方行动（${NAT_INFO[G.sideNat[0]].n}）`
        : `红方行动（${NAT_INFO[G.sideNat[1]].n}）`);
  banner.style.color = G.side === 0 ? '#79c0ff' : '#ff7b72';
  banner.style.borderColor = G.side === 0 ? '#1f6feb' : '#8b2020';
}