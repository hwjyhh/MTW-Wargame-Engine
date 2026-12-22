/* ============================================================
 * MTSE core/data-rounds.js —— 弹药（挂件化试点）
 *
 * 弹只定义：穿深、精度、弹种类型、口径（须与炮匹配）。
 * 射程/射速/备弹由炮决定，见 data-guns.js。
 * 穿深出处见 docs/DATA-CHECK-ARMOR.md：M829A2 740、M829A3 780（topwar/搜狐）、
 *   3BM59 740（Defence24）、三期弹 700（搜狐）；机枪沿用原表数值（未验证）。
 * ============================================================ */
'use strict';

const MTSE_ROUNDS = {
  r_m829a2: { id: 'r_m829a2', name: 'M829A2 120mm', caliber: 120, t: 'cannon', pen: 740, acc: 0.82 },
  r_m829a3: { id: 'r_m829a3', name: 'M829A3 120mm', caliber: 120, t: 'cannon', pen: 780, acc: 0.82 },
  r_3bm59: { id: 'r_3bm59', name: '3BM59 125mm', caliber: 125, t: 'cannon', pen: 740, acc: 0.82 },
  r_3bm42: { id: 'r_3bm42', name: '3BM42 125mm', caliber: 125, t: 'cannon', pen: 450, acc: 0.80 },
  r_3qi: { id: 'r_3qi', name: '三期弹 125mm', caliber: 125, t: 'cannon', pen: 700, acc: 0.82 },

  r_m2hb: { id: 'r_m2hb', name: 'M2HB重机枪', caliber: 12.7, t: 'mg', pen: 15, acc: 0.66 },
  r_m2a1: { id: 'r_m2a1', name: 'M2A1重机枪', caliber: 12.7, t: 'mg', pen: 18, acc: 0.68 },
  r_m240b: { id: 'r_m240b', name: 'M240B通用机枪', caliber: 7.62, t: 'mg', pen: 0, acc: 0.72 },
  r_kord: { id: 'r_kord', name: 'Kord 12.7mm机枪', caliber: 12.7, t: 'mg', pen: 25, acc: 0.68 },
  r_pkm: { id: 'r_pkm', name: 'PKM通用机枪', caliber: 7.62, t: 'mg', pen: 0, acc: 0.68 },
  r_qjg02: { id: 'r_qjg02', name: 'QJG-02 14.5mm', caliber: 14.5, t: 'mg', pen: 30, acc: 0.66 },
  r_qjy88: { id: 'r_qjy88', name: 'QJY-88机枪', caliber: 5.8, t: 'mg', pen: 0, acc: 0.72 }
};

if (typeof window !== 'undefined') window.MTSE_ROUNDS = MTSE_ROUNDS;