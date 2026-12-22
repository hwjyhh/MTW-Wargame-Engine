/* ============================================================
 * MTSE kernel/spotting.js —— 探测 / 可见性 / 电子战（纯函数）
 *
 * 从 js/systems/visibility.js 抽出。原实现直接读写 G.units：
 *   sensorRange(u)        读 G.commLinks[u.side]
 *   canSee(o,t)           读 cellAt / TERRAIN / radarSNR
 *   computeEW()           改 u.jamming / u.jammedBands / G.ewJam / G.commLinks ...
 *
 * 这里全部改成参数进出、返回新对象。通信强度、地形隐蔽度、雷达 SNR
 * 都由调用方算好传进来，模块本身不认识 G。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTSE_KERNEL = root.MTSE_KERNEL || {}).spotting = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ---------------- 大气衰减（观察链） ----------------
   * 出处：docs/SENSOR-EVIDENCE.md
   *   C：M1A1 FEP 系统需求文件（FAS 收录）——8–12 µm 大气透过率 中等 0.70/km、恶劣 0.20/km，
   *      检测/识别/辨认按 P=0.70 考核，并分别考核烟雾（CL a2/a4）与雾油
   *   A：海湾战争——阿布拉姆斯先敌射程优势约 1000 m；热像不受油井黑烟影响
   * optical 的 0.30 来自《装备与挂件系统设计》的沙暴系数，属内部文档，标 TODO(出处)。
   * clear 不做衰减（保持基线行为）。 */
  const WEATHER_TAU = {
    clear: null,
    haze: { thermal: 0.70, optical: 0.50 },
    sandstorm: { thermal: 0.70, optical: 0.30 },
    smoke: { thermal: 0.70, optical: 0.30 },
    storm: { thermal: 0.20, optical: 0.15 }
  };
  const SEE_THRESHOLD = 0.5;   // 透过率低于此值视为看不见（FEP 以 P=0.70 考核，这里取更保守的 0.5）

  /** 某天气下、某传感器类型的最大可视距离（格，1 格 100 m） */
  function attenuationLimitHex(weather, sensor) {
    const tau = WEATHER_TAU[weather];
    if (!tau) return Infinity;                       // clear / 未知天气不衰减
    const t = sensor === 'optical' ? tau.optical : tau.thermal;
    if (!t || t >= 1) return Infinity;
    const k = -Math.log(t);
    const km = Math.log(1 / SEE_THRESHOLD) / k;
    return km * 10;
  }

  /* 六角格距离统一来自 hexgeo（去重） */
  const _H = (function () {
    if (typeof module === 'object' && module.exports) return require('./hexgeo.js');
    const g = typeof globalThis !== 'undefined' ? globalThis : this;
    return (g.MTSE_KERNEL || {}).hexgeo;
  })();
  const hexDist = _H.hexDistance;

  const EW_BANDS_ALL = Object.freeze(['VHF', 'UHF', 'HF', 'SATCOM', 'RADAR', 'IR', 'SHF']);
  const PULSE_STUN_JAM = 30;
  const PULSE_STUN_BANDS = Object.freeze(['VHF', 'UHF', 'HF', 'SATCOM', 'RADAR', 'IR']);

  /** 单位支持的频段 */
  function bandsFor(def) {
    const cat = def.cat;
    if (cat === 'EW') return ['VHF', 'UHF', 'HF', 'SATCOM'];
    if (cat === 'AD' && def.sens.radar > 0) return ['RADAR'];
    if (cat === 'UAV') return ['SATCOM', 'UHF', 'SHF'];
    if (cat === 'AIR' || cat === 'HELI') return ['VHF', 'UHF'];
    if (cat === 'LOG' || cat === 'RECON') return ['VHF', 'UHF', 'HF'];
    return ['VHF', 'UHF'];
  }

  /**
   * 传感器有效视程
   * @param {Object} u
   * @param {{v:number,t:number}} u.sens
   * @param {string} u.cat @param {string} u.mob
   * @param {number} u.jamming @param {string} u.stance @param {number} u.sensorDown
   * @param {number} ctx.commStrength 本方通信链路强度（0~100）
   */
  function sensorRange(u, ctx) {
    const comm = (ctx && ctx.commStrength !== undefined) ? ctx.commStrength : 100;
    let base = Math.max(u.sens.v, u.sens.t);
    const isInf = ['INF', 'SF', 'RECON', 'FORT'].includes(u.cat) && u.mob !== 'air';
    if (!isInf) {
      const jf = clamp(1 - u.jamming / 30, 0.15, 1);
      base *= jf;
      if (comm < 50) base *= 0.8;
      if (u.stance === 'defense') base *= 1.15;
    }
    if (u.sensorDown > 0) base *= 0.4;
    // 大气衰减（开关 sensor.attenuation 打开时才生效）
    if (ctx && ctx.attenuation) {
      const sensor = (u.sens && u.sens.t > u.sens.v) ? 'thermal' : 'optical';
      const limit = attenuationLimitHex(ctx.weather, sensor);
      if (isFinite(limit)) base = Math.min(base, limit);
    }
    return base;
  }

  /**
   * 能否看见
   * @param {Object} i
   * @param {Object} i.observer  见 sensorRange + {side, dead}
   * @param {Object} i.target    {side, dead, cat, mob, stealth, decoyActive, stance, moving, cryptoBrokenBy}
   * @param {number} i.dist      六角格距离
   * @param {number} i.commStrength
   * @param {boolean} i.losVisible  通视结果（由 kernel/los 算好）
   * @param {number} i.terrainCon   目标格地形隐蔽度
   * @param {Object|null} i.radar   {available:boolean, on:boolean, snr:number} 空中目标用
   */
  function canSee(i) {
    const o = i.observer, t = i.target;
    if (o.side === t.side) return true;
    if (o.dead || t.dead) return false;
    const sr = sensorRange(o, { commStrength: i.commStrength });
    if (i.dist > sr) return false;
    if (!i.losVisible) return false;

    if (t.mob === 'air') {
      const r = i.radar;
      if (!r || !r.available) return false;
      if (r.on === false) return false;
      return r.snr > 10;
    }

    let con = (i.terrainCon || 0) + (t.stealth - 5) * 0.04;
    if (t.decoyActive) return false;
    if (t.stance === 'defense') con += 0.2;
    else if (t.stance === 'attack') con -= 0.25;
    if (t.moving) con -= 0.15;
    if (t.cryptoBrokenBy != null) con -= 0.4;
    return (sr - i.dist + 2 - con * 8) > 1;
  }

  /**
   * 电子战一回合结算（纯函数：不修改入参，返回新的派生状态）
   *
   * @param {Object} i
   * @param {Array}  i.units  单位数组，每项需有
   *        {uid, side, dead, carriedBy, c, r, pulseStunned, cryptoBrokenBy, freqHopped,
   *         def:{cat, mob, name, sens:{radar}, ew:{jam, eccm}, cap:Array, echelon}}
   * @param {Array<number>} [i.freqHopping=[0,0]] 本方跳频
   * @param {Array<string>} [i.bands] 频段表
   * @returns {{jamming:Object, jammedBands:Object, jammingBy:Object, ewJam:Array,
   *            spectrumLoad:Array, commLinks:Array, freqHopped:Object, pulseStunned:Object}}
   */
  function computeEW(i) {
    const units = i.units || [];
    const bands = i.bands || EW_BANDS_ALL;
    const freqHopping = i.freqHopping || [0, 0];
    const SIDES = [0, 1];

    const jamming = {}, jammedBands = {}, jammingBy = {};
    const freqHoppedOut = {}, pulseStunnedOut = {};
    const ewJam = SIDES.map(() => {
      const o = {};
      bands.forEach(b => { o[b] = []; });          // 用数组代替 Set，纯值可比较
      return o;
    });
    const spectrumLoad = [0, 0];
    const commLinks = SIDES.map(() => ({ strength: 100, sources: [] }));

    for (const u of units) {
      jamming[u.uid] = 0;
      jammedBands[u.uid] = [];
      jammingBy[u.uid] = [];
      freqHoppedOut[u.uid] = u.freqHopped > 0 ? u.freqHopped - 1 : 0;
      pulseStunnedOut[u.uid] = u.pulseStunned > 0 ? u.pulseStunned - 1 : 0;
    }

    // 频谱负载
    SIDES.forEach(side => {
      let load = 0;
      units.forEach(u => {
        if (u.dead || u.side !== side || u.carriedBy) return;
        if (!(u.def.ew.jam > 0 || u.def.cat === 'EW')) return;
        load += u.def.ew.jam * 8;
      });
      spectrumLoad[side] = clamp(load, 0, 100);
    });

    // 干扰源
    const jammers = [];
    units.forEach(u => {
      if (u.dead || u.carriedBy) return;
      if (!(u.def.ew.jam > 0)) return;
      const strength = u.def.ew.jam + (u.def.sens.radar > 0 ? 1 : 0);
      if (strength <= 0) return;
      const bs = bandsFor(u.def);
      jammers.push({ u, strength, bands: bs });
      bs.forEach(b => { if (ewJam[u.side][b]) ewJam[u.side][b].push(u.uid); });
    });

    // 受干扰量
    units.forEach(u => {
      if (u.dead || u.carriedBy) return;

      if (u.pulseStunned > 0) {
        jamming[u.uid] = PULSE_STUN_JAM;
        jammedBands[u.uid] = PULSE_STUN_BANDS.slice();
        return;
      }

      const isInf = ['INF', 'SF', 'RECON', 'FORT', 'MINE'].includes(u.def.cat) && u.def.mob !== 'air';
      if (isInf && u.def.cat !== 'EW') return;

      let totalJam = 0;
      const jb = [];

      for (const j of jammers) {
        if (j.u.side === u.side) continue;
        const d = hexDist({ c: j.u.c, r: j.u.r }, { c: u.c, r: u.r });
        const range = 5 + j.strength * 0.5;
        if (d > range) continue;
        const falloff = 1 - d / (range + 1);
        const jamStrength = j.strength * falloff;

        const targetBands = bandsFor(u.def);
        const matched = j.bands.filter(b => targetBands.includes(b));
        if (!matched.length) continue;

        matched.forEach(b => { if (!jb.includes(b)) jb.push(b); });
        totalJam += jamStrength;
        jammingBy[u.uid].push({ by: j.u.uid, name: j.u.def.name, bands: matched, strength: jamStrength });
      }

      const eccm = u.def.ew.eccm || 0;
      // 老代码在开头就把 freqHopped 递减了，这里必须用递减后的值
      const freqNow = u.freqHopped > 0 ? u.freqHopped - 1 : 0;
      const freqBonus = freqNow > 0 ? 5 : 0;
      jamming[u.uid] = Math.max(0, totalJam - eccm * 1.5 - freqBonus);
      jammedBands[u.uid] = jb;
    });

    // 通信链路强度
    SIDES.forEach(side => {
      const us = units.filter(u => !u.dead && u.side === side);
      if (!us.length) { commLinks[side] = { strength: 100, sources: [] }; return; }
      let totalPenalty = 0;
      us.forEach(u => {
        const cap = u.def.cap || [];
        if (u.def.cat === 'LOG' && (u.def.echelon === 'CO' || cap.includes('指挥'))) totalPenalty += jamming[u.uid] * 2;
        if (cap.includes('通信中继')) totalPenalty += jamming[u.uid] * 1.5;
        totalPenalty += jamming[u.uid] * 0.3;
        if (u.cryptoBrokenBy != null) totalPenalty += 15;
      });
      if (freqHopping[side] > 0) totalPenalty = Math.max(0, totalPenalty - 20);
      commLinks[side] = {
        strength: clamp(100 - totalPenalty, 0, 100),
        sources: us.filter(u => jamming[u.uid] > 0).map(u => u.uid)
      };
    });

    return { jamming, jammedBands, jammingBy, ewJam, spectrumLoad, commLinks, freqHopped: freqHoppedOut, pulseStunned: pulseStunnedOut };
  }

  return { EW_BANDS_ALL, PULSE_STUN_BANDS, bandsFor, sensorRange, canSee, computeEW,
           WEATHER_TAU, SEE_THRESHOLD, attenuationLimitHex };
});