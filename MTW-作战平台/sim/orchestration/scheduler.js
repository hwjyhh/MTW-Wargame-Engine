/* ============================================================
 * 编排层：时间事件堆
 *
 * 事件 = { at: 秒, fn: (world) => void, order: number }
 * 每次 step(dt) 只执行 at <= world.t 的事件；事件里可以再排事件。
 * 没有"回合"，只有时间。
 * ============================================================ */
'use strict';

function createScheduler() {
  const heap = [];
  let order = 0;

  function push(at, fn, tag) {
    heap.push({ at, fn, order: order++, tag: tag || '' });
    heap.sort((a, b) => (a.at - b.at) || (a.order - b.order));
  }

  function due(t) {
    const out = [];
    while (heap.length && heap[0].at <= t) out.push(heap.shift());
    return out;
  }

  function pending() { return heap.length; }
  function clear() { heap.length = 0; }

  return { push, due, pending, clear };
}

module.exports = { createScheduler };
