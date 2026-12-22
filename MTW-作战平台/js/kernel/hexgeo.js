/* ============================================================
 * MTSE kernel/hexgeo.js —— 六角格几何 + 三维命中几何
 *
 * 纯函数：不读全局、不碰 DOM、不改入参、只返回新对象。
 * 所有尺寸/坐标都从参数进来，可直接平移到 C++ 或 Worker。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).hexgeo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SQ3 = Math.sqrt(3);
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;

  /* odd-r 偏移坐标的 6 个邻居（与 constants.js 的 AXDIR 一致） */
  const AXDIR = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

  /**
   * 六角格中心（世界像素坐标）
   * @param {number} c @param {number} r @param {number} size 六角半径
   * @returns {{x:number,y:number}}
   */
  function hexCenter(c, r, size) {
    const hs = size || 30;
    return { x: hs * SQ3 * (c + 0.5 * (r & 1)), y: hs * 1.5 * r };
  }

  /** 轴向坐标转换（内部用） */
  function toAxial(c, r) { return { q: c - ((r - (r & 1)) >> 1), r: r }; }

  /** 两格之间的六角距离 */
  function hexDistance(a, b) {
    const A = toAxial(a.c, a.r), B = toAxial(b.c, b.r);
    const dq = A.q - B.q, dr = A.r - B.r;
    return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
  }

  /** 邻居格坐标 */
  function neighbors(c, r) {
    const a = toAxial(c, r);
    return AXDIR.map(d => {
      const q = a.q + d[0], rr = a.r + d[1];
      return { c: q + ((rr - (rr & 1)) >> 1), r: rr };
    });
  }

  /* ---------- 三维命中几何 ---------- */

  /* 各面在"正对水平射击"时的入射角（度） */
  const FACE_INC = Object.freeze({ front: 30, side: 0, rear: 10, top: 90, belly: -90 });

  /**
   * 面外法线（单位向量，右手系：x 东、y 南、z 上）
   * @param {number} facing 车体朝向 0..5（0=正北）
   * @param {string} face
   * @returns {{x:number,y:number,z:number}}
   */
  function faceNormal(facing, face) {
    let az = (60 * (facing | 0) + 30) * D2R;
    if (face === 'rear') az += Math.PI;
    else if (face === 'side') az += Math.PI / 2;
    const inc = (face === 'top' ? 90 : face === 'belly' ? -90 : (FACE_INC[face] !== undefined ? FACE_INC[face] : 0)) * D2R;
    const ci = Math.cos(inc);
    return { x: ci * Math.cos(az), y: ci * Math.sin(az), z: Math.sin(inc) };
  }

  function dot3(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }

  /**
   * 由坐标算命中几何。**纯函数**：不读 G、不读单位对象。
   * @param {{x:number,y:number,z:number}} pTarget 目标位置（世界 m，含车体高）
   * @param {{x:number,y:number,z:number}} pAtk    射击者位置
   * @param {number} facing 目标车体朝向
   * @param {{forceFace?:string, maxFaceDeg?:number}} [opts]
   * @returns {{face:string, thetaDeg:number, mult:number, cosInc:number, elevAngle:number, fromAbove:boolean}}
   */
  function hitGeometry(pTarget, pAtk, facing, opts) {
    opts = opts || {};
    const dx = pAtk.x - pTarget.x, dy = pAtk.y - pTarget.y, dz = pAtk.z - pTarget.z;
    const vh = Math.hypot(dx, dy);                       // 水平距离
    const vlen = Math.hypot(dx, dy, dz) || 1e-6;
    const V = { x: dx / vlen, y: dy / vlen, z: dz / vlen };

    const elevAngle = Math.atan2(dz, vh || 1e-6) * R2D;   // >0 从上往下

    // 面选择：先按水平扇区定面（保持玩法可控），倾角仍由真实法线算
    let face;
    const fa = (60 * (facing | 0) + 30) * D2R;            // 车头方向
    const dotF = Math.cos(fa) * (dx / (vh || 1e-6)) + Math.sin(fa) * (dy / (vh || 1e-6));
    if (elevAngle > 55) face = 'top';
    else if (elevAngle < -55) face = 'belly';
    else if (dotF > 0.5) face = 'front';
    else if (dotF < -0.5) face = 'rear';
    else {
      // 侧面：取与来弹方向同侧的那个法线
      const nPlus = faceNormal(facing, 'side');
      const nMinus = { x: -nPlus.x, y: -nPlus.y, z: 0 };
      face = dot3(V, nPlus) > dot3(V, nMinus) ? 'side' : 'side';
    }
    if (opts.forceFace) face = opts.forceFace;

    const n = faceNormal(facing, face);
    let cosInc = dot3(V, n);
    // 掠射修正：法线背向来弹时用相反法线（保证 cos>0 才有意义）
    if (cosInc < 0) { n.x = -n.x; n.y = -n.y; n.z = -n.z; cosInc = -cosInc; }
    const thetaDeg = Math.acos(Math.max(-1, Math.min(1, cosInc))) * R2D;
    const capped = Math.min(thetaDeg, 85);
    const mult = 1 / Math.max(Math.cos(capped * D2R), 0.087);

    return {
      face, thetaDeg, mult, cosInc,
      elevAngle, fromAbove: elevAngle > 55
    };
  }

  /** 由"面 + 固定倾角"构造几何（给没有坐标的老路径兜底） */
  function geomFromFace(face, isTop) {
    const f = isTop ? 'top' : (face || 'front');
    const inc = Math.abs(FACE_INC[f] !== undefined ? FACE_INC[f] : 0);
    const thetaDeg = (f === 'top' || f === 'belly') ? 0 : inc;
    const mult = 1 / Math.max(Math.cos(Math.min(thetaDeg, 85) * D2R), 0.087);
    return { face: f, thetaDeg, mult, cosInc: Math.cos(thetaDeg * D2R), elevAngle: 0, fromAbove: f === 'top' };
  }

  return {
    SQ3, D2R, R2D, AXDIR, FACE_INC,
    hexCenter, hexDistance, neighbors, toAxial,
    faceNormal, hitGeometry, geomFromFace
  };
});