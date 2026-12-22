#!/usr/bin/env node
/* ============================================================
 * check-dupes.js —— 重复代码检查
 *
 * 找跨文件重复的连续代码块（≥6 行有效代码）。
 * 常见的"合理重复"只有 UMD 包装头，靠白名单跳过。
 *
 *   node tools/check-dupes.js
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIN = 6;                       // 连续有效行数阈值

// 允许重复的样板：UMD 包装、模块导出尾巴
const ALLOW = [
  /typeof module === 'object' && module\.exports/,
  /root\.MTW_/,
  /^'use strict';$/,
  /^\}\)\(typeof globalThis/,
  /^\(function \(root, factory\) \{/,
  /^const api = factory\(\);/,
  /^if \(typeof module === 'object'/,
  /^else \(root\./
];

function walk(dir, out) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (f.endsWith('.js')) out.push(p);
  }
  return out;
}

const files = walk(path.join(ROOT, 'js'), []);
const norm = new Map();              // 6 行指纹 → 出现位置

for (const f of files) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
  const clean = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
    if (ALLOW.some(re => re.test(t))) return;
    if (t.length < 8) return;                       // 太短的行不参与
    clean.push({ text: t, line: i + 1, rel });
  });

  for (let i = 0; i + MIN <= clean.length; i++) {
    const key = clean.slice(i, i + MIN).map(x => x.text).join('\n');
    if (!norm.has(key)) norm.set(key, []);
    norm.get(key).push({ rel, line: clean[i].line });
  }
}

const hits = [];
for (const [block, places] of norm) {
  const uniq = new Map();
  for (const p of places) if (!uniq.has(p.rel)) uniq.set(p.rel, p);
  if (uniq.size >= 2) hits.push({ block, places: [...uniq.values()] });
}

if (!hits.length) {
  console.log(`重复代码检查通过：${files.length} 个文件，未发现 ≥${MIN} 行的跨文件重复`);
  process.exit(0);
}

console.log(`发现 ${hits.length} 处跨文件重复（≥${MIN} 行）：\n`);
for (const h of hits.slice(0, 20)) {
  console.log('  ' + h.places.map(p => `${p.rel}:${p.line}`).join('  ↔  '));
  console.log('    ' + h.block.split('\n')[0].slice(0, 90));
  console.log('');
}
console.log('建议抽成共享模块（例如 hexgeo 之于 pathfind）。');
process.exit(1);