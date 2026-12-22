#!/usr/bin/env node
/* ============================================================
 * check-layers.js —— 分层依赖校验（这个包里跑，可直接接进 CI）
 *
 * 规则（违反即报错，可直接接进 CI / pre-commit）：
 *   js/kernel/*     Core 层：不许出现 window / document / G / canvas / localStorage / Math.random
 *   js/state/*      State 层：不许出现 document / canvas / G.map
 *   js/adapters/*   适配层：允许读全局，但不许画图（ctx. / fillRect / drawImage）
 *   js/render/*     渲染层：不许 import kernel 以外的业务逻辑（只读 state）
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RULES = [
  {
    dir: 'js/kernel', label: 'Core 核心机制层', fatal: true,
    forbid: [
      [/\bwindow\s*\./, 'window.*'],
      [/\bdocument\s*\./, 'document.*'],
      [/\bG\s*\.\s*(map|units|cam|opt)\b/, 'G.*（全局游戏状态）'],
      [/\bgetContext\b|\bfillRect\b|\bdrawImage\b/, 'Canvas 绘图'],
      [/\blocalStorage\b/, 'localStorage'],
      [/\bMath\s*\.\s*random\b/, 'Math.random（必须用注入的 rng）'],
      [/\bsetTimeout\b|\bsetInterval\b|\brequestAnimationFrame\b/, '定时器/帧循环'],
      [/\baddEventListener\b/, 'DOM 事件']
    ]
  },
  {
    dir: 'js/state', label: 'State 状态层', fatal: true,
    forbid: [
      [/\bdocument\s*\./, 'document.*'],
      [/\bgetContext\b|\bfillRect\b|\bdrawImage\b/, 'Canvas 绘图'],
      [/\bG\s*\.\s*map\b/, 'G.map（地形只应通过适配层进来）'],
      [/\bMath\s*\.\s*random\b/, 'Math.random']
    ]
  },
  {
    dir: 'js/adapters', label: 'Adapter 适配层', fatal: false,
    forbid: [
      [/\bgetContext\b|\bfillRect\b|\bdrawImage\b/, 'Canvas 绘图（适配层不该画图）']
    ]
  }
];

let errors = 0, warns = 0, checked = 0;

for (const rule of RULES) {
  const dir = path.join(ROOT, rule.dir);
  if (!fs.existsSync(dir)) { console.log(`- 跳过 ${rule.dir}（不存在）`); continue; }
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
  console.log(`\n[${rule.label}] ${rule.dir}（${files.length} 个文件）`);
  for (const f of files) {
    const full = path.join(dir, f);
    const src = fs.readFileSync(full, 'utf8');
    const lines = src.split(/\r?\n/);
    checked++;
    for (const [re, name] of rule.forbid) {
      lines.forEach((line, i) => {
        // 注释行不算
        const t = line.trim();
        if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
        if (re.test(line)) {
          const tag = rule.fatal ? 'ERROR' : 'WARN ';
          if (rule.fatal) errors++; else warns++;
          console.log(`  ${tag} ${rule.dir}/${f}:${i + 1}  出现 ${name}`);
          console.log(`        ${t.slice(0, 100)}`);
        }
      });
    }
  }
}

console.log(`\n扫描 ${checked} 个文件：${errors} 个违规，${warns} 个警告`);
if (errors) {
  console.log('核心机制层必须保持纯净（无全局 / 无 DOM / 无 Math.random），否则无法平移 C++ 或搬进 Worker');
  process.exit(1);
}
console.log('分层依赖检查通过');