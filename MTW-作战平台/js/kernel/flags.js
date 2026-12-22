/* ============================================================
 * MTSE kernel/flags.js —— 机制开关登记表
 *
 * 规则（2026-11-18 定）：
 *   1. 任何从 mod 并入内核的机制，必须带一个开关，可随时关闭回到基线行为。
 *   2. 只有"验证通过"（有出处 + A/B 通过）的机制，才允许默认开启。
 *   3. 未通过验证的机制可以注册，但默认关闭，并在 desc 里写清缺什么。
 *
 * 用法：
 *   flags.define('damage.parts', { name:'多部位伤害', def:false, status:'unverified', desc:'待 A/B 与出处' })
 *   flags.get('damage.parts')        // 读取（未注册返回 def）
 *   flags.set('damage.parts', true)  // 切换并持久化
 *   flags.list()                     // 全部登记项
 * ============================================================ */
(function (root, factory) {
  const api = factory(typeof window !== 'undefined' ? window : root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).flags = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (g) {
  'use strict';

  const LS_KEY = 'mtse_flags';
  const reg = Object.create(null);
  let store = null;

  function loadStore() {
    if (store) return store;
    store = {};
    try {
      const raw = (g.localStorage && g.localStorage.getItem(LS_KEY)) || '{}';
      const v = JSON.parse(raw);
      if (Array.isArray(v)) v.forEach(id => { store[id] = true; });      // 兼容旧格式：数组=已启用
      else if (v && typeof v === 'object') Object.keys(v).forEach(k => { store[k] = !!v[k]; });
    } catch (e) { store = {}; }
    return store;
  }

  function saveStore() {
    try {
      if (!g.localStorage) return;
      g.localStorage.setItem(LS_KEY, JSON.stringify(loadStore()));   // 保留 true/false 两态
    } catch (e) { /* 无存储时静默降级为内存态 */ }
  }

  /** 注册一个机制开关
   *  opt = {
   *    name, def, desc, since,
   *    evidence: ['B','C','D'],   // A 战例 / B 军方测验 / C 公开规格 / D 物理
   *    sources:  [{ t:'类型', n:'来源', u:'链接' }],  // 必须逐条列出
   *    trust:    '可信' | '基本' | '不足',           // 两条以上类别 = 可信
   *  }
   *  硬规则：默认开启（def=true）必须同时满足 evidence.length>=1、sources.length>=1、trust!=='不足'
   */
  function define(id, opt) {
    opt = opt || {};
    const def = !!opt.def;
    const status = opt.status || 'unverified';
    const evidence = Array.isArray(opt.evidence) ? opt.evidence : [];
    const sources = Array.isArray(opt.sources) ? opt.sources : [];
    const trust = opt.trust || (evidence.length >= 2 ? '可信' : evidence.length === 1 ? '基本' : '不足');
    if (def) {
      if (evidence.length < 1) throw new Error('[flags] ' + id + ' 缺依据类别，不能默认开启');
      if (sources.length < 1) throw new Error('[flags] ' + id + ' 未列出依据来源，不能默认开启');
      if (trust === '不足') throw new Error('[flags] ' + id + ' 判定为不足，不能默认开启');
      if (status !== 'verified') throw new Error('[flags] ' + id + ' 未通过验证，不能默认开启');
    }
    reg[id] = {
      id,
      name: opt.name || id,
      def,
      desc: opt.desc || '',
      status,
      since: opt.since || '',
      evidence,
      sources,
      trust
    };
    return reg[id];
  }

  function get(id) {
    const item = reg[id];
    const s = loadStore();
    if (Object.prototype.hasOwnProperty.call(s, id)) return !!s[id];
    return item ? item.def : false;
  }

  function set(id, on) {
    const s = loadStore();
    s[id] = !!on;          // 显式记录 true/false，默认开启的机制也能关掉
    saveStore();
    return !!on;
  }

  function on(id) { return get(id); }
  function off(id) { return !get(id); }

  function list() {
    return Object.keys(reg).map(id => Object.assign({}, reg[id], { value: get(id) }));
  }

  function reset(id) {
    const s = loadStore();
    if (id) delete s[id]; else store = {};
    saveStore();
  }

  return { define, get, set, on, off, list, reset, LS_KEY };
});