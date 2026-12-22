(function () {
  if (!window.MTSE) return;

  MTSE.defineMod({
    id: 'save-fix',
    name: '存档读取防崩溃补丁',
    version: '1.1.1',
    setup(api) {

      api.override('doLoad', orig => function () {
        // 重写 input 的 onchange 逻辑，在底层拦截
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

              // 自定义单位注册
              (d.custom || []).forEach(cd => {
                if (!DEF_BY_ID[cd.id]) {
                  UNIT_DEFS.push(cd);
                  DEF_BY_ID[cd.id] = cd;
                }
              });

              G.map = d.map;
              G.mapType = d.mapType || 'encounter';
              G.mapSize = d.mapSize || 'medium';
              G.units = [];
              G.wrecks = [];
              if (typeof MISSILES !== 'undefined') MISSILES.length = 0;
              UID = 1;

              const uidMap = {};
              let skipped = 0;

              d.units.forEach(su => {
                // 如果单位不存在，跳过
                if (!DEF_BY_ID[su.id]) {
                  skipped++;
                  return; 
                }
                
                const u = api.spawn(su.id, su.side, su.c, su.r, su.facing);
                if (u) {
                  u.uid = su.uid;
                  u.hp = su.hp; u.men = su.men; u.ammo = su.ammo; u.sup = su.sup;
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

              G.victory = d.victory || G.victory || {modes: ['annihilation'], turnLimit: 30, holdTurns: 3};
              if (Array.isArray(d.objectives)) G.objectives = d.objectives;
              G.gameResult = d.gameResult || null;
              G.wego = d.wego || null;
              G.sandbox = !!d.sandbox && !G.wego;
              G.gameOver = G.sandbox ? false : !!d.gameResult;
              if (G.sandbox) G.gameResult = null;
              G.sel = null;
              G.selectedUnits = [];
              G.mode = 'select';
              G.placeDef = null;
              G.attackMode = 'attack';
              G.hover = null;
              if (typeof updateVictoryPanel === 'function') updateVictoryPanel();

              const n0 = document.getElementById('natSide0');
              const n1 = document.getElementById('natSide1');
              if (n0) n0.value = G.sideNat[0];
              if (n1) n1.value = G.sideNat[1];
              if (document.getElementById('btnSide0ai')) document.getElementById('btnSide0ai').textContent = '蓝方：' + (G.ai[0] ? 'AI' : '人类');
              if (document.getElementById('btnSide1ai')) document.getElementById('btnSide1ai').textContent = '红方：' + (G.ai[1] ? 'AI' : '人类');

              if (typeof computeEW === 'function') computeEW();
              if (typeof recalcVisibility === 'function') recalcVisibility();
              
              api.log(`读取存档成功！${skipped > 0 ? `(已自动跳过 ${skipped} 个缺失的 Mod 单位)` : ''}`, 'lg-ok');
              
              // 视角重置到地图中心
              const centerWC = api.hexCenter(Math.floor(G.map.cols / 2), Math.floor(G.map.rows / 2), HS);
              G.cam = {x: centerWC.x, y: centerWC.y, z: 0.8};

              if (typeof draw === 'function') draw();
              if (typeof updateUI === 'function') updateUI();
              if (typeof updateEWPanel === 'function') updateEWPanel();
              // 读档后按文件所属世界切换页面，不覆盖刚读入的状态
              if (window.MTSE_SHELL && MTSE_SHELL.adoptWorld) {
                MTSE_SHELL.adoptWorld(G.wego ? 'wego' : (G.sandbox ? 'sandbox' : 'battle'));
              }
              
            } catch (err) {
              alert('读取失败: ' + err.message);
              console.error(err);
            }
          };
          rd.readAsText(f);
        };
        inp.click();
      });
      console.log('[save-fix] 存档防崩溃补丁已加载');
    }
  });
})();