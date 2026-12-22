/* ============================================================
 * MTSE systems/combat.js
 * 命中率 / 装甲 / 防护 / 伤害 / 单次射击结算
 * 依赖：constants / geometry / state / data-units
 * ============================================================ */
'use strict';

/* ---------- 命中率 ---------- */
function hitChance(shooter, target, w, dist) {
  // 公式在 js/kernel/gunnery.js；这里只负责把游戏对象递过去
  return MTSE_ADAPTER.game.hitChance(MTSE_HOST, shooter, target, w, dist);
}

/* ---------- 装甲计算 ----------
 * 五面装甲全部取自单位数据 armor.{f,s,t,b}；附加装甲（addArmor）只叠加在正面与侧面 ——
 * 数据只描述"车体/炮塔加装"，没有顶/底加装的信息，不再按 0.5 折算。
 * 后部没有独立数据，取侧甲，不打 0.8 的折扣；底部用 armor.b（U() 里缺省按顶甲 45% 录入）。
 *
 * 爆反（era>0）按 js/kernel/armor.js 的 ERA_EQUIV 加等效厚度：正面/侧面/顶部覆盖，
 * 对破甲弹与动能弹分别取不同等效值（Kontakt-5：600 / 250 mm）。
 */
function eraEqOf(target, threat) {
  const lv = Math.min(3, Math.max(0, target.def.era || 0));
  // 开关：armor.era_equiv 关闭时退回"无爆反"基线
  const FL = (typeof MTSE_KERNEL !== 'undefined' && MTSE_KERNEL.flags) || null;
  if (FL && typeof FL.get === 'function' && !FL.get('armor.era_equiv')) return 0;
  const K = typeof MTSE_KERNEL !== 'undefined' && MTSE_KERNEL.armor;
  if (K && typeof K.eraEquivalent === 'function') return K.eraEquivalent(lv, threat);
  const T = {1: {chem: 400, kin: 0}, 2: {chem: 600, kin: 250}, 3: {chem: 600, kin: 250}};
  const row = T[lv];
  return row ? row[threat === 'chem' ? 'chem' : 'kin'] : 0;
}

function armorAt(target, facing, isTop, threat, noEra) {
  // 试验版（方案 D）：默认用分层反推后的数值；开关关掉则回退到 armorLegacy 的旧值
  let armor = target.def.armor;
  let add = target.def.addArmor || 0;
  const FL = (typeof MTSE_KERNEL !== 'undefined' && MTSE_KERNEL.flags) || null;
  const trialOn = !FL || typeof FL.get !== 'function' || FL.get('armor.layer_trial');
  const L = target.def.armorLegacy;
  if (!trialOn && L) {
    armor = { f: L[0], s: L[1], t: L[2], b: L[3] };
    add = target.def.legacyAddArmor || 0;
  }
  const A = armor;
  const t = threat === 'chem' ? 'chem' : 'kin';
  const era = noEra ? 0 : eraEqOf(target, t);
  // 侧面拆分（开关 armor.side_split，且两个分量都已标定时生效；否则用合成的 A.s）
  let sideArm = A.s;
  const splitOn = FL && typeof FL.get === 'function' && FL.get('armor.side_split');
  const splitReady = splitOn && target.def.sideHull != null && target.def.sideTurret != null;
  if (splitReady) {
    // 拆分数是"含附加与爆反的等效值"（公开口径即如此），因此不再叠加 add/era
    sideArm = Math.round((target.def.sideHull + target.def.sideTurret) / 2);
    if (isTop || facing === 'top') return A.t + era;
    if (facing === 'front') return A.f + add + era;
    return sideArm;
  }
  if (isTop || facing === 'top') return A.t + era;
  if (facing === 'front') return A.f + add + era;
  if (facing === 'side')  return sideArm + add + era;
  if (facing === 'rear')  return sideArm;              // 爆反不覆盖尾部
  if (facing === 'belly') return A.b !== undefined ? A.b : A.t;
  return sideArm + add + era;
}

/* ---------- 单位世界坐标（米，z 向上）---------- */
/* 三维法线命中判定需要真实高差：上坡打下来会命中顶甲，反之打底甲 */
function unitWorldPos(u) {
  const HM = (window.MTSE_BAL && MTSE_BAL.CFG.HEX_M) || 100;
  const LM = (window.MTSE_BAL && MTSE_BAL.CFG.LEVEL_M) || 20;
  const p = hexCenter(u.c, u.r, 1);
  const ground = (typeof cellElevM === 'function') ? cellElevM(u.c, u.r) : cellHeight(u.c, u.r) * LM;
  let z = ground;
  if (u.def.mob === 'air') z += (u.altitude || u.def.altitude || 500);
  else z += (['ARM','IFV','APC','NAV'].includes(u.def.cat) ? 1.8 : 1.2);
  return { x: p.x * HM, y: p.y * HM, z };
}

/* ---------- 主动防护（APS / ERA） ---------- */
/* 返回 { blocked, apsFired, eraFired }；blocked = 被拦下的命中数（0 或 hits） */
function applyProtection(target, w, hits) {
  // 公式在 js/kernel/gunnery.js；拦截弹消耗由这里写回
  const r = MTSE_ADAPTER.game.applyProtection(MTSE_HOST, target, w, hits, Math.random);
  if (r.apsFired) target.apsShots = r.apsShotsLeft;
  return {blocked: r.blocked, apsFired: r.apsFired, eraFired: r.eraFired};
}

/* ---------- 伤害计算 ---------- */
function computeDamage(w, target, isSoft, hitFacing, isTop) {
  if (isSoft) {
    switch (w.t) {
      case 'howitzer': case 'mortar': case 'mlrs': return rnd(2.4, 4.5);
      case 'cannon':   case 'atgm':   case 'drone': return rnd(1.8, 3.6);
      case 'rpg':       return rnd(1.5, 3.0);
      case 'autocannon':return rnd(1.0, 2.2);
      case 'mg':        return rnd(0.8, 1.8);
      case 'sniper':    return rnd(0.8, 1.6);
      default:          return rnd(0.6, 1.6);
    }
  }

  const isChemW = (w.t === 'rpg' || w.t === 'atgm') || /HEAT|HESH|破甲|碎甲/.test(String(w.n || ''));
  const arm = armorAt(target, hitFacing, isTop, isChemW ? 'chem' : 'kin');
  let baseDmg;
  if (w.pen >= arm * 1.1)      baseDmg = rnd(2.2, 4.2);
  else if (w.pen >= arm * 0.6) baseDmg = rnd(0.6, 1.6);
  else                          baseDmg = 0;   // 未击穿不再扣血：跳弹只产生压制，不产生毁伤

  if (['mg','autocannon'].includes(w.t) && w.pen < arm * 1.1) {
    const ratio = w.pen / Math.max(1, arm);
    if (ratio < 0.5)      baseDmg *= 0.05;
    else if (ratio < 1.0) baseDmg *= 0.2;
  }
  return baseDmg;
}

/* ---------- 单次射击结算 ---------- */
function resolveShot(shooter, target, wIdx, mode) {
  const w = shooter.def.weapons[wIdx];
  const dist = hexDist(shooter, target);

  if (dist > w.r) return {ok: false, msg: '超出射程'};
  if (!hasLOS(shooter, target)) return {ok: false, msg: '无视线'};
  if (shooter.fired[wIdx] >= 1) return {ok: false, msg: '该武器本回合已攻击'};
  // [F6 修正] 主炮一回合只能开一炮：多弹种改装后有 2~3 个 cannon 槽，否则会一回合全打出去
  if (w.t === 'cannon' && (shooter.mainGunFired || shooter.reload > 0))
    return {ok: false, msg: shooter.reload > 0 ? `主炮装填中（${shooter.reload} 回合）` : '主炮本回合已射击'};

  const ammoCost = Math.max(1, Math.round(w.rof));
  if (shooter.ammo[wIdx] < ammoCost) return {ok: false, msg: '弹药不足'};
  if (w.band && shooter.jammedBands.has(w.band)) return {ok: false, msg: `${w.n} 频段被干扰`};
  if (target.def.mob === 'air' && !canEngageAir(w)) return {ok: false, msg: `${w.n} 无法攻击空中目标`};

  shooter.ammo[wIdx] -= ammoCost;
  shooter.fired[wIdx] += 1;
  if (w.t === 'cannon') {
    shooter.mainGunFired = true;                       // 主炮标记（每回合由 turn.js 重置）
    // 装填时间：装填手伤亡 / 火炮损毁 → 主炮多空一拍
    shooter.reload = (window.MTSE_BAL ? MTSE_BAL.reloadTurns(shooter) : 1);
  }

  const p = hitChance(shooter, target, w, dist);
  const isSoft = ['INF','SF','RECON'].includes(target.def.cat) && target.def.armor.f < 20;

  /* 三维法线命中判定：由来袭方向与车体朝向算出命中面（正/侧/后/顶/底）与真实入射角 */
  let geom = null, hitFacing, isTop = false;
  if (window.MTSE_BAL && typeof unitWorldPos === 'function') {
    geom = MTSE_BAL.hitGeometry(unitWorldPos(target), unitWorldPos(shooter), target.facing,
      { forceFace: (w.top === 1 || isIndirectWeapon(w)) ? 'top' : null });
    hitFacing = geom.face;
    isTop = geom.face === 'top';
  } else {
    hitFacing = 'front';
    if (w.top === 1 || ['mortar','howitzer','mlrs'].includes(w.t)) isTop = true;
    else hitFacing = getHitFacing(target, shooter);
  }

  const arm = armorAt(target, hitFacing, isTop);
  const hits = Math.random() < p ? 1 : 0;
  const prot = applyProtection(target, w, hits);
  const effectiveHits = hits - prot.blocked;

  if (effectiveHits > 0) {
    // geom 传入第六参数：tank-damage 用它走分层装甲 + 转正 + 跳弹
    const dmg = computeDamage(w, target, isSoft, hitFacing, isTop, geom);
    target.hp -= dmg;
  }

  const baseSup = (effectiveHits > 0 ? 3.5 : 1.4) * (1 + (w.pen > 50 ? 0.5 : 0)) * (1 + (w.sup || 0) * 0.5);
  target.sup = clamp(target.sup + baseSup, 0, 20);
  if (effectiveHits > 0) target.morale = clamp(target.morale - rnd(0.2, 0.7) * effectiveHits, 1, 10);
  if (mode === 'suppress') target.sup = clamp(target.sup + effectiveHits * 2, 0, 20);

  if (target.hp <= 0) { target.dead = true; target.morale = 0; }
  shooter.sup = clamp(shooter.sup + 0.3, 0, 20);

  if ((isIndirectWeapon(w) || isRangedWeapon(w)) && typeof triggerCounterBattery === 'function') {
    triggerCounterBattery(shooter.side, shooter.c, shooter.r, shooter.uid);
  }

  return {
    ok: true, hits, blocked: prot.blocked, apsFired: prot.apsFired, eraFired: prot.eraFired,
    kills: target.dead ? 1 : 0, shots: 1, p, dist, w,
    effectiveHits, hitFacing, isTop, armor: arm
  };
}
/* ---------- 射击指令执行（补充缺失的 orderFire） ---------- */
function orderFire(shooter, target, wIndices, mode) {
  if (!shooter || !target || shooter.dead || target.dead) return;

  let anyAction = false;
  wIndices.forEach(wIdx => {
    const w = shooter.def.weapons[wIdx];
    if (!w) return;

    // 3D 动画主角：把本次射击目标交给炮塔转向（纯视觉，不影响结算）。
    if (window.MTSE_3D && window.MTSE_3D.notifyAttack) {
      try { window.MTSE_3D.notifyAttack(shooter, target); } catch (e) {}
    }

    // 播放开火特效
    const indirect = isIndirectWeapon(w);
    addEffect('muzzle', shooter.c, shooter.r, {dur: 10, color: '#ffcc44'});
    if (!indirect) {
      addEffect('tracer', target.c, target.r, {dur: 15, ox: shooter.c - target.c, oy: shooter.r - target.r});
    } else {
      addEffect('shell', target.c, target.r, {
        dur: 18, fromC: shooter.c, fromR: shooter.r, color: '#ffd07a'
      });
    }

    // 调用战斗结算
    const res = resolveShot(shooter, target, wIdx, mode);
    if (res.ok) {
      anyAction = true;
      if (res.effectiveHits > 0) {
        addEffect('hit', target.c, target.r, {dur: 20, delay: indirect ? 13 : 0});
      }
      if (target.dead) {
        spawnWreck(target);
        log(`💀 ${shooter.def.name} 摧毁了 ${target.def.name}`, 'lg-hit');
      } else if (res.blocked > 0) {
        // [F9 修正] 被 APS/ERA 拦下的不再显示成"未命中"
        log(`🛡 ${target.def.name} ${res.apsFired ? 'APS' : 'ERA'} 拦截了 ${w.n}`, 'lg-aps');
      } else if (res.effectiveHits > 0) {
        log(`🎯 ${shooter.def.name} ${w.n} 命中 ${target.def.name}`, 'lg-ok');
      } else {
        log(`${shooter.def.name} ${w.n} 未命中 ${target.def.name}`, 'lg-sys');
      }
    }
  });

  if (anyAction) {
    recalcVisibility();
    updateUI();
    draw();
  }
}