/* ============================================================
 * MTSE core/data-guns.js —— 火炮（挂件化试点）
 *
 * 炮只定义：口径、装填速度（每回合可发射次数）、射程、备弹基数。
 * 穿深由弹种决定，见 data-rounds.js。
 * 状态：数值沿用迁移前的武器表（多为未验证），仅做结构拆分，不改数值。
 * ============================================================ */
'use strict';

const MTSE_GUNS = {
  g_m256: { id: 'g_m256', name: 'M256 120mm', caliber: 120, rof: 2, range_m: 3000, note: 'M1 系列主炮' },
  g_2a46m5: { id: 'g_2a46m5', name: '2A46M-5 125mm', caliber: 125, rof: 2, range_m: 3000, note: 'T-90/T-72 主炮' },
  g_zpt98: { id: 'g_zpt98', name: 'ZPT-98 125mm', caliber: 125, rof: 2, range_m: 3000, note: '99A 主炮' },
  g_m2hb: { id: 'g_m2hb', name: 'M2HB 12.7mm', caliber: 12.7, rof: 3, range_m: 1800 },
  g_m2a1: { id: 'g_m2a1', name: 'M2A1 12.7mm', caliber: 12.7, rof: 3, range_m: 1800 },
  g_m240b: { id: 'g_m240b', name: 'M240B 7.62mm', caliber: 7.62, rof: 3, range_m: 800 },
  g_kord: { id: 'g_kord', name: 'Kord 12.7mm', caliber: 12.7, rof: 3, range_m: 2000 },
  g_pkm: { id: 'g_pkm', name: 'PKM 7.62mm', caliber: 7.62, rof: 3, range_m: 1000 },
  g_qjg02: { id: 'g_qjg02', name: 'QJG-02 14.5mm', caliber: 14.5, rof: 3, range_m: 2000 },
  g_qjy88: { id: 'g_qjy88', name: 'QJY-88 5.8mm', caliber: 5.8, rof: 3, range_m: 1000 }
};

if (typeof window !== 'undefined') window.MTSE_GUNS = MTSE_GUNS;