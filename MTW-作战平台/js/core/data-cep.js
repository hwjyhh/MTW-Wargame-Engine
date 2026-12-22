/* ============================================================
 * MTSE core/data-cep.js —— 间接火力圆概率误差（CEP）表
 *
 * 出处：ARES/ICRC《Indirect Fire: A technical analysis of the employment,
 * accuracy and effects of indirect-fire artillery weapons》(2022), Table 3.1
 * （原始来源 Hill 2007 / Hill 2011 / Dullum 2010）
 * 本地副本：桌面\文献\ares-icrc-indirect-fire.pdf，抽文本见 data/src/ares-indirect-fire.txt
 *
 * 用途：区域射击按"炮弹落点落在该格内"的概率判定命中，取代固定的 0.35 经验系数。
 * 单位：射程与 CEP 均为米；1 格 = 100 m。
 * ============================================================ */
'use strict';

const MTSE_CEP = {
  /* 口径(mm) → [{range_m, cep_m}]，按射程升序 */
  105: [
    { range_m: 5000, cep_m: 60 },
    { range_m: 10000, cep_m: 97 },
    { range_m: 15000, cep_m: 120 },
    { range_m: 20000, cep_m: 163 }
  ],
  155: [
    { range_m: 15000, cep_m: 95 },
    { range_m: 20000, cep_m: 115 },
    { range_m: 25000, cep_m: 140 },
    { range_m: 30000, cep_m: 275 }
  ]
};

/* 未收录口径的兜底（未验证，暂按 120 mm 迫击炮量级） */
const CEP_FALLBACK_M = 100;

/* 近距外推的机械/瞄准误差下限（未验证） */
const CEP_FLOOR_M = 25;

/* ------------------------------------------------------------
 * 目标体积修正
 * "落在格内"不等于命中：格宽 100 m，而一辆坦克的受弹/杀伤区远小于此。
 * 做法：不用格子面积，改用"杀伤半径 R"——落在距目标 R 以内才算命中。
 * R 由 ARES 表 1.1/1.2 的破片杀伤面积换算：R = √(A_lethal/π)
 *   105 mm 495 m² → 12.6 m；120 mm 迫 650 → 14.4 m；155 mm 665 → 14.6 m
 * 装甲目标另乘 0.35（破片难穿甲，只能伤履带/观瞄，未验证）。
 * 227/300 mm 不在 ARES 表内，取估值（未验证）。
 * ------------------------------------------------------------ */
const LETHAL_AREA_M2 = {
  105: 495, 120: 650, 122: 550, 152: 605, 155: 665,
  227: 800,
  300: 1200
};

const ARMORED_RADIUS_FACTOR = 0.35;   // 装甲目标（未验证）

function lethalRadius(caliberMm, isArmored) {
  const a = LETHAL_AREA_M2[caliberMm];
  if (!a) return 0;
  const r = Math.sqrt(a / Math.PI);
  return isArmored ? r * ARMORED_RADIUS_FACTOR : r;
}

/** 单发落在距目标 distM 以内、杀伤半径 R 内的概率（2D 正态近似） */
function pLandOnTarget(cepM, distM, radiusM) {
  if (!(radiusM > 0)) return 0;
  const sigma = cepM / 1.1774;
  const p0 = 1 - Math.exp(-(radiusM * radiusM) / (2 * sigma * sigma));
  const falloff = Math.exp(-(distM * distM) / (2 * sigma * sigma));
  return Math.max(0, Math.min(1, p0 * falloff));
}

/**
 * 按武器类型覆盖 CEP（优先于口径表）
 * 出处：10.3390/aerospace9010032（Aerospace 2022）——无控火箭弹 CEP = 359 m；
 *       加装弹道修正后 38 m（一般方案）/ 20 m（最优方案）。
 * 我们目前只建模无控火箭，取 359 m；修正弹未建模，标 TODO。
 */
const CEP_BY_TYPE = {
  mlrs: 359,
  rocket: 359
};

/* 制导火箭（GMLRS 等）精度量级完全不同，取 10 m（未验证，缺公开 CEP 值） */
const CEP_GUIDED_M = 10;

/* ------------------------------------------------------------
 * 射击条件系数（可选，默认不启用）
 * 出处：徐坚等 2008《火炮间瞄射击面目标首发命中精度分析》表 1——
 *   最好 0.5%×射程 / 2.5 mil → CEP 130 m @20 km
 *   平均 0.75%×射程 / 3 mil  → CEP 183 m @20 km（≈1.4×）
 *   较差 1%×射程 / 3.5 mil    → CEP 236 m @20 km（≈1.8×）
 *
 * ★ 刻意不与平台、单位属性、天气、训练度做任何挂钩。
 *   只有调用方显式 setCepCondition('average'|'poor') 时才生效；
 *   默认 null = 不前乘任何系数（行为与之前完全一致）。
 * ------------------------------------------------------------ */
let CEP_CONDITION = null;
const CEP_CONDITION_MUL = { best: 1.0, average: 1.4, poor: 1.8 };

function setCepCondition(cond) {
  if (cond == null) { CEP_CONDITION = null; return null; }
  if (!(cond in CEP_CONDITION_MUL)) {
    throw new Error('[cep] 未知条件: ' + cond + '（可选 best/average/poor 或 null）');
  }
  CEP_CONDITION = cond;
  return CEP_CONDITION;
}
function getCepCondition() { return CEP_CONDITION; }
function cepConditionMul() { return CEP_CONDITION ? CEP_CONDITION_MUL[CEP_CONDITION] : 1; }

/** 按口径与射程取 CEP（米）；表外射程取端点值；mlrs 等按类型覆盖 */
function cepFor(caliberMm, rangeM, weaponType, weaponName) {
  const base = cepBase(caliberMm, rangeM, weaponType, weaponName);
  const mul = cepConditionMul();
  return mul === 1 ? base : base * mul;
}

function cepBase(caliberMm, rangeM, weaponType, weaponName) {
  if (/制导|guided|gmlrs/i.test(String(weaponName || ''))) return CEP_GUIDED_M;
  /* 迫击炮：ARES Table 3.3 的百分比规则（距离向 3.0%、方向向 2.5%，1σ）
     → CEP = 1.1774·√(0.030R·0.025R) ≈ 3.2% × 射程 */
  if (weaponType === 'mortar') return Math.max(20, 0.032 * rangeM);
  if (weaponType && CEP_BY_TYPE[weaponType] != null) return CEP_BY_TYPE[weaponType];
  const table = MTSE_CEP[caliberMm];
  if (!table) return CEP_FALLBACK_M;
  /* 射程低于表格首档时：不能直接取首档值，否则"表从 15 km 起"的 155 mm 会在 1 km 上
     比"表从 5 km 起"的 105 mm 更不准——那是建表方式造成的假象。
     ARES 表 3.3 给的是"误差正比于射程"，所以按比例外推，并设机械/瞄准下限。
     下限 15 m 是工程取值（未验证）。 */
  if (rangeM < table[0].range_m) {
    return Math.max(CEP_FLOOR_M, table[0].cep_m * (rangeM / table[0].range_m));
  }
  const last = table[table.length - 1];
  if (rangeM >= last.range_m) return last.cep_m;
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1], b = table[i];
    if (rangeM <= b.range_m) {
      const t = (rangeM - a.range_m) / (b.range_m - a.range_m);
      return a.cep_m + t * (b.cep_m - a.cep_m);
    }
  }
  return last.cep_m;
}

/** 单发落入"以 distM 为中心、宽 100 m 的六角格"的概率
 *  把格子折算成等面积圆（r_eq = √(A/π)），再按二维正态：
 *    P(d) = exp(-d²/(2σ²)) × (1 - exp(-r_eq²/(2σ²)))
 *  中心格用精确圆盘式，邻格用密度比衰减——比环形近似贴合，也比纯密度×面积保守。
 */
function pLandInCell(cepM, distM, cellM) {
  cellM = cellM || 100;
  const sigma = cepM / 1.1774;
  const side = cellM / Math.sqrt(3);
  const areaM2 = 2.598 * side * side;              // 六角格面积
  const rEq = Math.sqrt(areaM2 / Math.PI);         // 等面积圆半径
  const pCenter = 1 - Math.exp(-(rEq * rEq) / (2 * sigma * sigma));
  const falloff = Math.exp(-(distM * distM) / (2 * sigma * sigma));
  return Math.max(0, Math.min(1, pCenter * falloff));
}

if (typeof window !== 'undefined') {
  window.MTSE_CEP = MTSE_CEP;
  window.CEP_BY_TYPE = CEP_BY_TYPE;
  window.cepFor = cepFor;
  window.setCepCondition = setCepCondition;
  window.getCepCondition = getCepCondition;
  window.cepConditionMul = cepConditionMul;
  window.CEP_CONDITION_MUL = CEP_CONDITION_MUL;
  window.pLandInCell = pLandInCell;
  window.pLandOnTarget = pLandOnTarget;
  window.lethalRadius = lethalRadius;
  window.LETHAL_AREA_M2 = LETHAL_AREA_M2;
}