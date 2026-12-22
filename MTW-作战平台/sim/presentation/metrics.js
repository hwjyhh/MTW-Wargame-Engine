/* ============================================================
 * 表现层（presentation）：指标采集
 *
 * 只读世界，不写状态。实验结果统一从这里出。
 * ============================================================ */
'use strict';

function createMetrics(o) {
  const opts = o || {};
  const salvos = [];
  const series = [];          // 压制时间序列
  let kills = 0;
  let firstHitT = null;

  function onSalvo(r) {
    salvos.push(r);
    if (r.hit && firstHitT === null) firstHitT = r.t;
    if (r.dmg > 0 && r.hit) { /* 击毁在 sample 里判定 */ }
  }

  function sample(world, dt) {
    const tgt = world.units.find(u => u.side === 1);
    if (!tgt) return;
    series.push({ t: +world.t.toFixed(2), sup: +tgt.sup.toFixed(3), hp: +tgt.hp.toFixed(3) });
  }

  function summary() {
    const shots = salvos.length;
    const hits = salvos.filter(s => s.hit).length;
    const dmg = salvos.reduce((a, s) => a + (s.dmg || 0), 0);
    const supMax = series.reduce((a, s) => Math.max(a, s.sup), 0);
    const supEnd = series.length ? series[series.length - 1].sup : 0;
    return {
      shots,
      hits,
      hitRate: shots ? +(hits / shots).toFixed(4) : null,
      damage: +dmg.toFixed(2),
      firstHitT,
      supMax: +supMax.toFixed(2),
      supEnd: +supEnd.toFixed(2),
      samples: series.length,
      note: opts.note || ''
    };
  }

  return { onSalvo, sample, summary, salvos, series };
}

module.exports = { createMetrics };
