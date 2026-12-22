/* ============================================================
 * MTSE adapters/mtse-host.js —— 把游戏的全局世界包成 host
 *
 * 内核不认识 G / TERRAIN / cellAt，所有需要它们的地方都由这里提供。
 * 只用 getter，保证每帧拿到的是当前值，而不是启动时的快照。
 * ============================================================ */
'use strict';

var MTSE_HOST = {
  get G() { return G; },
  get TERRAIN() { return TERRAIN; },
  get T_IDX() { return T_IDX; },
  cellAt: function (c, r) { return cellAt(c, r); },
  hexDist: function (a, b) { return hexDist(a, b); },
  get wrecks() { return (typeof G !== 'undefined' && G.wrecks) || []; },
  dem: function () {
    return (typeof MTSE_ELEV !== 'undefined' && MTSE_ELEV.DEM) ? MTSE_ELEV.DEM : null;
  }
};

/* 内核没加载时的兜底：早期报错，而不是静默算错 */
if (typeof MTSE_ADAPTER === 'undefined' || !MTSE_ADAPTER.game) {
  console.error('[MTSE] 内核未加载：请检查 index.html 里的 js/kernel/* 与 js/adapters/game.js');
}