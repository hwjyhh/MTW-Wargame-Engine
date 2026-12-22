/* ============================================================
 * 装甲数据体检：按已定口径（armor=基甲，addArmor 叠前/侧，era 加等效）逐项核对
 *
 *   node tools/eval/armor-audit.js            列出所有装甲单位的总防护
 *   node tools/eval/armor-audit.js --known    只看有公开区间可对照的型号
 *
 * 判定：与公开区间的偏差 > 30% 记 ⚠，> 60% 记 ✗
 * ============================================================ */
'use strict';
const env = require('./../headless/env.js');

const KNOWN = [
  // id, 名称, 公开总防护下限, 上限（含附加/爆反，vs APFSDS）
  ['us_m1a2sep3', 'M1A2 SEPv3', 940, 960],
  ['ru_t90m', 'T-90M', 540, 760],
  ['ru_t72b3', 'T-72B3', 540, 760],
  ['cn_99a', 'ZTZ-99A', 630, 900],
];

const e = env.createEnv({ seed: 1 });
const armorAt = e.run('armorAt');
const defs = e.run('UNIT_DEFS');

function mk(def) {
  return { def, c: 1, r: 1, facing: 0, hp: def.men, sup: 0, morale: def.morale, uid: 1, side: 1, ammo: [], fired: [], jammedBands: new Set() };
}
function total(def) {
  const u = mk(def);
  return {
    kin: armorAt(u, 'front', false, 'kin'),
    chem: armorAt(u, 'front', false, 'chem'),
    base: def.armor.f,
    add: def.addArmor || 0,
    era: def.era || 0
  };
}

const onlyKnown = process.argv.includes('--known');
const rows = [];
for (const d of defs) {
  if (!d.armor || d.armor.f <= 0) continue;
  const t = total(d);
  rows.push({ id: d.id, name: d.name, ...t });
}

if (!onlyKnown) {
  console.log('装甲单位 ' + rows.length + ' 个，按正面动能总防护排序：');
  rows.sort((a, b) => b.kin - a.kin).slice(0, 15).forEach(r => {
    console.log('  ' + r.id.padEnd(18) + String(r.kin).padStart(5) + ' mm  (基甲 ' + r.base + ' + 附加 ' + r.add + ' + 爆反 ' + r.era + '级)  ' + r.name);
  });
}

console.log('\n与公开区间对照（口径：基甲 + 附加 + 爆反）：');
for (const [id, name, lo, hi] of KNOWN) {
  const r = rows.find(x => x.id === id);
  if (!r) { console.log('  ' + id + ' 未找到'); continue; }
  const dev = r.kin < lo ? (lo - r.kin) / lo : r.kin > hi ? (r.kin - hi) / hi : 0;
  const mark = dev === 0 ? '✓' : dev <= 0.3 ? '~' : dev <= 0.6 ? '⚠' : '✗';
  console.log('  ' + mark + ' ' + name.padEnd(14) + ' 实测 ' + String(r.kin).padStart(5) +
    ' vs 公开 ' + lo + '–' + hi + (dev === 0 ? '  在区间内' : '  偏差 ' + (dev * 100).toFixed(0) + '%'));
}

/* 数据不变量 */
console.log('\n数据自检：');
const bad = [];
for (const d of defs) {
  if (!d.armor) continue;
  const a = d.armor;
  if (a.f < a.s || a.s < a.t) bad.push(d.id + ' 面厚次序异常 f/s/t=' + a.f + '/' + a.s + '/' + a.t);
  if ((d.era | 0) > 3) bad.push(d.id + ' era 等级越界 ' + d.era);
  if ((d.addArmor | 0) > 400) bad.push(d.id + ' 附加装甲过大 ' + d.addArmor);
  if ((d.era | 0) > 0 && (d.addArmor | 0) === 0) bad.push(d.id + ' 有爆反但无附加装甲（需确认是否漏填）');
}
console.log(bad.length ? bad.slice(0, 12).map(x => '  ' + x).join('\n') : '  无异常');