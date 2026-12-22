/* ============================================================
 * MTW state/store.js —— 单向数据流的唯一状态容器
 *
 * 规则：
 *   1. 只能通过 dispatch(action) 改状态，没人能直接改 state
 *   2. reducer 必须是纯函数：(state, action) => newState
 *   3. 每次变化发 state:changed，渲染层订阅后重绘
 *   4. 状态本身是冻结的，误改会立刻报错（而不是静默污染）
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTW_STATE = root.MTW_STATE || {}).store = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function deepFreeze(o, seen) {
    if (o === null || typeof o !== 'object') return o;
    seen = seen || new Set();
    if (seen.has(o)) return o;
    seen.add(o);
    Object.freeze(o);
    for (const k of Object.keys(o)) deepFreeze(o[k], seen);
    return o;
  }

  /**
   * @param {Object} initialState 初始状态（只读）
   * @param {Object} [opts]
   * @param {Function} [opts.reducer] (state, action) => newState
   * @param {Object}   [opts.bus]    事件总线，变化时 emit state:changed
   * @param {boolean}  [opts.freeze=true] 是否冻结状态
   */
  function createStore(initialState, opts) {
    opts = opts || {};
    const bus = opts.bus || null;
    const doFreeze = opts.freeze !== false;
    const reducer = opts.reducer || null;
    let state = doFreeze ? deepFreeze(initialState) : initialState;
    const subs = new Set();
    let dispatching = false;

    function getState() { return state; }

    function subscribe(fn) {
      if (typeof fn !== 'function') throw new TypeError('subscribe 需要函数');
      subs.add(fn);
      return function unsubscribe() { subs.delete(fn); };
    }

    function notify(prev, action) {
      const payload = { state, prev, action };
      for (const fn of [...subs]) {
        try { fn(state, prev, action); } catch (e) { if (typeof console !== 'undefined') console.error('[store] 订阅者出错', e); }
      }
      if (bus) bus.emit('state:changed', payload);
    }

    /**
     * 派发一个 action。没有 reducer 时按 {type, patch} 浅合并。
     */
    function dispatch(action) {
      if (dispatching) throw new Error('dispatch 不要在 reducer/订阅者里递归调用');
      dispatching = true;
      try {
        const prev = state;
        let next;
        if (reducer) next = reducer(state, action);
        else if (action && action.patch) next = Object.assign({}, state, action.patch);
        else next = state;

        if (next === undefined) throw new Error('reducer 必须返回新状态');
        if (next === prev) return prev;
        state = doFreeze ? deepFreeze(next) : next;
        notify(prev, action);
        return state;
      } finally {
        dispatching = false;
      }
    }

    /** 只改某一块（浅合并），返回新状态 */
    function setSlice(key, value) {
      return dispatch({ type: 'set:' + key, patch: { [key]: value } });
    }

    return { getState, dispatch, subscribe, setSlice, deepFreeze };
  }

  return { createStore, deepFreeze };
});