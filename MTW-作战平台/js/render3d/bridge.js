/* ============================================================
 * MTSE render3d/bridge.js
 * 经典脚本与 ES Module 之间的只读桥。
 * 存在的意义：G / HS / SQ3 等是全局词法绑定，不是 window 属性；
 * 模块不能假设 window.G 一定存在，所以统一从这里取。
 * ============================================================ */
'use strict';

(function () {
  window.MTSE_3D_BRIDGE = {
    get G()          { return G; },
    get HS()         { return HS; },
    get SQ3()        { return SQ3; },
    get VW()         { return VW; },
    get VH()         { return VH; },
    get keys()       { return keys; },
    get TERRAIN()    { return TERRAIN; },
    get CAT_SYM()    { return CAT_SYM; },
    get CAT_INFO()   { return CAT_INFO; },
    get NAT_INFO()   { return NAT_INFO; },
    get DEM()        { return window.DEM_DATA || (window.MTSE_ELEV && MTSE_ELEV.DEM) || null; },
    get MTSE_TEX()    { return window.MTSE_TEX || null; },

    hexCenter,
    pixelToHex,
    cellHeight,
    inBounds,
    hexNeighbors,
    reachableCells,
    sensorRange,
    hasLOS,
    unitDrawPos,
    isVisible,
    formationSelectedUnits,
    handleClick,
    handleMapRightClick,
    resetInteractionModes,
    draw,
    log,
    updateStatus,
    updateUI
  };
})();