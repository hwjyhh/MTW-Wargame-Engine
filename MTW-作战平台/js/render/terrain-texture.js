/* ============================================================
 * MTSE render/terrain-texture.js
 * 地面贴图层：把一张图（晕渲 / 卫星 / 航拍）铺在六角格下面
 *
 * 坐标对齐：按"行带"绘制 —— 六角格是 odd-r 交错排列，
 * 第 r 行的左边缘比上一行偏 SQ3*HS/2，逐行 drawImage 才能严丝合缝。
 *
 * 依赖：canvas(worldToScreen) / geometry(hexCenter) / constants(SQ3,HS)
 * 用法：MTSE_TEX.load('data/terrain/huailai_shade.png');
 *       键盘 T 在 关闭 → 与地形色混合 → 纯影像 之间切换
 * ============================================================ */
'use strict';

var MTSE_TEX = (function () {
  const S = {
    img: null,          // HTMLImageElement
    src: '',            // 图片地址
    ready: false,
    mode: 0,            // 0=关闭 1=与地形色混合 2=纯影像
    tintAlpha: 0.45,    // 混合模式下六角地形色的不透明度
    diffAlpha: 0.86,    // 纯影像模式下地形色的不透明度（只留一点点类型提示）
    scale: 1            // 贴图相对地图的缩放（1 = 铺满整张图）
  };

  const MODE_CN = ['贴图关闭', '贴图：与地形色混合', '贴图：纯影像'];

  function load(src, cb) {
    S.src = src;
    const img = new Image();
    img.onload = () => {
      S.img = img; S.ready = true;
      if (S.mode === 0) S.mode = 1;
      console.log(`[MTSE_TEX] 已载入 ${src} ${img.width}×${img.height}，${MODE_CN[S.mode]}`);
      if (typeof draw === 'function') draw();
      if (cb) cb(img);
    };
    img.onerror = () => console.warn('[MTSE_TEX] 载入失败：' + src);
    img.src = src;
    return img;
  }

  function active() { return S.ready && S.mode > 0 && G && G.map; }
  function cycle() {
    S.mode = (S.mode + 1) % 3;
    console.log('[MTSE_TEX] ' + MODE_CN[S.mode]);
    if (typeof draw === 'function') draw();
    return MODE_CN[S.mode];
  }
  /* 地形色该用多大不透明度 */
  function tint() { return S.mode === 2 ? S.diffAlpha : S.tintAlpha; }

  /* ---------- 瓦片模式：132 张 256px 瓦片 → 拼成一张 ---------- */
  const lon2tile = (lon, z) => (lon + 180) / 360 * Math.pow(2, z);
  const lat2tile = (lat, z) => {
    const r = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z);
  };

  function loadTiles(meta, cb) {
    if (!meta || !meta.tiles || !meta.tiles.length) { console.warn('[MTSE_TEX] 瓦片清单为空'); return; }
    const { z, x0, y0, nx, ny } = meta;
    const TS = 256;
    const mw = nx * TS, mh = ny * TS;
    const tmp = document.createElement('canvas');
    tmp.width = mw; tmp.height = mh;
    const tctx = tmp.getContext('2d');
    let loaded = 0, failed = 0;
    const total = meta.tiles.length;

    const done = () => {
      // 裁到 DEM 的 bbox（瓦片必然外扩，不裁会整体放大约 12%）
      let sx = 0, sy = 0, sw = mw, sh = mh;
      if (meta.bbox && meta.covBbox) {
        const [lonMin, latMin, lonMax, latMax] = meta.bbox;
        const [cLonMin, cLatMin, cLonMax, cLatMax] = meta.covBbox;
        sx = (lon2tile(lonMin, z) - x0) * TS;
        sw = (lon2tile(lonMax, z) - lon2tile(lonMin, z)) * TS;
        sy = (lat2tile(latMax, z) - y0) * TS;
        sh = (lat2tile(latMin, z) - lat2tile(latMax, z)) * TS;
        sx = Math.max(0, sx); sy = Math.max(0, sy);
        sw = Math.min(sw, mw - sx); sh = Math.min(sh, mh - sy);
      }
      const out = document.createElement('canvas');
      out.width = Math.round(sw); out.height = Math.round(sh);
      out.getContext('2d').drawImage(tmp, sx, sy, sw, sh, 0, 0, out.width, out.height);
      S.img = out; S.ready = true; S.src = 'tiles:z' + z;
      if (S.mode === 0) S.mode = 1;
      console.log(`[MTSE_TEX] 卫星瓦片拼合完成 ${out.width}×${out.height}（${loaded}/${total} 张，失败 ${failed}），${MODE_CN[S.mode]}`);
      if (typeof draw === 'function') draw();
      if (cb) cb(out);
    };

    meta.tiles.forEach(t => {
      const img = new Image();
      img.onload = () => {
        tctx.drawImage(img, (t.x - x0) * TS, (t.y - y0) * TS, TS, TS);
        if (++loaded + failed === total) done();
        else if (loaded % 40 === 0) { _texFlash(`卫星瓦片 ${loaded}/${total}`); }
      };
      img.onerror = () => {
        failed++;
        if (loaded + failed === total) done();
      };
      img.src = t.f;
    });
  }

  /* 逐行带绘制：r 行贴图的左边缘要加上 odd-r 交错偏移
   注意所有几何量都用"世界坐标"（HS），只在最后乘 G.cam.z 转屏幕 */
  function drawRows(minR, maxR, hs) {
    if (!active()) return;
    const img = S.img, z = G.cam.z;
    const rows = G.map.rows, cols = G.map.cols;

    const rowWorldH = HS * 1.5;               // 相邻行中心间距（世界单位）
    const halfW = HS * SQ3 * 0.5;             // 半格宽
    const stripW = cols * SQ3 * HS;           // 一整行的世界宽度
    const srcRowH = img.height / rows;

    for (let r = Math.max(0, minR); r <= Math.min(rows - 1, maxR); r++) {
      const xw = -halfW + ((r & 1) ? halfW : 0);      // 该行左边缘
      const yw = rowWorldH * r - rowWorldH * 0.5;      // 行带中心对准格心
      const p = worldToScreen(xw, yw);
      ctx.drawImage(
        img,
        0, r * srcRowH, img.width, srcRowH,
        p.x, p.y, stripW * z, rowWorldH * z
      );
    }
  }

  /* 顶/底行两端留的窄缝，用整图兜一层，避免露出底色 */
  function drawBackdrop() {
    if (!active() || !S.scale || S.scale === 1) return false;
    return false;
  }

  return {
    load, loadTiles, active, cycle, tint, drawRows, drawBackdrop,
    get mode() { return S.mode; },
    set mode(v) { S.mode = Math.max(0, Math.min(2, v | 0)); },
    get ready() { return S.ready; },
    get img() { return S.img; },
    MODE_CN
  };
})();

/* 轻量提示（项目里没有 toast，自己做一个，避免额外依赖） */
function _texFlash(text) {
  let el = document.getElementById('mtseTexTip');
  if (!el) {
    el = document.createElement('div');
    el.id = 'mtseTexTip';
    el.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);' +
      'padding:6px 14px;border-radius:6px;background:rgba(20,26,36,.92);color:#c9d1d9;' +
      'font:13px/1.4 sans-serif;border:1px solid #30363d;z-index:9999;pointer-events:none;' +
      'transition:opacity .4s';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.opacity = '0'; }, 1400);
}

/* 键盘 T 切换 */
document.addEventListener('keydown', e => {
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === 't' || e.key === 'T') {
    if (!MTSE_TEX.ready) { _texFlash('未载入地面贴图'); return; }
    _texFlash(MTSE_TEX.cycle());
  }
});