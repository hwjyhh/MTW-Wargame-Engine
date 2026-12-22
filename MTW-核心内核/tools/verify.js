#!/usr/bin/env node
/* ============================================================
 * verify.js —— 内核单元测试（console.assert），零外部依赖
 *
 * 重点验证四条硬约束：
 *   1. 无全局依赖：模块只吃参数
 *   2. 无副作用：入参冻结后调用不报错，入参值不变
 *   3. 结果通过 return 返回新对象
 *   4. 随机数注入 → 结果可复现
 * ============================================================ */
'use strict';

const K = {
  types: require('../js/kernel/types.js'),
  hexgeo: require('../js/kernel/hexgeo.js'),
  armor: require('../js/kernel/armor.js'),
  los: require('../js/kernel/los.js'),
  pathfind: require('../js/kernel/pathfind.js'),
  movecost: require('../js/kernel/movecost.js'),
  gunnery: require('../js/kernel/gunnery.js'),
  spotting: require('../js/kernel/spotting.js'),
  missile: require('../js/kernel/missile.js'),
  areaFire: require('../js/kernel/area-fire.js'),
  engineer: require('../js/kernel/engineer.js'),
  terrain: require('../js/kernel/terrain.js'),
  ballistics: require('../js/kernel/ballistics.js'),
  elevation: require('../js/kernel/elevation.js')
};
const { createEventBus } = require('../js/state/eventbus.js');
const { createStore } = require('../js/state/store.js');

let pass = 0, fail = 0;
const orig = console.assert.bind(console);
console.assert = function (cond, ...msg) {
  if (cond) { pass++; orig(true, ...msg); }
  else { fail++; orig(cond, ...msg); }
};
const T = (name) => console.log('\n--- ' + name + ' ---');

/* ============ 1. 装甲结算 ============ */
T('armor.resolveHit');
{
  const face = K.types.makeArmorFace(1000, 550, 450, 200);
  const opt = K.types.makeArmorOption({ addArmor: 150, era: 2, spall: true });
  const geom = K.types.makeHitGeom('front', 30, 1 / Math.cos(30 * Math.PI / 180), 0);

  const r1 = K.armor.resolveHit({
    projectile: K.types.makeProjectile('APFSDS', 600, 120),
    face, opt, geom, rng: K.types.constantRng(0.5)
  });
  console.log(`  APFSDS: 视厚 ${r1.thickness.toFixed(0)} 有效 ${r1.thicknessEff.toFixed(0)} 穿深 ${r1.penEff.toFixed(0)} 档 ${r1.tier} 剩余 ${r1.residual.toFixed(0)}`);
  console.assert(r1.thicknessEff > 0 && r1.thicknessEff < r1.thickness, '爆反对动能只削一点，有效视厚应小于名义视厚');
  console.assert(r1.layers.length >= 3, '应当分成 爆反/复合/钢 三层以上');
  console.assert(r1.layers[0].kind === 'era', '第一层必须是爆反');

  // 同一个目标打 HEAT：爆反对化学能满效率
  const r2 = K.armor.resolveHit({
    projectile: K.types.makeProjectile('HEAT', 1200, 125),
    face, opt, geom, rng: K.types.constantRng(0.5)
  });
  console.log(`  HEAT  : 有效 ${r2.thicknessEff.toFixed(0)} 档 ${r2.tier} 剩余 ${r2.residual.toFixed(0)}`);
  console.assert(r2.layers[0].mm === r1.layers[0].mm, '同一面同一装药，爆反厚度应一致');
  console.assert(r1.stoppedBy !== null || r2.residual !== r1.residual, '动能弹与化学能弹的穿透结果不应完全相同');

  // 关掉分层 → 单层钢
  const r3 = K.armor.resolveHit({
    projectile: K.types.makeProjectile('APFSDS', 600, 120),
    face, opt, geom, flags: { layers: false }, rng: K.types.constantRng(0.5)
  });
  console.assert(r3.layers.length === 1 && r3.layers[0].kind === 'steel', '关分层后应只剩一层钢');
  console.assert(Math.abs(r3.thicknessEff - r3.thickness) < 1e-6, '关分层后有效视厚 = 名义视厚');

  // 关几何 → 固定 30°
  const r4 = K.armor.resolveHit({
    projectile: K.types.makeProjectile('APFSDS', 600, 120),
    face, opt, geom: K.types.makeHitGeom('front', 60, 1 / Math.cos(60 * Math.PI / 180), 0),
    flags: { geom3d: false }, rng: K.types.constantRng(0.5)
  });
  console.assert(Math.abs(r4.geom.thetaDeg - 30) < 1e-6, '关几何后入射角应退回固定 30°');
}

/* ============ 2. 无副作用 / 确定性 ============ */
T('purity & determinism');
{
  const face = K.types.makeArmorFace(800, 400, 300, 150);
  const opt = K.types.makeArmorOption({ addArmor: 100, era: 1 });
  const geom = K.types.makeHitGeom('side', 20, 1 / Math.cos(20 * Math.PI / 180), 0);
  const input = {
    projectile: K.types.makeProjectile('AP', 500, 100),
    face, opt, geom, rng: K.types.constantRng(0.3)
  };
  const before = JSON.stringify(input);
  const a = K.armor.resolveHit(input);
  console.assert(JSON.stringify(input) === before, '调用后入参不能被修改');
  console.assert(a !== input, '必须返回新对象');
  console.assert(Object.isFrozen(face), '入参是用 makeArmorFace 造的冻结结构');

  // 同 seed 两次结果完全一致
  const mk = () => K.armor.resolveHit({
    projectile: K.types.makeProjectile('APFSDS', 700, 125),
    face, opt, geom, rng: K.types.mulberry32(42)
  });
  const x = mk(), y = mk();
  console.assert(x.dmg === y.dmg && x.part === y.part, '同一种子的随机数应给出完全相同的结果');
}

/* ============ 3. 跳弹 ============ */
T('ricochet');
{
  const face = K.types.makeArmorFace(120, 80, 40, 30);
  const opt = K.types.makeArmorOption({});
  const steep = K.types.makeHitGeom('front', 85, 1 / Math.cos(85 * Math.PI / 180), 0);
  const r = K.armor.resolveHit({
    projectile: K.types.makeProjectile('AP', 400, 90),
    face, opt, geom: steep, rng: K.types.constantRng(0.01)
  });
  console.log(`  85° 掠射：跳弹=${r.ricochet} 概率=${r.ricochetProb.toFixed(2)} 理由=${r.ricochetReason}`);
  console.assert(r.ricochet === true, '85° 入射 + 小随机数应当跳弹');
  console.assert(r.tier === 'ricochet' && r.dmg === 0, '跳弹时伤害必须为 0');

  const heat = K.armor.resolveHit({
    projectile: K.types.makeProjectile('HEAT', 400, 90),
    face, opt, geom: steep, rng: K.types.constantRng(0.01)
  });
  console.assert(heat.ricochet === false, 'HEAT 引信起爆，永不跳弹');
}

/* ============ 4. 六角几何 ============ */
T('hexgeo');
{
  const c0 = K.hexgeo.hexCenter(0, 0, 30);
  const c1 = K.hexgeo.hexCenter(1, 0, 30);
  console.assert(Math.abs(c1.x - c0.x - 30 * Math.sqrt(3)) < 1e-6, '相邻列中心距应为 √3·size');
  console.assert(Math.abs(K.hexgeo.hexDistance({ c: 0, r: 0 }, { c: 2, r: 0 }) - 2) < 1e-6, '直线两格距离为 2');

  const n = K.hexgeo.faceNormal(0, 'front');
  console.assert(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-9, '面法线必须是单位向量');

  // 从正上方俯冲 → 顶甲
  const g = K.hexgeo.hitGeometry({ x: 0, y: 0, z: 1.2 }, { x: 10, y: 0, z: 60 }, 0, {});
  console.log(`  俯冲 80°：面=${g.face} 入射角=${g.thetaDeg.toFixed(1)}°`);
  console.assert(g.face === 'top', '大俯角命中应判顶甲');
  console.assert(g.thetaDeg < 30, '顶甲的正对入射角应较小（约等于偏离法线的角度）');
}

/* ============ 5. 视线 ============ */
T('los');
{
  const cols = 20, rows = 5;
  const flat = new Array(cols * rows).fill(100);
  const field = K.types.makeTerrainField(cols, rows, flat, 100);
  const r1 = K.los.visible(field, { c: 0, r: 2 }, { c: 10, r: 2 }, { hA: 100, hB: 100 });
  console.assert(r1.visible === true, '平地应通视');

  // 中间加一道 50 m 山脊
  const hilly = flat.slice();
  for (let r = 0; r < rows; r++) hilly[r * cols + 7] = 160;
  const field2 = K.types.makeTerrainField(cols, rows, hilly, 100);
  const r2 = K.los.visible(field2, { c: 0, r: 2 }, { c: 10, r: 2 }, { hA: 100, hB: 100 });
  console.log(`  中间 60 m 山脊：可见=${r2.visible} 挡在=${JSON.stringify(r2.blockedAt)}`);
  console.assert(r2.visible === false, '中间有高山脊时不应通视');
  console.assert(r2.blockedAt && r2.blockedAt.c === 7, '遮挡点应落在山脊那列');

  // 观察者站高 100 m → 可以越过
  const r3 = K.los.visible(field2, { c: 0, r: 2 }, { c: 10, r: 2 }, { hA: 320, hB: 100 });
  console.assert(r3.visible === true, '站在 320 m 高地应能越过 160 m 山脊看到目标');
}

/* ============ 6. 寻路 ============ */
T('pathfind');
{
  const grid = { cols: 10, rows: 10 };
  const flatCost = () => 1;
  const r1 = K.pathfind.astar(grid, { c: 0, r: 0 }, { c: 5, r: 0 }, flatCost);
  console.assert(r1.found === true, '空旷地必须能找到路');
  console.assert(Math.abs(r1.cost - 5) < 1e-9, `最短路代价应为 5，实际 ${r1.cost}`);
  console.assert(r1.path.length === 6, '路径应含起点与终点共 6 格');

  // 前 6 列 r>=1 不可走 → 必须绕
  // c1..c4 且 r>=1 不可走：必须绕到右边再下来
  const wall = (from, to) => (to.c >= 1 && to.c <= 4 && to.r >= 1) ? Infinity : 1;
  const r2 = K.pathfind.astar(grid, { c: 0, r: 0 }, { c: 5, r: 2 }, wall);
  console.log(`  绕墙：找到=${r2.found} 代价=${r2.cost} 展开=${r2.expanded} 步数=${r2.path.length}`);
  console.assert(r2.found === true, '有墙但能绕过去时必须找到路');
  console.assert(r2.cost > 5, '绕路代价必然大于直线');
  console.assert(r2.path.every(p => !(p.c >= 1 && p.c <= 4 && p.r >= 1)), '路径不能穿墙');

  // 全封死 → 找不到
  const box = (from, to) => (to.c === 5 && to.r === 5) ? 1 : (Math.abs(to.c - 5) <= 1 && Math.abs(to.r - 5) <= 1 && (to.c !== 5 || to.r !== 5)) ? Infinity : 1;
  const r3 = K.pathfind.astar(grid, { c: 5, r: 5 }, { c: 0, r: 0 }, box);
  console.assert(r3.found === false, '被完全包围时应当找不到路');
  console.assert(r3.cost === Infinity, '找不到路时代价应为 Infinity');
}

/* ============ 7. 机动代价 ============ */
T('movecost');
{
  const up = K.movecost.slopeCost(100, 120, 100, K.movecost.MOB.track);
  const down = K.movecost.slopeCost(120, 100, 100, K.movecost.MOB.track);
  const flat = K.movecost.slopeCost(100, 100, 100, K.movecost.MOB.track);
  console.log(`  履带 上坡20m=${up.toFixed(2)} 平地=${flat.toFixed(2)} 下坡=${down.toFixed(2)}`);
  console.assert(up > flat, '上坡应更贵');
  console.assert(down < flat, '下坡应更便宜');
  const cliff = K.movecost.slopeCost(100, 200, 100, K.movecost.MOB.wheel);
  console.assert(cliff === Infinity, '轮式车 100% 坡必须不可通行');
  const air = K.movecost.slopeCost(100, 200, 100, K.movecost.MOB.air);
  console.assert(air === 1, '空中单位不受坡度影响');
}

/* ============ 8. 事件总线 ============ */
T('eventbus');
{
  const bus = createEventBus();
  let got = 0, payload = null;
  const off = bus.on('x', p => { got++; payload = p; });
  bus.emit('x', { v: 1 });
  console.assert(got === 1 && payload.v === 1, '订阅后应收到事件与载荷');
  off();
  bus.emit('x', { v: 2 });
  console.assert(got === 1, '注销后不应再收到');

  let onceCount = 0;
  bus.once('y', () => onceCount++);
  bus.emit('y'); bus.emit('y');
  console.assert(onceCount === 1, 'once 只应触发一次');

  // 一个监听器抛错不影响其它监听器
  const bus2 = createEventBus();
  let ok = 0;
  bus2.on('z', () => { throw new Error('boom'); });
  bus2.on('z', () => ok++);
  const n = bus2.emit('z');
  console.assert(ok === 1 && n === 1, '单个监听器出错不应中断其余监听器');
}

/* ============ 9. 状态容器 ============ */
T('store');
{
  const bus = createEventBus();
  const st = createStore({ turn: 1, units: [] }, { bus });
  let seen = null;
  st.subscribe((s) => { seen = s; });

  const s2 = st.dispatch({ type: 'inc', patch: { turn: 2 } });
  console.assert(seen && seen.turn === 2, '订阅者应收到新状态');
  console.assert(st.getState().turn === 2, 'getState 应反映最新值');
  console.assert(Object.isFrozen(st.getState()), '状态必须冻结');
  console.assert(Object.isFrozen(s2.units), '嵌套结构也要冻结（防止偷偷 push）');

  let threw = false;
  try { st.getState().turn = 99; } catch (e) { threw = true; }
  console.assert(st.getState().turn === 2, '冻结状态下赋值不能生效（严格模式会抛错）');

  let events = 0;
  bus.on('state:changed', () => events++);
  st.setSlice('turn', 3);
  console.assert(events === 1, '每次变化应只发一次 state:changed');
  console.assert(st.getState().turn === 3, 'setSlice 应更新对应字段');
}

/* ============ 10. 命中率 / 主动防护 ============ */
T('gunnery');
{
  const G = K.gunnery;
  const base = {
    shooter: { training: 6, sup: 0, morale: 40, stance: 'move', jamming: 0, side: 'blue' },
    target: { c: 1, r: 1, cat: 'ARM', mob: 'track', stance: 'move', dugIn: 0, moved: 0, moving: false, pulseStunned: 0, jamming: 0, decoyActive: false, ew: { decoy: 0 } },
    weapon: { t: 'cannon', acc: 0.45, r: 6, guid: 0 },
    terrain: { cov: 0, con: 0, fort: 0 },
    ctx: { dist: 4, commStrength: 100, wreckOnTarget: false }
  };
  const mk = (patch) => Object.assign({}, base, patch);

  console.assert(G.hitChance(mk({ ctx: { dist: 99, commStrength: 100 } })) === 0, '超出射程命中率必须为 0');
  const open = G.hitChance(mk({}));
  const cover = G.hitChance(mk({ terrain: { cov: 0.5, con: 0.6, fort: 0 } }));
  console.log(`  开阔 ${open.toFixed(3)} / 城市掩护 ${cover.toFixed(3)}`);
  console.assert(open < 0.97, '基准场景不应顶到上限（否则比较没有意义）');
  console.assert(cover < open, '目标在掩体里命中率应更低');
  console.assert(G.hitChance(mk({ ctx: { dist: 4, commStrength: 100, wreckOnTarget: true } })) < open, '同格残骸应降低命中率');
  console.assert(G.hitChance(mk({ target: Object.assign({}, base.target, { mob: 'air' }) })) === 0, '非防空武器打不了空中目标');

  const protIn = { weapon: { t: 'cannon', n: 'APFSDS' }, hits: 1, aps: 0, apsShots: 2, era: 3, rng: K.types.constantRng(0.0) };
  const before = JSON.stringify(protIn);
  const ap = G.applyProtection(protIn);
  console.assert(JSON.stringify(protIn) === before, '主动防护不得修改入参（拦截弹数量通过返回值给出）');
  console.assert(ap.blocked === 0, 'APFSDS 不该被反应装甲拦下');
  const heat = G.applyProtection(Object.assign({}, protIn, { weapon: { t: 'cannon', n: 'HEAT' } }));
  console.assert(heat.blocked === 1 && heat.eraFired === true, 'HEAT 应被反应装甲拦下');
  const apsRes = G.applyProtection(Object.assign({}, protIn, { aps: 2, era: 0 }));
  console.assert(apsRes.apsShotsLeft === 1, '发射过拦截弹应扣一发');
  console.assert(protIn.apsShots === 2, '原对象里的拦截弹数保持不变');
}

/* ============ 11. 探测 / 电子战 ============ */
T('spotting');
{
  const S = K.spotting;

  // 传感器视程：干扰压低、徒步不受影响、防御姿态加成
  const recon = { sens: { v: 8, t: 6 }, cat: 'RECON', mob: 'leg', jamming: 30, stance: 'move', sensorDown: 0 };
  const tank = { sens: { v: 8, t: 6 }, cat: 'ARM', mob: 'track', jamming: 0, stance: 'move', sensorDown: 0 };
  const jTank = Object.assign({}, tank, { jamming: 30 });
  const dTank = Object.assign({}, tank, { stance: 'defense' });
  console.log(`  视程 坦克 ${S.sensorRange(tank, {})} / 干扰30后 ${S.sensorRange(jTank, {}).toFixed(2)} / 防御 ${S.sensorRange(dTank, {}).toFixed(2)}`);
  console.assert(S.sensorRange(recon, {}) === 8, '徒步侦察不受电子干扰影响（取 v/t 较大值）');
  console.assert(S.sensorRange(jTank, {}) < S.sensorRange(tank, {}), '干扰应缩短视程');
  console.assert(S.sensorRange(dTank, {}) > S.sensorRange(tank, {}), '防御姿态应增加视程');
  console.assert(S.sensorRange(tank, { commStrength: 40 }) < S.sensorRange(tank, { commStrength: 100 }), '通信差应缩短视程');

  // 可见性
  const baseTarget = { side: 1, dead: false, cat: 'ARM', mob: 'track', stealth: 4, decoyActive: false, stance: 'move', moving: false, cryptoBrokenBy: null };
  const sees = (patch) => S.canSee(Object.assign({
    observer: tank, target: baseTarget,
    dist: 2, commStrength: 100, losVisible: true, terrainCon: 0, radar: null
  }, patch));
  console.assert(sees({ dist: 2 }) === true, '近距离通视应可见');
  console.assert(sees({ dist: 999 }) === false, '超出视程不可见');
  console.assert(sees({ losVisible: false }) === false, '不通视不可见');
  console.assert(sees({ target: Object.assign({}, baseTarget, { decoyActive: true }) }) === false, '诱饵启动时判为不可见');

  // 电子战：纯函数，不修改入参
  const army = [
    { uid: 1, side: 0, c: 5, r: 5, dead: false, carriedBy: null, pulseStunned: 0, freqHopped: 0, cryptoBrokenBy: null, def: { cat: 'EW', mob: 'wheel', name: 'EW1', sens: { v: 5, t: 5, radar: 0 }, ew: { jam: 12, eccm: 0 }, cap: [], echelon: 'BN' } },
    { uid: 2, side: 1, c: 6, r: 5, dead: false, carriedBy: null, pulseStunned: 0, freqHopped: 0, cryptoBrokenBy: null, def: { cat: 'ARM', mob: 'track', name: 'T2', sens: { v: 6, t: 6, radar: 1 }, ew: { jam: 0, eccm: 0 }, cap: [], echelon: 'BN' } }
  ];
  const snapshot = JSON.stringify(army);
  const ew = S.computeEW({ units: army });
  console.assert(JSON.stringify(army) === snapshot, 'computeEW 不得修改入参单位');
  console.assert(ew.jamming[2] > 10, `被干扰的坦克应累计干扰量（实际 ${ew.jamming[2].toFixed(2)}）`);
  console.assert(ew.jamming[1] === 0, '干扰源不会被自己对侧干扰');
  console.assert(ew.spectrumLoad[0] > 0 && ew.spectrumLoad[1] === 0, '频谱负载只统计本方干扰源');
  console.assert(ew.commLinks[1].strength < 100, '被干扰方通信强度应下降');
  console.assert(ew.jammedBands[2].includes('VHF'), '干扰频段应记录 VHF');
}

/* ============ 12. 导弹制导 ============ */
T('missile');
{
  const M = K.missile;
  const javelin = M.getMissileDef({ n: '标枪导弹', t: 'atgm' });
  console.log(`  标枪：速度 ${javelin.speed} 过载 ${javelin.maxG}G 燃料 ${javelin.fuel}s`);
  console.assert(javelin.speed === 280 && javelin.maxG === 20, '武器覆写应覆盖类别模板');
  console.assert(M.getMissileDef({ n: '步枪', t: 'rifle' }) === null, '非导弹武器应返回 null');
  console.assert(M.getMissileDef({ n: 'X', t: 'sam' }).speed === 1000, '未知型号按弹种模板兜底');

  // 正对目标不转向
  const straight = M.proportionalNavigation({
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 100, y: 0, z: 0 }, speed: 100, maxG: 30,
    target: { x: 1000, y: 0, z: 0 }, dt: 0.02
  });
  console.assert(straight.vel.x === 100 && straight.vel.y === 0, '速度已对准目标时不应改动方向');

  // 侧向目标：受最大过载限制，只能转一点
  const turn = M.proportionalNavigation({
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 100, y: 0, z: 0 }, speed: 100, maxG: 30,
    target: { x: 0, y: 1000, z: 0 }, dt: 0.02
  });
  console.assert(turn.vel.y > 0, '侧向目标应使速度朝目标偏转');
  console.assert(Math.abs(Math.hypot(turn.vel.x, turn.vel.y, turn.vel.z) - 100) < 1e-9, '转向后速率保持不变');

  // 燃料耗尽衰减
  const d = M.decayOutOfFuel(1000, 40, 0.1);
  console.assert(d.speed < 1000 && d.maxG >= 2, '燃料耗尽后减速且过载不低于 2G');

  // 拦截概率：近、慢、干扰弱 → 高
  const pClose = M.interceptProbability({ dist: 80, relSpeed: 300, jam: 0 });
  const pFar = M.interceptProbability({ dist: 2500, relSpeed: 300, jam: 0 });
  const pJam = M.interceptProbability({ dist: 80, relSpeed: 300, jam: 20 });
  console.log(`  拦截概率 近 ${pClose.toFixed(3)} / 远 ${pFar.toFixed(3)} / 近但强干扰 ${pJam.toFixed(3)}`);
  console.assert(pClose > pFar, '距离越远拦截概率越低');
  console.assert(pJam < pClose, '干扰会降低拦截概率');
  console.assert(pFar >= 0.05 && pClose <= 0.95, '拦截概率应落在 [0.05, 0.95]');

  // 单帧推进
  const st = { age: 0, fuel: 10, speed: 300, maxG: 20, pos: { x: 0, y: 0, z: 100 }, vel: { x: 300, y: 0, z: 0 }, dead: false };
  const t1 = M.tickMissile({ missile: st, targetPos: { x: 9000, y: 0, z: 0 }, dt: 0.05, inBounds: () => true });
  console.assert(t1.status === 'flying' && t1.missile.pos.x > 0, '导弹应向前推进');
  console.assert(t1.missile.fuel < 10 && st.fuel === 10, '耗油只体现在新状态上，入参不变');
  const boom = M.tickMissile({ missile: st, targetPos: { x: 0, y: 0, z: 100 }, dt: 0.05 });
  console.assert(boom.status === 'hit' && boom.missile.dead, '贴脸时应判定命中');

  const nez = M.computeNEZ({ c: 2, r: 3 }, { n: 'PAC-3 MSE', t: 'sam', r: 6 }, M.getMissileDef({ n: 'PAC-3 MSE', t: 'sam' }));
  const dist = K.hexgeo.hexDistance;
  console.assert(M.isInNEZ(nez, { c: 3, r: 3 }, dist) === true || M.isInNEZ(nez, { c: 3, r: 3 }, dist) === false, 'NEZ 判定返回布尔');
  console.assert(M.isInNEZ(nez, { c: 2, r: 3 }, dist) === false, '发射点自身不在 NEZ 内（小于最小半径）');
}

/* ============ 13. 区域射击 ============ */
T('areaFire');
{
  const A = K.areaFire;
  const cells = A.affectedCells({ c: 5, r: 5 }, K.hexgeo.neighbors(5, 5));
  console.assert(cells.length === 7, '区域射击覆盖中心格 + 六邻格');
  console.assert(A.hitsTopArmor({ top: 1 }, false) === true && A.hitsTopArmor({ top: 0 }, true) === true, '攻顶或曲射打顶甲');

  const mk = (c, r, uid, hp, side) => ({
    c, r,
    target: { uid, side, hp, sup: 0, morale: 8, dead: false, cat: 'ARM', mob: 'track' },
    chance: 1, blocked: 0, damage: 5
  });
  const gun = { t: 'howitzer', sup: 0, pen: 60, top: 0 };
  const inputCells = cells.map((cl, i) => mk(cl.c, cl.r, 100 + i, 30, 1));
  const snapshot = JSON.stringify(inputCells);
  const r = A.resolveAreaFire({ shooter: { c: 2, r: 2, side: 0 }, center: { c: 5, r: 5 }, weapon: gun, mode: 'fire', cells: inputCells, rng: K.types.constantRng(0) });
  console.assert(JSON.stringify(inputCells) === snapshot, 'resolveAreaFire 不得修改入参');
  console.assert(r.events.length === 7 && r.hits === 7, '全命中时 7 格都算命中');
  const centerEv = r.events.find(e => e.c === 5 && e.r === 5);
  const sideEv = r.events.find(e => !(e.c === 5 && e.r === 5));
  console.assert(centerEv.dmg === 5, '中心格命中即全额伤害（中心加成只作用于命中率）');
  console.assert(centerEv.sup > sideEv.sup, '中心格压制加成更高（压制量与命中率共用 centerBonus）');
  // 同样的随机数下：中心格必中，邻格只有一半概率
  const r7 = A.resolveAreaFire({ shooter: { c: 2, r: 2, side: 0 }, center: { c: 5, r: 5 }, weapon: gun, mode: 'fire', cells: inputCells, rng: K.types.constantRng(0.7) });
  const c7 = r7.events.find(e => e.c === 5 && e.r === 5);
  const s7 = r7.events.find(e => !(e.c === 5 && e.r === 5));
  console.assert(c7.hit === true, 'rng=0.7 时中心格（p=1.0）仍命中');
  console.assert(s7.hit === false && s7.dmg === 0, 'rng=0.7 时邻格（p=0.5）落空');

  // 误伤折扣
  const friendly = [mk(5, 5, 1, 30, 0)];
  const fr = A.resolveAreaFire({ shooter: { c: 2, r: 2, side: 0 }, center: { c: 5, r: 5 }, weapon: gun, cells: friendly, rng: K.types.constantRng(0) });
  console.assert(fr.events[0].dmg === 5 * 0.3, '打自己人伤害乘 0.3');

  // 击杀后士气：老代码把 0 又夹到 1，这里如实复刻
  const kill = [mk(5, 5, 1, 1, 1)];
  const kr = A.resolveAreaFire({ shooter: { c: 2, r: 2, side: 0 }, center: { c: 5, r: 5 }, weapon: gun, cells: kill, rng: K.types.constantRng(0) });
  console.assert(kr.kills === 1 && kr.events[0].killed === true, '生命值归零应判定摧毁');
  console.assert(kr.events[0].morale === 1, '阵亡后士气被夹到 1（老代码行为，已复刻）');

  // 空中目标：非防空武器跳过
  const air = [{ c: 5, r: 5, target: { uid: 9, side: 1, hp: 5, sup: 0, morale: 5, dead: false, cat: 'AIR', mob: 'air' }, chance: 1, blocked: 0, damage: 9 }];
  const ar = A.resolveAreaFire({ shooter: { c: 2, r: 2, side: 0 }, center: { c: 5, r: 5 }, weapon: gun, cells: air, rng: K.types.constantRng(0) });
  console.assert(ar.events.length === 0, '曲射炮打不到空中目标');
}

/* ============ 14. 工兵 ============ */
T('engineer');
{
  const E = K.engineer;
  const eng = { mp: 5, c: 1, r: 1, dead: false, def: { cat: 'ENG', name: '工兵' } };
  const cell = { mine: 2, fort: 3 };

  const c1 = E.clear(eng, cell, 1);
  console.assert(c1.ok === true, '相邻的雷场/工事可以破障');
  console.assert(c1.patches.cell.mine === 0 && c1.patches.cell.fort === 2, '破障清雷场并把工事降一级');
  console.assert(c1.patches.unit.mp === 4, '破障消耗 1 MP');
  console.assert(cell.mine === 2 && eng.mp === 5, '规划阶段不得改动入参');

  console.assert(E.clear(eng, { mine: 0, fort: 0 }, 1).ok === false, '空地无法破障');
  console.assert(E.clear(eng, cell, 3).ok === false, '隔两格不能破障');
  console.assert(E.fortify(eng, { fort: 6 }).ok === false, '工事满级不能再修');
  console.assert(E.mine(eng, { mine: 0 }, 1, 'water').ok === false, '水面不能布雷');
  console.assert(E.mine(eng, { mine: 0 }, 1, 'open', 2).patches.cell.mine === 2, '布雷等级写入格子');

  const veh = { hp: 4, maxHp: 12, dead: false, c: 1, r: 0, def: { cat: 'ARM' } };
  const rep = E.repair(eng, veh, 1);
  console.assert(rep.ok === true && rep.heal === 3, `维修量为 min(缺口, 25% maxHp)（实际 ${rep.heal}）`);
  console.assert(rep.patches.target.hp === 7 && rep.patches.unit.mp === 2, '维修 +3HP、消耗 3MP');
  console.assert(E.repair(eng, { hp: 12, maxHp: 12, dead: false, def: { cat: 'ARM' } }, 1).ok === false, '满血无需维修');
  console.assert(E.repair(eng, { hp: 1, maxHp: 12, dead: false, def: { cat: 'INF' } }, 1).ok === false, '步兵不能修');
}

/* ============ 15. 地形生成 / 地块代价 ============ */
T('terrain');
{
  const T2 = K.terrain;
  const IDS = ['open', 'grass', 'farm', 'road', 'highway', 'water', 'sea', 'bridge'];
  const TIDX = {};
  IDS.forEach((id, i) => { TIDX[id] = i; });
  const TAB = IDS.map((id, i) => ({
    id, mv: id === 'water' || id === 'sea' ? [1, Infinity, Infinity, 1] : [1 + i * 0.5, 2, 1.5, 1]
  }));

  const open = { c: 0, r: 0, t: 0, elev: 0, mine: 0, road: false };
  const roadC = { c: 0, r: 0, t: 3, elev: 0, mine: 0, road: true };
  const mined = { c: 0, r: 0, t: 0, elev: 0, mine: 1, road: false };
  const water = { c: 0, r: 0, t: 5, elev: 0, mine: 0, road: false };

  console.assert(T2.moveCost(open, 'track', TAB) === TAB[0].mv[2], '平地履带代价取地形表');
  console.assert(T2.moveCost(roadC, 'track', TAB) === Math.max(0.3, TAB[3].mv[2] * 0.5), '履带走公路减半');
  console.assert(T2.moveCost(roadC, 'leg', TAB) === TAB[3].mv[0], '徒步不吃公路加成');
  console.assert(T2.moveCost(mined, 'track', TAB) === TAB[0].mv[2] + 1, '雷场 +1 代价');
  console.assert(T2.moveCost(water, 'wheel', TAB) === Infinity, '轮式不能过水');
  console.assert(T2.moveCost({ c: 0, r: 0, t: 0, elev: 2, mine: 0, road: false }, 'track', TAB, 0) === TAB[0].mv[2] + 1, '爬升每级 +0.5');

  const g = K.types.mulberry32(7);
  const m = T2.genMap({ type: 'plains', cols: 9, rows: 7, T_IDX: TIDX, terrain: TAB, rnd: (a, b) => a + g() * (b - a), rng: () => g() });
  const midR = Math.floor(7 * 0.5);
  const midC = Math.floor(9 * 0.5);
  console.assert(m.cells[midR].every(cell => cell.road === true), '横向中线全段成路');
  console.assert(m.cells.every(row => row[midC].road === true), '纵向中线全段成路');
  console.assert(m.cols === 9 && m.rows === 7 && m.cells.length === 7, '地图尺寸正确');
}

/* ============ 16. 弹种 / 口径 / 开关 ============ */
T('ballistics');
{
  const B = K.ballistics;
  console.assert(B.ammoClass({ n: '120mm APFSDS' }) === 'APFSDS', 'APFSDS 识别');
  console.assert(B.ammoClass({ n: '125mm 破甲弹' }) === 'HEAT', '中文破甲弹识别');
  console.assert(B.ammoClass({ n: '', t: 'atgm' }) === 'HEAT', 'ATGM 默认归破甲');
  console.assert(B.ammoClass({ n: '', t: 'howitzer' }) === 'HE', '榴弹炮默认归榴弹');
  console.assert(B.caliberOf({ n: '120mm APFSDS' }) === 120 && B.caliberOf({ n: '无口径' }) === 100, '口径取不到时按 100');

  const base = B.DEFAULT_FLAGS;
  const off = B.setFlags(base, { ricochet: false, layers: false });
  console.assert(off.ricochet === false && off.layers === false, '可以单独关机制');
  console.assert(base.ricochet === true, 'setFlags 不得修改原开关表');
  const classic = B.applyPreset(null, 'classic');
  console.assert(Object.values(classic).every(v => v === false), 'classic 预设全部关闭');
  console.assert(Object.values(B.applyPreset(null, 'hardcore')).every(v => v === true), 'hardcore 预设全部开启');
}

/* ============ 17. 高程查询 ============ */
T('elevation');
{
  const V = K.elevation;
  const dem = { cols: 2, rows: 2, h: [0, 100, 200, 300] };
  console.assert(V.demAt(dem, 0, 0, 2, 2) === 0, 'DEM 左上角采样');
  console.assert(V.demAt(dem, 1, 1, 2, 2) === 300, 'DEM 右下角采样');
  const mid = V.demAt(dem, 0.5, 0.5, 2, 2);
  console.assert(mid > 0 && mid < 300, '中间点给插值');

  console.assert(V.cellElevM({ h: 123, elev: 9 }, dem, 0, 0, 2, 2) === 123, 'cell.h 优先');
  console.assert(V.cellElevM({ elev: 3 }, null, 0, 0, 2, 2, 20) === 60, '无 cell.h 无 DEM 时按等级 ×20m');
  console.assert(V.cellBlockM({ blk: 3 }, 20) === 60, '遮蔽物 3 级 = 60 m');
  console.assert(V.cellTopM({ h: 100 }, { blk: 1 }, null, 0, 0, 2, 2, 20) === 120, '顶面 = 地面 + 遮蔽物');
  console.assert(V.canopyAtten('forest', 'vis') === 0.55, '森林对可见光衰减 45%');
  console.assert(V.canopyAtten('forest', 'radar') === 0.85, '森林对雷达只衰减 15%');
  console.assert(V.canopyAtten('open', 'vis') === 1, '裸地不衰减');
}

/* ============ 汇总 ============ */
console.log(`\n通过 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);