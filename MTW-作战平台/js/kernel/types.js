/* ============================================================
 * MTSE kernel/types.js —— 数据结构定义（C++ Struct 的 JS 模拟）
 *
 * 本文件只有"类型"和构造器，没有任何逻辑、不碰全局、不碰 DOM。
 * 未来平移 C++ 时，这里每一条注释就是一个 struct 定义。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).types = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------- 装甲 ---------- */

  /**
   * struct ArmorFace {   // 单位 mm，均为"名义等效厚度"，已含附加装甲
   *   float f, s, t, b;  // 正 / 侧 / 顶 / 底
   * }
   */
  function makeArmorFace(f, s, t, b) {
    return Object.freeze({ f: f | 0, s: s | 0, t: t | 0, b: (b === undefined ? Math.round((t | 0) * 0.45) : b | 0) });
  }

  /**
   * struct ArmorOption {
   *   int   addArmor;    // 附加装甲等效 mm
   *   int   era;         // 爆反等级 0~3
   *   bool  spall;       // 防崩落内衬
   *   bool  autoloader;  // 自动装弹机
   * }
   */
  function makeArmorOption(o) {
    o = o || {};
    return Object.freeze({
      addArmor: (o.addArmor | 0),
      era: (o.era | 0),
      spall: !!o.spall,
      autoloader: !!o.autoloader
    });
  }

  /**
   * struct Projectile {
   *   const char* ammo;   // "AP" | "APCR" | "APFSDS" | "HEAT" | "HESH" | "HE"
   *   float pen;          // 0° 穿深 mm
   *   float caliber;      // 口径 mm
   * }
   */
  function makeProjectile(ammo, pen, caliber) {
    return Object.freeze({ ammo: String(ammo || 'AP'), pen: +pen || 0, caliber: +caliber || 0 });
  }

  /**
   * struct HitGeom {
   *   const char* face;     // front | side | rear | top | belly
   *   float thetaDeg;       // 入射角（法线与来弹方向夹角）
   *   float mult;           // 视厚倍数 1/cos(theta)
   *   float cosInc;
   *   float elevAngle;      // 来弹俯仰角，>0 表示从上往下打
   * }
   */
  function makeHitGeom(face, thetaDeg, mult, elevAngle) {
    return Object.freeze({
      face: String(face || 'front'),
      thetaDeg: +thetaDeg || 0,
      mult: +mult || 1,
      cosInc: +(1 / (mult || 1)).toFixed(6),
      elevAngle: +elevAngle || 0
    });
  }

  /** struct Vec3 { float x, y, z; }  —— 世界坐标，单位 m */
  function makeVec3(x, y, z) { return Object.freeze({ x: +x || 0, y: +y || 0, z: +z || 0 }); }

  /** struct Vec2 { int c, r; }  —— 六角格轴向偏移坐标 */
  function makeCell(c, r) { return Object.freeze({ c: c | 0, r: r | 0 }); }

  /**
   * struct TerrainField {   // 只读高程场，Core 层唯一的地形输入
   *   int   cols, rows;
   *   float hexM;            // 一格边长 m
   *   float[] height;        // cols*rows，单位 m，行优先
   * }
   */
  function makeTerrainField(cols, rows, height, hexM) {
    if (!height || height.length !== cols * rows) throw new Error('height 长度必须等于 cols*rows');
    return Object.freeze({ cols: cols | 0, rows: rows | 0, hexM: +hexM || 100, height });
  }

  /**
   * struct Rng {   // 随机数注入：Core 层不许直接调用 Math.random
   *   float (*next)();   // 返回 [0,1)
   * }
   */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 固定返回值的 Rng，用于测试 */
  function constantRng(v) { return function () { return v; }; }

  return {
    makeArmorFace, makeArmorOption, makeProjectile, makeHitGeom,
    makeVec3, makeCell, makeTerrainField,
    mulberry32, constantRng
  };
});