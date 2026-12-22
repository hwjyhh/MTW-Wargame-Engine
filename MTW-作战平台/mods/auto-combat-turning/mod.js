(function () {
  if (!window.MTSE) return;

  MTSE.defineMod({
    id: 'auto-combat-turning',
    name: '自动攻击与平滑转向',
    version: '1.0.3',
    setup(api) {

      // 确保底层函数可用 (修复依赖丢失)
      if (typeof drawUnit !== 'undefined') window.drawUnit = drawUnit;
      if (typeof drawFacingArrow !== 'undefined') window.drawFacingArrow = drawFacingArrow;
      if (typeof handleClick !== 'undefined') window.handleClick = handleClick;
      if (typeof hasLOS !== 'undefined') window.hasLOS = hasLOS;
      if (typeof hexCenter !== 'undefined') window.hexCenter = hexCenter;
      if (typeof hexDist !== 'undefined') window.hexDist = hexDist;
      if (typeof orderFire !== 'undefined') window.orderFire = orderFire;
      if (typeof unitDrawPos !== 'undefined') window.unitDrawPos = unitDrawPos;

      // =========================================================
      // 1. 全局状态
      // =========================================================
      // 保留上一次显式开关；避免 mod 重建/读档后悄悄变回关闭。
      if (typeof G.autoAttackEnabled !== 'boolean') {
        let saved = null;
        try { saved = localStorage.getItem('mtse_auto_attack'); } catch (e) {}
        G.autoAttackEnabled = saved === '1';
      }
      let _attackCooldown = 0; 

      // =========================================================
      // 2. 鼠标点击转向
      // =========================================================
      api.override('handleClick', orig => function (c, r) {
        if (G.mode === 'select' && G.sel && !G.sel.dead) {
          if (c !== G.sel.c || r !== G.sel.r) {
            const t = hexCenter(c, r, 1);
            const a = hexCenter(G.sel.c, G.sel.r, 1);
            const ux = t.x - a.x, uy = t.y - a.y;
            const len = Math.hypot(ux, uy);
            if (len > 0.01) {
              let bestDir = G.sel.facing, bestDot = -2;
              for (let i = 0; i < 6; i++) {
                const dot = (ux * DIR_PIX[i][0] + uy * DIR_PIX[i][1]) / len;
                if (dot > bestDot) { bestDot = dot; bestDir = i; }
              }
              G.sel.targetFacing = bestDir;
            }
          }
        }
        return orig(c, r);
      });

      api.override('spawn', orig => function (defId, side, c, r, facing) {
        const u = orig(defId, side, c, r, facing);
        if (u) {
          u.targetFacing = u.facing;
          u.visualFacing = u.facing * 60;
        }
        return u;
      });

      // =========================================================
      // 3. 平滑转向动画计算
      // =========================================================
      function updateTurningAnimation(dt) {
        G.units.forEach(u => {
          if (u.dead) return;
          if (u.targetFacing === undefined) u.targetFacing = u.facing;
          if (u.visualFacing === undefined) u.visualFacing = u.facing * 60;

          const targetAngle = u.targetFacing * 60;
          let diff = targetAngle - u.visualFacing;

          while (diff > 180) diff -= 360;
          while (diff < -180) diff += 360;

          if (Math.abs(diff) > 1) {
            const step = Math.sign(diff) * 180 * dt;
            if (Math.abs(diff) < 180 * dt) {
              u.visualFacing = targetAngle;
            } else {
              u.visualFacing += step;
            }
            u.facing = Math.round(((u.visualFacing % 360) + 360) % 360 / 60) % 6;
            if (typeof markDirty === 'function') markDirty();
          }
        });
      }

      // =========================================================
      // 4. 自动索敌攻击
      // =========================================================
      function processAutoAttack(dt) {
        if (!G.autoAttackEnabled || G.aiRunning || G.gameOver) return;
        // WE-GO 规划暂停/执行锁命令，编辑器也不应自动开火；只在作战推演/沙盒生效。
        const page = document.body.dataset.page;
        if (page !== 'battle' && page !== 'sandbox') return;
        if (window.MTSE_WEGO && G.wego && G.wego.active) return;
        
        _attackCooldown += dt;
        if (_attackCooldown < 0.5) return; 
        _attackCooldown = 0;

        const myUnits = G.units.filter(u => !u.dead && u.side === G.side && !u.carriedBy && !u.moving);
        const fog = !!G.opt.fog;
        
        myUnits.forEach(u => {
          // 关掉战争迷雾时 spotted 可能仍停留在“未侦察”，不能拿它当硬门槛。
          const enemies = G.units.filter(e =>
            !e.dead && e.side !== G.side && !e.carriedBy &&
            (!fog || e.spotted[G.side])
          ).sort((a, b) => hexDist(u, a) - hexDist(u, b));
          if (!enemies.length) return;

          // 不要只挑最近的一个：最近的目标可能超出射程/没有视线，
          // 后面在射程内的目标仍然应该开火。
          let target = null, wIdx = -1;
          for (const e of enemies) {
            const idx = typeof findBestWeapon === 'function' ? findBestWeapon(u, e) : -1;
            if (idx < 0) continue;
            if (hexDist(u, e) > u.def.weapons[idx].r) continue;
            if (!hasLOS(u, e)) continue;
            target = e; wIdx = idx;
            break;
          }
          if (!target) return;

          const t = hexCenter(target.c, target.r, 1);
          const a = hexCenter(u.c, u.r, 1);
          const ux = t.x - a.x, uy = t.y - a.y;
          const len = Math.hypot(ux, uy);
          if (len > 0.01) {
            let bestDir = u.facing, bestDot = -2;
            for (let i = 0; i < 6; i++) {
              const dot = (ux * DIR_PIX[i][0] + uy * DIR_PIX[i][1]) / len;
              if (dot > bestDot) { bestDot = dot; bestDir = i; }
            }
            u.targetFacing = bestDir;
          }

          // 修复：使用全局 orderFire
          log(`⚡ 自动攻击：${u.def.name} 锁定 ${target.def.name}`, 'lg-ok');
          orderFire(u, target, [wIdx], 'attack');
          if (typeof draw === 'function') draw();
        });
      }

      // 挂载到 tick 循环
      api.override('tickMovement', orig => function (dt) {
        orig(dt);
        updateTurningAnimation(dt);
        processAutoAttack(dt);
      });

      // =========================================================
      // 5. 顶部 UI 开关
      // =========================================================
      function syncAutoButton(btn) {
        if (!btn) return;
        if (G.autoAttackEnabled) {
          btn.textContent = '⚡ 自动攻击：开';
          btn.style.background = 'linear-gradient(180deg,#1f6feb,#1550b5)';
          btn.style.borderColor = '#79c0ff';
          btn.style.color = '#fff';
          btn.title = '自动攻击已开启：自动射击射程内、有视线的可见目标';
        } else {
          btn.textContent = '⚡ 自动攻击：关';
          btn.style.background = '#21262d';
          btn.style.borderColor = '#30363d';
          btn.style.color = '#8b949e';
          btn.title = '自动攻击已关闭：点击开启，只对射程内、有视线的可见目标生效';
        }
      }

      function buildButton() {
        const existing = document.getElementById('btnAutoAttack');
        if (existing) {
          if (existing.closest('#autoAttackTop')) return;
          const oldRow = existing.closest('#autoAttackRow');
          if (oldRow) oldRow.remove();
        }

        const top = document.getElementById('topbar');
        const end = document.getElementById('btnEnd');
        if (!top) { setTimeout(buildButton, 500); return; }

        const row = document.createElement('div');
        row.id = 'autoAttackTop';
        row.className = 'auto-attack-top';

        const btn = document.createElement('button');
        btn.id = 'btnAutoAttack';
        btn.className = 'sm auto-attack-btn';
        btn.type = 'button';
        syncAutoButton(btn);
        row.appendChild(btn);

        if (end && end.parentNode === top) top.insertBefore(row, end);
        else top.appendChild(row);

        btn.onclick = () => {
          G.autoAttackEnabled = !G.autoAttackEnabled;
          try { localStorage.setItem('mtse_auto_attack', G.autoAttackEnabled ? '1' : '0'); } catch (e) {}
          syncAutoButton(btn);
          log(G.autoAttackEnabled
            ? '⚡ 自动攻击已开启：单位会自动射击射程内、有视线的敌人'
            : '⚡ 自动攻击已关闭', G.autoAttackEnabled ? 'lg-ok' : 'lg-sys');
        };
      }

      if (!document.getElementById('autoAttackStyle')) {
        const st = document.createElement('style');
        st.id = 'autoAttackStyle';
        st.textContent = [
          '#autoAttackTop{display:flex;align-items:center;flex:0 0 auto;margin-left:2px}',
          '#topbar .auto-attack-btn{height:28px;padding:0 9px;font-size:10px;font-weight:700;letter-spacing:.04em;white-space:nowrap;border:1px solid #30363d;border-radius:4px;transition:background .15s,border-color .15s,color .15s}',
          'body[data-page="wego"] #autoAttackTop,body[data-page="edit"] #autoAttackTop{display:none!important}',
          '@media(max-width:760px){#topbar .auto-attack-btn{padding:0 6px;font-size:9.5px;letter-spacing:0}}'
        ].join('');
        document.head.appendChild(st);
      }

      setTimeout(buildButton, 800);
      console.log('[auto-combat-turning] 自动攻击与平滑转向系统加载完毕');
    }
  });
})();