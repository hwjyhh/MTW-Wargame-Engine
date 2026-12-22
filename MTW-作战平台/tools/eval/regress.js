/* 一键回归：跑关键检查并断言关键数字，失败则以非零码退出
 *
 *   node tools/eval/regress.js            # 全跑
 *   node tools/eval/regress.js --quick    # 跳过 73easting / 面杀伤等较慢项
 *
 * 输出：每条 PASS/FAIL + 末尾 JSON 摘要（data/eval/regress-last.json）
 */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const QUICK = process.argv.includes('--quick');

/* 该沙箱里子进程不能用管道捕获输出（EPERM），所以把 stdout/stderr 重定向到临时文件再读 */
function run(cmd, args, timeoutMs) {
  const tmp = path.join('data', 'eval', '_tmp_run.txt');
  let fd = null;
  try {
    try { fs.unlinkSync(tmp); } catch (e) { /* 不存在无妨 */ }
    fd = fs.openSync(tmp, 'w');
    let code = 0;
    try {
      execFileSync(cmd, args, { timeout: timeoutMs || 300000, stdio: ['ignore', fd, fd] });
    } catch (e) {
      code = e.status == null ? -1 : e.status;
    }
    fs.closeSync(fd); fd = null;
    const out = fs.existsSync(tmp) ? fs.readFileSync(tmp, 'utf8') : '';
    return { ok: code === 0, code, out };
  } catch (e) {
    if (fd != null) { try { fs.closeSync(fd); } catch (x) { /* ignore */ } }
    return { ok: false, out: '', err: e.message };
  }
}

const results = [];
function check(name, file, args, assertions) {
  const r = run('node', [path.join('tools', 'eval', file)].concat(args || []));
  const text = r.out || '';
  const fails = [];
  for (const a of assertions) {
    if (typeof a === 'function') { if (!a(text)) fails.push(a.note || a.toString()); }
  }
  const pass = r.ok && fails.length === 0;
  results.push({ name, pass, fails, tail: text.split('\n').slice(-4).join(' | ') });
  console.log((pass ? '  PASS  ' : '  FAIL  ') + name + (pass ? '' : '   → ' + (fails.join('; ') || r.err)));
  return { pass, text };
}

const has = (s) => (t => t.includes(s));
const re = (r, label) => { const f = (t) => r.test(t); f.note = label || String(r); return f; };

console.log('=== MTW 回归 ' + new Date().toISOString() + ' ===');

check('平台自检（8 项）', 'selftest.js', [], [has('通过 8，失败 0')]);
check('挂件化等价性', 'pilot-equivalence.js', [], [has('全部一致')]);
check('射击条件系数默认关闭', 'cep-condition-test.js', [], [has('系数 = 1')]);
check('炮弹拆分', 'gun-round-test.js', [], [re(/M829A3 120mm.*穿深=780/s, 'M829A3 780')]);
check('乘员与耐久分离', 'hp-crew-test.js', [], [re(/hpMax 6/, 'hpMax 6')]);
check('装甲来源审计', 'armor-audit.js', [], [re(/装甲|来源/, '有输出')]);

if (!QUICK) {
  check('面杀伤命中率', 'area-fire-test.js', [], [re(/比例 = \d+%/, '有比例输出')]);
  check('修正射击状态机', 'area-adjust-test.js', [], [re(/命中|未中/, '有轮次输出')]);
  check('73 Easting 基线', '73easting.js', ['--runs', '3'], [re(/击毁：蓝 2[6-9]/, '蓝方 26+ 击毁'), re(/红 0\.0/, '红方 0')]);
  check('弹药消耗交叉校验', 'ammo-consumption.js', ['--check'], [has('155 mm'), has('落在 1918 区间内')]);
}

const pass = results.filter(r => r.pass).length;
console.log('---\n通过 ' + pass + ' / ' + results.length);

const summary = { at: new Date().toISOString(), quick: QUICK, pass, total: results.length, results };
fs.mkdirSync(path.join('data', 'eval'), { recursive: true });
fs.writeFileSync(path.join('data', 'eval', 'regress-last.json'), JSON.stringify(summary, null, 1), 'utf8');
console.log('→ data\\eval\\regress-last.json');
process.exit(pass === results.length ? 0 : 1);