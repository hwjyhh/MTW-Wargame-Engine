/* ============================================================
 * 无头环境：脱离浏览器加载平台核心，跑完整战斗回合
 *
 *   const env = require('./env');
 *   env.newGame({seed:1, mapType:'encounter', mapSize:'small', nat0:'CN', nat1:'US'});
 *   env.stepTurn();            // 双方各行动一次 + 结束回合
 *   env.state()                // 统计
 *
 * 只加载核心/系统/AI/回合，不加载渲染与 UI。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.MTW_ROOT || path.join(__dirname, '..', '..');

const FILES = [
  'js/core/constants.js',
  'js/kernel/types.js',
  'js/kernel/flags.js',
  'js/kernel/flags-registry.js',
  'js/kernel/hexgeo.js',
  'js/kernel/armor.js',
  'js/kernel/los.js',
  'js/kernel/pathfind.js',
  'js/kernel/movecost.js',
  'js/kernel/gunnery.js',
  'js/kernel/spotting.js',
  'js/kernel/missile.js',
  'js/kernel/area-fire.js',
  'js/kernel/engineer.js',
  'js/kernel/terrain.js',
  'js/kernel/ballistics.js',
  'js/kernel/elevation.js',
  'js/core/geometry.js',
  'js/core/state.js',
  'js/core/log.js',
  'js/core/modules.js',
  'js/core/data-weapons.js',
  'js/core/data-units.js',
  'js/core/data-platforms.js',
  'js/core/data-guns.js',
  'js/core/data-rounds.js',
  'js/core/data-attachments.js',
  'js/core/data-packages.js',
  'js/core/data-cep.js',
  'js/core/data-range-true.js',
  'js/core/formations.js',
  'js/adapters/game.js',
  'js/adapters/mtse-host.js',
  'js/systems/terrain.js',
  'js/systems/visibility.js',
  'js/systems/elevation.js',
  'js/systems/ballistics.js',
  'js/systems/combat.js',
  'js/systems/movement.js',
  'js/systems/area-fire.js',
  'js/systems/engineer.js',
  'js/systems/missiles.js',
  'js/ai/prefs.js',
  'js/ai/battlegroups.js',
  'js/ai/tactics.js',
  'js/game/victory.js',
  'js/game/init.js',
  'js/game/turn.js',
  'js/game/wego.js'
];

/* 仅用于无头评估的补丁：不改平台文件，只在加载时注入。
 * wego.js 内置 planAI 会覆盖红方命令；评估里双方由同一策略下达，
 * 因此需要一个 skipAI 开关，同时把内部 step/onFrame 暴露出来手动推帧。 */
const PATCHES = {
  'js/game/wego.js': [
    ['function planAI() {\n    var st = G.wego;',
      'function planAI() {\n    var st = G.wego;\n    if (st && st.skipAI) return;'],
    ['window.MTSE_WEGO = {',
      'window.MTSE_WEGO = {\n    planAI: planAI, step: step, tick: onFrame,'],
    // 评估里双方都由脚本下达命令，放开“只有玩家侧能下令”的限制
    ['if (!unit || unit.dead || unit.side !== G.wego.playerSide || !target) return false;',
      'if (!unit || unit.dead || (!G.wego.anySide && unit.side !== G.wego.playerSide) || !target) return false;'],
    ['if (shooter.side !== G.wego.playerSide || target.side === shooter.side) return false;',
      'if ((!G.wego.anySide && shooter.side !== G.wego.playerSide) || target.side === shooter.side) return false;'],
    ['if (!shooter || shooter.dead || !center || shooter.side !== G.wego.playerSide) return false;',
      'if (!shooter || shooter.dead || !center || (!G.wego.anySide && shooter.side !== G.wego.playerSide)) return false;'],
    // 逐发核对：在结算路径上埋计数器（仅评估用）
    ['      due.push(o);\n    });\n    var direct = due.filter',
      '      due.push(o);\n    });\n    var __st = window.__WEGO_STATS = window.__WEGO_STATS || {due:[0,0],already:[0,0],ammo:[0,0],resolve:[0,0],tasks:[0,0],hits:[0,0],dmg:[0,0]};\n    due.forEach(function(o){ __st.due[o.side] = (__st.due[o.side]||0)+1; });\n    var direct = due.filter'],
    ['  function buildDirectFireTasks(due) {\n    var tasks = [];',
      '  function buildDirectFireTasks(due) {\n    var tasks = [];\n    var __st = window.__WEGO_STATS = window.__WEGO_STATS || {due:[0,0],already:[0,0],ammo:[0,0],resolve:[0,0],tasks:[0,0],hits:[0,0],dmg:[0,0]};'],
    ['        if ((shooter.fired || [])[wi] >= 1) return;',
      '        if ((shooter.fired || [])[wi] >= 1) { __st.already[o.side]++; return; }'],
    ['        if ((shooter.ammo || [])[wi] < cost) return;',
      '        if ((shooter.ammo || [])[wi] < cost) { __st.ammo[o.side]++; return; }'],
    ['        if (!res || !res.ok) return;',
      '        if (!res || !res.ok) { __st.resolve[o.side]++; return; }\n        __st.face = __st.face || {};\n        var __fk = o.side + ":" + (res.hitFacing || "na");\n        __st.face[__fk] = (__st.face[__fk]||0) + 1;\n        if (res.effectiveHits > 0) { __st.faceHit = __st.faceHit || {}; __st.faceHit[__fk] = (__st.faceHit[__fk]||0) + 1; }'],
    ['    tasks.forEach(function (t) {\n      var s = t.shooter, target = t.target, r = t.res;',
      '    tasks.forEach(function (t) {\n      var __st = window.__WEGO_STATS = window.__WEGO_STATS || {due:[0,0],already:[0,0],ammo:[0,0],resolve:[0,0],tasks:[0,0],hits:[0,0],dmg:[0,0]};\n      __st.tasks[t.order.side] = (__st.tasks[t.order.side]||0)+1;\n      var s = t.shooter, target = t.target, r = t.res;'],
    ['      var dmg = t.tc ? Math.max(0, t.hp0 - t.tc.hp) : 0;',
      '      var dmg = t.tc ? Math.max(0, t.hp0 - t.tc.hp) : 0;\n      __st.dmg[t.order.side] = (__st.dmg[t.order.side]||0) + dmg;\n      __st.hits[t.order.side] = (__st.hits[t.order.side]||0) + (r.effectiveHits||0);']
  ]
};

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeElement(id) {
  const el = {
    id, value: '', innerHTML: '', textContent: '', checked: false, disabled: false,
    style: {}, dataset: {}, children: [],
    classList: { _s: new Set(), add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
    querySelector() { return makeElement('q'); }, querySelectorAll() { return []; },
    getContext() { return makeCtx(); }, getBoundingClientRect() { return { left: 0, top: 0, width: 1200, height: 800 }; },
    focus() {}, blur() {}, click() {}, setAttribute() {}, getAttribute() { return null; }
  };
  return el;
}

function makeCtx() {
  return new Proxy({}, {
    get(t, k) {
      if (k === 'canvas') return { width: 1200, height: 800 };
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (typeof k === 'string' && k in t) return t[k];
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; }
  });
}

function createEnv(opts) {
  opts = opts || {};
  const ctx = {};
  const values = { natSide0: opts.nat0 || 'CN', natSide1: opts.nat1 || 'US' };
  ctx._mtseValues = values;

  const elements = new Map();
  ctx.document = {
    getElementById(id) {
      if (!elements.has(id)) {
        const el = makeElement(id);
        if (id === 'natSide0') el.value = values.natSide0;
        if (id === 'natSide1') el.value = values.natSide1;
        elements.set(id, el);
      }
      return elements.get(id);
    },
    createElement() { return makeElement('dyn'); },
    querySelector() { return makeElement('q'); },
    querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
    body: makeElement('body'),
    head: makeElement('head'),
    readyState: 'complete'
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.navigator = { userAgent: 'headless' };
  ctx.location = { href: 'http://localhost/', search: '', hash: '' };
  ctx.localStorage = {
    _s: {},
    getItem(k) { return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null; },
    setItem(k, v) { this._s[k] = String(v); },
    removeItem(k) { delete this._s[k]; }
  };
  // 允许在加载脚本之前预设开关（例如 { 'weapon.true_range': false }）
  if (opts.flags && typeof opts.flags === 'object') {
    ctx.localStorage.setItem('mtse_flags', JSON.stringify(opts.flags));
  }
  ctx.performance = { now: () => Date.now() };
  ctx.requestAnimationFrame = fn => setTimeout(() => fn(Date.now()), 0);
  ctx.cancelAnimationFrame = id => clearTimeout(id);
  ctx.addEventListener = () => {};
  ctx.removeEventListener = () => {};
  ctx.Image = function () { return makeElement('img'); };
  ctx.Audio = function () { return { play() {}, pause() {} }; };
  ctx.devicePixelRatio = 1;
  ctx.innerWidth = 1200; ctx.innerHeight = 800;
  ctx.getComputedStyle = () => ({ getPropertyValue: () => '' });
  ctx.Math = Object.create(Math);
  ctx.Math.random = mulberry32((opts.seed || 1) >>> 0);
  ctx.console = { log() {}, warn() {}, error() {}, info() {}, debug() {} };

  // 平台常用 UI 钩子：加载失败或无渲染时也要存在
  ['draw', 'updateUI', 'resize', 'drawUnits', 'drawMap', 'setModeBtn', 'updateTurnUI', 'renderLog',
   'addEffect', 'log'].forEach(fn => { if (typeof ctx[fn] !== 'function') ctx[fn] = () => {}; });

  vm.createContext(ctx, { name: 'mtw-headless' });

  const loaded = [];
  const errors = [];
  for (const rel of FILES) {
    const file = path.join(ROOT, rel);
    let code;
    try { code = fs.readFileSync(file, 'utf8'); } catch (e) { errors.push(rel + ': 读取失败'); continue; }
    (PATCHES[rel] || []).forEach(([from, to]) => {
      if (!code.includes(from)) { errors.push(rel + ': 补丁未命中 ' + from.slice(0, 40)); return; }
      code = code.split(from).join(to);
    });
    try {
      vm.runInContext(code, ctx, { filename: rel });
      loaded.push(rel);
    } catch (e) {
      errors.push(rel + ': ' + e.message);
    }
  }

  /* 可选 mod：默认不加载（与"裸平台"基线一致）。
   * createEnv({mods:['true-range']}) 可以按游戏里的配置复核数值。 */
  const mods = opts.mods || [];
  if (mods.length) {
    const extra = ['js/mod/api.js'].concat(mods.map(id => 'mods/' + id + '/mod.js'));
    for (const rel of extra) {
      const file = path.join(ROOT, rel);
      let code;
      try { code = fs.readFileSync(file, 'utf8'); } catch (e) { errors.push(rel + ': 读取失败'); continue; }
      try {
        vm.runInContext(code, ctx, { filename: rel });
        loaded.push(rel);
      } catch (e) {
        errors.push(rel + ': ' + e.message);
      }
    }
  }

  // 渲染/交互层缺失的函数：注入空实现，保证核心机制能跑
  const STUBS = ['draw', 'updateUI', 'resize', 'addEffect', 'spawnWreck', 'drawUnits', 'drawMap',
    'setModeBtn', 'updateTurnUI', 'renderLog', 'showToast', 'flashText', 'drawLine', 'drawHex',
    'showDamageText', 'playSound'];
  vm.runInContext(STUBS.map(fn => `if (typeof ${fn} === 'undefined') { ${fn} = function () {}; }`).join('\n'), ctx, { filename: 'stubs.js' });

  return {
    ctx, loaded, errors,
    run(src) { return vm.runInContext(src, ctx); },
    get G() { return vm.runInContext('G', ctx); },
    newGame(o) {
      o = o || {};
      if (o.seed) ctx.Math.random = mulberry32((o.seed >>> 0) || 1);
      values.natSide0 = o.nat0 || 'CN';
      values.natSide1 = o.nat1 || 'US';
      const e0 = ctx.document.getElementById('natSide0'); e0.value = values.natSide0;
      const e1 = ctx.document.getElementById('natSide1'); e1.value = values.natSide1;
      vm.runInContext(
        'initGame(' + JSON.stringify(o.mapType || 'encounter') + ',' + JSON.stringify(o.mapSize || 'small') + ')',
        ctx
      );
      const G = vm.runInContext('G', ctx);
      G.ai = [!!o.aiSide0, !!o.aiSide1];
      G.aiRunning = false;
      return G;
    },
    bridge() {
      return vm.runInContext(`({
        get G(){ return G; },
        endTurn: () => endTurn(),
        tickMovement: (dt) => tickMovement(dt),
        reachableCells: (u, mp) => reachableCells(u, mp),
        performMove: (u, t) => performMove(u, t),
        orderFire: (u, t, idx, mode) => orderFire(u, t, idx, mode),
        hasLOS: (a, b) => hasLOS(a, b),
        hexDist: (a, b) => hexDist(a, b),
        unitAt: (c, r) => unitAt(c, r),
        recalcVisibility: () => recalcVisibility(),
        computeEW: () => computeEW()
      })`, ctx);
    }
  };
}

module.exports = { createEnv, FILES, ROOT, mulberry32 };