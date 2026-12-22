/* ============================================================
 * MTSE game/save.js
 * 存档 / 读档
 * 依赖：state / data-units / init / visibility / ew
 * ============================================================ */
'use strict';

function bindSaveLoadButtons() {
  document.getElementById('btnSave').onclick = doSave;
  document.getElementById('btnLoad').onclick = doLoad;
}

function doSave() {
  const data = {
    map: G.map,
    mapType: G.mapType,
    mapSize: G.mapSize,
    units: G.units.map(u => ({
      id: u.def.id, side: u.side, c: u.c, r: u.r,
      hp: u.hp, men: u.men, ammo: u.ammo, sup: u.sup, morale: u.morale,
      mp: u.mp, dead: u.dead, dugIn: u.dugIn, apsShots: u.apsShots,
      facing: u.facing, uid: u.uid, stance: u.stance,
      cargoIds: u.cargo.map(x => x.uid),
      carriedByUid: u.carriedBy ? u.carriedBy.uid : null,
      jamming: u.jamming, shieldTurns: u.shieldTurns || 0,
      rangedUsedThisTurn: u.rangedUsedThisTurn,
      cryptoBrokenBy: u.cryptoBrokenBy, cryptoProgress: u.cryptoProgress || 0,
      radarOn: u.radarOn !== false, radarIntermittent: !!u.radarIntermittent,
      exposureLevel: u.exposureLevel || 0,
      // [F13 修正] 部位损伤此前不存档，读档后全部恢复满血
      parts: u.parts || null,
      mainGunFired: !!u.mainGunFired,
      // 扩展机制状态：旧档没有这些字段，读档时按 spawn 默认值处理。
      fuel: u.fuel, maxFuel: u.maxFuel,
      isDeployed: !!u._isDeployed,
      turretDamaged: !!u.turretDamaged,
      crewWounded: u.crewWounded || 0,
      loaderWounded: !!u.loaderWounded,
      radarOffTurns: u._radarOffTurns || 0,
      formationId: u.formationId || null
    })),
    showFormations: G.showFormations !== false,
    formations: (G.formations || []).map(f => ({
      id: f.id, side: f.side, echelon: f.echelon, name: f.name,
      parentId: f.parentId || null, unitUids: (f.unitUids || []).slice(),
      leaderUid: f.leaderUid != null ? f.leaderUid : null,
      mission: f.mission || 'defend', aiControlled: !!f.aiControlled,
      macro: f.macro || null, attachedTo: f.attachedTo || null,
      formedAt: f.formedAt != null ? f.formedAt : G.turn,
      color: f.color || null
    })),
    wrecks: G.wrecks.map(w => ({c: w.c, r: w.r, defId: w.def.id, side: w.side, age: w.age})),
    smokeCells: G.smokeCells || {},
    turn: G.turn, side: G.side, ai: G.ai, sideNat: G.sideNat,
    aiDifficulty: G.aiDifficulty, aiPreference: G.aiPreference, crypto: G.crypto,
    ewManual: typeof EW_MANUAL !== 'undefined' ? EW_MANUAL : null,
    modules: (window.MTSE && MTSE.modules && MTSE.modules.all) ? MTSE.modules.all() : null,
    victory: G.victory || null,
    objectives: G.objectives || null,
    gameResult: G.gameResult || null,
    sandbox: !!G.sandbox,
    wego: G.wego || null,
    mode: G.wego ? 'wego' : (G.sandbox ? 'sandbox' : 'battle'),
    custom: UNIT_DEFS.filter(d => d.d === '自定义棋子')
  };

  const blob = new Blob([JSON.stringify(data)], {type: 'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  // 作战推演、WE-GO 与沙盒分开存档，互不覆盖
  a.download = G.wego ? 'mtse_save_wego.json' : (G.sandbox ? 'mtse_save_sandbox.json' : 'mtse_save.json');
  a.click();
  log(G.wego ? '已保存 WE-GO（独立存档）' : (G.sandbox ? '已保存沙盒（独立存档）' : '已保存作战推演'), 'lg-ok');
}

function doLoad() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json';
  inp.onchange = () => {
    const f = inp.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const d = JSON.parse(rd.result);

        // 自定义单位
        (d.custom || []).forEach(cd => {
          if (!DEF_BY_ID[cd.id]) {
            UNIT_DEFS.push(cd);
            DEF_BY_ID[cd.id] = cd;
          }
        });

        G.map = d.map;
        G.smokeCells = d.smokeCells && typeof d.smokeCells === 'object' ? d.smokeCells : {};
        G.creepingBarrage = null;
        G.mapType = d.mapType || 'encounter';
        G.mapSize = d.mapSize || 'medium';
        G.units = [];
        G.wrecks = [];
        MISSILES.length = 0;
        UID = 1;

        const uidMap = {};
        d.units.forEach(su => {
          const u = spawn(su.id, su.side, su.c, su.r, su.facing);
          if (u) {
            u.uid = su.uid;
            u.men = su.men; u.sup = su.sup;
            // 旧档没有 parts，且坦克血量仍是 1 人 1 点；读档时按新上限等比放大，
            // 避免满血旧坦克变成 4/24。新档有 parts，不会重复放大。
            var loadedHp = su.hp;
            if (!su.parts && u.maxHp > loadedHp && loadedHp <= (su.men || 1)) {
              loadedHp = loadedHp * u.maxHp / Math.max(1, su.men || 1);
            }
            u.hp = loadedHp;
            // 多弹种机制会在 spawn 时重排武器槽；旧档 ammo 长度可能更短，按新槽位补齐。
            u.ammo = (u.def.weapons || []).map((w, i) => {
              return (Array.isArray(su.ammo) && su.ammo[i] !== undefined) ? su.ammo[i] : w.ammo;
            });
            u.morale = su.morale; u.mp = su.mp; u.dead = su.dead;
            u.dugIn = su.dugIn || 0;
            u.apsShots = su.apsShots !== undefined ? su.apsShots : 3;
            u.shieldTurns = su.shieldTurns || 0;
            u.stance = su.stance || 'defense';
            u.rangedUsedThisTurn = su.rangedUsedThisTurn || false;
            u.cryptoBrokenBy = su.cryptoBrokenBy != null ? su.cryptoBrokenBy : null;
            u.cryptoProgress = su.cryptoProgress || 0;
            u.radarOn = su.radarOn !== false;
            u.radarIntermittent = !!su.radarIntermittent;
            u.exposureLevel = su.exposureLevel || 0;
            if (su.fuel !== undefined) u.fuel = su.fuel;
            if (su.maxFuel !== undefined) u.maxFuel = su.maxFuel;
            if (su.isDeployed !== undefined) u._isDeployed = !!su.isDeployed;
            u.turretDamaged = !!su.turretDamaged;
            u.crewWounded = su.crewWounded || 0;
            u.loaderWounded = !!su.loaderWounded;
            u._radarOffTurns = su.radarOffTurns || 0;
            // [F13 修正] 恢复部位损伤；旧档无该字段则保持 spawn 钩子算出的满血值
            if (su.parts && u.parts) {
              for (const k in u.parts) {
                const sp = su.parts[k];
                if (sp) { u.parts[k].hp = sp.hp; u.parts[k].max = sp.max; u.parts[k].destroyed = !!sp.destroyed; }
              }
            }
            u.mainGunFired = !!su.mainGunFired;
            u.formationId = su.formationId || null;
            uidMap[su.uid] = u;
          }
        });

        d.units.forEach(su => {
          if (su.cargoIds) {
            const u = uidMap[su.uid];
            su.cargoIds.forEach(cid => {
              const c = uidMap[cid];
              if (u && c) { c.carriedBy = u; u.cargo.push(c); }
            });
          }
        });

        // 多层编队：先恢复节点，再由 normalize 统一修复 parent/单位归属。
        G.formations = Array.isArray(d.formations) ? d.formations.map(f => ({
          id: f.id, side: f.side, echelon: f.echelon, name: f.name,
          parentId: f.parentId || null, childIds: [], unitUids: (f.unitUids || []).slice(),
          leaderUid: f.leaderUid != null ? f.leaderUid : null,
          mission: f.mission || 'defend', aiControlled: !!f.aiControlled,
          macro: f.macro || null, attachedTo: f.attachedTo || null,
          formedAt: f.formedAt != null ? f.formedAt : G.turn,
          color: f.color || null
        })) : [];
        G.formationSelId = null;
        G.showFormations = d.showFormations !== false;
        if (typeof formationMigrateLegacy === 'function' && !G.formations.length && Array.isArray(d.taskForces)) {
          formationMigrateLegacy(d.taskForces);
        }
        if (typeof formationNormalize === 'function') formationNormalize();

        (d.wrecks || []).forEach(wd => {
          const def = DEF_BY_ID[wd.defId];
          if (def) G.wrecks.push({c: wd.c, r: wd.r, def, side: wd.side, age: wd.age || 0});
        });

        G.turn = d.turn;
        G.side = d.side;
        G.ai = d.ai || [false, true];
        G.sideNat = d.sideNat || ['US', 'CN'];
        G.aiDifficulty = d.aiDifficulty || ['medium', 'medium'];
        G.aiPreference = d.aiPreference || ['balanced', 'balanced'];
        G.crypto = d.crypto || G.crypto;
        if (d.ewManual && typeof EW_MANUAL !== 'undefined') Object.assign(EW_MANUAL, d.ewManual);

        // 模块开关状态（S3）
        // 雷达 / 电子战是核心界面（雷达面板、电子战控制台的调频·干扰·破译）。
        // 存档不得把它们关掉，也不能把存档里的开关写回 localStorage ——
        // 否则刷新后 UI 里整块内容消失，用户只会看到空白面板。
        if (d.modules && window.MTSE && MTSE.modules && MTSE.modules.setOn) {
          const CORE_UI_KEYS = ['radar', 'ew'];
          Object.keys(d.modules).forEach(k => {
            if (CORE_UI_KEYS.indexOf(k) >= 0) return;
            MTSE.modules.setOn(k, !!d.modules[k], false);
          });
        }
        // 胜利条件 / 目标点 / 结果
        G.victory = d.victory || G.victory || {modes: ['annihilation'], turnLimit: 30, holdTurns: 3};
        if (Array.isArray(d.objectives)) G.objectives = d.objectives;
        G.gameResult = d.gameResult || null;
        G.wego = d.wego || null;
        G.sandbox = !!d.sandbox && !G.wego;
        // 沙盒是独立编辑器：读入沙盒档也不进入胜利结算
        G.gameOver = G.sandbox ? false : !!d.gameResult;
        if (G.sandbox) G.gameResult = null;
        // 读档后清空旧选择/旧模式，避免 G.sel 指向已不存在的单位
        G.sel = null;
        G.selectedUnits = [];
        G.mode = 'select';
        G.placeDef = null;
        G.attackMode = 'attack';
        G.hover = null;
        if (typeof updateVictoryPanel === 'function') updateVictoryPanel();

        document.getElementById('natSide0').value = G.sideNat[0];
        document.getElementById('natSide1').value = G.sideNat[1];
        document.getElementById('btnSide0ai').textContent = '蓝方：' + (G.ai[0] ? 'AI' : '人类');
        document.getElementById('btnSide1ai').textContent = '红方：' + (G.ai[1] ? 'AI' : '人类');

        computeEW();
        recalcVisibility();
        log('读取存档成功', 'lg-ok');
        draw();
        updateUI();
        if (typeof updateEWPanel === 'function') updateEWPanel();
        // 读档后按文件所属世界切换页面，不覆盖刚读入的状态
        if (window.MTSE_SHELL && MTSE_SHELL.adoptWorld) {
          MTSE_SHELL.adoptWorld(G.wego ? 'wego' : (G.sandbox ? 'sandbox' : 'battle'));
        }
      } catch (err) {
        alert('读取失败: ' + err.message);
      }
    };
    rd.readAsText(f);
  };
  inp.click();
}