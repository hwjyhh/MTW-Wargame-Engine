/* ============================================================
 * MTSE core/data-attachments.js —— 挂件层（挂件化试点）
 *
 * 挂件类型：
 *   armor      基甲（五面基甲等效，mm）
 *   crew       乘员
 *   weight     空重（吨）
 *   power      动力（功率，暂不参与计算）
 *   weapon     武器（炮 + 弹的组合，见 data-guns/data-rounds）
 *   sensor     传感器（基准视距 + 环境系数）
 *   protection 防护（爆反 / APS / 附加装甲）
 * ============================================================ */
'use strict';

const MTSE_ATTACHMENTS = {
  /* ---------- 基甲 ---------- */
  a_armor_m1a1: { id: 'a_armor_m1a1', type: 'armor', f: 750, s: 400, t: 100, note: 'M1A1 系列（未验证）' },
  a_armor_m1a2: { id: 'a_armor_m1a2', type: 'armor', f: 855, s: 402, t: 151, note: 'M1A2 系列（未验证）' },
  a_armor_t90: { id: 'a_armor_t90', type: 'armor', f: 400, s: 200, t: 58, note: 'T-90 系列（未验证）' },
  a_armor_99a: { id: 'a_armor_99a', type: 'armor', f: 515, s: 234, t: 70, note: '99A（未验证）' },

  /* ---------- 乘员 ---------- */
  crew_4: { id: 'crew_4', type: 'crew', men: 4, note: '车长/炮长/装填手/驾驶员' },
  crew_3: { id: 'crew_3', type: 'crew', men: 3, note: '车长/炮长/驾驶员（自动装弹机）' },

  /* ---------- 结构耐久（与乘员数分离；未验证） ---------- */
  hull_hp6: { id: 'hull_hp6', type: 'hull', hp: 6, note: '主战坦克级结构耐久（未验证）' },
  hull_hp4: { id: 'hull_hp4', type: 'hull', hp: 4, note: '步战车级（未验证）' },

  /* ---------- 空重 ---------- */
  wt_63: { id: 'wt_63', type: 'weight', t: 63 },
  wt_69: { id: 'wt_69', type: 'weight', t: 69 },
  wt_46: { id: 'wt_46', type: 'weight', t: 46 },
  wt_55: { id: 'wt_55', type: 'weight', t: 55 },

  /* ---------- 动力（暂不参与计算） ---------- */
  pw_l1500: { id: 'pw_l1500', type: 'power', hp: 1500, note: 'AGT-1500 燃气轮机' },
  pw_v92: { id: 'pw_v92', type: 'power', hp: 1000, note: 'V-92S2 柴油机' },
  pw_1200: { id: 'pw_1200', type: 'power', hp: 1200, note: '99A 柴油机（未验证）' },

  /* ---------- 武器 ---------- */
  w_m829a2: { id: 'w_m829a2', type: 'weapon', slot: 'gun', weapons: ['M829A2 120mm'] },
  w_m829a3: { id: 'w_m829a3', type: 'weapon', slot: 'gun', weapons: ['M829A3 120mm'] },
  w_3bm59: { id: 'w_3bm59', type: 'weapon', slot: 'gun', weapons: ['3BM59 125mm'] },
  w_3bm42: { id: 'w_3bm42', type: 'weapon', slot: 'gun', weapons: ['3BM42 125mm'] },
  w_3qi: { id: 'w_3qi', type: 'weapon', slot: 'gun', weapons: ['三期弹 125mm'] },
  w_mg_us_50: { id: 'w_mg_us_50', type: 'weapon', slot: 'addon', weapons: ['M2HB重机枪'] },
  w_mg_us_50_a1: { id: 'w_mg_us_50_a1', type: 'weapon', slot: 'addon', weapons: ['M2A1重机枪'] },
  w_mg_us_762: { id: 'w_mg_us_762', type: 'weapon', slot: 'addon', weapons: ['M240B通用机枪'] },
  w_mg_ru_127: { id: 'w_mg_ru_127', type: 'weapon', slot: 'addon', weapons: ['Kord 12.7mm机枪'] },
  w_mg_ru_762: { id: 'w_mg_ru_762', type: 'weapon', slot: 'addon', weapons: ['PKM通用机枪'] },
  w_mg_cn_145: { id: 'w_mg_cn_145', type: 'weapon', slot: 'addon', weapons: ['QJG-02 14.5mm'] },
  w_mg_cn_762: { id: 'w_mg_cn_762', type: 'weapon', slot: 'addon', weapons: ['QJY-88机枪'] },

  /* ---------- 传感器（v 光学 / t 热像，格；env 环境系数） ---------- */
  s_1gen: {
    id: 's_1gen', type: 'sensor', v: 25, t: 19, radar: 0, sig: 0,
    env: { thermal: { clear: 1.0, haze: 0.9, sandstorm: 0.7, smoke: 0.7, night: 1.0 }, optical: { clear: 1.0, haze: 0.8, sandstorm: 0.6, smoke: 0.5, night: 0.35 } },
    note: '一代热像（反推，未验证）'
  },
  s_2gen: {
    id: 's_2gen', type: 'sensor', v: 25, t: 25, radar: 0, sig: 0,
    env: { thermal: { clear: 1.0, haze: 0.9, sandstorm: 0.75, smoke: 0.75, night: 1.0 }, optical: { clear: 1.0, haze: 0.85, sandstorm: 0.65, smoke: 0.6, night: 0.4 } },
    note: '二代热像（反推，未验证）'
  },
  s_t90: {
    id: 's_t90', type: 'sensor', v: 25, t: 6, radar: 1, sig: 1,
    env: { thermal: { clear: 1.0, haze: 0.9, sandstorm: 0.7, smoke: 0.7, night: 1.0 }, optical: { clear: 1.0, haze: 0.8, sandstorm: 0.5, smoke: 0.4, night: 0.5 } },
    note: 'T-90M：光学 2.5 km（未验证），热像沿用旧值 6 格（未标定）'
  },
  s_99a: {
    id: 's_99a', type: 'sensor', v: 25, t: 6, radar: 1, sig: 0,
    env: { thermal: { clear: 1.0, haze: 0.9, sandstorm: 0.7, smoke: 0.7, night: 1.0 }, optical: { clear: 1.0, haze: 0.8, sandstorm: 0.5, smoke: 0.4, night: 0.5 } },
    note: '99A：光学 2.5 km（未验证），热像沿用旧值 6 格（未标定）'
  },

  /* ---------- 防护 ---------- */
  p_kontakt5: { id: 'p_kontakt5', type: 'protection', era: 2, aps: 2, addArmor: 0, cap: '主动拦截,反应装甲,红外干扰' },
  p_arang: { id: 'p_arang', type: 'protection', era: 2, aps: 2, addArmor: 0, cap: '主动拦截,反应装甲,红外干扰' },
  p_du: { id: 'p_du', type: 'protection', era: 0, aps: 0, addArmor: 80, cap: '反应装甲' },
  p_du_aps: { id: 'p_du_aps', type: 'protection', era: 0, aps: 2, addArmor: 0, cap: '主动拦截,反应装甲,红外干扰' }
};

if (typeof window !== 'undefined') window.MTSE_ATTACHMENTS = MTSE_ATTACHMENTS;