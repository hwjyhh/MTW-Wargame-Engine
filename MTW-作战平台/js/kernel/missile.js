/* ============================================================
 * MTSE kernel/missile.js —— 导弹制导 / 物理 / 拦截概率（纯函数）
 *
 * 从 js/systems/missiles.js 抽出。原实现把弹体塞进全局 MISSILES 数组、
 * 每帧就地修改 m.pos/m.vel/m.fuel；这里改成"进一个状态、出一个新状态"。
 * 目标查找、拦截判定、命中结算由调用方通过参数/回调注入。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).missile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const HEX_METER = 100;
  const G0 = 9.81;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const MSL_CLASS = Object.freeze({
    atgm: Object.freeze({ speed: 300, maxG: 18, fuel: 22, arh: false }),
    sam: Object.freeze({ speed: 1000, maxG: 35, fuel: 25, arh: true }),
    manpads: Object.freeze({ speed: 750, maxG: 28, fuel: 10, arh: false }),
    aam: Object.freeze({ speed: 1400, maxG: 45, fuel: 14, arh: true }),
    arm: Object.freeze({ speed: 900, maxG: 22, fuel: 18, arh: true }),
    drone: Object.freeze({ speed: 180, maxG: 6, fuel: 120, arh: false })
  });

  const MSL_OVERRIDE = Object.freeze({
    'AIM-120 AMRAAM': { speed: 1200, maxG: 40, fuel: 12, cls: 'aam' },
    'PAC-3 MSE': { speed: 1800, maxG: 50, fuel: 30, cls: 'sam' },
    'THAAD拦截弹': { speed: 2800, maxG: 45, fuel: 32, cls: 'sam', interceptor: true },
    '标枪导弹': { speed: 280, maxG: 20, fuel: 18, cls: 'atgm' },
    '地狱火AGM-114R': { speed: 450, maxG: 22, fuel: 25, cls: 'atgm' },
    'AGM-88 HARM': { speed: 1200, maxG: 25, fuel: 20, cls: 'arm' },
    'AGM-88G反辐射': { speed: 1400, maxG: 28, fuel: 22, cls: 'arm' },
    'Kh-31P反辐射': { speed: 1300, maxG: 26, fuel: 20, cls: 'arm' },
    'HQ-9B防空导弹': { speed: 1800, maxG: 45, fuel: 35, cls: 'sam' },
    'S-400 48N6E3': { speed: 2100, maxG: 48, fuel: 35, cls: 'sam' },
    '柳叶刀-3巡飞弹': { speed: 150, maxG: 8, fuel: 80, cls: 'drone' },
    '弹簧刀600巡飞弹': { speed: 160, maxG: 8, fuel: 75, cls: 'drone' },
    '红箭-12反坦克导弹': { speed: 280, maxG: 20, fuel: 18, cls: 'atgm' },
    '红箭-10反坦克导弹': { speed: 350, maxG: 22, fuel: 22, cls: 'atgm' },
    '短号-M反坦克导弹': { speed: 320, maxG: 20, fuel: 20, cls: 'atgm' }
  });

  /** 导弹参数解析：武器覆写优先，其次按弹种取模板 */
  function getMissileDef(wep) {
    const ov = MSL_OVERRIDE[wep.n];
    if (ov) return Object.assign({}, MSL_CLASS[ov.cls] || MSL_CLASS.sam, ov, { name: wep.n });
    const cls = { atgm: 'atgm', sam: 'sam', manpads: 'manpads', drone: 'drone' }[wep.t];
    if (!cls) return null;
    return Object.assign({}, MSL_CLASS[cls], { name: wep.n });
  }

  /* ---------- 坐标换算（1 格 = 100 m） ---------- */
  /** 六角格坐标（hexCenter 的结果）→ 米 */
  function hexToM(p, hexM) {
    const k = hexM || HEX_METER;
    return { x: p.x * k, y: p.y * k };
  }
  function mToHex(x, y, hexM) {
    const k = hexM || HEX_METER;
    return { x: x / k, y: y / k };
  }

  /**
   * 比例导引一步（不修改入参）
   * @param {Object} i
   * @param {{x,y,z}} i.pos @param {{x,y,z}} i.vel
   * @param {number} i.speed @param {number} i.maxG
   * @param {{x,y,z}} i.target 目标世界坐标（含高度）
   * @param {number} i.dt
   * @returns {{vel:{x,y,z}, hit:boolean, dist:number}}
   */
  function proportionalNavigation(i) {
    const m = i, tp = i.target, dt = i.dt;
    const rx = tp.x - m.pos.x;
    const ry = tp.y - m.pos.y;
    const rz = tp.z - m.pos.z;
    const dist = Math.hypot(rx, ry, rz);
    if (dist < 0.5) return { vel: { x: m.vel.x, y: m.vel.y, z: m.vel.z }, hit: true, dist };

    const losX = rx / dist, losY = ry / dist, losZ = rz / dist;
    const vmag = Math.hypot(m.vel.x, m.vel.y, m.vel.z) || 1;
    const vx = m.vel.x / vmag, vy = m.vel.y / vmag, vz = m.vel.z / vmag;

    const angle = Math.acos(Math.max(-1, Math.min(1, vx * losX + vy * losY + vz * losZ)));
    const maxTurn = (m.maxG * G0) / Math.max(vmag, 1) * dt;

    if (angle > 1e-4 && maxTurn > 1e-4) {
      const ratio = Math.min(1, maxTurn / angle);
      const nx = vx + (losX - vx) * ratio;
      const ny = vy + (losY - vy) * ratio;
      const nz = vz + (losZ - vz) * ratio;
      const nm = Math.hypot(nx, ny, nz) || 1;
      return {
        vel: { x: nx / nm * m.speed, y: ny / nm * m.speed, z: nz / nm * m.speed },
        hit: false,
        dist
      };
    }
    return { vel: { x: m.vel.x, y: m.vel.y, z: m.vel.z }, hit: false, dist };
  }

  /** 燃料耗尽后的减速 / 降过载 */
  function decayOutOfFuel(speed, maxG, dt) {
    return {
      speed: speed * Math.pow(0.85, dt * 5),
      maxG: Math.max(2, maxG * Math.pow(0.7, dt * 5))
    };
  }

  /**
   * 近防拦截概率（含烧穿距离与干扰压制）
   * @param {{dist:number, relSpeed:number, jam:number}} i
   */
  function interceptProbability(i) {
    const speedPenalty = Math.max(0.1, 1 - i.relSpeed / 3000);
    const sig = Math.pow(1 / Math.max(i.dist, 50), 2) * 1e4 * 1.5;
    const burnthrough = sig / (1 + i.jam * 50);
    return Math.max(0.05, Math.min(0.95,
      0.6 * Math.min(1.5, 1 + 0.1) * speedPenalty * Math.min(1.2, burnthrough)
    ));
  }

  /** 不可逃逸区 */
  function computeNEZ(center, wep, def) {
    if (!def) return null;
    return {
      center: { c: center.c, r: center.r },
      radius: Math.min(wep.r * 1.2, def.fuel * def.speed * 0.9 / (HEX_METER * 10)),
      minRadius: 1
    };
  }

  function isInNEZ(nez, target, hexDistFn) {
    if (!nez) return false;
    const d = hexDistFn(nez.center, target);
    return d <= nez.radius && d >= nez.minRadius;
  }

  /**
   * 单枚导弹推进一帧（纯函数：返回新弹体，不改入参）
   * @param {Object} i
   * @param {Object} i.missile   {age,pos,vel,speed,maxG,fuel,dead,...}
   * @param {{x,y,z}} i.targetPos 目标当前世界坐标
   * @param {number} i.dt
   * @param {number} [i.ageMax=60]
   * @param {(hx:number,hy:number)=>boolean} [i.inBounds]
   * @param {(m:Object)=>boolean} [i.intercept] 是否被拦截（调用方判定）
   * @returns {{missile:Object, status:string}} status: flying|hit|intercepted|lost|expired
   */
  function tickMissile(i) {
    const m = i.missile, dt = i.dt;
    const next = {
      age: m.age + dt,
      pos: { x: m.pos.x, y: m.pos.y, z: m.pos.z },
      vel: { x: m.vel.x, y: m.vel.y, z: m.vel.z },
      speed: m.speed, maxG: m.maxG, fuel: m.fuel, dead: false
    };

    if (next.fuel > 0) {
      next.fuel -= dt;
    } else {
      const d = decayOutOfFuel(next.speed, next.maxG, dt);
      next.speed = d.speed;
      next.maxG = d.maxG;
    }

    const g = proportionalNavigation({
      pos: next.pos, vel: next.vel, speed: next.speed, maxG: next.maxG,
      target: i.targetPos, dt
    });
    next.vel = g.vel;
    if (g.hit || g.dist < 50) {
      next.dead = true;
      return { missile: next, status: 'hit' };
    }

    next.pos.x += next.vel.x * dt;
    next.pos.y += next.vel.y * dt;
    next.pos.z += next.vel.z * dt;

    if (i.intercept && i.intercept(next)) {
      next.dead = true;
      return { missile: next, status: 'intercepted' };
    }

    const hex = mToHex(next.pos.x, next.pos.y);
    const outside = i.inBounds ? !i.inBounds(Math.round(hex.x), Math.round(hex.y)) : false;
    if (outside || next.age > (i.ageMax || 60)) {
      next.dead = true;
      return { missile: next, status: 'expired' };
    }
    return { missile: next, status: 'flying' };
  }

  return {
    HEX_METER, G0, MSL_CLASS, MSL_OVERRIDE,
    getMissileDef, hexToM, mToHex,
    proportionalNavigation, decayOutOfFuel, interceptProbability,
    computeNEZ, isInNEZ, tickMissile
  };
});