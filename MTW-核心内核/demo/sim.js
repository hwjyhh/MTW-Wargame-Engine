/* ============================================================
 * demo/sim.js —— 无头推演：不碰浏览器，把四层跑一遍
 *
 * 这个文件就是"核心层能独立运行"的证明：
 *   - 地形只以 height[] 传进去
 *   - 装甲结算不读任何全局
 *   - 随机数固定种子 → 每次输出完全一致
 *
 * 同一份代码两边跑：
 *   node demo/sim.js      → 打印到终端
 *   浏览器打开 index.html  → 输出到页面
 *
 * 所以 run() 只**返回行数组**，不自己 console.log。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.MTW_DEMO = api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** 浏览器里从全局拿内核，Node 里 require */
  function defaultK() {
    if (typeof module === 'object' && module.exports) {
      return {
        types: require('../js/kernel/types.js'),
        armor: require('../js/kernel/armor.js'),
        los: require('../js/kernel/los.js'),
        pathfind: require('../js/kernel/pathfind.js'),
        movecost: require('../js/kernel/movecost.js'),
        hexgeo: require('../js/kernel/hexgeo.js'),
        spotting: require('../js/kernel/spotting.js'),
        missile: require('../js/kernel/missile.js'),
        bridge: require('../js/adapters/bridge.js')
      };
    }
    const g = typeof globalThis !== 'undefined' ? globalThis : window;
    const K = g.MTW_KERNEL || {};
    return {
      types: K.types, armor: K.armor, los: K.los, pathfind: K.pathfind,
      movecost: K.movecost, hexgeo: K.hexgeo, spotting: K.spotting, missile: K.missile,
      bridge: (g.MTW_ADAPTER || {}).bridge
    };
  }

  /**
   * 跑一遍推演
   * @param {Object} [K] 内核模块集合，省略则自动取
   * @returns {string[]} 逐行输出
   */
  function run(K) {
    K = K || defaultK();
    const { types, armor, los, pathfind, movecost, hexgeo, spotting, missile, bridge } = K;
    const out = [];
    const emit = s => out.push(s);

    const COLS = 32, ROWS = 14, HEX_M = 100;
    const GAP_FROM = 6, GAP_TO = 8;        // 只有这几行能过山

    /* ---------- 1. 造地形：盆地 + 一道南北向山脊，中间开个隘口 ---------- */
    const height = new Array(COLS * ROWS);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        let h = 100 + 0.5 * Math.sin(c * 0.45);                         // 盆地基本平（±0.5 m）
        if (c >= 15 && c <= 17) {                                       // 山脊
          const inGap = (r >= GAP_FROM && r <= GAP_TO);
          h += inGap ? 0 : 120;                                       // 隘口处不起山
        }
        height[r * COLS + c] = Math.round(h);
      }
    }
    const field = types.makeTerrainField(COLS, ROWS, height, HEX_M);

    /* ---------- 2. 打印俯视图 ---------- */
    function drawMap(mark) {
      const rows = [];
      for (let r = 0; r < ROWS; r++) {
        let line = '';
        for (let c = 0; c < COLS; c++) {
          const h = height[r * COLS + c];
          const m = mark && mark[`${c},${r}`];
          line += m ? m : (h >= 200 ? '#' : h >= 140 ? '+' : h >= 104 ? '~' : '.');
        }
        rows.push(String(r).padStart(2, ' ') + ' ' + line);
      }
      return rows.join('\n');
    }

    emit('=== 地形（# 山脊  + 高地  ~ 缓坡  . 平地）===');
    emit(drawMap(null));
    emit(`     ${'0123456789'.repeat(4).slice(0, COLS)}`);

    /* ---------- 3. 视线：正面被挡，隘口能通 ---------- */
    emit('');
    emit('=== 视线（观察高 3 m，目标高 2 m）===');
    const losCases = [
      { name: '穿过隘口 (1,7)→(30,7)', a: { c: 1, r: 7 }, b: { c: 30, r: 7 }, hA: height[7 * COLS + 1], hB: height[7 * COLS + 30] },
      { name: '正对山脊 (1,2)→(30,2)', a: { c: 1, r: 2 }, b: { c: 30, r: 2 }, hA: height[2 * COLS + 1], hB: height[2 * COLS + 30] },
      { name: '登高 360 m 俯瞰 (1,2)→(30,2)', a: { c: 1, r: 2 }, b: { c: 30, r: 2 }, hA: height[2 * COLS + 1] + 360, hB: height[2 * COLS + 30] }
    ];
    for (const c of losCases) {
      const r = los.visible(field, c.a, c.b, { hA: c.hA, hB: c.hB });
      emit(`  ${c.name}  →  ${r.visible ? '通视' : '被挡'}   遮挡点=${r.blockedAt ? `(${r.blockedAt.c},${r.blockedAt.r})` : '无'}`);
    }

    /* ---------- 4. 寻路：直穿隘口 vs 绕路 ---------- */
    emit('');
    emit('=== 寻路（履带车）===');
    function costOfFor(mob) {
      return function (from, to) {
        const hF = height[from.r * COLS + from.c];
        const hT = height[to.r * COLS + to.c];
        return movecost.slopeCost(hF, hT, HEX_M, mob, 1);
      };
    }
    const straight = pathfind.astar({ cols: COLS, rows: ROWS }, { c: 1, r: 7 }, { c: 30, r: 7 }, costOfFor(movecost.MOB.track));
    const detour = pathfind.astar({ cols: COLS, rows: ROWS }, { c: 1, r: 1 }, { c: 30, r: 1 }, costOfFor(movecost.MOB.track));
    emit(`  沿隘口直行：代价 ${straight.cost.toFixed(1)}  步数 ${straight.path.length}  展开 ${straight.expanded}`);
    emit(`  从北侧绕隘口：代价 ${detour.cost.toFixed(1)}  步数 ${detour.path.length}  展开 ${detour.expanded}`);
    emit(`  绕路多花 ${((detour.cost / straight.cost - 1) * 100).toFixed(0)}% 的行动力`);

    /* 把路径画到地图上 */
    const mark = {};
    for (const p of detour.path) mark[`${p.c},${p.r}`] = '*';
    for (const p of straight.path) mark[`${p.c},${p.r}`] = '=';
    emit('');
    emit('=== 路径（= 直行  * 绕行）===');
    emit(drawMap(mark));

    /* ---------- 5. 对射：三种弹打同一辆坦克 ---------- */
    emit('=== 对射（M1A2 车体：正 1000 / 侧 550 / 顶 450 / 底 200，附加 150，爆反 2 级，有内衬）===');
    const face = types.makeArmorFace(1000, 550, 450, 200);
    const opt = types.makeArmorOption({ addArmor: 150, era: 2, spall: true });

    const tankPos = { x: 1600, y: 700, z: 1.2 };      // 六角格 (16,7) 附近，正好在山脊后
    const shooterLow = { x: 100, y: 700, z: 2.0 };    // 平地对射
    const shooterHigh = { x: 1650, y: 720, z: 90 };    // 无人机/攻顶弹，几乎垂直落下

    // facing：0=北 1=东 2=南 3=西…（车头方向 = 60°×facing+30°）
    const cases = [
      { ammo: 'APFSDS', pen: 600, caliber: 120, from: shooterLow, facing: 2, label: 'APFSDS 打正面' },
      { ammo: 'AP', pen: 480, caliber: 105, from: shooterLow, facing: 2, label: 'AP 打正面' },
      { ammo: 'HEAT', pen: 700, caliber: 125, from: shooterLow, facing: 2, label: 'HEAT 打正面' },
      { ammo: 'APFSDS', pen: 600, caliber: 120, from: shooterLow, facing: 1, label: 'APFSDS 打侧面' },
      { ammo: 'APFSDS', pen: 600, caliber: 120, from: shooterHigh, facing: 2, label: 'APFSDS 俯射顶甲' }
    ];

    emit('  弹种            面     θ     视厚   有效   穿深   档位       剩余   部位     伤害');
    for (const cs of cases) {
      const geom = hexgeo.hitGeometry(
        types.makeVec3(tankPos.x, tankPos.y, tankPos.z),
        types.makeVec3(cs.from.x, cs.from.y, cs.from.z),
        cs.facing, {}
      );
      const r = armor.resolveHit({
        projectile: types.makeProjectile(cs.ammo, cs.pen, cs.caliber),
        face, opt, geom, rng: types.mulberry32(7)
      });
      emit('  ' + cs.label.padEnd(14) +
        r.geom.face.padEnd(6) +
        (r.thetaEff.toFixed(0) + '°').padStart(5) +
        (r.thickness.toFixed(0) + 'mm').padStart(8) +
        (r.thicknessEff.toFixed(0) + 'mm').padStart(7) +
        (r.penEff.toFixed(0)).padStart(6) +
        '  ' + r.tier.padEnd(10) +
        (r.residual.toFixed(0) + 'mm').padStart(7) +
        '  ' + String(r.part || '-').padEnd(8) +
        r.dmg.toFixed(2));
    }

    /* ---------- 5.5 电子战：一台干扰车压住一辆坦克 ---------- */
    emit('');
    emit('=== 电子战（干扰车在坦克侧后方 2 格）===');
    const army = [
      { uid: 1, side: 0, c: 10, r: 7, dead: false, carriedBy: null, pulseStunned: 0, freqHopped: 0, cryptoBrokenBy: null, stance: 'attack',
        def: { cat: 'EW', mob: 'wheel', name: 'EW-01', sens: { v: 6, t: 5, radar: 0 }, ew: { jam: 12, eccm: 0 }, cap: [], echelon: 'BN' } },
      { uid: 2, side: 1, c: 12, r: 7, dead: false, carriedBy: null, pulseStunned: 0, freqHopped: 0, cryptoBrokenBy: null, stance: 'move',
        def: { cat: 'ARM', mob: 'track', name: 'M1A2', sens: { v: 8, t: 7, radar: 1 }, ew: { jam: 0, eccm: 1 }, cap: [], echelon: 'BN' } }
    ];
    const tankU = { sens: { v: 8, t: 7 }, cat: 'ARM', mob: 'track', stance: 'move', sensorDown: 0 };
    const clean = spotting.sensorRange(Object.assign({}, tankU, { jamming: 0 }), { commStrength: 100 });

    const ew = spotting.computeEW({ units: army });
    const jammed = spotting.sensorRange(Object.assign({}, tankU, { jamming: ew.jamming[2] }), { commStrength: ew.commLinks[1].strength });
    emit(`  干扰量 ${ew.jamming[2].toFixed(2)}   频段 ${ew.jammedBands[2].join('/')}   频谱负载 蓝${ew.spectrumLoad[0]} 红${ew.spectrumLoad[1]}`);
    emit(`  坦克视程 ${clean} → ${jammed.toFixed(2)} 格（${((1 - jammed / clean) * 100).toFixed(0)}% 衰减）`);
    emit(`  红方通信强度 ${ew.commLinks[1].strength.toFixed(1)}（${ew.commLinks[1].sources.map(u => '#' + u).join(',') || '无'} 受干扰）`);
    const tgtUnit = { side: 0, dead: false, cat: 'EW', mob: 'wheel', stealth: 4, decoyActive: false, stance: 'move', moving: false, cryptoBrokenBy: null };
    const seeBefore = spotting.canSee({ observer: Object.assign({ jamming: 0, side: 1, dead: false, sensorDown: 0 }, tankU, { sens: { v: 8, t: 7 } }), target: tgtUnit, dist: 6, commStrength: 100, losVisible: true, terrainCon: 0, radar: null });
    const seeAfter = spotting.canSee({ observer: Object.assign({ jamming: ew.jamming[2], side: 1, dead: false, sensorDown: 0 }, tankU, { sens: { v: 8, t: 7 } }), target: tgtUnit, dist: 6, commStrength: ew.commLinks[1].strength, losVisible: true, terrainCon: 0, radar: null });
    emit(`  对 6 格外干扰车的探测：干扰前 ${seeBefore ? '能看见' : '看不见'} → 干扰后 ${seeAfter ? '能看见' : '看不见'}`);

    /* ---------- 5.8 导弹：比例导引追一个机动目标 ---------- */
    emit('');
    emit('=== 导弹制导（标枪追 1.2 km 外的侧向目标）===');
    const wep = { n: '标枪导弹', t: 'atgm', r: 6 };
    const def = missile.getMissileDef(wep);
    let m = {
      age: 0, fuel: def.fuel, speed: def.speed, maxG: def.maxG,
      pos: { x: 0, y: 0, z: 120 }, vel: { x: def.speed, y: 0, z: 0 }, dead: false
    };
    const tgt = { x: 1200, y: 400, z: 300 };          // 目标在侧前方，逼它转弯
    const dt = 0.02;
    let t = 0, status = 'flying';
    emit('   时间(s)   距离(m)   过载(G)   燃料(s)   拦截概率');
    let guard = 0;
    while (t < 30 && guard++ < 5000) {
      t += dt;
      const d = Math.hypot(tgt.x - m.pos.x, tgt.y - m.pos.y, tgt.z - m.pos.z);
      // 只有进了近防圈才谈拦截概率
      const p = d < 400 ? missile.interceptProbability({ dist: d, relSpeed: Math.hypot(m.vel.x, m.vel.y, m.vel.z), jam: 0 }) : null;
      if (Math.abs(t % 0.5) < dt) {
        emit(`   ${t.toFixed(1).padStart(6)}  ${d.toFixed(0).padStart(8)}  ${m.maxG.toFixed(1).padStart(7)}  ${Math.max(0, m.fuel).toFixed(1).padStart(7)}   ${p === null ? "   —" : (p * 100).toFixed(0) + "%"}`);
      }
      const res = missile.tickMissile({ missile: m, targetPos: tgt, dt, inBounds: () => true });
      m = res.missile;
      status = res.status;
      if (status !== 'flying') break;
    }
    emit(`   结果：${status === 'hit' ? '命中' : status === 'expired' ? '燃料耗尽自毁' : status}，用时 ${t.toFixed(2)} s，剩余燃料 ${Math.max(0, m.fuel).toFixed(1)} s`);

    const nez = missile.computeNEZ({ c: 4, r: 7 }, wep, def);
    emit(`   NEZ：半径 ${nez.radius.toFixed(2)} 格（内 ${nez.minRadius} 格内不可逃逸）`);

    /* ---------- 6. 适配层：模拟老游戏的 G.map ---------- */
    emit('');
    emit('=== 适配层（假 G.map → TerrainField）===');
    const fakeMap = {
      cols: 3, rows: 2,
      cells: [
        [{ h: 100 }, { h: 110 }, { h: 120 }],
        [{ h: 100 }, { h: 130 }, { h: 120 }]
      ]
    };
    const f2 = bridge.fieldFromMap(fakeMap);
    emit('  高程场: ' + f2.height.join(', ') + `  尺寸 ${f2.cols}×${f2.rows}  格宽 ${f2.hexM} m`);

    /* ---------- 7. 确定性自检 ---------- */
    const oneShot = () => armor.resolveHit({
      projectile: types.makeProjectile('APFSDS', 600, 120),
      face, opt,
      geom: hexgeo.hitGeometry(types.makeVec3(1600, 700, 1.2), types.makeVec3(100, 700, 2), 0, {}),
      rng: types.mulberry32(2024)
    });
    const a1 = oneShot(), a2 = oneShot();
    const same = a1.dmg === a2.dmg && a1.part === a2.part;
    emit('');
    emit(`确定性自检：两次结算 dmg=${a1.dmg.toFixed(4)} / ${a2.dmg.toFixed(4)}，部位 ${a1.part} / ${a2.part}  → ${same ? '一致' : '不一致'}`);
    emit('推演完成。');

    return out;
  }

  return { run };
});

/* Node 下直接跑：打印到终端 */
if (typeof module === 'object' && module.exports && require.main === module) {
  module.exports.run().forEach(line => console.log(line));
}