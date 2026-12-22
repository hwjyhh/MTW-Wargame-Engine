/* ============================================================
 * MTSE kernel/worker-client.js
 * 可动内核的 Worker 客户端。
 *
 * 设计原则：
 *   1. Worker 只是“可选的异步执行面”，主线程同步内核继续保留；
 *      战斗、回合、移动等要求立即返回的路径不需要改。
 *   2. Worker 不可用、超时、调用失败时，自动回退到主线程同函数。
 *   3. 只允许可结构化克隆的参数；函数型 opts 请改传数组。
 *
 * 用法：
 *   await MTSE_KERNEL_WORKER.ready;
 *   const r = await MTSE_KERNEL_WORKER.losVisible(field, a, b, { block });
 *   const cells = await MTSE_KERNEL_WORKER.losCells(field, from, { range: 8, block });
 * ============================================================ */
(function () {
  'use strict';

  const script = document.currentScript;
  const scriptUrl = script && script.src
    ? script.src
    : (document.currentScript && document.currentScript.src) || location.href;
  const workerUrl = new URL('worker/kernel-worker.js?v=20261117', scriptUrl).href;
  const TIMEOUT_MS = 8000;

  const stats = {
    created: 0,
    requests: 0,
    responses: 0,
    errors: 0,
    timeouts: 0,
    fallbacks: 0
  };

  let worker = null;
  let seq = 0;
  let readyPromise = null;
  let readyResolve = null;
  let readyReject = null;
  const pending = new Map();

  function mainKernel() {
    return (typeof window !== 'undefined' ? window.MTSE_KERNEL : null) || {};
  }

  function fallback(moduleName, method, args, reason) {
    stats.fallbacks++;
    stats.lastError = { module: moduleName, method: method, reason: String(reason || '') };
    try {
      if (moduleName === 'pathfind' && method === 'astarGrid') {
        const a = args[0] || {};
        const grid = a.grid, start = a.start, goal = a.goal, costs = a.costs;
        const costOf = function (from, to) {
          if (to.c < 0 || to.r < 0 || to.c >= grid.cols || to.r >= grid.rows) return Infinity;
          const v = costs[to.r * grid.cols + to.c];
          return (v === undefined || v === null) ? Infinity : v;
        };
        return Promise.resolve(mainKernel().pathfind.astar(grid, start, goal, costOf, { maxNodes: a.maxNodes || 20000 }));
      }
      const api = mainKernel()[moduleName];
      if (!api || typeof api[method] !== 'function') {
        return Promise.reject(new Error('kernel fallback missing: ' + moduleName + '.' + method));
      }
      let callArgs = args || [];
      if (moduleName === 'los' && (method === 'visible' || method === 'visibleCells')) {
        callArgs = args.slice();
        const opts = Object.assign({}, callArgs[callArgs.length - 1] || {});
        if (opts.block) {
          const field = callArgs[0];
          const block = opts.block;
          opts.blockOf = function (c, r) {
            if (c < 0 || r < 0 || c >= field.cols || r >= field.rows) return 0;
            return block[r * field.cols + c] || 0;
          };
          delete opts.block;
        }
        callArgs[callArgs.length - 1] = opts;
      }
      return Promise.resolve(api[method].apply(null, callArgs));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function failAll(reason) {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      try { item.resolve(fallback(item.module, item.method, item.args, reason)); } catch (_) { item.reject(reason); }
    }
    pending.clear();
  }

  function ensureWorker() {
    if (worker || typeof Worker === 'undefined') return worker;
    try {
      worker = new Worker(workerUrl);
    } catch (err) {
      stats.errors++;
      worker = null;
      if (readyReject) readyReject(err);
      return null;
    }

    stats.created++;
    worker.onmessage = function (event) {
      const msg = event.data || {};
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id);
      clearTimeout(item.timer);
      stats.responses++;
      if (msg.ok) {
        item.resolve(msg.result);
      } else {
        stats.errors++;
        item.resolve(fallback(item.module, item.method, item.args, msg.error && msg.error.message));
      }
    };
    worker.onerror = function (event) {
      stats.errors++;
      var err = new Error(event.message || 'kernel worker error');
      if (readyReject) readyReject(err);
      failAll(err);
      worker = null;
    };
    return worker;
  }

  function call(moduleName, method, args) {
    ensureWorker();
    if (!worker) {
      stats.fallbacks++;
      return fallback(moduleName, method, args, 'Worker unavailable');
    }
    stats.requests++;
    return new Promise(function (resolve, reject) {
      const id = ++seq;
      let timer = null;
      timer = setTimeout(function () {
        if (!pending.has(id)) return;
        pending.delete(id);
        stats.timeouts++;
        resolve(fallback(moduleName, method, args, 'Worker timeout'));
      }, TIMEOUT_MS);
      pending.set(id, { module: moduleName, method: method, args: args, resolve: resolve, reject: reject, timer: timer });
      try {
        worker.postMessage({ id: id, module: moduleName, method: method, args: args });
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        stats.errors++;
        resolve(fallback(moduleName, method, args, String(err && err.message || err)));
      }
    });
  }

  function ping() {
    ensureWorker();
    if (!worker) return Promise.resolve({ modules: Object.keys(mainKernel()).sort(), files: 0, fallback: true });
    return call('__ping', 'ping', []);
  }

  readyPromise = new Promise(function (resolve, reject) {
    readyResolve = resolve;
    readyReject = reject;
  });
  readyPromise.then(function (info) {
    if (window.console && console.info) {
      console.info('[kernel-worker] 已就绪：' + (info.files || 0) + ' 文件 / ' + (info.modules || []).length + ' 模块');
    }
  }).catch(function (err) {
    if (window.console && console.warn) {
      console.warn('[kernel-worker] Worker 不可用，改用主线程内核：' + (err && err.message || err));
    }
  });

  function startReady() {
    ensureWorker();
    if (!worker) {
      readyReject(new Error('Worker unavailable'));
      return;
    }
    call('__ping', 'ping', []).then(function (info) {
      readyResolve(info || {});
    }).catch(function (err) {
      readyReject(err);
    });
  }

  const api = {
    get ready() { return readyPromise; },
    get stats() { return stats; },
    get workerUrl() { return workerUrl; },
    get active() { return !!worker; },
    call: call,
    ping: ping,
    losVisible: function (field, a, b, opts) {
      return call('los', 'visible', [field, a, b, opts || {}]);
    },
    losCells: function (field, from, opts) {
      return call('los', 'visibleCells', [field, from, opts || {}]);
    },
    hitChance: function (inputs) {
      return call('gunnery', 'hitChance', [inputs]);
    },
    pathfindGrid: function (grid, start, goal, costs, maxNodes) {
      return call('pathfind', 'astarGrid', [{ grid: grid, start: start, goal: goal, costs: costs, maxNodes: maxNodes }]);
    },
    terminate: function () {
      if (worker) worker.terminate();
      worker = null;
      pending.clear();
    }
  };

  window.MTSE_KERNEL_WORKER = api;

  /* 延后到当前脚本后的内核脚本解析完毕后再 ping，避免首帧抢跑。 */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startReady, { once: true });
  } else {
    setTimeout(startReady, 0);
  }
})();