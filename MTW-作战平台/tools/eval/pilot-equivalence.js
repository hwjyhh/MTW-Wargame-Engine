/* 挂件化试点等价性验证：合成出来的单位必须与迁移前快照一致 */
'use strict';
const fs = require('fs');
const path = require('path');
const env = require('./../headless/env.js');

const snapPath = path.join(__dirname, '..', '..', 'data', 'backup', 'pilot-units-snapshot.json');
const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));

const e = env.createEnv({ seed: 1 });
const errs = (e.errors || []).filter(x => /data-/.test(x));
console.log('加载错误：', errs.length ? errs.join(' | ') : '无');

let bad = 0;
for (const [id, want] of Object.entries(snap)) {
  const d = e.run('DEF_BY_ID[' + JSON.stringify(id) + ']');
  if (!d) { console.log('✗ ' + id + ' 不存在（合成失败）'); bad++; continue; }
  const got = {
    name: d.name, nation: d.nation, cat: d.cat, echelon: d.echelon, men: d.men, mob: d.mob, mp: d.mp,
    armor: d.armor, weapons: d.weapons.map(w => w.n), sens: d.sens, ew: d.ew,
    morale: d.morale, training: d.training, stealth: d.stealth, pts: d.pts, desc: d.d,
    era: d.era, aps: d.aps, addArmor: d.addArmor,
    armorLegacy: d.armorLegacy, legacyAddArmor: d.legacyAddArmor, sensLegacyT: d.sensLegacyT,
    armorRange: d.armorRange, srcCount: d.srcCount, sideRange: d.sideRange,
    sideHull: d.sideHull, sideTurret: d.sideTurret, cap: d.cap
  };
  const diffs = [];
  for (const k of Object.keys(want)) {
    const a = JSON.stringify(want[k]), b = JSON.stringify(got[k]);
    if (a === b) continue;
    // 已知的、有意为之的改动：光学基准视距 6 → 25 格（2026-11-18 修正"光学太近"）
    if (k === 'sens' && want[k].t === got[k].t && want[k].radar === got[k].radar &&
        want[k].sig === got[k].sig && got[k].v === 25 && want[k].v === 6) {
      console.log('  ~ ' + id + ' sens.v 6 → 25（已知改动：光学视距修正）');
      continue;
    }
    diffs.push(k + ': ' + a + ' → ' + b);
  }
  if (diffs.length) {
    console.log('✗ ' + id);
    diffs.slice(0, 6).forEach(x => console.log('    ' + x));
    bad++;
  } else {
    console.log('✓ ' + id + ' 与迁移前完全一致');
  }
}
console.log(bad ? '\n有 ' + bad + ' 个单位不一致' : '\n全部一致');