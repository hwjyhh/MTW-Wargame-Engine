/* ============================================================
 * MTSE kernel/mechanics.js —— 可选扩展机制（纯函数）
 *
 * 原先散落在 mods 里的烟幕、压制、装甲部件、真实视野等规则，
 * 统一收进内核。这里只放“开关表 + 纯计算”，不读 localStorage、
 * 不碰 DOM；主线程与 Web Worker 共用同一套定义。
 *
 * 注意：开关状态由 js/systems/mechanics.js 持有并传入；
 * 本文件不保存任何可变全局，便于在 Worker 里复现。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).mechanics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------------- 开关定义（UI 与运行时共用） ---------------- */
  const FLAG_GROUPS = Object.freeze([
    Object.freeze({
      key: 'combat', title: '作战规则', items: Object.freeze([
        ['smoke', '烟幕遮蔽', '烟幕格阻断视线；按 T 投放'],
        ['suppression', '机枪压制', '机枪命中额外增加压制、降低士气'],
        ['artilleryDrift', '火炮散布', '曲射落点有 1 格随机偏移'],
        ['creepingBarrage', '徐进弹幕', '按 B 呼叫 3 回合滚动炮击'],
        ['tankParts', '坦克部位毁伤', '履带/发动机/火炮/炮塔/弹药架可单独损坏'],
        ['tankAmmo', '现役坦克多弹种', '主战坦克按口径拆成 APFSDS/HEAT/HE'],
        ['turretPenalty', '炮塔卡死惩罚', '炮塔损坏后命中率下降']
      ])
    }),
    Object.freeze({
      key: 'support', title: '支援与地形', items: Object.freeze([
        ['artilleryProtocol', '火炮架设协议', '火炮移动后需 1 MP 架设才能开火'],
        ['urbanDestruction', '城市破坏与巷战', '城市视野下降；重火力把城市打成废墟'],
        ['airSuperiority', '防空与制空权', 'IADS 雷达共享、反辐射关机、空袭拦截']
      ])
    }),
    Object.freeze({
      key: 'sustain', title: '后勤与指挥', items: Object.freeze([
        ['fuel', '燃油与补给', '车辆/飞机耗油；补给车与 HQ 可回油'],
        ['c2Morale', '指挥链与士气', '指挥部被毁会全局掉士气；被围低士气会投降']
      ])
    }),
    Object.freeze({
      key: 'recon', title: '侦察规则', items: Object.freeze([
        ['realisticVision', '真实视野', '按兵种基础视距、装备、隐蔽与开火暴露判定发现']
      ])
    })
  ]);

  const DEFAULT_FLAGS = Object.freeze({
    smoke: true,
    suppression: true,
    artilleryDrift: true,
    creepingBarrage: true,
    tankParts: true,
    tankAmmo: true,
    turretPenalty: true,
    artilleryProtocol: true,
    urbanDestruction: true,
    airSuperiority: true,
    fuel: true,
    c2Morale: true,
    realisticVision: true
  });

  const PRESETS = Object.freeze({
    classic: Object.freeze(Object.keys(DEFAULT_FLAGS).reduce((o, k) => (o[k] = false, o), {})),
    standard: DEFAULT_FLAGS,
    hardcore: Object.freeze(Object.keys(DEFAULT_FLAGS).reduce((o, k) => (o[k] = true, o), {}))
  });

  /* ---------------- 通用工具 ---------------- */
  function key(c, r) { return c + ',' + r; }

  function smokeKeys(smoke) {
    if (!smoke) return null;
    if (smoke instanceof Set) return smoke;
    if (Array.isArray(smoke)) return new Set(smoke.map(String));
    if (typeof smoke === 'object') return new Set(Object.keys(smoke));
    return null;
  }

  /** 烟幕是否阻断 a→b 的直线；返回被挡格或 null。 */
  function smokeBlocked(a, b, smoke) {
    const set = smokeKeys(smoke);
    if (!set || !set.size) return null;
    if (set.has(key(a.c, a.r)) || set.has(key(b.c, b.r))) {
      return set.has(key(b.c, b.r)) ? { c: b.c, r: b.r } : { c: a.c, r: a.r };
    }
    const dx = b.c - a.c, dy = b.r - a.r;
    const n = Math.max(Math.abs(dx), Math.abs(dy));
    if (n <= 0) return null;
    for (let i = 1; i < n; i++) {
      const c = Math.round(a.c + dx * i / n);
      const r = Math.round(a.r + dy * i / n);
      if (set.has(key(c, r))) return { c: c, r: r };
    }
    return null;
  }

  /**
   * 带烟幕的 LOS。opts.smoke 可以是 ['3,4'] / Set / { '3,4': {turns:2} }。
   * 其余参数原样交给 los.visible。
   */
  function losVisible(field, a, b, opts) {
    const o = opts || {};
    const smoke = smokeBlocked(a, b, o.smoke);
    if (smoke) {
      return { visible: false, blockedAt: smoke, samples: 0, margin: 0, reason: 'smoke' };
    }
    const L = (typeof module === 'object' && module.exports)
      ? require('./los.js')
      : (typeof globalThis !== 'undefined' ? globalThis : this).MTSE_KERNEL.los;
    return L.visible(field, a, b, opts);
  }

  /**
   * 命中率后处理。所有输入都是纯数值/布尔，方便以后在线程里算。
   * @param {number} base
   * @param {{moving?:boolean, moved?:number, vehicle?:boolean, targetElev?:number,
   *          shooterElev?:number, indirect?:boolean, turretDamaged?:boolean,
   *          weather?:string, aiThreat?:boolean, threatMemory?:boolean}} ctx
   */
  function hitModifiers(base, ctx) {
    let p = base;
    const c = ctx || {};
    if (c.moving || (c.moved || 0) > 0) p *= c.vehicle ? 0.5 : 0.7;
    if (!c.indirect && (c.targetElev || 0) > (c.shooterElev || 0)) p *= 0.2;
    if (c.turretDamaged) p *= 0.8;
    if (c.weather === 'rain' || c.weather === 'storm') p *= 0.85;
    if (c.weather === 'storm' && c.airTarget) p *= 0.8;
    if (c.aiThreat) p *= 1.10;
    if (c.threatMemory) p *= 1.05;
    return p < 0 ? 0 : p > 0.97 ? 0.97 : p;
  }

  /** 城市/废墟里视野收缩；返回新的格数。 */
  function urbanSensor(base, terrainId) {
    return ['city', 'capital', 'industry', 'rubble'].includes(String(terrainId || ''))
      ? base * 0.6 : base;
  }

  /** IADS：同方有开机雷达时，防空单位可借雷达看高空目标。 */
  function iadsCanSee(obs, target, ctx) {
    if (!obs || !target || !ctx) return false;
    if (target.mob !== 'air' || obs.cat !== 'AD') return false;
    if (!ctx.hasRadar || (ctx.dist || 0) > 20) return false;
    return true;
  }

  /** 火炮散布：只在有曲射武器时返回偏移；rng 注入便于复现。 */
  function artilleryDrift(center, hasIndirect, rng) {
    if (!hasIndirect) return { c: center.c, r: center.r, drift: false };
    const f = typeof rng === 'function' ? rng : Math.random;
    const dc = Math.floor(f() * 3) - 1;
    const dr = Math.floor(f() * 3) - 1;
    return { c: center.c + dc, r: center.r + dr, drift: !!(dc || dr) };
  }

  return {
    FLAG_GROUPS, DEFAULT_FLAGS, PRESETS,
    hitModifiers, losVisible, smokeBlocked, urbanSensor, iadsCanSee,
    artilleryDrift, key
  };
});