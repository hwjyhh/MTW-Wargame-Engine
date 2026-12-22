/* ============================================================
 * 复核《机制与数值评估》里最硬的几条数字
 *
 *   node tools/eval/verify-report.js --case pen       有效穿透率
 *   node tools/eval/verify-report.js --case ricochet  未击穿伤害与击毁所需发数
 *   node tools/eval/verify-report.js --case duel      坦克单挑回合数
 *   node tools/eval/verify-report.js --case curve     首发命中率随距离
 *
 * 说明：默认主炮射程 9 格（900 m），所有距离都受射程与视线限制；
 * 找不到通视直线时会自动缩短距离，并在表头打印实际距离。
 * ============================================================ */
'use strict';

const env = require('./../headless/env.js');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}

const CASE = arg('case', 'pen');
const N = Number(arg('runs', 1000));
const MODS = (arg('mods', '') || '').split(',').map(s => s.trim()).filter(Boolean);
// --legacy 回退装甲试验版（armor.layer_trial=false）
const FLAGS = process.argv.includes('--legacy') ? { 'armor.layer_trial': false } : undefined;

const e = env.createEnv({ seed: 7, mods: MODS, flags: FLAGS });
const G = e.newGame({ seed: 7, mapSize: 'medium', nat0: 'US', nat1: 'RU' });
const resolveShot = e.run('resolveShot');
const hitChance = e.run('hitChance');

function defById(id) { return e.run('DEF_BY_ID[' + JSON.stringify(id) + ']'); }
function passable(c, r) {
  const cell = G.map.cells[r] && G.map.cells[r][c];
  if (!cell) return false;
  const t = e.run('TERRAIN')[cell.t];
  return !!t && isFinite(t.mv[0]);
}

/* 找一条通视直线；want 会被逐步缩短 */
function findLine(want) {
  for (let d = want; d >= 2; d--) {
    for (let r = 2; r < G.map.rows - 2; r++) {
      for (let c = 2; c + d < G.map.cols - 2; c++) {
        let ok = true;
        for (let k = 0; k <= d && ok; k++) ok = passable(c + k, r);
        if (!ok) continue;
        try {
          if (!e.run('hasLOS')({ c, r }, { c: c + d, r })) continue;
        } catch (err) { continue; }
        return [{ c, r }, { c: c + d, r }, d];
      }
    }
  }
  return null;
}

function mkUnit(defId, side, pos, facing) {
  const def = defById(defId);
  return {
    uid: side * 100 + 1, side, def, c: pos.c, r: pos.r, facing: facing == null ? 0 : facing,
    hp: (def.hpMax || def.men), maxHp: (def.hpMax || def.men), mp: def.mp, sup: 0, morale: def.morale,
    ammo: def.weapons.map(w => w.ammo || 30), fired: def.weapons.map(() => 0),
    jammedBands: new Set(), mainGunFired: false, reload: 0, apsShots: 2, dead: false
  };
}

function resetVolley(u) {
  u.fired = u.def.weapons.map(() => 0);
  u.ammo = u.def.weapons.map(w => w.ammo || 30);
  u.mainGunFired = false;
  u.reload = 0;
  u.sup = 0;          // 射击会累积压制值，单发统计必须清零，否则命中率被压低
  if (u.def.aps != null) u.apsShots = 2;
}

function mainGunIndex(def) { return def.weapons.findIndex(w => w.t === 'cannon'); }
function pct(x, n) { return (100 * x / n).toFixed(1) + '%'; }

/* ---------------- 1. 有效穿透率 ---------------- */
function casePen() {
  const shooterId = arg('shooter', 'us_m1a2sep3');
  const targets = (arg('targets', 'ru_t90m,cn_99a,us_m1a2sep3')).split(',');
  const probe = mkUnit(shooterId, 0, { c: 2, r: 2 }, 0);
  const gi = mainGunIndex(probe.def);
  const range = probe.def.weapons[gi].r;
  const want = Math.min(Number(arg('dist', 8)), range);

  const line = findLine(want);
  if (!line) { console.log('找不到通视直线，无法测试'); return; }
  const [pa, pb, dist] = line;

  console.log('射击方：' + probe.def.name + ' 主炮射程 ' + range + ' 格；测试距离 ' + dist + ' 格（' + dist * 100 + ' m）；样本 ' + N);
  console.log('目标'.padEnd(22) + '命中'.padEnd(9) + '被拦截'.padEnd(9) + '有效命中'.padEnd(10) + '平均伤害'.padEnd(10) + '击毁率'.padEnd(9) + '击毁需发数');
  for (const tid of targets) {
    const sh = mkUnit(shooterId, 0, pa, 0);
    const tg = mkUnit(tid, 1, pb, 3);
    let hit = 0, blocked = 0, eff = 0, dmgSum = 0, kills = 0, fail = 0;
    for (let i = 0; i < N; i++) {
      resetVolley(sh);
      tg.hp = (tg.def.hpMax || tg.def.men); tg.dead = false; tg.sup = 0; tg.apsShots = 2;
      const r = resolveShot(sh, tg, gi, null);
      if (r && r.ok) {
        hit += r.hits; blocked += r.blocked; eff += r.effectiveHits;
        dmgSum += Math.max(0, (tg.def.hpMax || tg.def.men) - tg.hp);
        if (tg.dead) kills++;
      } else fail++;
    }
    const avgDmg = dmgSum / Math.max(1, eff);
    console.log(tg.def.name.padEnd(22) + pct(hit, N).padEnd(9) + pct(blocked, N).padEnd(9) + pct(eff, N).padEnd(10) +
      avgDmg.toFixed(2).padEnd(10) + pct(kills, N).padEnd(9) + (avgDmg > 0 ? ((tg.def.hpMax || tg.def.men) / avgDmg).toFixed(1) : '-') +
      (fail ? '  [未能结算 ' + fail + ' 发]' : ''));
  }
}

/* ---------------- 2. 未击穿伤害 ---------------- */
function caseRicochet() {
  const shooterId = arg('shooter', 'us_m1a2sep3');
  const tid = arg('target', 'ru_t90m');
  const probe = mkUnit(shooterId, 0, { c: 2, r: 2 }, 0);
  const gi = mainGunIndex(probe.def);
  const line = findLine(Math.min(Number(arg('dist', 8)), probe.def.weapons[gi].r));
  if (!line) { console.log('找不到通视直线'); return; }
  const [pa, pb, dist] = line;

  const sh = mkUnit(shooterId, 0, pa, 0);
  const tg = mkUnit(tid, 1, pb, 3);
  const w = sh.def.weapons[gi];
  const arm = e.run('armorAt')(tg, 'front', false);

  const dmgs = [];
  for (let i = 0; i < N; i++) {
    resetVolley(sh);
    tg.hp = (tg.def.hpMax || tg.def.men); tg.dead = false; tg.sup = 0; tg.apsShots = 2;
    const r = resolveShot(sh, tg, gi, null);
    if (r && r.ok && r.effectiveHits > 0) dmgs.push((tg.def.hpMax || tg.def.men) - tg.hp);
  }
  dmgs.sort((a, b) => a - b);
  const avg = dmgs.length ? dmgs.reduce((a, b) => a + b, 0) / dmgs.length : 0;
  const tier = w.pen >= arm * 1.1 ? '完全穿透档' : (w.pen >= arm * 0.6 ? '半穿透档（0.6–1.6）' : '未击穿档（0.05–0.35）');

  console.log(sh.def.name + ' → ' + tg.def.name + ' 正面装甲 ' + arm + '，穿深 ' + w.pen + '，命中档位：' + tier + '，距离 ' + dist + ' 格');
  console.log('有效命中 ' + dmgs.length + ' 发：平均伤害 ' + avg.toFixed(2) +
    '，中位 ' + (dmgs[Math.floor(dmgs.length / 2)] || 0).toFixed(2) +
    '，P10 ' + (dmgs[Math.floor(dmgs.length * 0.1)] || 0).toFixed(2) +
    '，P90 ' + (dmgs[Math.floor(dmgs.length * 0.9)] || 0).toFixed(2));
  console.log('目标血量 ' + (tg.def.hpMax || tg.def.men) + ' → 按平均伤害需 ' + (avg > 0 ? ((tg.def.hpMax || tg.def.men) / avg).toFixed(1) : '-') + ' 发击毁');
}

/* ---------------- 3. 坦克单挑 ---------------- */
function caseDuel() {
  const aId = arg('a', 'us_m1a2sep3');
  const bId = arg('b', 'ru_t90m');
  const pa0 = mkUnit(aId, 0, { c: 2, r: 2 }, 0);
  const range = Math.max(pa0.def.weapons[mainGunIndex(pa0.def)].r, 3);
  const line = findLine(Math.min(Number(arg('dist', 8)), range));
  if (!line) { console.log('找不到通视直线'); return; }
  const [pa, pb, dist] = line;

  const A = mkUnit(aId, 0, pa, 0);
  const B = mkUnit(bId, 1, pb, 3);
  const ai = mainGunIndex(A.def), bi = mainGunIndex(B.def);
  const vols = [];
  let aWins = 0, bWins = 0, draws = 0;

  for (let i = 0; i < N; i++) {
    A.hp = (A.def.hpMax || A.def.men); B.hp = (B.def.hpMax || B.def.men); A.dead = false; B.dead = false;
    A.apsShots = 2; B.apsShots = 2;
    // 单挑之间必须重置士气/压制，否则多轮下来士气降到下限会让命中率公式出现除零
    A.morale = A.def.morale; B.morale = B.def.morale; A.sup = 0; B.sup = 0;
    let v = 0;
    while (!A.dead && !B.dead && v < 200) {
      resetVolley(A); resetVolley(B);
      resolveShot(A, B, ai, null);
      resolveShot(B, A, bi, null);
      v++;
    }
    vols.push(v);
    if (A.dead && B.dead) draws++;
    else if (B.dead) aWins++;
    else if (A.dead) bWins++;
  }
  vols.sort((x, y) => x - y);
  console.log('单挑 ' + A.def.name + ' vs ' + B.def.name + ' @' + dist + ' 格，样本 ' + N);
  console.log('回合数：中位 ' + vols[Math.floor(N / 2)] + '，P10 ' + vols[Math.floor(N * 0.1)] +
    '，P90 ' + vols[Math.floor(N * 0.9)] + '，平均 ' + (vols.reduce((a, b) => a + b, 0) / N).toFixed(1));
  console.log('胜率：' + A.def.name + ' ' + pct(aWins, N) + '，' + B.def.name + ' ' + pct(bWins, N) + '，同归于尽 ' + pct(draws, N));
}

/* ---------------- 4. 命中率曲线 ---------------- */
function caseCurve() {
  const shooterId = arg('shooter', 'us_m1a2sep3');
  const tid = arg('target', 'ru_t90m');
  const sh = mkUnit(shooterId, 0, { c: 2, r: 2 }, 0);
  const tg = mkUnit(tid, 1, { c: 12, r: 2 }, 3);
  const gi = mainGunIndex(sh.def);
  const w = sh.def.weapons[gi];
  console.log(sh.def.name + ' 主炮 ' + w.n + '（射程 ' + w.r + ' 格）对 ' + tg.def.name);
  console.log('距离(格)'.padEnd(10) + '距离(m)'.padEnd(10) + '基础命中率'.padEnd(12) + '实测命中率（2000 发）');
  for (let d = 1; d <= w.r; d++) {
    const line = findLine(d);
    let measured = '-', pv = '-';
    if (line) {
      const a = mkUnit(shooterId, 0, line[0], 0);
      const b = mkUnit(tid, 1, line[1], 3);
      pv = (100 * hitChance(a, b, w, d)).toFixed(1);
      let hits = 0, fail = 0, pSum = 0;
      for (let i = 0; i < 2000; i++) {
        resetVolley(a);
        b.hp = (b.def.hpMax || (B.def.hpMax || B.def.men)); b.dead = false; b.sup = 0; b.apsShots = 2;
        const r = resolveShot(a, b, gi, null);
        if (!r || !r.ok) fail++;
        else { pSum += r.p || 0; if (r.hits) hits++; }
      }
      measured = (100 * hits / 2000).toFixed(1) +
        '  内部p均值 ' + (100 * pSum / Math.max(1, 2000 - fail)).toFixed(1) +
        (fail ? '（未结算 ' + (100 * fail / 2000).toFixed(0) + '%）' : '');
    }
    console.log(String(d).padEnd(10) + String(d * 100).padEnd(10) + String(pv).padEnd(12) + measured);
  }
}

({ pen: casePen, ricochet: caseRicochet, duel: caseDuel, curve: caseCurve }[CASE] || casePen)();