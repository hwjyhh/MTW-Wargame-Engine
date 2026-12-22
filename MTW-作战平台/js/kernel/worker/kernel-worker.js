/* ============================================================
 * MTSE kernel/worker/kernel-worker.js
 * 可动内核的 Web Worker 宿主：只加载纯函数内核，不碰 DOM / G。
 *
 * 通信格式（结构化克隆）：
 *   { id, module, method, args }
 * 返回：
 *   { id, ok:true, result, ms }
 *   { id, ok:false, error:{message,stack}, ms }
 *
 * 约束：函数不能跨线程。需要 blockOf/canEnter/heuristic 的接口
 * 请改传数组（block / costGrid），由本文件在 worker 内重新组装。
 * ============================================================ */
'use strict';

/* 顺序与 index.html 中的内核加载顺序一致（pathfind 依赖 hexgeo）。 */
const KERNEL_FILES = [
  '../types.js',
  '../hexgeo.js',
  '../armor.js',
  '../los.js',
  '../mechanics.js',
  '../pathfind.js',
  '../movecost.js',
  '../gunnery.js',
  '../spotting.js',
  '../missile.js',
  '../area-fire.js',
  '../engineer.js',
  '../terrain.js',
  '../ballistics.js',
  '../elevation.js'
];

for (const file of KERNEL_FILES) importScripts(file);

const K = self.MTSE_KERNEL || (self.MTSE_KERNEL = {});

function kernelLosOpts(field, opts) {
  const src = opts || {};
  const out = Object.assign({}, src);
  const originalBlockOf = typeof out.blockOf === 'function';
  if (out.block !== undefined) {
    const block = out.block;
    out.blockOf = function (c, r) {
      if (c < 0 || r < 0 || c >= field.cols || r >= field.rows) return 0;
      return block[r * field.cols + c] || 0;
    };
    delete out.block;
  }
  if (originalBlockOf ||
      typeof out.canEnter === 'function' ||
      typeof out.heightOf === 'function' ||
      typeof out.heuristic === 'function') {
    throw new Error('function options cannot cross the worker boundary');
  }
  return out;
}

function pathfindGrid(args) {
  const grid = args.grid;
  const start = args.start;
  const goal = args.goal;
  const costs = args.costs;
  const maxNodes = args.maxNodes || 20000;
  if (!grid || !start || !goal || !costs) {
    throw new Error('pathfindGrid needs grid/start/goal/costs');
  }
  const costOf = function (from, to) {
    if (to.c < 0 || to.r < 0 || to.c >= grid.cols || to.r >= grid.rows) return Infinity;
    const v = costs[to.r * grid.cols + to.c];
    return (v === undefined || v === null) ? Infinity : v;
  };
  return K.pathfind.astar(grid, start, goal, costOf, { maxNodes: maxNodes });
}

function dispatch(moduleName, method, args) {
  if (moduleName === '__ping' && method === 'ping') {
    return { modules: Object.keys(K).sort(), files: KERNEL_FILES.length };
  }
  if (moduleName === 'los' && method === 'visible') {
    const field = args[0];
    const opts = kernelLosOpts(field, args[3]);
    if (K.mechanics && opts && opts.smoke) {
      return K.mechanics.losVisible(field, args[1], args[2], opts);
    }
    return K.los.visible(field, args[1], args[2], opts);
  }
  if (moduleName === 'los' && method === 'visibleCells') {
    const field = args[0];
    const opts = kernelLosOpts(field, args[2]);
    return K.los.visibleCells(field, args[1], opts);
  }
  if (moduleName === 'pathfind' && method === 'astarGrid') {
    return pathfindGrid(args[0] || {});
  }

  const api = K[moduleName];
  if (!api || typeof api[method] !== 'function') {
    throw new Error('unknown kernel method: ' + moduleName + '.' + method);
  }
  return api[method].apply(null, args || []);
}

self.onmessage = function (event) {
  const msg = event.data || {};
  if (msg.kind === 'ping') {
    self.postMessage({
      id: msg.id,
      ok: true,
      result: { modules: Object.keys(K).sort(), files: KERNEL_FILES.length },
      ms: 0
    });
    return;
  }

  const started = (self.performance && self.performance.now) ? self.performance.now() : Date.now();
  try {
    const result = dispatch(msg.module, msg.method, msg.args || []);
    const ms = ((self.performance && self.performance.now) ? self.performance.now() : Date.now()) - started;
    self.postMessage({ id: msg.id, ok: true, result: result, ms: ms });
  } catch (err) {
    const ms = ((self.performance && self.performance.now) ? self.performance.now() : Date.now()) - started;
    self.postMessage({
      id: msg.id,
      ok: false,
      error: { message: String(err && err.message || err), stack: String(err && err.stack || '') },
      ms: ms
    });
  }
};