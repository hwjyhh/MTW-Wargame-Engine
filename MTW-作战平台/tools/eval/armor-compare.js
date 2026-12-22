/* ============================================================
 * 装甲区间比较：按公开区间判断"谁更厚"，而不是比点值
 *
 *   node tools/eval/armor-compare.js --a us_m1a1fep --b cn_99a
 *   node tools/eval/armor-compare.js            # 打印所有有区间的单位
 * ============================================================ */
'use strict';
const env = require('./../headless/env.js');

function arg(n, d) { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; }

const e = env.createEnv({ seed: 1 });
const armorAt = e.run('armorAt');
const defs = e.run('UNIT_DEFS');

function mk(def) {
  return { def, c: 1, r: 1, facing: 0, hp: def.men, sup: 0, morale: def.morale, uid: 1, side: 1, ammo: [], fired: [], jammedBands: new Set() };
}
function info(id) {
  const d = defs.find(x => x.id === id);
  if (!d) return null;
  return {
    id, name: d.name,
    mid: armorAt(mk(d), 'front', false, 'kin'),
    range: d.armorRange || null
  };
}

const a = arg('a', ''), b = arg('b', '');
if (a && b) {
  const A = info(a), B = info(b);
  if (!A || !B) { console.log('型号不存在'); process.exit(1); }
  const ra = A.range || [A.mid, A.mid];
  const rb = B.range || [B.mid, B.mid];
  const overlap = Math.max(ra[0], rb[0]) <= Math.min(ra[1], rb[1]);
  console.log(A.name.padEnd(22) + '中值 ' + A.mid + '  区间 ' + ra[0] + '–' + ra[1]);
  console.log(B.name.padEnd(22) + '中值 ' + B.mid + '  区间 ' + rb[0] + '–' + rb[1]);
  console.log('');
  if (overlap) {
    const lo = Math.max(ra[0], rb[0]), hi = Math.min(ra[1], rb[1]);
    const width = hi - lo;
    const narrow = Math.min(ra[1] - ra[0], rb[1] - rb[0]);
    const weak = narrow > 0 && width / narrow < 0.2;
    console.log('重叠区间：' + lo + '–' + hi + '（' + width + ' mm，占较窄区间 ' +
      (narrow > 0 ? (100 * width / narrow).toFixed(0) : '-') + '%）');
    if (weak) {
      console.log('结论：重叠很窄，**倾向判定 ' + (A.mid > B.mid ? A.name : B.name) +
        ' 更厚**，但严格意义仍不能排除相反结论（未定）。');
    } else {
      console.log('结论：区间显著重叠，**不能判定谁更厚**；中值差 ' + Math.abs(A.mid - B.mid) + ' mm 属于噪声。');
    }
  } else {
    const thicker = ra[0] > rb[1] ? A.name : B.name;
    console.log('结论：区间不重叠，' + thicker + ' 更厚（可判定）。');
  }
} else {
  console.log('有公开区间的单位（含来源条数与侧面）：');
  for (const d of defs) {
    if (!d.armorRange && !d.sideRange) continue;
    const mid = armorAt(mk(d), 'front', false, 'kin');
    const side = armorAt(mk(d), 'side', false, 'kin');
    const src = d.srcCount || {};
    const tag = n => n === undefined ? '-' : n >= 2 ? '多来源' : n === 1 ? '单来源' : '无';
    const sideStr = d.sideRange
      ? '侧 ' + side + '（公开 ' + d.sideRange[0] + '–' + d.sideRange[1] +
        (side > d.sideRange[1] ? ' ⚠偏高' : '') + '）'
      : '侧 ' + side + '（无来源）';
    const split = (d.sideHull != null || d.sideTurret != null)
      ? '  拆分：车体 ' + (d.sideHull == null ? '未标定' : d.sideHull) +
        ' / 炮塔 ' + (d.sideTurret == null ? '未标定' : d.sideTurret)
      : '';
    console.log('  ' + d.id.padEnd(16) + '正 ' + String(mid).padStart(5) +
      ' [' + tag(src.f) + ']  ' + sideStr + split);
  }
}