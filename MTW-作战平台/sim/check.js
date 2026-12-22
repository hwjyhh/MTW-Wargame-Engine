/* ============================================================
 * sim 自检
 *
 *   node sim/check.js
 *
 * 覆盖三块：
 *   A) 内核纯函数：压制四个函数（半衰期、上限、系数单调）
 *   B) 场景 DSL：两个场景能加载并跑出结果
 *   C) 与现有评估一致 + 确定性
 * ============================================================ */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const sup = require('./kernel/suppression.js');

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

function runScenario(file, runs, outFile) {
  execFileSync(process.execPath, [path.join('sim', 'main.js'), file, '--runs', String(runs)], { stdio: 'ignore' });
  return readJson(path.join('data', 'sim', outFile));
}

function main() {
  let pass = 0, fail = 0;
  const ok = (name, cond, extra) => {
    if (cond) { pass++; console.log('  PASS  ' + name); }
    else { fail++; console.log('  FAIL  ' + name + (extra ? '  → ' + extra : '')); }
  };
  const near = (a, b, tol) => Math.abs(a - b) <= tol;

  /* A. 内核纯函数 */
  ok('半衰期：sup=20、dt=90s → 10', near(sup.decaySuppression(20, 90, 90), 10, 0.01),
    sup.decaySuppression(20, 90, 90).toFixed(3));
  ok('半衰期：dt=0 不变', sup.decaySuppression(7, 0, 90) === 7);
  ok('上限钳制：+30 不超过 max', sup.addSuppression(15, 30, 20) === 20);
  ok('下限钳制：负值不为负', sup.addSuppression(1, -5, 20) === 0);
  ok('命中率系数：满压 0.4、零压 1.0',
    near(sup.accuracyFactor(20, 20), 0.4, 1e-9) && near(sup.accuracyFactor(0, 20), 1, 1e-9));
  ok('机动系数单调下降', sup.mobilityFactor(0, 20) > sup.mobilityFactor(10, 20) &&
    sup.mobilityFactor(10, 20) > sup.mobilityFactor(20, 20));
  ok('满压被钉住', sup.isPinned(20, 20) === true);

  /* B. 场景 DSL */
  const arm = runScenario('sim/scenarios/one-gun-one-tank.json', 20, 'scenario-one-gun-one-tank.json');
  ok('场景加载：对装甲场景跑通', arm.shots > 0, 'shots=' + arm.shots);
  const inf = runScenario('sim/scenarios/one-gun-one-inf.json', 20, 'scenario-one-gun-one-inf.json');
  ok('场景加载：对步兵场景跑通', inf.shots > 0, 'shots=' + inf.shots);

  /* C. 与现有评估一致 + 确定性 */
  const arm2 = runScenario('sim/scenarios/one-gun-one-tank.json', 20, 'scenario-one-gun-one-tank.json');
  ok('确定性：两次运行逐次结果一致',
    JSON.stringify(arm.perRun) === JSON.stringify(arm2.perRun), 'perRun 不一致');
  ok('对装甲命中率在 1%~6%', arm.meanHitRate >= 0.01 && arm.meanHitRate <= 0.06,
    (arm.meanHitRate * 100).toFixed(2) + '%');
  ok('对步兵命中率在 12%~30%', inf.meanHitRate >= 0.12 && inf.meanHitRate <= 0.30,
    (inf.meanHitRate * 100).toFixed(2) + '%');
  ok('步兵命中率高于装甲', inf.meanHitRate > arm.meanHitRate);
  ok('压制能到达上限附近', arm.meanSupMax >= 15, '峰值 ' + arm.meanSupMax.toFixed(1));

  console.log('---\n通过 ' + pass + ' / ' + (pass + fail));
  process.exit(fail ? 1 : 0);
}

main();
