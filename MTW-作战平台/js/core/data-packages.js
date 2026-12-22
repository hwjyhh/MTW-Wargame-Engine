/* ============================================================
 * MTSE core/data-packages.js —— 套餐层（型号 ↔ 挂件组合）
 *
 * 这里才是"具体型号"的唯一登记处：型号名 + 使用国 + 平台类型 +
 * 基甲/乘员/空重/动力/武器/传感器/防护 等挂件。
 * 加载时合成成与迁移前完全相同的扁平 def。
 * ============================================================ */
'use strict';

const MTSE_PACKAGES = {
  us_m1a1fep: {
    name: 'M1A1 FEP', nation: 'US', platform: 'plt_armor',
    armor: 'a_armor_m1a1', crew: 'crew_4', hull: 'hull_hp6', weight: 'wt_63', power: 'pw_l1500',
    weapons: [
      { gun: 'g_m256', round: 'r_m829a2', ammo: 42 },
      { gun: 'g_m2hb', round: 'r_m2hb', ammo: 900 },
      { gun: 'g_m240b', round: 'r_m240b', ammo: 800 }
    ],
    sensor: 's_1gen', protection: 'p_du',
    ew: [0, 0, 0], morale: 7, training: 8, stealth: 3,
    pts: 84, desc: '陆战队M1A1',
    meta: {
      sideHull: 245, sideTurret: null,
      srcCount: { f: 1, s: 1, t: 0, b: 0 }, sideRange: [240, 250],
      armorRange: [680, 900], sensLegacyT: 6
    }
  },
  us_m1a2sep3: {
    name: 'M1A2 SEPv3 艾布拉姆斯', nation: 'US', platform: 'plt_armor',
    armor: 'a_armor_m1a2', crew: 'crew_4', hull: 'hull_hp6', weight: 'wt_69', power: 'pw_l1500',
    weapons: [
      { gun: 'g_m256', round: 'r_m829a3', ammo: 42 },
      { gun: 'g_m2a1', round: 'r_m2a1', ammo: 900 },
      { gun: 'g_m240b', round: 'r_m240b', ammo: 800 }
    ],
    sensor: 's_2gen', protection: 'p_du_aps',
    ew: [0, 0, 0], morale: 8, training: 9, stealth: 3,
    pts: 110, desc: '最新主战坦克',
    meta: {
      sideHull: 245, sideTurret: null,
      srcCount: { f: 2, s: 1, t: 0, b: 0 }, sideRange: [240, 250],
      armorRange: [750, 960], sensLegacyT: 6,
      armorLegacy: [850, 400, 150, 68], legacyAddArmor: 150
    }
  },
  ru_t90m: {
    name: 'T-90M 突破主战坦克', nation: 'RU', platform: 'plt_armor',
    armor: 'a_armor_t90', crew: 'crew_3', hull: 'hull_hp6', weight: 'wt_46', power: 'pw_v92',
    weapons: [
      { gun: 'g_2a46m5', round: 'r_3bm59', ammo: 42 },
      { gun: 'g_kord', round: 'r_kord', ammo: 600 },
      { gun: 'g_pkm', round: 'r_pkm', ammo: 800 }
    ],
    sensor: 's_t90', protection: 'p_kontakt5',
    ew: [1, 1, 1], morale: 8, training: 8, stealth: 3,
    pts: 108, desc: '俄军现役主力',
    meta: {
      srcCount: { f: 1, s: 0, t: 0, b: 0 }, armorRange: [540, 760],
      armorLegacy: [900, 450, 130, 58], legacyAddArmor: 150
    }
  },
  cn_99a: {
    name: 'ZTZ-99A 主战坦克', nation: 'CN', platform: 'plt_armor',
    armor: 'a_armor_99a', crew: 'crew_3', hull: 'hull_hp6', weight: 'wt_55', power: 'pw_1200',
    weapons: [
      { gun: 'g_zpt98', round: 'r_3qi', ammo: 42 },
      { gun: 'g_qjg02', round: 'r_qjg02', ammo: 500 },
      { gun: 'g_qjy88', round: 'r_qjy88', ammo: 600 }
    ],
    sensor: 's_99a', protection: 'p_arang',
    ew: [1, 0, 1], morale: 8, training: 8, stealth: 3,
    pts: 115, desc: '解放军主力重坦',
    meta: {
      srcCount: { f: 1, s: 0, t: 0, b: 0 }, armorRange: [630, 900],
      armorLegacy: [1100, 500, 150, 68], legacyAddArmor: 150
    }
  }
};

/* 炮 + 弹 → 运行时武器对象（口径/射速/射程来自炮，穿深/精度来自弹） */
function buildWeapon(gunId, roundId, ammo) {
  const G = MTSE_GUNS[gunId], R = MTSE_ROUNDS[roundId];
  if (!G) throw new Error('[packages] 炮不存在: ' + gunId);
  if (!R) throw new Error('[packages] 弹种不存在: ' + roundId);
  if (R.caliber && G.caliber && R.caliber !== G.caliber) {
    throw new Error('[packages] 口径不匹配: ' + G.name + ' 装不了 ' + R.name);
  }
  return {
    n: R.name, t: R.t, r: Math.max(1, Math.round(G.range_m / 100)),
    pen: R.pen, acc: R.acc, rof: G.rof, ammo: ammo || 30,
    guid: 0, top: 0, sup: 0, band: '',
    caliber: G.caliber, gun: G.id, round: R.id,
    fire: R.fire || 'point',
    rFixed: true
  };
}

function buildUnitFromPackage(uid, pkg) {
  const P = MTSE_PLATFORMS[pkg.platform];
  if (!P) throw new Error('[packages] 平台不存在: ' + pkg.platform);
  const A = MTSE_ATTACHMENTS;
  const arm = A[pkg.armor];
  const crew = A[pkg.crew];
  const wt = A[pkg.weight];
  const hull = A[pkg.hull];
  if (!arm || arm.type !== 'armor') throw new Error('[packages] 基甲挂件无效: ' + pkg.armor);
  if (!crew || crew.type !== 'crew') throw new Error('[packages] 乘员挂件无效: ' + pkg.crew);
  if (!wt || wt.type !== 'weight') throw new Error('[packages] 空重挂件无效: ' + pkg.weight);

  const weapons = pkg.weapons.map(w => buildWeapon(w.gun, w.round, w.ammo));
  const sens = A[pkg.sensor];
  const prot = A[pkg.protection] || { era: 0, aps: 0, addArmor: 0, cap: '' };

  const opt = Object.assign({}, pkg.meta || {}, {
    era: prot.era, aps: prot.aps, addArmor: prot.addArmor, cap: prot.cap || '',
    sensEnv: sens.env || null,
    weight_t: wt.t,
    hpMax: hull ? hull.hp : null,
    armorAttach: pkg.armor, crewAttach: pkg.crew, powerAttach: pkg.power
  });

  U(uid, pkg.name || uid, pkg.nation, P.cat, P.ech, crew.men, P.mob, P.mp,
    [arm.f, arm.s, arm.t], weapons,
    [sens.v, sens.t, sens.radar, sens.sig], pkg.ew, pkg.morale, pkg.training, pkg.stealth,
    pkg.pts, pkg.desc || '', opt);
}

Object.keys(MTSE_PACKAGES).forEach(uid => buildUnitFromPackage(uid, MTSE_PACKAGES[uid]));

/* data-units.js 已建过 DEF_BY_ID 索引，这里补登记新合成的单位 */
(function reindex() {
  const scope = (typeof window !== 'undefined') ? window : null;
  const BY = (scope && scope.DEF_BY_ID) || (typeof DEF_BY_ID !== 'undefined' ? DEF_BY_ID : null);
  if (!BY) return;
  Object.keys(MTSE_PACKAGES).forEach(uid => {
    const d = UNIT_DEFS.find(u => u.id === uid);
    if (d) BY[uid] = d;
  });
})();

if (typeof window !== 'undefined') {
  window.MTSE_PACKAGES = MTSE_PACKAGES;
  window.buildUnitFromPackage = buildUnitFromPackage;
  window.buildWeapon = buildWeapon;
}