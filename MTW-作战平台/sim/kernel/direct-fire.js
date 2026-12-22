/* ============================================================
 * 内核层：直射（从 js/systems/combat.js 的 hitChance + computeDamage 抽出）
 *
 * 差异（刻意）：
 *   - 不含弹道几何（斜入射角），统一按"正面"结算；
 *   - 不含 APS/爆反拦截的随机性（APS 由 armorAt 内部处理）；
 *   - 目标地形遮蔽取 0（平地）。
 * 这些差异会影响绝对数值，但保留"装甲 vs 穿深"的结构关系。
 * ============================================================ */
'use strict';

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** 命中概率（照搬 combat.hitChance 的主体） */
function hitChance(shooter, target, weapon, dist, opts) {
  const o = opts || {};
  const rr = dist / Math.max(1, weapon.r);
  let p = weapon.acc;
  p *= (1 - 0.62 * Math.pow(rr, 1.8));
  p *= (0.55 + 0.055 * (shooter.def.training || 6));
  p *= (1 - clamp((shooter.sup || 0) * 0.03, 0, 0.6));
  p *= (0.7 + 0.03 * (shooter.def.morale || 7));
  const cover = o.cover || 0;
  p *= (1 - cover);
  return clamp(p, 0.02, 0.98);
}

/** 单次直射：返回 { ok, hit, dmg }，不写世界（由编排层应用） */
function resolve(shooter, target, weapon, dist, kernel) {
  if (dist > weapon.r) return { ok: false, reason: 'range' };
  const p = hitChance(shooter, target, weapon, dist);
  const hit = kernel.random() < p;
  let dmg = 0;
  if (hit) dmg = kernel.damage(weapon, target.def, false);
  return { ok: true, hit, dmg, p };
}

module.exports = { hitChance, resolve };
