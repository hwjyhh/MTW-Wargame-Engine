/* ============================================================
 * MTSE kernel/armor.js —— 装甲 / 穿深 / 毁伤结算（纯函数）
 *
 * 约定（未来平移 C++ / Web Worker 的前提）：
 *   1. 不读任何全局：地形、单位、配置全部由参数传入
 *   2. 不碰 DOM / Canvas / window
 *   3. 不修改入参：入参可冻结，返回全新对象
 *   4. 不调用 Math.random：随机数由 rng 参数注入（可复现）
 *
 * 输入输出结构见 kernel/types.js
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).armor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const D2R = Math.PI / 180;
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

  /* ---------------- 参数（可被调用方覆盖，不做全局可变） ---------------- */
  const CFG = Object.freeze({
    NORM_MAX: Object.freeze({ AP: 5, APCR: 4, APFSDS: 8, HEAT: 0, HESH: 0, HE: 0 }),
    RICOCHET_DEG: Object.freeze({ AP: 70, APCR: 68, APFSDS: 74 }),
    RICOCHET_SOFT: 8,
    OVERMATCH_PEN: 2.5,
    TD_NO_RICOCHET: 1.0,

    LAYER_COMP_SHARE: 0.60,
    LAYER_EFF: Object.freeze({
      era: Object.freeze({ chem: 1.00, kin: 0.15 }),
      comp: Object.freeze({ chem: 0.90, kin: 1.00 }),
      steel: Object.freeze({ chem: 1.00, kin: 1.00 }),
      spall: Object.freeze({ chem: 0.30, kin: 0.20 })
    }),

    SPALL_INTERIOR_MUL: 0.55,
    INTERIOR_DEPTH: 400,
    CREW_HIT_BASE: 0.30,
    CREW_HIT_PER_REACH: 0.30,

    TIER: Object.freeze({ none: 0.6, partial: 1.1 }),   // 档位阈值（×有效视厚）
    DMG: Object.freeze({
      none: [0, 0], partial: [0.6, 1.6], pen: [2.2, 4.2]
    })
  });

  /* ---------------- 爆反等效防护（RHA mm） ----------------
   * 出处见 docs/PARAM-SOURCES.md：
   *   轻爆反（Kontakt-1 / Blazer 一代）：对破甲弹 350–400 mm 等效，对动能弹约 0
   *     McLeod《Modern Explosive Reactive Armours》，1998
   *   Kontakt-5：对破甲 600 mm、对 APFSDS 250 mm（NII Stali 公布值，Fofanov 收录）
   *     McLeod 独立估算 APFSDS 损失约 38% 穿深，约合 300 mm
   * 3 级（Relikt 及以后）没有可靠公开数据，暂按 Kontakt-5 处理并标 TODO。 */
  const ERA_EQUIV = Object.freeze({
    1: Object.freeze({ chem: 400, kin: 0 }),
    2: Object.freeze({ chem: 600, kin: 250 }),
    3: Object.freeze({ chem: 600, kin: 250 })
  });

  function eraEquivalent(level, threat) {
    // 开关：armor.era_equiv 关闭时退回无爆反基线
    const G = (typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
    const FL = G && G.MTSE_KERNEL && G.MTSE_KERNEL.flags;
    if (FL && typeof FL.get === 'function' && !FL.get('armor.era_equiv')) return 0;
    const lv = Math.min(3, Math.max(0, level | 0));
    const row = ERA_EQUIV[lv];
    if (!row) return 0;
    return threat === 'chem' ? row.chem : row.kin;
  }

  const ALL_ON = Object.freeze({
    geom3d: true, topBelly: true, layers: true, spall: true, normalize: true,
    ammoAngle: true, ricochet: true, interior: true, parts: true, crew: true, reload: true
  });

  const PART_W = Object.freeze({
    front: Object.freeze({ gun: 0.18, hull: 0.20, turret: 0.22, ammo: 0.16, engine: 0.06, track: 0.18 }),
    side: Object.freeze({ gun: 0.04, hull: 0.12, turret: 0.26, ammo: 0.22, engine: 0.14, track: 0.22 }),
    rear: Object.freeze({ gun: 0.02, hull: 0.06, turret: 0.12, ammo: 0.18, engine: 0.44, track: 0.18 }),
    top: Object.freeze({ gun: 0.06, hull: 0.14, turret: 0.36, ammo: 0.26, engine: 0.10, track: 0.08 }),
    belly: Object.freeze({ gun: 0.00, hull: 0.28, turret: 0.04, ammo: 0.16, engine: 0.22, track: 0.30 })
  });
  const DEEP_PART = Object.freeze({ engine: 0.8, ammo: 0.6, turret: 0.45, hull: 0.2, track: 0, gun: 0 });

  const threatsOf = ammo => (ammo === 'HEAT' || ammo === 'HESH' || ammo === 'HE') ? 'chem' : 'kin';

  /** 该面的名义等效厚度（mm）
   *  与 systems/combat.js 的 armorAt 使用同一套规则：五面装甲取数据，
   *  附加装甲只叠正面与侧面；不再有 0.55 / 0.8 / 0.3 这类无出处系数。 */
  function armorMM(faceName, face, addArmor) {
    const f = face || { f: 0, s: 0, t: 0, b: 0 };
    const add = addArmor | 0;
    switch (faceName) {
      case 'side': return Math.round(f.s + add);
      case 'rear': return Math.round(f.s);
      case 'top': return Math.round(f.t);
      case 'belly': return Math.round(f.b !== undefined ? f.b : f.t);
      default: return Math.round(f.f + add);
    }
  }

  /**
   * 分层：外层爆反 → 中层复合 → 内层基甲 → 防崩落内衬
   * @returns {Array<{kind:string, mm:number}>}
   */
  function buildLayers(opt, faceName, totalMM, flags) {
    const o = opt || {};
    if (!flags.layers) return [{ kind: 'steel', mm: Math.max(0, totalMM) }];
    if (Array.isArray(o.layers) && o.layers.length) {
      return o.layers.map(l => ({
        kind: l.k || 'steel',
        mm: (faceName === 'belly' ? (l.mmBelly !== undefined ? l.mmBelly : l.mm * 0.45) : l.mm) || 0
      }));
    }
    const out = [];
    let total = Math.max(0, totalMM);
    // 爆反按"等效 RHA"单独成层，不参与名义厚度的切分（避免同一块爆反既算厚度又算概率）
    if (o.era > 0) {
      const chem = eraEquivalent(o.era, 'chem');
      if (chem > 0) out.push({ kind: 'era', mm: chem, eraKin: eraEquivalent(o.era, 'kin'), level: o.era });
    }
    if (o.addArmor > 0) {
      const compMM = Math.min(total * CFG.LAYER_COMP_SHARE, o.addArmor);
      if (compMM > 0) out.push({ kind: 'comp', mm: compMM });
      total -= compMM;
    }
    if (total > 0) out.push({ kind: 'steel', mm: total });
    if (o.spall) out.push({ kind: 'spall', mm: 0 });
    return out;
  }

  /** 单层对本威胁的效率：爆反层按等级取 chem/kin 等效，其余按 CFG 表 */
  function layerEff(L, threat) {
    if (L.kind === 'era') {
      if (threat === 'chem') return 1;
      return L.mm > 0 ? Math.max(0, L.eraKin || 0) / L.mm : 0;
    }
    return CFG.LAYER_EFF[L.kind] || CFG.LAYER_EFF.steel;
  }

  /** 对本威胁的有效视厚 */
  function effectiveThickness(layers, threat) {
    let s = 0;
    for (const L of layers) {
      const eff = layerEff(L, threat);
      s += Math.max(0, L.mm) * (threat === 'chem' ? eff.chem : eff.kin);
    }
    return s;
  }

  /** 逐层消耗 → 剩余穿深 */
  function consumeLayers(pen, layers, threat) {
    let rem = pen;
    const log = [];
    for (const L of layers) {
      if (L.mm <= 0) { log.push({ kind: L.kind, mm: 0, took: 0, rem }); continue; }
      const eff = layerEff(L, threat);
      const resist = L.mm * (threat === 'chem' ? eff.chem : eff.kin);
      const took = Math.min(rem, resist);
      rem -= took;
      log.push({ kind: L.kind, mm: L.mm, took, rem });
      if (rem <= 0) return { residual: 0, stoppedBy: L.kind, log };
    }
    return { residual: rem, stoppedBy: null, log };
  }

  /** 转正效应 */
  function normalizeAngle(thetaDeg, ammo) {
    const n0 = CFG.NORM_MAX[ammo] || 0;
    if (!n0) return thetaDeg;
    const w = Math.sin(2 * thetaDeg * D2R);
    return Math.max(0, thetaDeg - n0 * w);
  }

  /** 分弹种斜厚修正后的穿深 */
  function penAtAngle(pen, mult, ammo) {
    switch (ammo) {
      case 'APFSDS': return pen * (1 + 0.40 * (mult - 1));
      case 'APCR': return pen * (1 + 0.15 * (mult - 1));
      case 'AP': return pen * (1 - 0.10 * (mult - 1));
      case 'HEAT': return pen / mult;
      case 'HESH': return pen;
      case 'HE': return pen / Math.max(1, mult * 0.5);
      default: return pen;
    }
  }

  /** 跳弹判定（rng 注入，可复现） */
  function ricochetCheck(ammo, thetaEff, td, pen, thick, rng) {
    if (ammo === 'HEAT' || ammo === 'HESH' || ammo === 'HE') {
      return { ricochet: false, prob: 0, reason: '引信触发，不跳弹' };
    }
    if (pen > thick * CFG.OVERMATCH_PEN) return { ricochet: false, prob: 0, reason: '穿深碾压' };
    if (td < CFG.TD_NO_RICOCHET) return { ricochet: false, prob: 0, reason: 'T/D<1 薄板' };
    const crit = CFG.RICOCHET_DEG[ammo] !== undefined ? CFG.RICOCHET_DEG[ammo] : 70;
    if (thetaEff < crit) return { ricochet: false, prob: 0, reason: '入射角不足' };
    const prob = clamp01((thetaEff - crit) / CFG.RICOCHET_SOFT);
    return { ricochet: prob >= 1 || rng() < prob, prob, reason: '掠射跳飞' };
  }

  /** 车内部位分配（rng 注入） */
  function allocatePart(face, residual, rng, plain) {
    const base = PART_W[face] || PART_W.front;
    const reach = clamp01(residual / CFG.INTERIOR_DEPTH);
    const w = {};
    let sum = 0;
    if (plain) {
      for (const k in base) { w[k] = base[k]; sum += w[k]; }
    } else {
      const deepFactor = 0.25 + 0.75 * reach;
      for (const k in base) {
        const depth = DEEP_PART[k] || 0;
        const f = depth > 0 ? (1 - depth * (1 - deepFactor)) : (1.35 - 0.35 * reach);
        w[k] = base[k] * Math.max(0.02, f);
        sum += w[k];
      }
    }
    let x = rng() * sum;
    let picked = 'hull';
    for (const k in w) { x -= w[k]; if (x <= 0) { picked = k; break; } }
    return { part: picked, weights: w, reach };
  }

  /** 乘员伤亡（rng 注入） */
  function crewCasualty(opt, face, residual, rng) {
    const o = opt || {};
    if (face === 'belly' || face === 'track') return { wounded: 0, loaderHit: false };
    const reach = clamp01(residual / CFG.INTERIOR_DEPTH);
    const p = CFG.CREW_HIT_BASE + CFG.CREW_HIT_PER_REACH * reach;
    if (rng() >= p) return { wounded: 0, loaderHit: false };
    const loaderHit = !o.autoloader && rng() < 0.55;
    return { wounded: 1, loaderHit };
  }

  /** 装填回合数 */
  function reloadTurns(unitState, flags) {
    const f = flags || ALL_ON;
    if (!f.reload) return 1;
    const s = unitState || {};
    let t = 1;
    if (s.loaderWounded && !s.autoloader) t += 1;
    if (s.gunDestroyed) t += 1;
    return Math.min(3, t);
  }

  /**
   * 主入口：结算一次命中。
   * @param {Object} input
   * @param {{ammo:string,pen:number,caliber:number}} input.projectile
   * @param {{f:number,s:number,t:number,b:number}}  input.face
   * @param {{addArmor:number,era:number,spall:boolean,autoloader:boolean,layers?:Array}} input.opt
   * @param {{face:string,thetaDeg:number,mult:number}} input.geom
   * @param {Object} [input.flags] 机制开关（默认全开）
   * @param {Function} [input.rng] 返回 [0,1)
   * @returns {Object} 结算报告（新对象）
   */
  function resolveHit(input) {
    const flags = Object.assign({}, ALL_ON, input.flags || {});
    const rng = input.rng || (() => 0.5);
    const p = input.projectile || { ammo: 'AP', pen: 0, caliber: 0 };
    const opt = input.opt || {};
    let geom = input.geom || { face: 'front', thetaDeg: 0, mult: 1 };

    /* 开关：几何 */
    if (!flags.geom3d) {
      const inc = geom.face === 'top' ? 0 : ({ front: 30, side: 0, rear: 10 }[geom.face] || 0);
      geom = Object.assign({}, geom, { thetaDeg: inc, mult: 1 / Math.max(Math.cos(inc * D2R), 0.087) });
    }
    if (!flags.topBelly && (geom.face === 'top' || geom.face === 'belly')) {
      const nf = geom.face === 'top' ? 'front' : 'rear';
      const inc = nf === 'front' ? 30 : 10;
      geom = Object.assign({}, geom, { face: nf, thetaDeg: inc, mult: 1 / Math.max(Math.cos(inc * D2R), 0.087) });
    }

    const ammo = p.ammo;
    const threat = threatsOf(ammo);
    const total = armorMM(geom.face, input.face, opt.addArmor);
    const layers = buildLayers(opt, geom.face, total, flags)
      .map(l => ({ kind: l.kind, mm: l.mm * geom.mult }));

    const thickness = total * geom.mult;
    const thicknessEff = effectiveThickness(layers, threat);
    const thetaEff = flags.normalize ? normalizeAngle(geom.thetaDeg, ammo) : geom.thetaDeg;
    const penEff = flags.ammoAngle ? penAtAngle(p.pen, geom.mult, ammo) : p.pen;
    const td = thickness > 0 ? thickness / Math.max(1, p.caliber) : 99;

    const rich = flags.ricochet
      ? ricochetCheck(ammo, thetaEff, td, penEff, thicknessEff, rng)
      : { ricochet: false, prob: 0, reason: 'off' };
    const consume = consumeLayers(penEff, layers, threat);

    let tier, dmg;
    if (rich.ricochet) {
      tier = 'ricochet'; dmg = 0;
    } else if (penEff < thicknessEff * CFG.TIER.none) {
      tier = 'none';
      dmg = CFG.DMG.none[0] + rng() * (CFG.DMG.none[1] - CFG.DMG.none[0]);
    } else if (penEff < thicknessEff * CFG.TIER.partial) {
      tier = 'partial';
      dmg = CFG.DMG.partial[0] + rng() * (CFG.DMG.partial[1] - CFG.DMG.partial[0]);
    } else {
      tier = 'penetrate';
      dmg = CFG.DMG.pen[0] + rng() * (CFG.DMG.pen[1] - CFG.DMG.pen[0]);
    }

    const part = (tier === 'penetrate' || tier === 'partial')
      ? allocatePart(geom.face, flags.interior ? consume.residual : 1e9, rng, !flags.parts)
      : null;
    const cas = (part && flags.crew) ? crewCasualty(opt, geom.face, consume.residual, rng) : { wounded: 0, loaderHit: false };

    const spallMul = (flags.spall && opt.spall) ? CFG.SPALL_INTERIOR_MUL : 1;
    if (tier === 'penetrate') dmg *= spallMul;

    return {
      ammo, threat, geom,
      layers, thickness, thicknessEff, thetaEff, penEff, td,
      ricochet: rich.ricochet, ricochetProb: rich.prob, ricochetReason: rich.reason,
      residual: consume.residual, stoppedBy: consume.stoppedBy, layerLog: consume.log,
      tier, dmg, spallMul,
      part: part ? part.part : null,
      partWeights: part ? part.weights : null,
      crewWounded: cas.wounded, loaderHit: cas.loaderHit
    };
  }

  return {
    CFG, ALL_ON, PART_W, DEEP_PART,
    armorMM, buildLayers, effectiveThickness, consumeLayers, ERA_EQUIV, eraEquivalent,
    normalizeAngle, penAtAngle, ricochetCheck, allocatePart, crewCasualty, reloadTurns,
    resolveHit
  };
});