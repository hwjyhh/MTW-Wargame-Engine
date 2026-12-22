#!/usr/bin/env node
/* ============================================================
 * patch-game.js —— 把游戏里的系统函数换成"调内核"
 *
 * 幂等：已经换过的文件会跳过。每个替换都要求精确命中，命不中就报错，
 * 绝不静默半改。
 *
 *   node tools/patch-game.js <游戏目录>
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const GAME = process.argv[2];
if (!GAME) {
  console.error('用法：node tools/patch-game.js <游戏目录>');
  process.exit(1);
}

let changed = 0, skipped = 0;

function patch(rel, pairs) {
  const p = path.join(GAME, rel);
  if (!fs.existsSync(p)) { console.log(`  跳过 ${rel}（文件不存在）`); skipped++; return; }
  let src = fs.readFileSync(p, 'utf8');
  // 游戏文件是 CRLF，脚本里的片段是 LF：按文件自身风格归一化后再比
  const NL = src.includes('\r\n') ? '\r\n' : '\n';
  const norm = t => t.replace(/\r\n/g, '\n').replace(/\n/g, NL);
  const before = src;
  for (const [name, from, to] of pairs) {
    if (src.includes(name.marker)) { console.log(`  = ${rel} :: ${name.what} 已是新实现`); continue; }
    const F = norm(from), T = norm(to);
    if (!src.includes(F)) { console.log(`  ! ${rel} :: ${name.what} 锚点未命中，未修改`); process.exitCode = 1; continue; }
    src = src.replace(F, T);
    console.log(`  ✓ ${rel} :: ${name.what}`);
  }
  if (src !== before) { fs.writeFileSync(p, src, 'utf8'); changed++; }
}

/* ---------------- combat.js ---------------- */
patch('js/systems/combat.js', [
  [
    { marker: 'MTW_ADAPTER.game.hitChance', what: 'hitChance' },
    `function hitChance(shooter, target, w, dist) {
  if (dist > w.r) return 0;
  const rr = dist / Math.max(1, w.r);
  let p = w.acc;
  p *= (1 - 0.62 * Math.pow(rr, 1.8));
  p *= (0.55 + 0.055 * shooter.def.training);
  p *= (1 - clamp(shooter.sup / 24, 0, 0.6));
  p *= (0.7 + 0.03 * shooter.morale);

  const cell = cellAt(target.c, target.r);
  const terr = TERRAIN[cell.t];
  let cover = terr.cov + (cell.fort ? 0.10 * cell.fort : 0);
  if (target.dugIn > 0) cover += 0.15;
  if (target.def.mob === 'static') cover += 0.10;
  p *= (1 - clamp(cover, 0, 0.85) * 0.75);
  p *= (1 - clamp(terr.con * 0.55, 0, 0.5));
  if (G.wrecks.some(wk => wk.c === target.c && wk.r === target.r)) p *= 0.88;
  if (target.moved > 0) p *= 0.85;
  if (target.moving) p *= 0.85;
  if (target.pulseStunned > 0) p *= 1.3;

  if (shooter.stance === 'attack')       p *= 1.15;
  else if (shooter.stance === 'defense') p *= 0.85;
  if (target.stance === 'defense')       p *= 0.85;
  else if (target.stance === 'attack')   p *= 1.15;

  const shooterJamPenalty = clamp(shooter.jamming * 0.02, 0, 0.35);
  p *= (1 - shooterJamPenalty);
  const shooterComm = G.commLinks[shooter.side].strength;
  if (shooterComm < 70) p *= (0.85 + 0.15 * shooterComm / 70);
  if (target.cryptoBrokenBy === shooter.side) p *= 1.2;

  if (w.guid) {
    const isInf = target.def.cat === 'INF';
    if (!isInf) {
      const jf = clamp(target.jamming * 0.02 + shooter.jamming * 0.03, 0, 0.55);
      p *= (1 - jf);
    }
    const IR_GUIDED = ['atgm','manpads','sam','drone'];
    if (target.def.ew.decoy > 0 && IR_GUIDED.includes(w.t)) {
      const irPenalty = [0, 0.25, 0.40, 0.55][Math.min(3, target.def.ew.decoy)];
      const distFactor = 0.7 + 0.3 * rr;
      p *= (1 - irPenalty * distFactor);
    }
    if (target.decoyActive && IR_GUIDED.includes(w.t)) p *= 0.5;
    if (w.t === 'atgm' && ['ARM','IFV','APC','NAV'].includes(target.def.cat)) p *= 1.25;
  }

  // 空中目标：仅防空武器有效
  if (target.def.mob === 'air') {
    if (ANTI_AIR_WEAPON_TYPES.includes(w.t))       p *= 1.15;
    else if (SMALL_ARMS_TYPES.includes(w.t))       p *= 0.12;
    else return 0;
  } else {
    if (ANTI_AIR_WEAPON_TYPES.includes(w.t)) p *= 0.25;
  }

  return clamp(p, 0.01, 0.97);
}`,
    `function hitChance(shooter, target, w, dist) {
  // 公式在 js/kernel/gunnery.js；这里只负责把游戏对象递过去
  return MTW_ADAPTER.game.hitChance(MTW_HOST, shooter, target, w, dist);
}`
  ],
  [
    { marker: 'MTW_ADAPTER.game.applyProtection', what: 'applyProtection' },
    `function applyProtection(target, w, hits) {
  let blocked = 0, apsFired = false, eraFired = false;
  const APS_TYPES = ['rpg','atgm','drone','cannon','mortar','howitzer','mlrs','manpads','sam'];

  // [F3 修正] 反应装甲只对化学能弹药（射流/碎甲/火箭）有效，与穿深数值无关
  const isChem = w.t === 'rpg' || w.t === 'atgm' ||
                 /HEAT|HESH|破甲|碎甲/.test(String(w.n || ''));

  // 没有命中就不消耗拦截弹
  if (hits <= 0) return {blocked: 0, apsFired: false, eraFired: false};

  // ① 主动防护：命中后按概率整发豁免，每回合 3 枚拦截弹（拦下才扣）
  if (target.def.aps > 0 && target.apsShots > 0 && APS_TYPES.includes(w.t)) {
    let baseChance = 0.25 + 0.18 * target.def.aps;
    if (w.t === 'rpg' || w.t === 'drone') baseChance *= 1.2;   // 低速弹更好拦
    const apsChance = clamp(baseChance, 0.1, 0.9);
    for (let i = 0; i < hits; i++) {
      if (Math.random() < apsChance) { blocked++; apsFired = true; }
    }
    if (apsFired) target.apsShots = Math.max(0, target.apsShots - 1);
  }

  // ② 反应装甲：仅化学能弹触发（原判据 w.pen < 900 会误伤 120mm APFSDS）
  if (blocked < hits && target.def.era > 0 && isChem) {
    const eraChance = clamp(0.15 + 0.15 * target.def.era, 0, 0.65);
    for (let i = blocked; i < hits; i++) {
      if (Math.random() < eraChance) { blocked++; eraFired = true; }
    }
  }

  return {blocked, apsFired, eraFired};
}`,
    `function applyProtection(target, w, hits) {
  // 公式在 js/kernel/gunnery.js；拦截弹消耗由这里写回
  const r = MTW_ADAPTER.game.applyProtection(MTW_HOST, target, w, hits, Math.random);
  if (r.apsFired) target.apsShots = r.apsShotsLeft;
  return {blocked: r.blocked, apsFired: r.apsFired, eraFired: r.eraFired};
}`
  ]
]);

/* ---------------- engineer.js ---------------- */
patch('js/systems/engineer.js', [
  [
    { marker: 'MTW_ADAPTER.game.engineerClear', what: 'engineerClear' },
    `  let did = false;
  if (cell.mine) { cell.mine = 0; did = true; }
  if (cell.fort > 0) { cell.fort = Math.max(0, cell.fort - 1); did = true; }
  if (!did) { log('该格无障碍', 'lg-sys'); return false; }

  eng.mp -= 1;
  log(\`\${eng.def.name} 破障 (\${c},\${r})\`, 'lg-ok');`,
    `  const res = MTW_ADAPTER.game.engineerClear(MTW_HOST, eng, c, r);
  if (!res.ok) { log(res.reason, 'lg-sys'); return false; }

  cell.mine = res.patches.cell.mine;
  cell.fort = res.patches.cell.fort;
  eng.mp = res.patches.unit.mp;
  log(\`\${eng.def.name} 破障 (\${c},\${r})\`, 'lg-ok');`
  ],
  [
    { marker: 'MTW_ADAPTER.game.engineerMine', what: 'engineerMine' },
    `  const tid = TERRAIN[cell.t].id;
  if (['water','lake','sea'].includes(tid)) { log('无法布雷', 'lg-sys'); return false; }

  mineType = mineType || 3;
  cell.mine = Math.max(cell.mine, mineType);
  eng.mp -= 2;`,
    `  const res = MTW_ADAPTER.game.engineerMine(MTW_HOST, eng, c, r, mineType);
  if (!res.ok) { log(res.reason, 'lg-sys'); return false; }

  cell.mine = res.patches.cell.mine;
  eng.mp = res.patches.unit.mp;`
  ],
  [
    { marker: 'MTW_ADAPTER.game.engineerFortify', what: 'engineerFortify' },
    `  const cell = cellAt(eng.c, eng.r);
  if (cell.fort >= 6) { log('工事已最高', 'lg-sys'); return false; }

  cell.fort = Math.min(6, cell.fort + 1);
  eng.mp -= 2;`,
    `  const cell = cellAt(eng.c, eng.r);
  const res = MTW_ADAPTER.game.engineerFortify(MTW_HOST, eng);
  if (!res.ok) { log(res.reason, 'lg-sys'); return false; }

  cell.fort = res.patches.cell.fort;
  eng.mp = res.patches.unit.mp;`
  ],
  [
    { marker: 'MTW_ADAPTER.game.engineerRepair', what: 'engineerRepair' },
    `  if (eng.mp < 3) { log('MP不足(3)', 'lg-sys'); return false; }
  if (veh.hp >= veh.maxHp) { log('未受损', 'lg-sys'); return false; }

  const heal = Math.min(veh.maxHp - veh.hp, Math.ceil(veh.maxHp * 0.25));
  veh.hp += heal;
  eng.mp -= 3;`,
    `  const res = MTW_ADAPTER.game.engineerRepair(MTW_HOST, eng, veh);
  if (!res.ok) { log(res.reason, 'lg-sys'); return false; }

  const heal = res.heal;
  veh.hp = res.patches.target.hp;
  eng.mp = res.patches.unit.mp;`
  ]
]);

/* ---------------- terrain.js ---------------- */
patch('js/systems/terrain.js', [
  [
    { marker: 'MTW_ADAPTER.game.tileCost', what: 'moveCost' },
    `function moveCost(cell, mob, elevFrom) {
  const t = TERRAIN[cell.t];
  const idx = mob === 'leg' ? 0 : mob === 'wheel' ? 1 : mob === 'track' ? 2 : 3;
  let cost = t.mv[idx];
  if (cost === Infinity || cost === undefined) return Infinity;
  if (elevFrom !== undefined && cell.elev > elevFrom) cost += (cell.elev - elevFrom) * 0.5;
  if (cell.mine) cost += 1;
  if (cell.road && (mob === 'wheel' || mob === 'track')) cost = Math.max(0.3, cost * 0.5);
  return cost;
}`,
    `function moveCost(cell, mob, elevFrom) {
  // 公式在 js/kernel/terrain.js
  return MTW_ADAPTER.game.tileCost(MTW_HOST, cell, mob, elevFrom);
}`
  ]
]);

/* ---------------- elevation.js ---------------- */
patch('js/systems/elevation.js', [
  [
    { marker: 'MTW_ADAPTER.game.demAt', what: 'demAt' },
    `  function demAt(c, r) {
    if (!DEM) return 0;
    const fx = (c + 0.5) / (G.map ? G.map.cols : DEM.cols) * DEM.cols - 0.5;
    const fy = (r + 0.5) / (G.map ? G.map.rows : DEM.rows) * DEM.rows - 0.5;
    const x0 = Math.max(0, Math.min(DEM.cols - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(DEM.rows - 1, Math.floor(fy)));
    const x1 = Math.min(DEM.cols - 1, x0 + 1);
    const y1 = Math.min(DEM.rows - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
    const H = (x, y) => DEM.h[y * DEM.cols + x] || 0;
    const a = H(x0, y0) * (1 - tx) + H(x1, y0) * tx;
    const b = H(x0, y1) * (1 - tx) + H(x1, y1) * tx;
    return a * (1 - ty) + b * ty;
  }`,
    `  function demAt(c, r) {
    // 公式在 js/kernel/elevation.js
    return MTW_ADAPTER.game.demAt(MTW_HOST, c, r);
  }`
  ],
  [
    { marker: 'MTW_ADAPTER.game.cellElevM', what: 'cellElevM' },
    `  function cellElevM(c, r) {
    if (typeof cellAt !== 'function') return 0;
    const cell = cellAt(c, r);
    if (!cell) return 0;
    if (typeof cell.h === 'number') return cell.h;
    if (DEM) return demAt(c, r);
    return (cell.elev || 0) * CFG.LEVEL_M;
  }`,
    `  function cellElevM(c, r) {
    return MTW_ADAPTER.game.cellElevM(MTW_HOST, c, r);
  }`
  ],
  [
    { marker: 'MTW_ADAPTER.game.cellBlockM', what: 'cellBlockM' },
    `  function cellBlockM(c, r) {
    const cell = typeof cellAt === 'function' ? cellAt(c, r) : null;
    if (!cell) return 0;
    const t = TERRAIN[cell.t];
    return (t && t.blk ? t.blk : 0) * CFG.LEVEL_M;
  }`,
    `  function cellBlockM(c, r) {
    return MTW_ADAPTER.game.cellBlockM(MTW_HOST, c, r);
  }`
  ],
  [
    { marker: 'MTW_ADAPTER.game.canopyAtten', what: 'canopyAtten' },
    `  function canopyAtten(c, r, band) {
    const cell = typeof cellAt === 'function' ? cellAt(c, r) : null;
    if (!cell) return 1;
    const t = TERRAIN[cell.t];
    if (!t) return 1;
    const k = CFG.CANOPY[t.id];
    if (!k) return 1;
    // 雷达看的是车体/金属反射，树冠影响小；红外受热遮蔽影响大
    const v = band === 'radar' ? (k.radar || 0) : band === 'IR' ? (k.IR || 0) : (k.vis || 0);
    return 1 - v;
  }`,
    `  function canopyAtten(c, r, band) {
    return MTW_ADAPTER.game.canopyAtten(MTW_HOST, c, r, band);
  }`
  ]
]);

console.log(`\n处理 ${changed} 个文件`);