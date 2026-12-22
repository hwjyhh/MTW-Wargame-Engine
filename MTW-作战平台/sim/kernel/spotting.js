/* ============================================================
 * 内核层：观察链（从 js/systems/visibility.js 的 sensorRange/canSee 抽出）
 *
 * 与旧实现的差别（刻意）：
 *   - 不含通信链路强度、电子战干扰等全局量，默认取 0；
 *   - 地形隐蔽度由调用方传入（sim 目前是平地，con=0.3）。
 * 其余公式逐项照搬，便于与旧引擎对照。
 * ============================================================ */
'use strict';

const TAU = {   // 大气衰减：每公里透过率（与 js/kernel/spotting.js 的 WEATHER_TAU 一致）
  haze: { thermal: 0.70, optical: 0.30 },
  sandstorm: { thermal: 0.70, optical: 0.30 },
  smoke: { thermal: 0.70, optical: 0.30 },
  storm: { thermal: 0.60, optical: 0.25 }
};

function attenuationLimitHex(weather, kind) {
  const w = TAU[weather];
  if (!w) return Infinity;
  const tau = w[kind];
  if (!(tau > 0 && tau < 1)) return Infinity;
  const k = -Math.log(tau);            // 每公里衰减系数
  return Math.log(2) / k * 10;         // 阈值 0.5 → 最远格数
}

/** 传感器有效视距（格） */
function sensorRange(def, opts) {
  const o = opts || {};
  const s = def.sens || { v: 0, t: 0 };
  const weather = o.weather || 'clear';
  const env = def.sensEnv || null;
  const mul = kind => {
    const m = env && env[kind] && env[kind][weather];
    return m == null ? 1 : m;
  };
  let visV = (s.v || 0) * mul('optical');
  let visT = (s.t || 0) * mul('thermal');

  if (o.attenuation) {
    visV = Math.min(visV, attenuationLimitHex(weather, 'optical'));
    visT = Math.min(visT, attenuationLimitHex(weather, 'thermal'));
  }
  let base = Math.max(visV, visT);

  const isInf = ['INF', 'SF', 'RECON', 'FORT'].includes(def.cat) && def.mob !== 'air';
  if (!isInf) {
    if (o.stance === 'defense') base *= 1.15;
  }
  if (o.sensorDown > 0) base *= 0.4;
  return base;
}

/** 能否看见：视距 + 隐蔽度 */
function canSee(observer, target, opts) {
  const o = opts || {};
  if (observer.side === target.side) return true;
  if (target.alive === false) return false;
  const d = observer.distTo(target);
  const sr = sensorRange(observer.def, o);
  if (d > sr) return false;

  let con = 0.1 + ((target.def.stealth || 5) - 5) * 0.04;   // 开阔地基准隐蔽（沙漠）
  if (target.stance === 'defense') con += 0.2;
  else if (target.stance === 'attack') con -= 0.25;
  return (sr - d + 2 - con * 8) > 1;
}

module.exports = { sensorRange, canSee, attenuationLimitHex };
