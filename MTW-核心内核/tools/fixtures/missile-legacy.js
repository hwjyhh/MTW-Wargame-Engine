/* ============================================================
 * tools/fixtures/missile-legacy.js
 *
 * 逐字照抄自 js/systems/missiles.js：getMissileDef(:43) / hexToM(:52) /
 * mToHex(:56) / proportionalNavigation(:93) / missileTick(:122) /
 * checkInterception 的概率段(:183-190) / computeNEZ(:248) / isInNEZ(:258)。
 * 只把自由变量改成工厂参数（G / MISSILES / 各回调），函数体未改。
 *
 * 不要修改这个文件：它是基线。
 * ============================================================ */
'use strict';

module.exports = function createLegacy(env) {
  const {
    G, MISSILES, hexToM, mToHex, unitAltitudeMeters, inBounds,
    applyMissileHit, checkInterception,
    MSL_CLASS, MSL_OVERRIDE, HEX_METER, G0, clamp, hexDist
  } = env;

  /* ---------- 导弹参数解析（原样） ---------- */
  function getMissileDef(wep) {
    const ov = MSL_OVERRIDE[wep.n];
    if (ov) return Object.assign({}, MSL_CLASS[ov.cls] || MSL_CLASS.sam, ov, { name: wep.n });
    const cls = { atgm: 'atgm', sam: 'sam', manpads: 'manpads', drone: 'drone' }[wep.t];
    if (!cls) return null;
    return Object.assign({}, MSL_CLASS[cls], { name: wep.n });
  }

  /* ---------- 比例导引（原样） ---------- */
  function proportionalNavigation(m, tgt, dt) {
    const tp = hexToM(tgt.c, tgt.r);
    const rx = tp.x - m.pos.x;
    const ry = tp.y - m.pos.y;
    const rz = unitAltitudeMeters(tgt) - m.pos.z;
    const dist = Math.hypot(rx, ry, rz);
    if (dist < 0.5) return { hit: true, dist };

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
      m.vel.x = nx / nm * m.speed;
      m.vel.y = ny / nm * m.speed;
      m.vel.z = nz / nm * m.speed;
    }
    return { hit: false, dist };
  }

  /* ---------- 每帧导弹推进（原样） ---------- */
  function missileTick(dt) {
    for (let i = MISSILES.length - 1; i >= 0; i--) {
      const m = MISSILES[i];
      if (m.dead) { MISSILES.splice(i, 1); continue; }

      m.age += dt;
      const tgt = G.units.find(u => u.uid === m.targetUid && !u.dead);
      if (!tgt) { m.dead = true; MISSILES.splice(i, 1); continue; }

      // 燃料耗尽：减速 + 降过载
      if (m.fuel > 0) {
        m.fuel -= dt;
      } else {
        m.speed *= Math.pow(0.85, dt * 5);
        m.maxG = Math.max(2, m.maxG * Math.pow(0.7, dt * 5));
      }

      const res = proportionalNavigation(m, tgt, dt);
      if (res.hit || res.dist < 50) {
        applyMissileHit(m, tgt);
        m.dead = true;
        MISSILES.splice(i, 1);
        continue;
      }

      m.pos.x += m.vel.x * dt;
      m.pos.y += m.vel.y * dt;
      m.pos.z += m.vel.z * dt;

      if (checkInterception(m)) {
        m.dead = true;
        MISSILES.splice(i, 1);
        continue;
      }

      const hex = mToHex(m.pos.x, m.pos.y);
      if (!inBounds(Math.round(hex.x), Math.round(hex.y)) || m.age > 60) {
        m.dead = true;
        MISSILES.splice(i, 1);
      }
    }
  }

  /* ---------- 近防拦截概率（checkInterception 内联公式，原样） ---------- */
  function interceptProbability(missile, d, ad) {
    const relSpeed = Math.hypot(missile.vel.x, missile.vel.y, missile.vel.z);
    const speedPenalty = Math.max(0.1, 1 - relSpeed / 3000);
    const sig = Math.pow(1 / Math.max(d, 50), 2) * 1e4 * 1.5;
    const jam = ad.jamming * 50;
    const burnthrough = sig / (1 + jam);
    return Math.max(0.05, Math.min(0.95,
      0.6 * Math.min(1.5, 1 + 0.1) * speedPenalty * Math.min(1.2, burnthrough)
    ));
  }

  /* ---------- NEZ（原样） ---------- */
  function computeNEZ(shooter, wep) {
    const def = getMissileDef(wep);
    if (!def) return null;
    return {
      center: { c: shooter.c, r: shooter.r },
      radius: Math.min(wep.r * 1.2, def.fuel * def.speed * 0.9 / (HEX_METER * 10)),
      minRadius: 1
    };
  }

  function isInNEZ(nez, target) {
    if (!nez) return false;
    const d = hexDist(nez.center, target);
    return d <= nez.radius && d >= nez.minRadius;
  }

  return { getMissileDef, proportionalNavigation, missileTick, interceptProbability, computeNEZ, isInNEZ };
};