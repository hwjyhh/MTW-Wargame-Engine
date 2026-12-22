#!/usr/bin/env node
/* ============================================================
 * check-browser.js —— 检查浏览器路径能不能跑
 *
 * 没有真浏览器也能验三件事：
 *   ① index.html 里列的每个脚本都真的存在
 *   ② 在"没有 module / require"的沙箱里，脚本能以全局方式注册自己
 *   ③ MTW_DEMO.run() 能返回完整输出（说明 UMD 双路径都通）
 *
 *   node tools/check-browser.js
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let fail = 0;
const ok = (n, c, d) => { if (!c) fail++; console.log((c ? '  OK  ' : '  NG  ') + n + (d ? '   -> ' + d : '')); };

/* ① index.html 的脚本清单 */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
ok('index.html 引用了脚本', srcs.length > 0, `${srcs.length} 个`);
const missing = srcs.filter(s => !fs.existsSync(path.join(ROOT, s)));
ok('引用的脚本全部存在', missing.length === 0, missing.join(', ') || '无缺失');

/* ② 浏览器式沙箱：只有 window/globalThis，没有 module */
const sandbox = { console, Math, Object, Array, JSON, String, Number, Boolean, Date, isNaN, Infinity, parseInt, parseFloat };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

for (const s of srcs) {
  if (s === 'demo/sim.js' || s.startsWith('js/')) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, s), 'utf8'), sandbox, { filename: s });
  }
}
ok('内核以全局方式注册', !!sandbox.MTW_KERNEL, Object.keys(sandbox.MTW_KERNEL || {}).length + ' 个模块');
ok('适配层以全局方式注册', !!sandbox.MTW_ADAPTER && !!sandbox.MTW_ADAPTER.bridge && !!sandbox.MTW_ADAPTER.game, Object.keys(sandbox.MTW_ADAPTER || {}).join('/'));
ok('推演模块以全局方式注册', !!sandbox.MTW_DEMO && typeof sandbox.MTW_DEMO.run === 'function');

/* ③ 真跑一遍 */
let lines = [];
try {
  lines = sandbox.MTW_DEMO.run();
  ok('MTW_DEMO.run() 有输出', lines.length > 40, `${lines.length} 行`);
} catch (e) {
  ok('MTW_DEMO.run() 有输出', false, e.message);
}

const joined = lines.join('\n');
ok('地形图已画出', joined.includes('=== 地形'));
ok('视线结论已给出', /通视|被挡/.test(joined));
ok('装甲表已算出', /APFSDS 打正面/.test(joined));
ok('电子战已结算', /干扰量/.test(joined));
ok('导弹已命中', /结果：命中/.test(joined));
ok('确定性自检通过', /→ 一致/.test(joined));

console.log(fail ? `\n浏览器路径检查失败 ${fail} 项` : '\n浏览器路径检查通过');
process.exit(fail ? 1 : 0);