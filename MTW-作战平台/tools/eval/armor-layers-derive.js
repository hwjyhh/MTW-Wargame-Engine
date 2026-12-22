/* ============================================================
 * 方案 D 试点：按"公开总防护 → 分层"反推，并与现有数据对比
 *
 *   node tools/eval/armor-layers-derive.js
 *
 * 分层规则（只用两个来源明确的层，不编造钢/复合比例）：
 *   层 1  爆反等效（Kontakt-5：对动能 250 mm，出处 NII Stali / Fofanov）
 *   层 2  其余等效（= 公开总防护 − 爆反层），记为 steel 层
 * 总防护优先取"对 APFSDS 的公开值"，同一型号多来源时给区间并注明冲突。
 * ============================================================ */
'use strict';
const env = require('./../headless/env.js');

/* 公开总防护锚点（vs APFSDS，含爆反） */
const PUBLIC = [
  { id: 'us_m1a2sep3', name: 'M1A2 SEPv3', lo: 750, hi: 960, era: 0,
    refs: ['搜狐 2018-12-22：防穿 750', 'topwar 2013：M1A2SEP 炮塔 940–960'] },
  { id: 'ru_t90m', name: 'T-90M', lo: 540, hi: 760, era: 250,
    refs: ['Fofanov：T-90 炮塔正面 540–760（含 K5）', '搜狐：T-90AM 防穿 700'] },
  { id: 'ru_t72b3', name: 'T-72B3', lo: 540, hi: 760, era: 250,
    refs: ['以 T-90 同族区间代用（Fofanov），T-72B3 本身无单独公开值'] },
  { id: 'cn_99a', name: 'ZTZ-99A', lo: 630, hi: 900, era: 250,
    refs: ['搜狐 2018-12-22：99A 防穿 700，塔正面 630–900'] },
  { id: 'cn_96b', name: 'ZTZ-96B', lo: 550, hi: 550, era: 0,
    refs: ['搜狐 2018-12-22：96B 防穿 550（爆反为轻爆反，对动能无等效）'] }
];

const e = env.createEnv({ seed: 1 });
const armorAt = e.run('armorAt');
const defs = e.run('UNIT_DEFS');

function unit(def) {
  return { def, c: 1, r: 1, facing: 0, hp: def.men, sup: 0, morale: def.morale, uid: 1, side: 1, ammo: [], fired: [], jammedBands: new Set() };
}

console.log('型号'.padEnd(12) + '公开总防护'.padEnd(14) + '爆反层'.padEnd(8) + '反推基甲'.padEnd(10) +
  '现值(总)'.padEnd(10) + '偏差');

const rows = [];
for (const p of PUBLIC) {
  const def = defs.find(d => d.id === p.id);
  if (!def) { console.log(p.name + ' 不在数据表里'); continue; }
  const mid = Math.round((p.lo + p.hi) / 2);
  const derivedBase = mid - p.era;
  const cur = armorAt(unit(def), 'front', false, 'kin');
  const dev = (cur - mid) / mid;
  rows.push({ ...p, mid, derivedBase, cur, dev });
  console.log(p.name.padEnd(12) + (p.lo + '–' + p.hi).padEnd(14) + String(p.era).padEnd(8) +
    String(derivedBase).padEnd(10) + String(cur).padEnd(10) + (dev >= 0 ? '+' : '') + (dev * 100).toFixed(0) + '%');
}

console.log('\n来源（每条都列全）：');
for (const r of rows) {
  console.log('  ' + r.name + '：');
  r.refs.forEach(x => console.log('    - ' + x));
}

console.log('\n结论：');
for (const r of rows) {
  const verdict = Math.abs(r.dev) <= 0.15 ? '基本一致' : r.dev > 0 ? '现值偏高' : '现值偏低';
  console.log('  ' + r.name.padEnd(12) + verdict + '（现值 ' + r.cur + '，反推总防护 ' + r.mid + '）');
}