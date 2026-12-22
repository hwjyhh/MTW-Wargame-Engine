/* ============================================================
 * 弹药消耗估算与 1918 年表交叉校验
 *
 *   node tools/eval/ammo-consumption.js --caliber 155 --area 10000 --D 0.5 --cover 4
 *   node tools/eval/ammo-consumption.js --check         # 与 1918 法军表对照
 *
 * 公式：N = A × (−ln(1−D)) / A_lethal_eff
 *   A_lethal 取 ARES 表 1.1/1.2 的暴露人员破片面积；
 *   有掩体目标按 cover 折算（文档建议 ×3–5，即有效面积 ÷3~5）。
 * ============================================================ */
'use strict';

function arg(n, d) { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; }
const CHECK = process.argv.includes('--check');

/* ARES 表 1.1/1.2：暴露人员破片杀伤面积（m²） */
const LETHAL = {
  75: 400,     // ARES 未列 75 mm，取 105 与 60 迫之间的估值（未验证）
  105: 495,
  120: 650,    // 按 120 mm 迫击炮口径
  122: 550,
  152: 605,
  155: 665,
  58: 140,     // ARES 未列，取 60 mm 迫击炮 150 略减（未验证）
  60: 150,
  81: 250,
  82: 250,
  240: 1800
};

/* 1918 法军《Artillery Firing》§245：破坏射击、正面约 100 m、极远射程的最大弹药量 */
const FRENCH_1918 = [
  { caliber: 75, name: '75 mm 野炮', lo: 200, hi: 400 },
  { caliber: 120, name: '120 mm 重炮', lo: 80, hi: 160 },
  { caliber: 155, name: '155 mm 重炮', lo: 50, hi: 100 },
  { caliber: 58, name: '58 mm 战壕迫击炮', lo: 20, hi: 50 }
];

function rounds(caliber, areaM2, D, cover) {
  const a = LETHAL[caliber];
  if (!a) return null;
  const eff = a / (cover || 1);
  return areaM2 * (-Math.log(1 - D)) / eff;
}

if (CHECK) {
  const AREAS = [
    { label: '50×50 m', a: 2500 },
    { label: '100×100 m', a: 10000 }
  ];
  const DS = [0.3, 0.5, 0.7];
  console.log('假设：目标为面状阵地，cover=4（有掩体，ARES 建议 ×3–5）');
  console.log('对照 1918 年表（破坏射击、正面约 100 m、极远射程上限）\n');
  for (const f of FRENCH_1918) {
    console.log('=== ' + f.name + '（1918 表：' + f.lo + '–' + f.hi + ' 发）===');
    for (const ar of AREAS) {
      const row = DS.map(D => {
        const n = rounds(f.caliber, ar.a, D, 4);
        return 'D=' + D + ':' + (n == null ? '-' : n.toFixed(0));
      });
      console.log('  ' + ar.label.padEnd(10) + row.join('   '));
    }
    // 找出与 1918 区间吻合的假设
    const hits = [];
    for (const ar of AREAS) {
      for (const D of DS) {
        const n = rounds(f.caliber, ar.a, D, 4);
        if (n != null && n >= f.lo && n <= f.hi) hits.push(ar.label + ' D=' + D + ' → ' + n.toFixed(0) + ' 发');
      }
    }
    console.log('  落在 1918 区间内的假设：' + (hits.length ? hits.join('；') : '无'));
    console.log('');
  }
} else {
  const cal = Number(arg('caliber', 155));
  const area = Number(arg('area', 10000));
  const D = Number(arg('D', 0.5));
  const cover = Number(arg('cover', 1));
  const n = rounds(cal, area, D, cover);
  if (n == null) { console.log('没有 ' + cal + ' mm 的杀伤面积数据'); process.exit(1); }
  console.log(cal + ' mm HE：目标 ' + area + ' m²，要求毁伤 ' + D + '，掩体系数 ' + cover +
    ' → 需要约 ' + Math.ceil(n) + ' 发');
  console.log('（A_lethal=' + LETHAL[cal] + ' m²，有效 ' + (LETHAL[cal] / cover).toFixed(0) + ' m²）');
}