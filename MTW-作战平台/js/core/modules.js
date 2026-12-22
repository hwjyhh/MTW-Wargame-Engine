/* ============================================================
 * MTSE core/modules.js
 * 系统模块开关（雷达 / 电子战 / …）
 *
 * 目的：把「系统」变成可插拔的模块边界。
 *   - 核心只问 MTSE.modules.isOn('radar')，不问实现来自哪里；
 *   - 实现放在 js/systems/*.js（现在）或 mods/*（以后搬迁）；
 *   - 关闭模块 = 不启用，而不是再加载一个负向 mod 把功能覆盖成空。
 *
 * 状态持久化在 localStorage.mtse_modules，形如 {"radar":false,"ew":true}
 * ============================================================ */
(function () {
  'use strict';

  const KEY = 'mtse_modules';

  let saved = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (raw && typeof raw === 'object') saved = raw;
  } catch (e) { /* 忽略损坏的配置 */ }

  const state = Object.assign({radar: true, ew: true}, saved);
  const providers = Object.create(null);

  /* 把模块状态同步到 body class，UI 用 CSS 跟随能力（关模块=整块隐藏） */
  function applyUI() {
    const b = document.body;
    if (!b || !b.classList) return;
    b.classList.toggle('mod-radar-off', state.radar === false);
    b.classList.toggle('mod-ew-off', state.ew === false);
  }

  window.MTSE = window.MTSE || {};
  window.MTSE.modules = {
    /* 是否启用 */
    isOn(name) { return state[name] !== false; },

    /* 启用/关闭（关闭后各系统的入口会走空实现）
     * persist === false：只改本次会话，不写 localStorage（读档恢复战局时用，
     * 避免一份存档把电子战/雷达永久关掉，刷新后 UI 里什么都看不到） */
    setOn(name, on, persist) {
      state[name] = !!on;
      if (persist !== false) {
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      }
      applyUI();
      if (typeof window.updateUI === 'function') { try { window.updateUI(); } catch (e) {} }
      return state[name];
    },

    toggle(name) { return this.setOn(name, !this.isOn(name)); },
    all() { return Object.assign({}, state); },

    /* 实现方注册自己（当前由 js/systems/*.js 注册，将来由 mod 注册） */
    provide(name, api) { providers[name] = api; return api; },
    get(name) { return providers[name] || null; },
    has(name) { return !!providers[name]; }
  };

  applyUI();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyUI);
  }
})();