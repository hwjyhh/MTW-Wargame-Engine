/* ============================================================
 * MTSE systems/ballistics.js
 * 弹道与装甲物理（纯函数，无 DOM、无全局状态依赖，可在 Node 里直接测）
 *
 * 负责：
 *   ① 五面装甲：正 / 侧 / 后 / 顶 / 底
 *   ② 三维法线命中判定：由来袭方向与车体朝向算出命中面与外法线，
 *      倾角 θ（入射角）直接来自法线点积 —— 不再用"按面写死 30°/0°/10°"
 *   ③ 多层装甲：外层反应装甲 → 中层复合陶瓷 → 内层基甲 → 防崩落内衬
 *   ④ 弹种转正效应（AP / APCR / APFSDS / HEAT / HESH）与 T/D 比值跳弹
 *   ⑤ 剩余穿深在车体内的衰减 → 部位命中概率分配 → 乘员伤亡 → 装填时间
 *
 * 依赖：constants.js（clamp / rnd）
 * 对外：window.MTSE_BAL
 * ============================================================ */
'use strict';

var MTSE_BAL = (function () {

  /* rnd 来自 constants.js；Node 直接 require 时补一个本地的 */
  const rnd = (typeof window !== 'undefined' && typeof window.rnd === 'function')
    ? window.rnd
    : (a, b) => a + Math.random() * (b - a);

  /* ---------------- 可调参数 ---------------- */
  const CFG = {
    HEX_M: 100,          // 一格 = 100 m（与 missiles.js 的 HEX_METER 一致）
    LEVEL_M: 20,         // 1 个高程等级 = 20 m（兼容既有 cell.elev / blk）

    GUN_H: 2.0,          // 炮口离地高 m
    HULL_H: 1.2,         // 车体中心离地高 m（受弹点基准）
    TURRET_H: 2.4,

    /* 各面的"正对水平射击"时的入射角（度）
       0 = 该面与来袭方向垂直（侧甲）；90 = 水平面（顶/底甲） */
    FACE_INC: { front: 30, side: 0, rear: 10, top: 90, belly: -90 },

    /* 相对暴露面积：用于在"面优先"无法判定时做加权（当前仅用于 UI 提示） */
    FACE_AREA: { front: 1.0, side: 1.7, rear: 0.8, top: 0.55, belly: 0.25 },

    /* 转正效应：弹种对入射角的修正上限（度），按 sin(2θ) 加权，45° 最强 */
    NORM_MAX: { AP: 5, APCR: 4, APFSDS: 8, HEAT: 0, HESH: 0, HE: 0 },

    /* 跳弹临界入射角（度）。超过即可能跳飞；HEAT/HESH/HE 不跳弹（引信起爆） */
    RICOCHET_DEG: { AP: 70, APCR: 68, APFSDS: 74 },

    RICOCHET_SOFT: 8,    // 临界角以上再 8° 内按概率过渡
    OVERMATCH_PEN: 2.5,  // 穿深 > 2.5×等效厚度 → 绝对碾压，不跳弹
    TD_NO_RICOCHET: 1.0,  // T/D < 1（薄板）不跳弹

    /* 多层装甲：把 armotAt 的总等效厚度拆成三层（避免重复计算） */
    LAYER_ERA_SHARE: 0.25,   // 爆反占总额定值的比例上限
    LAYER_ERA_CAP: 110,      // 单级爆反的最大等效厚度 mm
    LAYER_COMP_SHARE: 0.60,  // 复合层占 addArmor 的比例上限

    /* 层对不同威胁的效率：化学能 / 动能 */
    LAYER_EFF: {
      era:  { chem: 1.00, kin: 0.15 },
      comp: { chem: 0.90, kin: 1.00 },
      steel:{ chem: 1.00, kin: 1.00 },
      spall:{ chem: 0.30, kin: 0.20 }
    },

    SPALL_INTERIOR_MUL: 0.55,  // 防崩落内衬削弱车内二次毁伤

    /* 车内纵深：剩余穿深能走多远（mm），400mm 视为穿透整车 */
    INTERIOR_DEPTH: 400,
    CREW_HIT_BASE: 0.30,       // 击穿乘员舱时的乘员伤亡基础概率
    CREW_HIT_PER_REACH: 0.30,  // 剩余穿深越高，乘员伤亡概率越高

    /* 机制开关：每一项都可以单独关掉退回旧行为。
       由 mods/armor-mechanics 面板控制，也可直接改这里。 */
    FLAGS: {
      geom3d: true,     // 三维法线算倾角（关 → 固定 正30/侧0/后10/顶0）
      topBelly: true,   // 顶甲/底甲参与几何判定
      layers: true,     // 爆反/复合/基甲分层
      spall: true,      // 防崩落内衬减伤
      normalize: true,  // 弹种转正效应
      ammoAngle: true,  // 分弹种斜厚修正（APFSDS 吃斜厚少、AP 吃斜厚多）
      ricochet: true,   // 跳弹（T/D + 临界角）
      interior: true,   // 剩余穿深车内衰减
      parts: true,      // 部位概率分配（关 → 均匀分配）
      crew: true,       // 乘员伤亡
      reload: true      // 乘员伤亡影响装填时间
    }
  };
  const F = CFG.FLAGS;

  /* 预设：经典 = 全部关（退回 M7 行为）；标准 = 现状；硬核 = 全开 */
  const PRESETS = {
    classic: { geom3d: false, topBelly: false, layers: false, spall: false, normalize: false, ammoAngle: false, ricochet: true, interior: false, parts: false, crew: false, reload: false },
    standard: { geom3d: true, topBelly: true, layers: true, spall: true, normalize: true, ammoAngle: true, ricochet: true, interior: true, parts: true, crew: true, reload: true },
    hardcore: { geom3d: true, topBelly: true, layers: true, spall: true, normalize: true, ammoAngle: true, ricochet: true, interior: true, parts: true, crew: true, reload: true }
  };
  function setFlags(o) { for (const k in o) if (k in CFG.FLAGS) CFG.FLAGS[k] = !!o[k]; return CFG.FLAGS; }
  function applyPreset(name) { return setFlags(PRESETS[name] || PRESETS.standard); }

  /* ---------------- 小工具 ---------------- */
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const dot3 = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const norm3 = v => {
    const l = Math.sqrt(dot3(v, v)) || 1;
    return [v[0]/l, v[1]/l, v[2]/l];
  };
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

  /* 六角格中心（单位间距，与 geometry.hexCenter(c,r,1) 等价） */
  function hexCenterUnits(c, r) {
    return { x: Math.sqrt(3) * (c + 0.5 * (r & 1)), y: 1.5 * r };
  }

  /* 从武器名里取口径 mm（"120mm APFSDS" → 120），取不到按 100 */
  function caliberOf(w) {
    const m = /(\d{2,3}(?:\.\d+)?)\s*mm/i.exec(String(w && w.n ? w.n : ''));
    return m ? parseFloat(m[1]) : 100;
  }

  /* 弹种归并到 5 类（不依赖 tank-damage 的实现，便于单独测试） */
  function ammoClass(w) {
    const n = String(w && w.n ? w.n : '');
    if (/APFSDS|APDS|脱壳穿甲/i.test(n)) return 'APFSDS';
    if (/APCR|HVAP|硬芯/i.test(n))       return 'APCR';
    if (/HEAT|破甲/i.test(n))            return 'HEAT';
    if (/HESH|碎甲/i.test(n))            return 'HESH';
    if (/\bHE\b|HE-FRAG|榴弹/i.test(n))  return 'HE';
    const t = w && w.t;
    if (t === 'rpg' || t === 'atgm') return 'HEAT';
    if (t === 'howitzer' || t === 'mortar' || t === 'mlrs') return 'HE';
    return 'AP';
  }

  /* ---------------- ① 五面法线 ---------------- */
  /* 车体朝向 facing∈0..5，对应屏幕角度 60°*facing+30°（与 DIR_PIX 一致） */
  function faceAzimuth(facing, face) {
    const base = 60 * (facing % 6) + 30;
    if (face === 'front') return base;
    if (face === 'rear')  return base + 180;
    if (face === 'top' || face === 'belly') return base;
    // side：给两个朝向，调用方按来袭方向取更接近的那个
    return base + 60;
  }

  /* 面外法线（世界坐标：x 向右，y 向下，z 向上） */
  function faceNormal(facing, face, sideSign) {
    if (face === 'top')   return [0, 0, 1];
    if (face === 'belly') return [0, 0, -1];
    const base = 60 * (facing % 6) + 30;
    let az;
    if (face === 'front')      az = base;
    else if (face === 'rear')  az = base + 180;
    else                       az = base + (sideSign >= 0 ? 60 : -60);   // 侧面两向
    const inc = CFG.FACE_INC[face] || 0;
    const a = az * D2R;
    const c = Math.cos(inc * D2R);   // 水平分量
    const s = Math.sin(inc * D2R);   // 垂直分量
    return [Math.cos(a) * c, Math.sin(a) * c, s];
  }

  /* ---------------- ② 三维命中几何 ---------------- */
  /*
   * 目标位置由调用方提供（米）：{x, y, z}，z 为离地高程
   * attacker 同理
   * opts.forceFace 可强制（'top' 用于攻顶弹）
   * 返回 { face, normal, thetaDeg, cosInc, mult, fromAbove }
   */
  function hitGeometry(tgt, atk, facing, opts) {
    opts = opts || {};
    const V = norm3([atk.x - tgt.x, atk.y - tgt.y, atk.z - tgt.z]);   // 指向射击者

    // 面选择：先按水平方位分扇区（保持玩法可控），再由法线算真实倾角
    let face;
    const vh = Math.sqrt(V[0]*V[0] + V[1]*V[1]);
    const base = (60 * (facing % 6) + 30) * D2R;
    const fx = Math.cos(base), fy = Math.sin(base);
    const dotF = vh > 1e-6 ? (V[0]*fx + V[1]*fy) / vh : 1;   // 水平投影与车头夹角余弦
    // 射击者仰角（正 = 在上方）：V 由目标指向射击者，V[2] > 0 即在上方
    const elevAngle = Math.atan2(V[2], Math.max(vh, 1e-6)) * R2D;

    if (opts.forceFace === 'top')        face = 'top';
    else if (opts.forceFace === 'belly') face = 'belly';
    else if (elevAngle > 55)             face = 'top';      // 俯冲角过大 → 打顶甲
    else if (elevAngle < -55)            face = 'belly';    // 从下往上 → 底甲
    else if (dotF > 0.5)                 face = 'front';    // ±60° 内
    else if (dotF < -0.5)                face = 'rear';
    else                                 face = 'side';

    let n;
    if (face === 'side') {
      // 两个侧面里，取外法线与来袭方向同侧的那个
      const nP = faceNormal(facing, 'side', +1);
      const nM = faceNormal(facing, 'side', -1);
      n = dot3(V, nP) >= dot3(V, nM) ? nP : nM;
    } else {
      n = faceNormal(facing, face);
    }

    const cosInc = clamp01(dot3(V, n));
    const thetaDeg = Math.acos(Math.min(1, Math.max(cosInc, 1e-6))) * R2D;
    // 视厚倍数：1/cosθ，超过 85° 截断（掠射不再无限加厚）
    const mult = 1 / Math.max(Math.cos(Math.min(thetaDeg, 85) * D2R), 0.087);

    return {
      face, normal: n, cosInc, thetaDeg,
      mult,                       // 等效厚度倍数
      elevAngle,                  // 射击者相对目标的仰角（度）
      fromAbove: elevAngle > 8
    };
  }

  /* ---------------- ③ 多层装甲 ---------------- */
  /*
   * 把某面的等效厚度拆成 爆反 / 复合 / 基甲 三层。
   * def.armor 只给了总等效值，这里按比例拆分，保证三层之和 == 总厚度，
   * 不会重复计算。若单位显式给了 def.layers，则直接采用。
   */
  function armorLayers(target, face, totalMM) {
    const d = target.def || {};
    // 优先用内核的分层实现，保证与 js/kernel/armor.js 的爆反等效表完全一致
    const K = (typeof MTSE_KERNEL !== 'undefined' && MTSE_KERNEL && MTSE_KERNEL.armor) || null;
    if (K && typeof K.buildLayers === 'function') {
      return K.buildLayers({
        era: d.era | 0,
        addArmor: d.addArmor | 0,
        spall: !!(d.spall || d.spallLiner),
        layers: d.layers
      }, face, totalMM, { layers: true });
    }
    if (Array.isArray(d.layers) && d.layers.length) {
      return d.layers.map(l => ({
        kind: l.k || 'steel',
        mm: (face === 'belly' ? (l.mmBelly !== undefined ? l.mmBelly : l.mm * 0.45) : l.mm) || 0
      }));
    }
    const out = [];
    let total = Math.max(0, totalMM);
    // 外层：爆炸反应装甲
    if (d.era > 0) {
      const eraMM = Math.min(total * CFG.LAYER_ERA_SHARE, CFG.LAYER_ERA_CAP * d.era);
      if (eraMM > 0) out.push({ kind: 'era', mm: eraMM });
      total -= eraMM;
    }
    // 中层：复合/附加装甲
    if (d.addArmor > 0) {
      const compMM = Math.min(total * CFG.LAYER_COMP_SHARE, d.addArmor);
      if (compMM > 0) out.push({ kind: 'comp', mm: compMM });
      total -= compMM;
    }
    // 内层：基甲（含防崩落内衬，内衬本身不挡穿深，只削弱二次毁伤）
    if (total > 0) out.push({ kind: 'steel', mm: total });
    if (d.spall || d.spallLiner) out.push({ kind: 'spall', mm: 0 });
    return out;
  }

  /* 分层消耗：返回剩余穿深（mm）与逐层日志 */
  function consumeLayers(pen, layers, threat) {
    const K = (typeof MTSE_KERNEL !== 'undefined' && MTSE_KERNEL && MTSE_KERNEL.armor) || null;
    if (K && typeof K.consumeLayers === 'function') return K.consumeLayers(pen, layers, threat);
    let rem = pen;
    const log = [];
    for (const L of layers) {
      if (L.mm <= 0) { log.push({ kind: L.kind, mm: 0, took: 0, rem }); continue; }
      const eff = CFG.LAYER_EFF[L.kind] || CFG.LAYER_EFF.steel;
      const resist = L.mm * (threat === 'chem' ? eff.chem : eff.kin);
      const took = Math.min(rem, resist);
      rem -= took;
      log.push({ kind: L.kind, mm: L.mm, took, rem });
      if (rem <= 0) return { residual: 0, stoppedBy: L.kind, log };
    }
    return { residual: rem, stoppedBy: null, log };
  }

  /* 对本威胁的"有效视厚"：各层厚度 × 该层对此弹种的有效率 */
  function effectiveThickness(layers, threat) {
    const K = (typeof MTSE_KERNEL !== 'undefined' && MTSE_KERNEL && MTSE_KERNEL.armor) || null;
    if (K && typeof K.effectiveThickness === 'function') return K.effectiveThickness(layers, threat);
    let s = 0;
    for (const L of layers) {
      const eff = CFG.LAYER_EFF[L.kind] || CFG.LAYER_EFF.steel;
      s += Math.max(0, L.mm) * (threat === 'chem' ? eff.chem : eff.kin);
    }
    return s;
  }

  /* ---------------- ④ 转正与跳弹 ---------------- */
  function normalizeAngle(thetaDeg, ammo) {
    const n0 = CFG.NORM_MAX[ammo] || 0;
    if (!n0) return thetaDeg;
    // 转正效应在 45° 附近最强，0°/90° 归零
    const w = Math.sin(2 * thetaDeg * D2R);
    return Math.max(0, thetaDeg - n0 * w);
  }

  /*
   * 跳弹判定。
   * thetaEff: 经转正后的入射角
   * td:       厚度 / 口径
   * pen:      当前弹种的穿深
   * thick:    当前等效厚度
   * 返回 { ricochet:bool, prob:0..1, reason }
   */
  function ricochetCheck(ammo, thetaEff, td, pen, thick) {
    if (ammo === 'HEAT' || ammo === 'HESH' || ammo === 'HE') {
      return { ricochet: false, prob: 0, reason: '引信触发，不跳弹' };
    }
    if (pen > thick * CFG.OVERMATCH_PEN) {
      return { ricochet: false, prob: 0, reason: '穿深碾压' };
    }
    if (td < CFG.TD_NO_RICOCHET) {
      return { ricochet: false, prob: 0, reason: 'T/D<1 薄板' };
    }
    const crit = CFG.RICOCHET_DEG[ammo] !== undefined ? CFG.RICOCHET_DEG[ammo] : 70;
    if (thetaEff < crit) return { ricochet: false, prob: 0, reason: '入射角不足' };
    const prob = clamp01((thetaEff - crit) / CFG.RICOCHET_SOFT);
    return { ricochet: prob >= 1 || Math.random() < prob, prob, reason: '掠射跳飞' };
  }

  /* 视厚倍数按弹种修正（APFSDS 吃斜面红利的正式化） */
  function penAtAngle(pen, mult, ammo) {
    switch (ammo) {
      case 'APFSDS': return pen * (1 + 0.40 * (mult - 1));
      case 'APCR':   return pen * (1 + 0.15 * (mult - 1));
      case 'AP':     return pen * (1 - 0.10 * (mult - 1));   // 普通穿甲弹对斜面更敏感
      case 'HEAT':   return pen / mult;
      case 'HESH':   return pen;                              // 碎甲弹靠崩落，不受斜厚影响
      case 'HE':     return pen / Math.max(1, mult * 0.5);
      default:       return pen;
    }
  }

  /* ---------------- ⑤ 车内衰减与部位分配 ---------------- */
  /* 各面命中时的部位基础权重（合计 1） */
  const PART_W = {
    front: { gun: 0.18, hull: 0.20, turret: 0.22, ammo: 0.16, engine: 0.06, track: 0.18 },
    side:  { gun: 0.04, hull: 0.12, turret: 0.26, ammo: 0.22, engine: 0.14, track: 0.22 },
    rear:  { gun: 0.02, hull: 0.06, turret: 0.12, ammo: 0.18, engine: 0.44, track: 0.18 },
    top:   { gun: 0.06, hull: 0.14, turret: 0.36, ammo: 0.26, engine: 0.10, track: 0.08 },
    belly: { gun: 0.00, hull: 0.28, turret: 0.04, ammo: 0.16, engine: 0.22, track: 0.30 }
  };
  /* 深部部位：剩余穿深不足时打不到 */
  const DEEP_PART = { engine: 0.8, ammo: 0.6, turret: 0.45, hull: 0.2, track: 0, gun: 0 };

  /*
   * 按"剩余穿深能走多深"重分配部位概率。
   * residual(mm) / INTERIOR_DEPTH → reach
   * 返回 { part, weights, reach }
   */
  function allocatePart(face, residual, rand, plain) {
    const base = PART_W[face] || PART_W.front;
    const reach = clamp01(residual / CFG.INTERIOR_DEPTH);
    const w = {};
    let sum = 0;
    if (plain) {
      // 关掉"剩余穿深衰减"：直接按基础权重掷骰，不区分深浅
      for (const k in base) { w[k] = base[k]; sum += w[k]; }
    } else {
      // 深部部位按各自纵深打折，浅表部位（履带/火炮）在低穿透时反而更容易中
      const deepFactor = 0.25 + 0.75 * reach;
      for (const k in base) {
        const depth = DEEP_PART[k] || 0;
        const f = depth > 0 ? (1 - depth * (1 - deepFactor)) : (1.35 - 0.35 * reach);
        w[k] = base[k] * Math.max(0.02, f);
        sum += w[k];
      }
    }
    let x = (rand === undefined ? Math.random() : rand) * sum;
    let picked = 'hull';
    for (const k in w) { x -= w[k]; if (x <= 0) { picked = k; break; } }
    return { part: picked, weights: w, reach };
  }

  /* 击穿乘员舱时的乘员伤亡判定 */
  function crewCasualty(target, face, residual) {
    const d = target.def || {};
    const crew = d.crew || { total: d.men || 3, loader: 1, gunner: 1, driver: 1, commander: 1 };
    if (face !== 'front' && face !== 'side' && face !== 'top' && face !== 'rear') {
      return { wounded: 0, loaderHit: false };      // 底甲/履带不直接伤乘员
    }
    const reach = clamp01(residual / CFG.INTERIOR_DEPTH);
    const p = CFG.CREW_HIT_BASE + CFG.CREW_HIT_PER_REACH * reach;
    if (Math.random() >= p) return { wounded: 0, loaderHit: false };
    const autoloader = !!d.autoloader;
    // 装填手最容易被命中（炮塔内暴露面积最大）
    const loaderHit = !autoloader && crew.loader > 0 && Math.random() < 0.55;
    return { wounded: 1, loaderHit };
  }

  /* 装填时间（回合）：1 = 正常；装填手伤亡 / 火炮损毁 / 自动装弹机故障各 +1 */
  function reloadTurns(unit) {
    const d = unit.def || {};
    if (!F.reload) return 1;                 // 关掉装填机制：永远一回合装好
    let t = 1;
    if (unit.loaderWounded && !d.autoloader) t += 1;
    if (unit.parts && unit.parts.gun && unit.parts.gun.destroyed) t += 1;
    if (d.autoloader && unit.loaderWounded) t += 0;      // 自动装弹机不受装填手影响
    return Math.min(3, t);
  }

  /* ---------------- 总入口 ---------------- */
  /*
   * 结算一次命中：从几何 → 分层 → 转正 → 跳弹 → 伤害档位 → 部位/乘员
   * tgt / atk 为世界坐标（米）
   * 返回一份完整报告，可直接写日志
   */
  /*
   * 只用"面 + 固定倾角"构造几何。
   * 给拿不到世界坐标的老调用路径（如区域火力、导弹）兜底，
   * 保证所有伤害都走同一套分层/转正/跳弹逻辑。
   */
  function geomFromFace(face, isTop) {
    const f = isTop ? 'top' : (face || 'front');
    const inc = Math.abs(CFG.FACE_INC[f] !== undefined ? CFG.FACE_INC[f] : 0);
    const thetaDeg = f === 'top' || f === 'belly' ? 0 : inc;
    const mult = 1 / Math.max(Math.cos(Math.min(thetaDeg, 85) * D2R), 0.087);
    return {
      face: f, normal: faceNormal(0, f, 1), cosInc: Math.cos(thetaDeg * D2R),
      thetaDeg, mult, elevAngle: 0, fromAbove: f === 'top'
    };
  }

  /* 已经算好几何时的结算（供 combat/tank-damage 复用） */
  function resolveGeom(w, target, geom, armorMM, ammoOverride) {
    const ammo = ammoOverride || ammoClass(w);
    const threat = (ammo === 'HEAT' || ammo === 'HESH' || ammo === 'HE') ? 'chem' : 'kin';

    /* ---------- 开关：命中几何 ---------- */
    if (!F.geom3d) {
      // 退回旧模型：固定的 正30°/侧0°/后10°/顶0°
      const isTop = geom.face === 'top';
      const g2 = geomFromFace(isTop ? 'top' : geom.face, isTop);
      geom = Object.assign({}, geom, {
        cosInc: g2.cosInc, thetaDeg: g2.thetaDeg, mult: g2.mult, forced: 'legacy'
      });
    }
    if (!F.topBelly && (geom.face === 'top' || geom.face === 'belly')) {
      // 关掉顶/底甲：把垂直命中重映射到正/后甲
      const nf = geom.face === 'top' ? 'front' : 'rear';
      const g2 = geomFromFace(nf, false);
      geom = Object.assign({}, geom, {
        face: nf, cosInc: g2.cosInc, thetaDeg: g2.thetaDeg, mult: g2.mult, remapped: true
      });
    }

    const total = typeof armorMM === 'function' ? armorMM(geom.face) : (armorMM || 0);
    const layerBase = F.layers
      ? armorLayers(target, geom.face, total)
      : [{ kind: 'steel', mm: total }];
    // 倾角折算进每一层：视厚 = 层厚 × mult（倾斜与分层只算一次）
    const layers = layerBase.map(l => ({ kind: l.kind, mm: l.mm * geom.mult }));
    const thickness = total * geom.mult;                        // 名义视厚（日志显示）
    const thicknessEff = effectiveThickness(layers, threat);     // 对本弹种的有效视厚

    const thetaEff = F.normalize ? normalizeAngle(geom.thetaDeg, ammo) : geom.thetaDeg;
    const penEff = F.ammoAngle ? penAtAngle(w.pen || 0, geom.mult, ammo) : (w.pen || 0);
    const td = thickness > 0 ? thickness / Math.max(1, caliberOf(w)) : 99;

    const rich = F.ricochet
      ? ricochetCheck(ammo, thetaEff, td, penEff, thicknessEff)
      : { ricochet: false, prob: 0, reason: 'off' };
    const consume = consumeLayers(penEff, layers, threat);

    let tier, dmg;
    if (rich.ricochet) {
      tier = 'ricochet';
      dmg = 0;
    } else if (penEff < thicknessEff * 0.6) {
      tier = 'none';
      dmg = 0;              // 未击穿不产生车体毁伤（与 kernel/armor.js 的 DMG.none 一致）
    } else if (penEff < thicknessEff * 1.1) {
      tier = 'partial';
      dmg = rnd(0.6, 1.6);
    } else {
      tier = 'penetrate';
      dmg = rnd(2.2, 4.2);
    }

    const part = (tier === 'penetrate' || tier === 'partial')
      ? allocatePart(geom.face, F.interior ? consume.residual : 1e9, undefined, !F.parts)
      : null;
    const cas = (part && F.crew) ? crewCasualty(target, geom.face, consume.residual) : { wounded: 0, loaderHit: false };

    // 防崩落内衬削弱车内毁伤
    const spall = (F.spall && target.def && (target.def.spall || target.def.spallLiner)) ? CFG.SPALL_INTERIOR_MUL : 1;
    if (tier === 'penetrate') dmg *= spall;

    return {
      ammo, threat, geom, layers, thickness, thicknessEff, thetaEff, penEff, td,
      ricochet: rich.ricochet, ricochetProb: rich.prob, ricochetReason: rich.reason,
      residual: consume.residual, stoppedBy: consume.stoppedBy, layerLog: consume.log,
      tier, dmg, part, crewWounded: cas.wounded, loaderHit: cas.loaderHit
    };
  }

  /* 总入口：从世界坐标开始 */
  function resolveHit(w, target, tgtPos, atkPos, opts) {
    opts = opts || {};
    const geom = hitGeometry(tgtPos, atkPos, target.facing, opts);
    return resolveGeom(w, target, geom, opts.armorMM, opts.ammo);
  }

  /* ---------------- 自检 / 单元测试入口 ---------------- */
  function selfTest() {
    const T = [];
    const ok = (n, c, d) => T.push({ n, pass: !!c, d });
    const A = 100;                       // 距离 100 m
    const along = deg => ({ x: Math.cos(deg * D2R) * A, y: Math.sin(deg * D2R) * A, z: 0 });
    const O = { x: 0, y: 0, z: 0 };

    // 车头朝 azimuth 30°（facing=0），正对来弹 → 入射角应等于面倾角 30°
    const g1 = hitGeometry(O, along(30), 0);
    ok('正面入射角 = 30°', Math.abs(g1.thetaDeg - 30) < 0.6, g1.thetaDeg.toFixed(2));
    ok('正面判为 front', g1.face === 'front', g1.face);
    ok('正面视厚 = 1.1547', Math.abs(g1.mult - 1.1547) < 0.002, g1.mult.toFixed(4));

    // 正侧方（azimuth 90°，即 facing 的 +60° 邻向）→ 侧甲，入射角 0
    const g2 = hitGeometry(O, along(90), 0);
    ok('侧面入射角 = 0°', g2.thetaDeg < 0.6, g2.thetaDeg.toFixed(2));
    ok('侧面判为 side', g2.face === 'side', g2.face);
    const g2b = hitGeometry(O, along(330), 0);          // -60° 那侧
    ok('另一侧也是 side', g2b.face === 'side' && g2b.thetaDeg < 0.6, g2b.face + ' ' + g2b.thetaDeg.toFixed(1));

    // 正后方（facing+180 = 210°）→ rear，入射角 10°
    const g2c = hitGeometry(O, along(210), 0);
    ok('后方入射角 = 10°', Math.abs(g2c.thetaDeg - 10) < 0.6, g2c.thetaDeg.toFixed(2));

    // 高角度俯冲 → 顶甲
    const g3 = hitGeometry(O, { x: 40, y: 0, z: 300 }, 0);
    ok('俯冲打顶甲', g3.face === 'top', g3.face + ' @' + g3.elevAngle.toFixed(0) + '°');
    // 从下往上 → 底甲
    const g4 = hitGeometry(O, { x: 0, y: 0, z: -300 }, 0);
    ok('自下而上打底甲', g4.face === 'belly', g4.face + ' @' + g4.elevAngle.toFixed(0) + '°');

    // 转正：45° 附近最强，0/90 归零
    ok('转正 0° = 0', Math.abs(normalizeAngle(0, 'APFSDS')) < 1e-9, '');
    ok('转正 45° 最强 = 8°', Math.abs(normalizeAngle(45, 'APFSDS') - 37) < 0.01,
       (45 - normalizeAngle(45, 'APFSDS')).toFixed(2) + '°');
    ok('APFSDS 转正 > AP', (45 - normalizeAngle(45, 'APFSDS')) > (45 - normalizeAngle(45, 'AP')), '');
    ok('HEAT 不转正', Math.abs(normalizeAngle(60, 'HEAT') - 60) < 1e-9, '');

    // 分层：总厚度守恒
    const layers = armorLayers({ def: { era: 2, addArmor: 150, spall: true } }, 'front', 1000);
    const sumMM = layers.filter(l => l.kind !== 'spall').reduce((s, l) => s + l.mm, 0);
    ok('分层总厚守恒 = 1000', Math.abs(sumMM - 1000) < 1e-6, sumMM.toFixed(1));
    ok('含爆反/复合/基甲/内衬',
       ['era','comp','steel','spall'].every(k => layers.some(l => l.kind === k)),
       layers.map(l => l.kind + ':' + l.mm.toFixed(0)).join(' | '));

    // 同一副装甲：动能弹剩余穿深 > 化学弹（爆反对射流更有效）
    const kin  = consumeLayers(1200, layers, 'kin');
    const chem = consumeLayers(1200, layers, 'chem');
    ok('动能弹剩余 > 化学弹剩余', kin.residual > chem.residual,
       'kin=' + kin.residual.toFixed(0) + ' chem=' + chem.residual.toFixed(0));

    // 跳弹
    ok('AP 80° 必跳弹', ricochetCheck('AP', 80, 3, 600, 400).ricochet === true, '');
    ok('AP 60° 不跳弹', ricochetCheck('AP', 60, 3, 600, 400).ricochet === false, '');
    ok('HEAT 80° 不跳弹', ricochetCheck('HEAT', 80, 3, 700, 400).ricochet === false, '引信起爆');
    ok('T/D<1 不跳弹', ricochetCheck('AP', 80, 0.6, 600, 400).ricochet === false, '薄板');
    ok('穿深碾压不跳弹', ricochetCheck('AP', 80, 3, 2000, 400).ricochet === false, '碾压');

    // 部位分配：后方必是发动机，正面必是炮塔/车体
    const rearW  = allocatePart('rear', 300, 0.999).weights;
    const frontW = allocatePart('front', 300, 0.999).weights;
    const maxKey = o => Object.keys(o).reduce((a, b) => o[a] >= o[b] ? a : b);
    ok('后方最可能命中发动机', maxKey(rearW) === 'engine', maxKey(rearW) + '=' + rearW.engine.toFixed(2));
    ok('正面最可能命中炮塔', maxKey(frontW) === 'turret', maxKey(frontW) + '=' + frontW.turret.toFixed(2));
    ok('正面几乎打不到发动机', frontW.engine < frontW.turret * 0.4, frontW.engine.toFixed(2));

    // 乘员与装填
    ok('装填手伤亡 → 2 回合', reloadTurns({ def: {}, loaderWounded: true }) === 2, '');
    ok('自动装弹机不受影响', reloadTurns({ def: { autoloader: true }, loaderWounded: true }) === 1, '');
    ok('火炮损毁 → 2 回合',
       reloadTurns({ def: {}, parts: { gun: { destroyed: true } } }) === 2, '');

    return T;
  }

  const API = {
    CFG, hexCenterUnits, caliberOf, ammoClass,
    faceNormal, faceAzimuth, hitGeometry, geomFromFace,
    armorLayers, consumeLayers, effectiveThickness, normalizeAngle, ricochetCheck, penAtAngle,
    allocatePart, crewCasualty, reloadTurns, resolveGeom, resolveHit, selfTest,
    PART_W, DEEP_PART,
    /* 机制开关（mods/armor-mechanics 面板控制） */
    FLAGS: CFG.FLAGS, PRESETS, setFlags, applyPreset
  };
  return API;
})();

if (typeof window !== 'undefined') window.MTSE_BAL = MTSE_BAL;
if (typeof module !== 'undefined' && module.exports) module.exports = MTSE_BAL;