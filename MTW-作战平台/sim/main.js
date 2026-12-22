/* ============================================================
 * 入口：喂一个场景 JSON，跑 N 次，出指标
 *
 *   node sim/main.js                                  # 用默认场景
 *   node sim/main.js sim/scenarios/one-gun-one-tank.json
 *   node sim/main.js <scenario.json> --runs 100
 *   node sim/main.js --target inf --runs 100          # 兼容旧参数
 * ============================================================ */
'use strict';
const path = require('path');
const { makeKernel } = require('./kernel/index.js');
const { createScheduler } = require('./orchestration/scheduler.js');
const { createEngine } = require('./orchestration/engine.js');
const { createMetrics } = require('./presentation/metrics.js');
const { loadScenario } = require('./orchestration/scenario.js');
const report = require('./presentation/report.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}

const positional = process.argv.slice(2).filter(a => !a.startsWith('--') && !/^\d+$/.test(a));
const RUNS = Number(arg('runs', 100));
const DEFAULT_SCENARIO = path.join('sim', 'scenarios', 'one-gun-one-tank.json');
const SCENARIO = positional.length ? positional[0] : DEFAULT_SCENARIO;

function buildRun(seed, scenarioFile) {
  const k = makeKernel(seed);
  const { world, plan, meta } = loadScenario(scenarioFile, k);
  const metrics = createMetrics({ note: meta.name });
  const engine = createEngine({ world, kernel: k, scheduler: createScheduler(), metrics });
  engine.schedulePlan(plan);
  engine.run(plan.duration, plan.dt);
  return { engine, metrics, meta, plan };
}

const results = [];
let first = null;
for (let i = 0; i < RUNS; i++) {
  const r = buildRun(1000 + i, SCENARIO);
  if (!first) first = r;
  results.push(r.metrics.summary());
}

const agg = {
  scenario: SCENARIO,
  runs: RUNS,
  durationS: first.plan.duration,
  dt: first.plan.dt,
  shots: results.reduce((a, r) => a + r.shots, 0),
  hits: results.reduce((a, r) => a + r.hits, 0),
  meanHitRate: results.reduce((a, r) => a + (r.hitRate || 0), 0) / RUNS,
  meanSupMax: results.reduce((a, r) => a + r.supMax, 0) / RUNS,
  meanSupEnd: results.reduce((a, r) => a + r.supEnd, 0) / RUNS,
  perRun: results,
  series: first.metrics.series
};

report.printSeries(first.metrics.series, 10, '压制与血量随时间');
report.printSummary({
  shots: agg.shots, hits: agg.hits, hitRate: agg.meanHitRate,
  damage: results.reduce((a, r) => a + r.damage, 0),
  firstHitT: results[0] ? results[0].firstHitT : null,
  supMax: +agg.meanSupMax.toFixed(2), supEnd: +agg.meanSupEnd.toFixed(2)
}, '汇总（' + RUNS + ' 次 × ' + first.plan.duration + ' s，场景 ' + path.basename(SCENARIO) + '）');

const outName = 'scenario-' + path.basename(SCENARIO, '.json') + '.json';
report.writeJson(path.join('data', 'sim', outName), agg);
