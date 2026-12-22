/* ============================================================
 * MTSE systems/area-fire.js
 * 区域射击（远程武器 / 曲射武器）
 * 依赖：constants / geometry / state / combat / visibility
 * ============================================================ */
'use strict';

function executeAreaFire(shooter, center, wIndices, mode) {
  if (shooter.rangedUsedThisTurn) return false;
  let anyOk = false;

  const affected = [{c: center.c, r: center.r}, ...hexNeighbors(center.c, center.r)];

  wIndices.forEach(wIdx => {
    const w = shooter.def.weapons[wIdx];
    if (!w) return;
    if (shooter.fired[wIdx] >= 1) { log(`${w.n}: 该武器已攻击`, 'lg-sys'); return; }

    const ammoCost = Math.max(1, Math.round(w.rof));
    if (shooter.ammo[wIdx] < ammoCost) { log(`${w.n}: 弹药不足`, 'lg-sys'); return; }
    if (!canAreaFire(w)) { log(`${w.n}: 无法打击空地`, 'lg-sys'); return; }
    if (w.band && shooter.jammedBands.has(w.band)) { log(`${w.n}: 频段被干扰`, 'lg-ew'); return; }

    const dist = hexDist(shooter, center);
    if (dist > w.r) { log(`${w.n}: 超出射程`, 'lg-sys'); return; }
    if (!isIndirectWeapon(w) && !hasLOS({c: shooter.c, r: shooter.r}, center)) {
      log(`${w.n}: 无视线`, 'lg-sys'); return;
    }
    if (isRangedWeapon(w) && !isCellObserved(center.c, center.r, shooter.side)) {
      log(`${w.n}: 需友军观察`, 'lg-sys'); return;
    }

    shooter.ammo[wIdx] -= ammoCost;
    shooter.fired[wIdx] += 1;
    anyOk = true;
    shooter.rangedUsedThisTurn = true;

    addEffect('muzzle', shooter.c, shooter.r, {dur: 15, color: '#ffd050'});

    // 修复原代码 bug：原代码引用了未定义变量 target，此处用 center 作为瞄准点
    {
      const tw = hexCenter(center.c, center.r, HS);
      const sw = hexCenter(shooter.c, shooter.r, HS);
      const dx = sw.x - tw.x, dy = sw.y - tw.y;
      const len = Math.hypot(dx, dy) || 1;
      shooter.recoil = {
        dx: (dx / len) * 8,
        dy: (dy / len) * 8,
        until: performance.now() + 140
      };
    }

    if (isIndirectWeapon(w)) {
      // 曲射/间瞄：先画一条从炮位抛向目标格的弹道，再在落点爆炸。
      addEffect('shell', center.c, center.r, {
        dur: 18, fromC: shooter.c, fromR: shooter.r, color: '#ffd07a'
      });
      addEffect('explosion', center.c, center.r, {
        dur: 35, size: 1.4, color: '#ff6a20', delay: 15
      });
    } else {
      addEffect('explosion', center.c, center.r, {dur: 35, size: 1.4, color: '#ff6a20'});
    }

    let totalHit = 0, totalKill = 0, suppressCount = 0;

    affected.forEach(ac => {
      const target = unitAt(ac.c, ac.r);
      if (!target || target.dead) return;
      if (target.def.mob === 'air' && !ANTI_AIR_WEAPON_TYPES.includes(w.t)) return;

      const sameSide = target.side === shooter.side;
      const centerBonus = (ac.c === center.c && ac.r === center.r) ? 1.0 : 0.5;
      /* 命中概率：
       *  - 间接火力：按 CEP 表算"弹丸落在该格内"的概率
       *    （ARES/ICRC《Indirect Fire》Table 3.1，见 core/data-cep.js）
       *  - 直射武器面射（机枪压制等）：命中率 × 0.5（未验证）
       */
      let p;
      if (w.fire === 'area' && isIndirectWeapon(w)) {
        // 口径：优先取武器数据；老表里名称不含 mm 的（如 GMLRS）按类型兜底
        const cal = w.caliber || (w.t === 'mlrs' ? 227 : w.t === 'mortar' ? 120 : w.t === 'howitzer' ? 155 : 0);
        const rangeM = hexDist(shooter, center) * 100;
        let cep = (typeof cepFor === 'function') ? cepFor(cal, rangeM, w.t, w.n) : 100;
        /* 修正射击（ARES/ICRC《Indirect Fire》第 4 章）：
         *  - 观察员看到弹着后按 800/400/200/100/50 m 档位逐次修正（successive bracketing）；
         *  - 系统误差在后续齐射中被大部分补偿，随机误差仍在；
         *  - 这里用"每修正一次误差减半、最多三次、下限 0.25"近似。 */
        const adjustKey = center.c + ',' + center.r;
        const adj = (shooter._artyAdjust && shooter._artyAdjust.key === adjustKey) ? shooter._artyAdjust.n : 0;
        if (adj > 0) cep = cep * Math.max(0.25, Math.pow(0.5, adj));
        const distM = (ac.c === center.c && ac.r === center.r) ? 0 : 100;
        /* 目标体积修正：不再用"落入 100 m 格"判命中，
           而用弹丸杀伤半径 R（由 ARES 破片杀伤面积换算）判"落在目标附近"。
           装甲目标 R × 0.35（破片难穿甲，未验证）。 */
        const isArmoredTarget = ['ARM', 'IFV', 'APC'].includes(target.def.cat);
        const R = (typeof lethalRadius === 'function') ? lethalRadius(cal, isArmoredTarget) : 15;
        p = (typeof pLandOnTarget === 'function') ? pLandOnTarget(cep, distM, R) : 0.02;
        /* 火箭炮按"齐射"结算：单发 CEP 很大（359 m），但一次打出去是一整组。
           管数按车型（未验证）：HIMARS 6 管、M270/BM-30/Tornado 12 管、其余按 6。 */
        const salvo = /himars|m142/i.test(String(w.n)) ? 6
          : /m270|mlrs|bm-30|smerch|tornado|puls|rm-70/i.test(String(w.n)) ? 12
            : (w.t === 'mlrs' ? 6 : 1);
        if (salvo > 1) p = 1 - Math.pow(1 - p, salvo);
      } else {
        p = hitChance(shooter, target, w, hexDist(shooter, ac)) * centerBonus * 0.5;
      }

      let dbgRec = null;
      if (typeof MTSE_AF_DEBUG !== 'undefined' && MTSE_AF_DEBUG) {
        dbgRec = { w: w.n, t: w.t, fire: w.fire, dist: hexDist(shooter, ac), p: +p.toFixed(4), hit: false, dmg: 0 };
        MTSE_AF_DEBUG.push(dbgRec);
      }

      const landed = Math.random() < p;
      if (landed) {
        totalHit++;
        const isSoft = ['INF','SF','RECON'].includes(target.def.cat) && target.def.armor.f < 20;
        // [F8 修正] 补齐受击面参数：原来只传 3 个参数，armorAt 永远落到"后甲兜底"分支
        const isTop  = w.top === 1 || isIndirectWeapon(w);     // 曲射/攻顶武器打顶甲
        const facing = isTop ? 'front'
                             : getHitFacing(target, {c: shooter.c, r: shooter.r});
        const prot   = applyProtection(target, w, 1);          // 区域火力同样吃 APS/ERA
        let dmg = (prot.blocked > 0) ? 0
                                     : computeDamage(w, target, isSoft, facing, isTop);
        if (sameSide) dmg *= 0.3;
        if (dbgRec) { dbgRec.hit = true; dbgRec.dmg = +dmg.toFixed(3); }
        target.hp -= dmg;
        if (target.hp <= 0) {
          target.dead = true;
          target.morale = 0;
          totalKill++;
          spawnWreck(target);
        }
      }

      /* 压制增量（第 1 步标定，全部未验证）：
       * 现有压制刻度的上限是 20，等价于设计文档的 100，所以按 1:5 换算：
       *   命中 +7（= 设计文档的 35/100）、近失 +3（= 15/100）；
       *   直射面射（机枪压制）仍用 2~5 的旧式。
       * 目的：单门炮持续射击 4~5 回合可把目标压到 60/100 以上。 */
      let supAdd;
      if (w.fire === 'area' && isIndirectWeapon(w)) {
        supAdd = (landed ? 8 : 4) * centerBonus;
      } else {
        supAdd = (2 + (w.sup || 0) * 2 + (w.pen > 50 ? 1 : 0)) * centerBonus;
      }
      if (mode === 'suppress') supAdd *= 1.6;
      target.sup = clamp(target.sup + supAdd, 0, 20);
      target.morale = clamp(target.morale - 0.25 * centerBonus * (mode === 'suppress' ? 1.4 : 1), 1, 10);
      suppressCount++;
    });

    /* 修正射击状态（ARES/ICRC §4）：观察到弹着但未命中 → 记一次修正；
       命中（达成效力射）或换成另一格 → 归零。最多累积 3 次。 */
    if (w.fire === 'area' && isIndirectWeapon(w)) {
      const key = center.c + ',' + center.r;
      const observed = (typeof isCellObserved === 'function')
        ? isCellObserved(center.c, center.r, shooter.side) : false;
      if (totalHit > 0 || !observed) {
        shooter._artyAdjust = null;
      } else {
        const prev = (shooter._artyAdjust && shooter._artyAdjust.key === key) ? shooter._artyAdjust.n : 0;
        shooter._artyAdjust = { key, n: Math.min(3, prev + 1) };
      }
    }

    log(
      `${mode === 'suppress' ? '[压制]' : '[区域射击]'} ${shooter.def.name} ${w.n} 轰击 (${center.c},${center.r}) 命中${totalHit} 压制${suppressCount}${totalKill ? ' 摧毁' + totalKill : ''}`,
      'lg-ranged'
    );

    if (typeof triggerCounterBattery === 'function') {
      triggerCounterBattery(shooter.side, shooter.c, shooter.r, shooter.uid);
    }
  });

  if (anyOk) { recalcVisibility(); updateUI(); }
  return anyOk;
}