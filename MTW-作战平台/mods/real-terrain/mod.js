/* ============================================================
 * mods/real-terrain/mod.js
 * 真实地形生成：用 DEM 的高程 / 坡度 / 坡向决定格子类型
 *
 * 原来的 genMapByType 是纯随机撒点（森林、城镇、山地各撒一遍），
 * 装了 DEM 之后地形起伏是真的、地皮却是假的，看着就很乱。
 * 本 mod 接管建图：所有类型都由地形量推出来，同一份 DEM 结果完全一致。
 *
 * 规则（阈值按本图坡度分位数自适应，平地不会被硬凑成山）：
 *   坡度 > p95           → 山峰/山地
 *   坡度 > p85           → 山脊
 *   坡度 > p65           → 丘陵
 *   其余按坡向+相对高程   → 林地 / 密林 / 灌丛 / 草地 / 开阔地
 *   坡向朝北且中海拔     → 林地（华北北坡水分好，符合实际植被分布）
 *
 * 开关：window.MTSE_REALTERRAIN.on = false  → 退回原随机生成
 * 依赖：js/systems/elevation.js（MTSE_ELEV）、js/systems/terrain.js（makeMap/T_IDX）
 * ============================================================ */
MTSE.defineMod({
  id: 'real-terrain',
  name: '真实地形生成（DEM 驱动）',
  version: '1.0.0',

  setup(api) {
    const S = { on: true, forestBias: 1.0 };

    function pct(arr, q) {
      if (!arr.length) return 0;
      const i = Math.min(arr.length - 1, Math.max(0, Math.floor(q * arr.length)));
      return arr[i];
    }

    api.override('genMapByType', orig => function (type, cols, rows) {
      const E = window.MTSE_ELEV;
      if (!S.on || !E || !E.DEM) return orig.apply(this, arguments);   // 没 DEM 就原样随机

      const m = makeMap(cols, rows, 'open');
      // 采样要用本图的尺寸：先把 G.map 指过去，cellElevM/demAt 才会按 cols×rows 归一化
      const prevMap = (typeof G !== 'undefined') ? G.map : null;
      if (typeof G !== 'undefined') G.map = m;

      const H = [], SL = [];
      let lo = Infinity, hi = -Infinity;

      // 一次采样：高程矩阵 + 坡度矩阵
      for (let r = 0; r < rows; r++) {
        H.push([]); SL.push([]);
        for (let c = 0; c < cols; c++) {
          const h = E.cellElevM(c, r);
          H[r].push(h);
          if (h < lo) lo = h;
          if (h > hi) hi = h;
        }
      }
      const span = Math.max(1, hi - lo);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const h = H[r][c];
          const dx = (H[r][Math.min(cols - 1, c + 1)] - H[r][Math.max(0, c - 1)]) / 200;  // 每 100m 高差
          const dy = (H[Math.min(rows - 1, r + 1)][c] - H[Math.max(0, r - 1)][c]) / 200;
          SL[r].push(Math.hypot(dx, dy));
        }
      }
      const flat = SL.flat().slice().sort((a, b) => a - b);
      const q65 = pct(flat, 0.65), q85 = pct(flat, 0.85), q95 = pct(flat, 0.95);

      let stat = { peak: 0, mount: 0, ridge: 0, hill: 0, forest: 0, dforest: 0, brush: 0, grass: 0, open: 0 };

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const h = H[r][c], sl = SL[r][c];
          const rel = (h - lo) / span;                 // 相对高程 0~1
          // 坡向：北坡 = 地形向南升高（行号增大，y 向下）
          const dyN = (H[Math.min(rows - 1, r + 1)][c] - H[Math.max(0, r - 1)][c]);
          const northFacing = dyN > 0;

          let id;
          if (sl > q95) id = 'mount';
          else if (sl > q85) id = 'ridge';
          else if (sl > q65) id = 'hill';
          else if (northFacing && sl > Math.max(0.03, q65 * 0.45) && rel > 0.15 && rel < 0.85) {
            id = (rel > 0.3 && rel < 0.7 && Math.random() < 0.45 * S.forestBias) ? 'dforest' : 'forest';
          }
          else if (rel < 0.18) id = 'grass';
          else if (rel > 0.88) id = 'brush';
          else id = (sl > q65 * 0.5) ? 'brush' : 'open';

          const cell = m.cells[r][c];
          cell.t = T_IDX[id] !== undefined ? T_IDX[id] : T_IDX.open;
          stat[id] = (stat[id] || 0) + 1;
        }
      }

      if (typeof G !== 'undefined') G.map = prevMap;

      if (window.console) {
        const total = cols * rows;
        const brief = Object.entries(stat).filter(([k, v]) => v > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `${k} ${(v / total * 100).toFixed(0)}%`).join('  ');
        console.log(`[real-terrain] ${cols}×${rows} 坡度 p65/p85/p95 = ${(q65*100).toFixed(1)}%/${(q85*100).toFixed(1)}%/${(q95*100).toFixed(1)}%`);
        console.log(`[real-terrain] ${brief}`);
      }
      return m;
    });

    window.MTSE_REALTERRAIN = S;
  }
});