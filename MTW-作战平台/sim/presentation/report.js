/* ============================================================
 * 表现层：报告输出（控制台表 + JSON）
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

function printSeries(series, everyS, label) {
  if (!series.length) return;
  console.log('\n' + label + '（每 ' + everyS + ' 秒采样）');
  console.log('  时间(s)  压制   血量');
  const step = Math.max(1, Math.round(everyS));
  for (let i = 0; i < series.length; i += step) {
    const s = series[i];
    console.log('  ' + String(s.t).padEnd(8) + String(s.sup).padEnd(7) + s.hp);
  }
}

function printSummary(s, title) {
  console.log('\n=== ' + title + ' ===');
  console.log('  齐射次数      ' + s.shots);
  console.log('  命中次数      ' + s.hits + (s.hitRate != null ? '（' + (s.hitRate * 100).toFixed(2) + '%）' : ''));
  console.log('  累计伤害      ' + s.damage);
  console.log('  首次命中      ' + (s.firstHitT == null ? '未命中' : s.firstHitT + ' s'));
  console.log('  压制峰值/末值 ' + s.supMax + ' / ' + s.supEnd);
}

function writeJson(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 1), 'utf8');
  console.log('\n→ ' + file);
}

module.exports = { printSeries, printSummary, writeJson };
