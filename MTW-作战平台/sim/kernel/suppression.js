/* ============================================================
 * 内核层：压制（纯函数，无状态）
 *
 * 四个函数与《压制机制设计》一一对应，全部不读世界、不写世界：
 *   addSuppression(sup, amount, max)        → 新压制值
 *   decaySuppression(sup, dt, halfLife)     → 衰减后的压制值
 *   accuracyFactor(sup, max)                → 命中率系数（0.4 ~ 1.0）
 *   mobilityFactor(sup, max)                → 机动系数（0.0 ~ 1.0）
 *
 * 刻度：当前上限 20（等价于设计文档的 100）；迁移时只改 max 与系数。
 * 全部数值未验证（无一手来源），见 docs/SUPPRESSION-REVIEW.md。
 * ============================================================ */
'use strict';

/** 增加压制，带上限 */
function addSuppression(sup, amount, max) {
  const cap = max == null ? 20 : max;
  const v = (sup || 0) + (amount || 0);
  return v < 0 ? 0 : v > cap ? cap : v;
}

/** 按模拟时间指数衰减：sup · exp(-ln2 · dt / halfLife) */
function decaySuppression(sup, dt, halfLife) {
  if (!(sup > 0) || !(dt > 0)) return sup || 0;
  const hl = halfLife > 0 ? halfLife : 90;
  return sup * Math.exp(-Math.LN2 * dt / hl);
}

/** 命中率系数：满压时 0.4，零压时 1.0（线性） */
function accuracyFactor(sup, max) {
  const cap = max == null ? 20 : max;
  const r = Math.max(0, Math.min(1, (sup || 0) / cap));
  return 1 - 0.6 * r;
}

/** 机动系数：80% 压制前缓慢下降，之后迅速归零（对应"被钉住"） */
function mobilityFactor(sup, max) {
  const cap = max == null ? 20 : max;
  const r = Math.max(0, Math.min(1, (sup || 0) / cap));
  if (r <= 0.6) return 1 - 0.5 * (r / 0.6);      // 1.0 → 0.5
  if (r <= 0.8) return 0.5 - 0.3 * ((r - 0.6) / 0.2); // 0.5 → 0.2
  return Math.max(0, 0.2 * (1 - (r - 0.8) / 0.2));    // 0.2 → 0
}

/** 是否被钉住（无法移动） */
function isPinned(sup, max) {
  return mobilityFactor(sup, max) <= 0.001;
}

module.exports = { addSuppression, decaySuppression, accuracyFactor, mobilityFactor, isPinned };
