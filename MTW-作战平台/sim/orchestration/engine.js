/* ============================================================
 * 编排层：步进引擎
 *
 * 一个 dt 内做四件事，顺序固定：
 *   1) 推进模拟时间
 *   2) 压制按时间衰减（与回合无关）
 *   3) 执行到期事件（射击、机动、其他）
 *   4) 采样指标
 *
 * 规则只在这里，物理只在内核层，展示只在表现层。
 * ============================================================ */
'use strict';
const { decaySuppression } = require('./world.js');
const supMath = require('../kernel/suppression.js');

function createEngine(o) {
  const world = o.world;
  const kernel = o.kernel;
  const scheduler = o.scheduler;
  const metrics = o.metrics;

  /* 同一 tick 内的效果先入队，tick 结束后统一应用（快照语义）。
     这样两个炮位同时打同一目标时，都对着 tick 开始时的状态结算。 */
  let pending = [];

  function queueEffect(e) { pending.push(e); }

  function applyPending() {
    if (!pending.length) return;
    for (const e of pending) {
      const t = world.units.find(u => u.uid === e.target);
      if (!t || !t.alive) continue;
      if (e.dmg > 0) {
        t.hp -= e.dmg;
        if (t.hp <= 0) { t.hp = 0; t.alive = false; }
      }
      if (e.supAdd > 0) t.sup = supMath.addSuppression(t.sup, e.supAdd, world.supMax);
    }
    pending = [];
  }

  /* 间接火力一次齐射：命中概率用 CEP + 杀伤半径，伤害用内核 computeDamage */
  function fireSalvo(shooter, target, weapon) {
    if (!shooter.alive || !target.alive) return;
    const cal = weapon.caliber || (weapon.t === 'mlrs' ? 227 : weapon.t === 'mortar' ? 120 : weapon.t === 'howitzer' ? 155 : 0);
    const rangeM = kernel.hexDist(shooter, target) * 100;
    const cep = kernel.cepFor(cal, rangeM, weapon.t, weapon.n);
    const armored = !['INF', 'SF', 'RECON'].includes(target.def.cat);
    const R = kernel.lethalRadius(cal, armored);
    const p = kernel.pLandOnTarget(cep, 0, R);

    shooter.shots++;
    const hit = kernel.random() < p;
    const dmg = hit ? kernel.damage(weapon, target.def, true) : 0;
    if (hit) shooter.hits++;

    queueEffect({ target: target.uid, dmg, supAdd: hit ? 8 : 4 });
    metrics.onSalvo({ t: world.t, shooter: shooter.uid, target: target.uid, p, hit, dmg,
      sup: target.sup, supAdd: hit ? 8 : 4 });
  }

  /** 找到某单位指定类型的武器 */
  function pickWeapon(unit, weaponType) {
    return unit.def.weapons.find(w => w.t === weaponType) || unit.def.weapons[0];
  }

  /** 按场景里的火力计划排事件 */
  function schedulePlan(plan) {
    for (const f of plan.fires || []) {
      const shooter = world.units.find(u => u.uid === f.shooter);
      const target = world.units.find(u => u.uid === f.target);
      if (!shooter || !target) continue;
      const weapon = pickWeapon(shooter, f.weaponType);
      for (let at = 0; at <= f.until; at += f.interval) {
        scheduler.push(at, () => fireSalvo(shooter, target, weapon), 'fire');
      }
    }
  }

  function step(dt) {
    world.t += dt;
    decaySuppression(world, dt);

    const due = scheduler.due(world.t);
    for (const ev of due) {
      try { ev.fn(world); } catch (e) { world.log.push('event failed: ' + e.message); }
    }
    applyPending();   // 快照语义：本 tick 的效果统一写回

    metrics.sample(world, dt);
    return due.length;
  }

  function run(durationS, dt) {
    dt = dt || 1;
    for (let t = 0; t < durationS; t += dt) step(dt);
    return world;
  }

  return { world, kernel, scheduler, metrics, step, run, schedulePlan, fireSalvo };
}

module.exports = { createEngine };
