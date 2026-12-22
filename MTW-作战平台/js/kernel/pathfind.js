/* ============================================================
 * MTSE kernel/pathfind.js —— A* 寻路（纯函数，代价函数外部注入）
 *
 * 不让寻路直接读地形：走一步要花多少，由调用方传 costOf 决定。
 * 这样同一套 A* 可以给坦克、步兵、飞机、补给车队共用。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).pathfind = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 六角格基础运算统一来自 hexgeo，这里不再重复实现（去重） */
  const _H = (function () {
    if (typeof module === 'object' && module.exports) return require('./hexgeo.js');
    const g = typeof globalThis !== 'undefined' ? globalThis : this;
    return (g.MTSE_KERNEL || {}).hexgeo;
  })();
  const hexDist = _H.hexDistance;
  const neighborsOf = _H.neighbors;

  /* 二叉堆（按 f 值） */
  function Heap() { this.a = []; }
  Heap.prototype.push = function (node) {
    const a = this.a; a.push(node);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      const t = a[p]; a[p] = a[i]; a[i] = t; i = p;
    }
  };
  Heap.prototype.pop = function () {
    const a = this.a;
    if (!a.length) return null;
    const top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        const t = a[m]; a[m] = a[i]; a[i] = t; i = m;
      }
    }
    return top;
  };
  Heap.prototype.size = function () { return this.a.length; };

  /**
   * @param {{cols:number, rows:number}} grid 网格边界
   * @param {{c:number, r:number}} start
   * @param {{c:number, r:number}} goal
   * @param {Function} costOf (from:{c,r}, to:{c,r}) => number   返回 Infinity 表示不可通行
   * @param {Object} [opts]
   * @param {Function} [opts.heuristic] (a,b)=>number   默认六角距离
   * @param {number}   [opts.maxNodes=20000] 搜索上限，防卡死
   * @returns {{found:boolean, path:Array<{c:number,r:number}>, cost:number, expanded:number}}
   */
  function astar(grid, start, goal, costOf, opts) {
    opts = opts || {};
    const cols = grid.cols, rows = grid.rows;
    const H = opts.heuristic || hexDist;
    const maxNodes = opts.maxNodes || 20000;
    const key = (c, r) => r * cols + c;

    const open = new Heap();
    const gScore = new Map();
    const came = new Map();
    const closed = new Set();

    const s = { c: start.c | 0, r: start.r | 0 };
    const g = { c: goal.c | 0, r: goal.r | 0 };
    if (s.c === g.c && s.r === g.r) return { found: true, path: [s], cost: 0, expanded: 0 };

    gScore.set(key(s.c, s.r), 0);
    open.push({ c: s.c, r: s.r, f: H(s, g) });

    let expanded = 0;
    while (open.size()) {
      const cur = open.pop();
      const ck = key(cur.c, cur.r);
      if (closed.has(ck)) continue;
      closed.add(ck);
      expanded++;
      if (expanded > maxNodes) return { found: false, path: [], cost: Infinity, expanded };

      if (cur.c === g.c && cur.r === g.r) {
        const path = [];
        let k = ck, cc = cur.c, cr = cur.r;
        while (k !== undefined) {
          path.push({ c: cc, r: cr });
          const prev = came.get(k);
          if (!prev) break;
          cc = prev.c; cr = prev.r; k = key(cc, cr);
        }
        path.reverse();
        return { found: true, path, cost: gScore.get(ck), expanded };
      }

      for (const nb of neighborsOf(cur.c, cur.r)) {
        if (nb.c < 0 || nb.r < 0 || nb.c >= cols || nb.r >= rows) continue;
        const nk = key(nb.c, nb.r);
        if (closed.has(nk)) continue;
        const step = costOf({ c: cur.c, r: cur.r }, nb);
        if (!isFinite(step)) continue;                    // 不可通行
        const tentative = gScore.get(ck) + step;
        const old = gScore.get(nk);
        if (old === undefined || tentative < old) {
          gScore.set(nk, tentative);
          came.set(nk, { c: cur.c, r: cur.r });
          open.push({ c: nb.c, r: nb.r, f: tentative + H(nb, g) });
        }
      }
    }
    return { found: false, path: [], cost: Infinity, expanded };
  }

  return { astar, hexDist, neighborsOf, Heap };
});