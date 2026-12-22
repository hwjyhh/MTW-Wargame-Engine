/* ============================================================
 * MTW state/eventbus.js —— 事件总线
 *
 * 层与层之间只认事件名，互不直接调用：
 *   Core  → 只 return 结果，不发事件、不认识 UI
 *   State → 状态变化时发 state:* 事件
 *   Render/UI ← 订阅事件，反向只发 intent:*
 *
 * 实例化的，不挂全局：new 几个都互不影响。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTW_STATE = root.MTW_STATE || {}).eventbus = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EVENTS = Object.freeze({
    // 状态层
    STATE_CHANGED: 'state:changed',
    MAP_LOADED: 'state:map',
    UNIT_ADDED: 'state:unit:add',
    UNIT_REMOVED: 'state:unit:remove',
    UNIT_UPDATED: 'state:unit:update',
    TURN_BEGAN: 'state:turn:begin',
    TURN_ENDED: 'state:turn:end',
    // 核心机制层产出（只读通知，不承载逻辑）
    SHOT_RESOLVED: 'core:shot',
    MOVE_RESOLVED: 'core:move',
    LOS_UPDATED: 'core:los',
    // 交互层意图
    INTENT_SELECT: 'intent:select',
    INTENT_MOVE: 'intent:move',
    INTENT_FIRE: 'intent:fire',
    INTENT_UI: 'intent:ui'
  });

  function createEventBus() {
    const map = new Map();

    function on(name, fn, ctx) {
      if (typeof fn !== 'function') throw new TypeError('handler 必须是函数');
      if (!map.has(name)) map.set(name, []);
      const item = { fn, ctx, once: false };
      map.get(name).push(item);
      return function off() { remove(name, item); };      // 返回注销函数
    }

    function once(name, fn, ctx) {
      const un = on(name, fn, ctx);
      map.get(name)[map.get(name).length - 1].once = true;
      return un;
    }

    function remove(name, item) {
      const arr = map.get(name);
      if (!arr) return;
      const i = arr.indexOf(item);
      if (i >= 0) arr.splice(i, 1);
      if (!arr.length) map.delete(name);
    }

    function off(name, fn) {
      const arr = map.get(name);
      if (!arr) return;
      if (!fn) { map.delete(name); return; }
      for (let i = arr.length - 1; i >= 0; i--) if (arr[i].fn === fn) arr.splice(i, 1);
      if (!arr.length) map.delete(name);
    }

    /** 发事件。单个监听器抛错不影响其它监听器。 */
    function emit(name, payload) {
      const arr = map.get(name);
      if (!arr || !arr.length) return 0;
      let n = 0;
      for (const item of arr.slice()) {
        try {
          item.fn.call(item.ctx, payload, name);
          n++;
        } catch (e) {
          if (typeof console !== 'undefined') console.error(`[eventbus] ${name}`, e);
        }
        if (item.once) remove(name, item);
      }
      return n;
    }

    function clear(name) { if (name) map.delete(name); else map.clear(); }
    function listenerCount(name) { return name ? (map.get(name) || []).length : [...map.values()].reduce((s, a) => s + a.length, 0); }
    function names() { return [...map.keys()]; }

    return { on, once, off, emit, clear, listenerCount, names };
  }

  return { createEventBus, EVENTS };
});