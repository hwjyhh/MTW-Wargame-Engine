/* ============================================================
 * mods/electronic-warfare/mod.js
 * 电子战（从 core 的 js/systems/ew.js + js/ui/ew-console.js 拆出）
 *
 * 关闭方式：index.json 移除本项，或 MTSE.modules.setOn('ew', false)
 * 核心侧全部调用点都有 typeof 保护，本模块缺席时游戏照常运行（无电子战）。
 * ============================================================ */
(function () {
  if (!window.MTSE) return;

  MTSE.defineMod({
    id: 'electronic-warfare',
    name: '电子战',
    version: '1.0.0',
    setup(api) {
      const G = api.game;

      /* ---------- 模块开关（运行时可关） ---------- */
      function ewEnabled() {
        return !(window.MTSE && window.MTSE.modules && !window.MTSE.modules.isOn('ew'));
      }

      /* ---------- 手动调频状态（原 MODULE 5） ---------- */
      const EW_MANUAL = {
        side: 0,
        freq: [100, 100],
        power: [50, 50],
        bandwidth: [50, 50],
        band: ['VHF', 'VHF'],
        panelOpen: true,
        activeTab: 'freq',
        pickingTarget: null,
        selectedTarget: null,
        cipherTarget: null,
        cipherActive: false,
        jamBand: 'VHF'
      };
      window.EW_MANUAL = EW_MANUAL;

      /* ---------- 调频倍率计算 ---------- */
      function getManualFreqMultiplier(side) {
        const freq = EW_MANUAL.freq[side];
        const power = EW_MANUAL.power[side];
        const bw = EW_MANUAL.bandwidth[side];
        return {
          range: 0.5 + (power / 100) * 1.5,
          pen: 0.6 + (freq / 300) * 1.0,
          accuracy: 0.5 + (bw / 100) * 1.0
        };
      }

      /* ---------- 软杀伤干扰（含调频影响） ---------- */
      function executeJamming(jammer, c, r, band) {
        if (!ewEnabled()) return false;
        if (!jammer || jammer.dead || jammer.def.ew.jam <= 0) return false;
        if (jammer.mp < 2) { log('MP不足(2)', 'lg-sys'); return false; }

        const mult = getManualFreqMultiplier(jammer.side);
        const baseRange = 3 + jammer.def.ew.jam * 0.5;
        const maxRange = baseRange * mult.range;
        const dist = hexDist(jammer, {c, r});
        if (dist > maxRange) { log(`超干扰范围 (${dist.toFixed(1)}>${maxRange.toFixed(1)})`, 'lg-sys'); return false; }

        band = band || EW_MANUAL.band[jammer.side] || 'VHF';
        const radius = Math.ceil(2 * mult.range);
        const targets = G.units.filter(u =>
          !u.dead && u.side !== jammer.side && !u.carriedBy && hexDist({c, r}, u) <= radius
        );
        if (targets.length === 0) { log('附近无敌方单位', 'lg-sys'); return false; }

        jammer.mp -= 2;
        jammer.ewActive = {mode: 'jam', band, c, r, turnsLeft: 2};
        addEffect('text', c, r, {dur: 30, text: '软杀伤' + band, color: '#d0a0e0'});

        targets.forEach(t => {
          addEffect('muzzle', t.c, t.r, {dur: 25, color: '#d0a0e0'});
          if (Math.random() < 0.3 * mult.accuracy) t.pulseStunned = Math.max(t.pulseStunned || 0, 1);
        });

        log(`📡 ${jammer.def.name} 对(${c},${r}) [${band}]功率${EW_MANUAL.power[jammer.side]}% 软杀伤${targets.length}单位`, 'lg-ew');
        computeEW();
        recalcVisibility();
        return true;
      }

      /* ---------- 电子侦察 ---------- */
      function executeEWRecon(unit, c, r) {
        if (!ewEnabled()) return false;
        if (!unit || unit.dead) return false;
        if (unit.mp < 1) { log('MP不足(1)', 'lg-sys'); return false; }

        const dist = hexDist(unit, {c, r});
        const maxRange = Math.max(unit.def.sens.v, unit.def.sens.t, unit.def.sens.radar) + 2;
        if (dist > maxRange) { log('超侦察范围', 'lg-sys'); return false; }

        unit.mp -= 1;
        let found = 0;
        G.units.forEach(u => {
          if (u.dead || u.side === unit.side || u.carriedBy) return;
          const d = hexDist({c, r}, u);
          if (d > 1) return;
          u.spotted[unit.side] = true;
          u.lastKnown[unit.side] = {c: u.c, r: u.r};
          found++;
          log(`🔍 ${unit.def.name} 侦察到 ${u.def.name} (${u.c},${u.r})`, 'lg-comm');
        });
        if (found === 0) log(`🔍 ${unit.def.name} 未发现电子信号`, 'lg-comm');
        addEffect('text', c, r, {dur: 30, text: '侦察', color: '#79c0ff'});
        recalcVisibility();
        return true;
      }

      /* ---------- 电子欺骗 ---------- */
      function executeDecoy(unit, c, r) {
        if (!ewEnabled()) return false;
        if (!unit || unit.dead || unit.def.ew.decoy <= 0) return false;
        if (unit.mp < 2) { log('MP不足(2)', 'lg-sys'); return false; }
        if (hexDist(unit, {c, r}) > 3) { log('超范围(3)', 'lg-sys'); return false; }

        unit.mp -= 2;
        addEffect('muzzle', c, r, {dur: 40, color: '#e06a9a'});
        addEffect('text', c, r, {dur: 50, text: '诱饵', color: '#e06a9a'});
        log(`🎭 ${unit.def.name} 在 (${c},${r}) 投放诱饵`, 'lg-ew');
        unit.ewActive = {mode: 'decoy', c, r, turnsLeft: 3};
        return true;
      }

      /* ---------- 电子防护 ---------- */
      function executeShield(unit) {
        if (!ewEnabled()) return false;
        if (!unit || unit.dead) return false;
        if (unit.mp < 1) { log('MP不足(1)', 'lg-sys'); return false; }

        unit.mp -= 1;
        const targets = [unit, ...G.units.filter(u =>
          !u.dead && u.side === unit.side && u !== unit && hexDist(u, unit) <= 1
        )];
        targets.forEach(u => { u.shieldTurns = (u.shieldTurns || 0) + 2; });
        addEffect('text', unit.c, unit.r, {dur: 30, text: '电子防护', color: '#7ee787'});
        targets.forEach(u => addEffect('muzzle', u.c, u.r, {dur: 20, color: '#7ee787'}));
        log(`🛡 ${unit.def.name} 电子防护 ${targets.length}单位(2回合)`, 'lg-ew');
        return true;
      }

      /* ---------- 反辐射导弹 ---------- */
      function executeARM(unit, c, r) {
        if (!ewEnabled()) return false;
        if (!unit || unit.dead) return false;
        const target = unitAt(c, r);
        if (!target || target.dead || target.side === unit.side) { log('目标无效', 'lg-sys'); return false; }

        const hasRadar = target.def.sens.radar >= 3 ||
                         target.def.cap.includes('雷达') ||
                         target.def.weapons.some(w => w.band === 'RADAR');
        if (!hasRadar) { log('该目标无雷达辐射', 'lg-sys'); return false; }

        let wIdx = -1;
        unit.def.weapons.forEach((w, i) => {
          if ((w.n.includes('反辐射') || w.n.includes('HARM') || w.n.includes('Kh-31')) && wIdx < 0) wIdx = i;
        });
        if (wIdx < 0) { log(`${unit.def.name} 无反辐射武器`, 'lg-sys'); return false; }

        const w = unit.def.weapons[wIdx];
        if (unit.fired[wIdx] >= 1) { log('反辐射武器本回合已攻击', 'lg-sys'); return false; }
        const dist = hexDist(unit, target);
        if (dist > w.r) { log(`超出射程(${dist}>${w.r})`, 'lg-sys'); return false; }
        const ammoCost = Math.max(1, Math.round(w.rof));
        if (unit.ammo[wIdx] < ammoCost) { log('弹药不足', 'lg-sys'); return false; }

        unit.ammo[wIdx] -= ammoCost;
        unit.fired[wIdx] += 1;
        unit.mp = Math.max(0, unit.mp - 1);
        addEffect('muzzle', unit.c, unit.r, {dur: 25, color: '#ff3060'});

        const p = 0.9;
        if (Math.random() < p) {
          const dmg = rnd(3.5, 5.5);
          target.hp -= dmg;
          if (target.hp <= 0) { target.dead = true; spawnWreck(target); }
          addEffect('explosion', target.c, target.r, {dur: 45, size: 2.0, color: '#ff3060'});
          addEffect('text', target.c, target.r, {dur: 50, text: '🚀反辐射', color: '#ff3060'});
          log(`🚀 ${unit.def.name} 反辐射导弹命中 ${target.def.name}（雷达源）伤害 ${dmg.toFixed(1)}`, 'lg-hit');
          // 邻近雷达单位短暂瘫痪
          G.units.filter(u => !u.dead && u.side === target.side && hexDist(u, target) <= 1 && u.def.sens.radar >= 3)
            .forEach(u2 => {
              u2.sensorDown = 3;
              addEffect('text', u2.c, u2.r, {dur: 40, text: '雷达瘫痪', color: '#ff3060'});
            });
        } else {
          log(`🚀 ${unit.def.name} 反辐射导弹未命中 ${target.def.name}`, 'lg-sys');
        }
        recalcVisibility();
        updateUI();
        return true;
      }

      /* ---------- 反炮兵雷达主动扫描 ---------- */
      function executeCounterBattery(unit) {
        if (!ewEnabled()) return false;
        if (!unit || unit.dead) return false;
        if (unit.mp < 2) { log('MP不足(2)', 'lg-sys'); return false; }

        const hasRadar = unit.def.cap.includes('反炮兵') || unit.def.sens.radar >= 5;
        if (!hasRadar) { log('该单位无反炮兵雷达', 'lg-sys'); return false; }

        unit.mp -= 2;
        const scanR = Math.max(unit.def.sens.radar * 1.5, 8);
        let found = 0;

        G.units.filter(u => !u.dead && u.side !== unit.side && u.def.cat === 'ARTY')
          .forEach(tgt => {
            if (hexDist(unit, tgt) <= scanR) {
              G.counterBattery.push({
                c: tgt.c, r: tgt.r, markTurn: G.turn,
                fromSide: unit.side, unitUid: tgt.uid, radius: 2
              });
              addEffect('text', tgt.c, tgt.r, {dur: 50, text: '反炮兵!', color: '#ff9f5a'});
              log(`📻 ${unit.def.name} 反炮兵锁定 ${tgt.def.name} (${tgt.c},${tgt.r})`, 'lg-comm');
              found++;
            }
          });

        if (found === 0) log(`📻 ${unit.def.name} 未发现敌方炮兵`, 'lg-comm');
        addEffect('muzzle', unit.c, unit.r, {dur: 30, color: '#ff9f5a'});
        return true;
      }

      /* ---------- 密码破译 ---------- */
      function executeHack(unit, c, r) {
        if (!ewEnabled()) return false;
        if (!unit || unit.dead) return false;
        if (unit.mp < 2) { log('MP不足(2)', 'lg-sys'); return false; }

        const target = unitAt(c, r);
        if (!target || target.dead) { log('该格无目标', 'lg-sys'); return false; }
        if (target.side === unit.side) { log('不能破译友军', 'lg-sys'); return false; }

        const hasEW = unit.def.ew.jam >= 5 || unit.def.cat === 'EW';
        if (!hasEW) { log('该单位无破译能力(需干扰>=5)', 'lg-sys'); return false; }
        if (hexDist(unit, target) > 6) { log('超出破译范围(6)', 'lg-sys'); return false; }

        unit.mp -= 2;
        const cb = G.crypto[unit.side];
        if (cb.targetUid !== target.uid) {
          cb.targetUid = target.uid;
          cb.progress = 0;
          cb.targetSide = target.side;
          cb.startTurn = G.turn;
        }

        const gain = 10 + unit.def.ew.jam * 2 + unit.def.training * 0.5;
        cb.progress = Math.min(CRYPTO_INFO.threshold, cb.progress + gain);
        target.cryptoProgress = cb.progress;
        addEffect('text', c, r, {dur: 40, text: `破译 ${cb.progress.toFixed(0)}%`, color: '#f0883e'});
        log(`🔐 ${unit.def.name} 对 ${target.def.name} 破译进度 ${cb.progress.toFixed(0)}%`, 'lg-crypto');

        if (cb.progress >= CRYPTO_INFO.threshold) {
          log(`🔓 破译完成！${target.def.name} 通信已完全破解`, 'lg-crypto');
          target.cryptoBrokenBy = unit.side;
          target.spotted[unit.side] = true;
          cb.progress = 0;
          cb.targetUid = null;
        }
        return true;
      }

      /* ---------- 反炮兵自动触发（远程射击后调用） ---------- */
      function triggerCounterBattery(fromSide, fireC, fireR, unitUid) {
        if (!ewEnabled()) return;
        const observers = [];
        G.units.forEach(u => {
          if (u.dead || u.side === fromSide || u.carriedBy) return;
          const isCB = u.def.cap.includes('反炮兵') || u.def.sens.radar >= 5;
          if (!isCB) return;
          const d = hexDist(u, {c: fireC, r: fireR});
          if (d > u.def.sens.radar * 1.5 + 2) return;
          observers.push(u);
        });
        if (!observers.length) return;

        // 同一发射单位/位置只保留一个反炮兵标记；多个观察哨只刷新时间，不再叠圈。
        let mark = null;
        if (unitUid != null) {
          mark = (G.counterBattery || []).find(cb => cb.unitUid === unitUid);
        }
        if (!mark) {
          mark = (G.counterBattery || []).find(cb =>
            cb.fromSide === fromSide && cb.c === fireC && cb.r === fireR
          );
        }
        if (mark) {
          mark.c = fireC;
          mark.r = fireR;
          mark.markTurn = G.turn;
          if (unitUid != null) mark.unitUid = unitUid;
        } else {
          G.counterBattery.push({
            c: fireC, r: fireR, markTurn: G.turn,
            fromSide, unitUid: unitUid != null ? unitUid : null, radius: 2
          });
        }

        addEffect('text', fireC, fireR, { dur: 30, text: '反炮兵', color: '#ff9f5a' });
        if (observers.length === 1) {
          log(`📻 ${observers[0].def.name} 反炮兵锁定 (${fireC},${fireR})`, 'lg-comm');
        } else {
          log(`📻 反炮兵锁定 (${fireC},${fireR}) ×${observers.length}`, 'lg-comm');
        }
      }

      function pruneCounterBatteryMarks() {
        if (!G || !Array.isArray(G.counterBattery)) return;
        const units = G.units || [];
        G.counterBattery = G.counterBattery.filter(cb => {
          if (!cb) return false;
          if (cb.unitUid != null) {
            const u = units.find(x => x.uid === cb.unitUid);
            return !!u && !u.dead;
          }
          // 兼容旧存档/旧标记：没有 unitUid 时按最后位置找存活单位。
          return units.some(x =>
            !x.dead && x.side === cb.fromSide && x.c === cb.c && x.r === cb.r
          );
        });
      }

      /* ---------- EW 模式点击处理（由 input/mouse.js 调用） ---------- */
      function handleEWMode(c, r) {
        if (!ewEnabled()) { log('电子战模块已关闭', 'lg-sys'); return; }
        if (!G.sel || G.sel.dead) return;
        const u = G.sel;
        if (!u.def.ew.jam && !u.def.ew.eccm && !u.def.ew.decoy && u.def.cat !== 'EW' && u.def.cat !== 'RECON') {
          log('该单位无电子战能力', 'lg-sys');
          return;
        }

        if (ewMode === 'jam') {
          const band = prompt('选择干扰频段:\nVHF/UHF/HF/SATCOM/RADAR', 'VHF') || 'VHF';
          executeJamming(u, c, r, band);
        }
        else if (ewMode === 'recon')  executeEWRecon(u, c, r);
        else if (ewMode === 'decoy')  executeDecoy(u, c, r);
        else if (ewMode === 'shield') executeShield(u);
        else if (ewMode === 'arm')    executeARM(u, c, r);
        else if (ewMode === 'counter') executeCounterBattery(u);
        else if (ewMode === 'hack')   executeHack(u, c, r);

        computeEW();
        recalcVisibility();
        updateUI();
        draw();
      }

      /* ============================================================
       * 电子战控制台（DOM + 事件绑定 + 面板刷新）
       * CSS 已在 css/overlays.css 中，这里只做 DOM 注入和逻辑
       * ============================================================ */

      /* ---------- 控制台 DOM 注入 ---------- */
      function initEWPanel() {
        const stage = document.getElementById('stage');
        if (!stage || document.getElementById('ewConsole')) return;

        const console = document.createElement('div');
        console.id = 'ewConsole';
        console.innerHTML = `
    <div id="ewConsoleHeader">
      <h3>📡 电子战控制台</h3>
      <span class="toggle" id="ewToggleIcon">▼</span>
    </div>
    <div id="ewConsoleBody">
      <div class="ew-tabs">
        <button data-tab="freq" class="on">调频</button>
        <button data-tab="jam">干扰</button>
        <button data-tab="cipher">破译</button>
        <button data-tab="status">状态</button>
      </div>
      <div class="ew-pane on" data-pane="freq">
        <div class="ew-label"><span>主频段</span></div>
        <div class="ew-band-btns" id="ewMainBandBtns">
          ${EW_BANDS_ALL.map(b => `<button data-band="${b}">${b}</button>`).join('')}
        </div>
        <div class="ew-label"><span>频率 MHz</span><span id="ewFreqVal">100</span></div>
        <input type="range" class="ew-slider" id="ewFreqRange" min="30" max="300" value="100">
        <div class="ew-label"><span>功率 %</span><span id="ewPowerVal">50</span></div>
        <input type="range" class="ew-slider" id="ewPowerRange" min="10" max="100" value="50">
        <div class="ew-label"><span>带宽 %</span><span id="ewBandwidthVal">50</span></div>
        <input type="range" class="ew-slider" id="ewBandwidthRange" min="10" max="100" value="50">
        <div class="hint" style="margin-top:4px;font-size:9px">频率↑精度↑ 功率↑范围↑ 带宽↑压制↑</div>
        <div class="ew-actions" style="grid-template-columns:1fr">
          <button id="ewApplyFreq">✓ 应用调频</button>
        </div>
      </div>
      <div class="ew-pane" data-pane="jam">
        <div class="ew-target-box" id="ewJamTargetBox">未选择目标格</div>
        <button id="ewPickJamTarget" style="width:100%;margin:3px 0;padding:5px;background:#21262d;border:1px solid #30363d;color:#c9d1d9;border-radius:4px;font-size:10px;cursor:pointer">🎯 在地图上选择目标格</button>
        <div class="ew-label"><span>干扰频段</span></div>
        <div class="ew-band-btns" id="ewJamBandBtns">
          ${EW_BANDS_ALL.map(b => `<button data-band="${b}">${b}</button>`).join('')}
        </div>
        <div class="ew-label"><span>作用半径</span><span id="ewJamRange">2.0格</span></div>
        <div class="ew-actions">
          <button id="ewDoJam">📡 软杀伤</button>
          <button id="ewDoARM">💥 反辐射</button>
          <button id="ewDoPulse">⚡ 电子脉冲</button>
          <button id="ewDoCounter">📻 反炮兵</button>
        </div>
      </div>
      <div class="ew-pane" data-pane="cipher">
        <div class="ew-target-box" id="ewCipherTargetBox">未选择破译目标</div>
        <button id="ewPickCipherTarget" style="width:100%;margin:3px 0;padding:5px;background:#21262d;border:1px solid #30363d;color:#c9d1d9;border-radius:4px;font-size:10px;cursor:pointer">🔐 在地图上选择敌方目标</button>
        <div class="ew-label"><span>破译进度</span><span id="ewCipherPct">0%</span></div>
        <div class="ew-progress"><i id="ewCipherBar" style="width:0%"></i></div>
        <div class="ew-actions">
          <button id="ewStartCipher">▶ 开始破译</button>
          <button id="ewPauseCipher">⏸ 暂停</button>
        </div>
        <div class="hint" style="margin-top:4px;font-size:9px">破译后目标永久暴露 · 命中+20% · 每回合+8%</div>
      </div>
      <div class="ew-pane" data-pane="status">
        <div class="ew-status-row"><span class="k">主频段</span><span class="v" id="ewStatusBand">VHF</span></div>
        <div class="ew-status-row"><span class="k">频率</span><span class="v" id="ewStatusFreq">100MHz</span></div>
        <div class="ew-status-row"><span class="k">功率</span><span class="v" id="ewStatusPower">50%</span></div>
        <div class="ew-status-row"><span class="k">带宽</span><span class="v" id="ewStatusBW">50%</span></div>
        <div class="ew-status-row"><span class="k">本方干扰源</span><span class="v" id="ewStatusJammers">0</span></div>
        <div class="ew-status-row"><span class="k">频谱占用</span><span class="v" id="ewStatusSpec">0%</span></div>
        <div class="ew-status-row"><span class="k">通信链路</span><span class="v" id="ewStatusComm">100%</span></div>
        <div class="ew-status-row"><span class="k">破译进度</span><span class="v" id="ewStatusCipher">0%</span></div>
        <div class="ew-status-row"><span class="k">反炮兵标记</span><span class="v" id="ewStatusCB">0</span></div>
      </div>
    </div>
  `;
        stage.appendChild(console);
        bindEWPanelEvents();
        updateEWPanel();
      }

      /* ---------- 控制台事件绑定 ---------- */
      function bindEWPanelEvents() {
        document.getElementById('ewConsoleHeader').onclick = () => {
          EW_MANUAL.panelOpen = !EW_MANUAL.panelOpen;
          document.getElementById('ewConsole').classList.toggle('collapsed', !EW_MANUAL.panelOpen);
          document.getElementById('ewToggleIcon').textContent = EW_MANUAL.panelOpen ? '▼' : '▶';
        };

        document.querySelectorAll('.ew-tabs button').forEach(btn => {
          btn.onclick = () => {
            const tab = btn.dataset.tab;
            EW_MANUAL.activeTab = tab;
            document.querySelectorAll('.ew-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
            document.querySelectorAll('.ew-pane').forEach(p => p.classList.toggle('on', p.dataset.pane === tab));
          };
        });

        document.querySelectorAll('#ewMainBandBtns button').forEach(btn => {
          btn.onclick = () => {
            EW_MANUAL.band[EW_MANUAL.side] = btn.dataset.band;
            updateEWPanel();
          };
        });

        document.getElementById('ewFreqRange').oninput = e => {
          EW_MANUAL.freq[EW_MANUAL.side] = parseInt(e.target.value);
          document.getElementById('ewFreqVal').textContent = e.target.value;
          updateEWPanel();
        };
        document.getElementById('ewPowerRange').oninput = e => {
          EW_MANUAL.power[EW_MANUAL.side] = parseInt(e.target.value);
          document.getElementById('ewPowerVal').textContent = e.target.value;
          updateEWPanel();
        };
        document.getElementById('ewBandwidthRange').oninput = e => {
          EW_MANUAL.bandwidth[EW_MANUAL.side] = parseInt(e.target.value);
          document.getElementById('ewBandwidthVal').textContent = e.target.value;
          updateEWPanel();
        };

        document.getElementById('ewApplyFreq').onclick = () => {
          const side = EW_MANUAL.side;
          log(`📻 调频应用：${EW_MANUAL.band[side]} ${EW_MANUAL.freq[side]}MHz 功率${EW_MANUAL.power[side]}% 带宽${EW_MANUAL.bandwidth[side]}%`, 'lg-ew');
          updateEWPanel();
          draw();
        };

        document.querySelectorAll('#ewJamBandBtns button').forEach(btn => {
          btn.onclick = () => { EW_MANUAL.jamBand = btn.dataset.band; updateEWPanel(); };
        });

        document.getElementById('ewPickJamTarget').onclick = () => {
          EW_MANUAL.pickingTarget = 'jam';
          log('🎯 请在地图上点击目标格', 'lg-ew');
          document.getElementById('ewConsole').classList.add('ew-picking');
        };
        document.getElementById('ewPickCipherTarget').onclick = () => {
          EW_MANUAL.pickingTarget = 'cipher';
          log('🔐 请在地图上点击敌方目标', 'lg-crypto');
          document.getElementById('ewConsole').classList.add('ew-picking');
        };

        document.getElementById('ewDoJam').onclick = () => {
          const target = EW_MANUAL.selectedTarget;
          if (!target) { log('请先选择目标格', 'lg-sys'); return; }
          const jammers = G.units.filter(u => !u.dead && u.side === G.side && (u.def.ew.jam > 0 || u.def.cat === 'EW') && u.mp >= 2);
          if (!jammers.length) { log('无可用电子战单位', 'lg-sys'); return; }
          jammers.sort((a, b) => hexDist(a, target) - hexDist(b, target));
          executeJamming(jammers[0], target.c, target.r, EW_MANUAL.jamBand);
          draw();
        };
        document.getElementById('ewDoARM').onclick = () => {
          const target = EW_MANUAL.selectedTarget;
          if (!target) { log('请先选择目标格', 'lg-sys'); return; }
          const u = unitAt(target.c, target.r);
          if (!u) { log('该格无目标', 'lg-sys'); return; }
          const armUnits = G.units.filter(a => !a.dead && a.side === G.side && a.def.weapons.some(w => w.n.includes('反辐射') || w.n.includes('HARM') || w.n.includes('Kh-31')));
          if (!armUnits.length) { log('本方无反辐射单位', 'lg-sys'); return; }
          armUnits.sort((a, b) => hexDist(a, target) - hexDist(b, target));
          executeARM(armUnits[0], target.c, target.r);
          draw();
        };
        document.getElementById('ewDoPulse').onclick = () => {
          const target = EW_MANUAL.selectedTarget;
          if (!target) { log('请先选择目标格', 'lg-sys'); return; }
          const pulseUnits = G.units.filter(u => !u.dead && u.side === G.side && (u.def.ew.jam >= 10 || u.def.cat === 'EW') && u.mp >= 3);
          if (!pulseUnits.length) { log('无可用脉冲单位', 'lg-sys'); return; }
          pulseUnits.sort((a, b) => hexDist(a, target) - hexDist(b, target));
          const pulseUnit = pulseUnits[0];
          if (hexDist(pulseUnit, target) > 4) { log('脉冲单位距离过远', 'lg-sys'); return; }
          pulseUnit.mp -= 3;
          const targets = G.units.filter(u => !u.dead && u.side !== G.side && !u.carriedBy && hexDist(target, u) <= 3);
          targets.forEach(t => { t.pulseStunned = Math.max(t.pulseStunned || 0, 2); });
          addEffect('text', target.c, target.r, {dur: 50, text: '⚡脉冲', color: '#ff3080'});
          log(`⚡ ${pulseUnit.def.name} 电子脉冲 ${targets.length}单位`, 'lg-ew');
          updateUI(); draw();
        };
        document.getElementById('ewDoCounter').onclick = () => {
          const radarUnits = G.units.filter(u => !u.dead && u.side === G.side && (u.def.cap.includes('反炮兵') || u.def.sens.radar >= 5) && u.mp >= 2);
          if (!radarUnits.length) { log('本方无反炮兵雷达', 'lg-sys'); return; }
          executeCounterBattery(radarUnits[0]);
          draw();
        };

        document.getElementById('ewStartCipher').onclick = () => {
          const target = EW_MANUAL.cipherTarget;
          if (!target) { log('请先选择破译目标', 'lg-sys'); return; }
          const hasEW = G.units.some(u => !u.dead && u.side === G.side && (u.def.ew.jam >= 5 || u.def.cat === 'EW'));
          if (!hasEW) { log('本方无破译能力单位', 'lg-sys'); return; }
          G.crypto[G.side].targetUid = target.uid;
          G.crypto[G.side].targetSide = target.side;
          G.crypto[G.side].startTurn = G.turn;
          EW_MANUAL.cipherActive = true;
          log(`🔐 手动启动破译 ${target.def.name}`, 'lg-crypto');
          updateEWPanel();
        };
        document.getElementById('ewPauseCipher').onclick = () => {
          G.crypto[G.side].targetUid = null;
          G.crypto[G.side].progress = 0;
          EW_MANUAL.cipherActive = false;
          log('🔐 破译已暂停', 'lg-sys');
          updateEWPanel();
        };
      }

      /* ---------- 控制台刷新 ---------- */
      function updateEWPanel() {
        if (!document.getElementById('ewConsole')) return;
        const side = EW_MANUAL.side;

        document.querySelectorAll('#ewMainBandBtns button').forEach(b => {
          b.classList.toggle('on', b.dataset.band === EW_MANUAL.band[side]);
        });

        const freqEl = document.getElementById('ewFreqRange');
        if (freqEl) { freqEl.value = EW_MANUAL.freq[side]; document.getElementById('ewFreqVal').textContent = EW_MANUAL.freq[side]; }
        const powerEl = document.getElementById('ewPowerRange');
        if (powerEl) { powerEl.value = EW_MANUAL.power[side]; document.getElementById('ewPowerVal').textContent = EW_MANUAL.power[side]; }
        const bwEl = document.getElementById('ewBandwidthRange');
        if (bwEl) { bwEl.value = EW_MANUAL.bandwidth[side]; document.getElementById('ewBandwidthVal').textContent = EW_MANUAL.bandwidth[side]; }

        const jamBox = document.getElementById('ewJamTargetBox');
        if (jamBox) {
          if (EW_MANUAL.selectedTarget) {
            jamBox.textContent = `目标: (${EW_MANUAL.selectedTarget.c},${EW_MANUAL.selectedTarget.r})`;
            jamBox.classList.add('set');
          } else {
            jamBox.textContent = '未选择目标格';
            jamBox.classList.remove('set');
          }
        }

        document.querySelectorAll('#ewJamBandBtns button').forEach(b => {
          b.classList.toggle('on', b.dataset.band === EW_MANUAL.jamBand);
        });

        const mult = getManualFreqMultiplier(side);
        const rangeEl = document.getElementById('ewJamRange');
        if (rangeEl) rangeEl.textContent = (2 * mult.range).toFixed(1) + '格';

        const cipherBox = document.getElementById('ewCipherTargetBox');
        const cb = G.crypto[side];
        const activeTarget = cb.targetUid ? G.units.find(u => u.uid === cb.targetUid) : null;
        if (cipherBox) {
          if (activeTarget) {
            cipherBox.textContent = `破译中: ${activeTarget.def.name} (${activeTarget.c},${activeTarget.r})`;
            cipherBox.classList.add('set');
          } else if (EW_MANUAL.cipherTarget) {
            cipherBox.textContent = `已选择: ${EW_MANUAL.cipherTarget.def.name} (未启动)`;
            cipherBox.classList.add('set');
          } else {
            cipherBox.textContent = '未选择破译目标';
            cipherBox.classList.remove('set');
          }
        }

        const pctEl = document.getElementById('ewCipherPct');
        if (pctEl) pctEl.textContent = cb.progress.toFixed(0) + '%';
        const barEl = document.getElementById('ewCipherBar');
        if (barEl) barEl.style.width = cb.progress + '%';

        const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
        setTxt('ewStatusBand', EW_MANUAL.band[side]);
        setTxt('ewStatusFreq', EW_MANUAL.freq[side] + 'MHz');
        setTxt('ewStatusPower', EW_MANUAL.power[side] + '%');
        setTxt('ewStatusBW', EW_MANUAL.bandwidth[side] + '%');
        const jammerCount = G.units.filter(u => !u.dead && u.side === side && (u.def.ew.jam > 0 || u.def.cat === 'EW')).length;
        setTxt('ewStatusJammers', jammerCount);
        setTxt('ewStatusSpec', (G.spectrumLoad[side] || 0).toFixed(0) + '%');
        setTxt('ewStatusComm', (G.commLinks[side]?.strength || 100).toFixed(0) + '%');
        setTxt('ewStatusCipher', cb.progress.toFixed(0) + '%');
        pruneCounterBatteryMarks();
        setTxt('ewStatusCB', G.counterBattery.filter(c => c.fromSide === side).length);
      }

      /* ---------- 电子战覆盖圈 + 反炮兵标记（S3：从核心 overlays.js 搬来） ---------- */
      function drawEWCoverage() {
        const hs = HS * G.cam.z;
        ctx.save();
        G.units.forEach(u => {
          if (u.dead || !u.def.ew || u.def.ew.jam <= 0) return;
          const isVisibleFn = (typeof isVisible === 'function') ? isVisible : null;
          if (isVisibleFn && !isVisibleFn(u, G.side)) return;

          const wc = hexCenter(u.c, u.r, HS);
          const sc = worldToScreen(wc.x, wc.y);
          const range = (5 + u.def.ew.jam * 0.5) * HS * G.cam.z;
          const col = u.side === 0 ? '120,160,255' : '255,120,255';

          const g = ctx.createRadialGradient(sc.x, sc.y, 0, sc.x, sc.y, range);
          g.addColorStop(0, `rgba(${col},0.25)`);
          g.addColorStop(1, `rgba(${col},0)`);
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(sc.x, sc.y, range, 0, Math.PI * 2); ctx.fill();

          ctx.strokeStyle = `rgba(${col},0.4)`;
          ctx.setLineDash([5, 5]);
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.arc(sc.x, sc.y, range, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
        });
        ctx.restore();
      }

      function drawCounterBatteryMarks() {
        const hs = HS * G.cam.z;
        pruneCounterBatteryMarks();
        (G.counterBattery || []).forEach(cb => {
          const age = G.turn - cb.markTurn;
          if (age >= 3) return;
          const wc = hexCenter(cb.c, cb.r, HS);
          const sc = worldToScreen(wc.x, wc.y);

          ctx.save();
          // 只画贴着单位的一圈细虚线 + 标签，不铺大面积黄色填充，避免挡住单位。
          const rr = Math.max(11, hs * 1.05);
          const a = 0.7 - age * 0.2;
          ctx.strokeStyle = `rgba(255,159,90,${a})`;
          ctx.lineWidth = 1.4;
          ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.arc(sc.x, sc.y, rr, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = `rgba(255,159,90,${a})`;
          ctx.font = 'bold 9px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText('反炮兵', sc.x, sc.y - rr - 3);
          ctx.restore();
        });
      }

      /* ---------- 挂到全局（核心通过 typeof 探测后调用） ---------- */
      Object.assign(window, {
        ewEnabled, EW_MANUAL, getManualFreqMultiplier,
        executeJamming, executeEWRecon, executeDecoy, executeShield,
        executeARM, executeCounterBattery, executeHack, triggerCounterBattery,
        handleEWMode, initEWPanel, bindEWPanelEvents, updateEWPanel
      });

      /* 模块注册表：别的 mod / 核心可以通过 MTSE.modules.get('ew') 拿到实现 */
      if (window.MTSE.modules) {
        window.MTSE.modules.provide('ew', {
          jamming: executeJamming, recon: executeEWRecon, decoy: executeDecoy,
          shield: executeShield, arm: executeARM, counterBattery: executeCounterBattery,
          hack: executeHack, compute: computeEW
        });
      }

      /* main.js 的 boot() 在 mod 加载前就跑完了，所以控制台由模块自己注入 */
      initEWPanel();

      /* S3：覆盖圈与反炮兵标记由模块自己在每帧绘制后叠加 */
      if (api && typeof api.on === 'function') {
        api.on('postDraw', () => {
          if (!ewEnabled()) return;
          if (G.opt && G.opt.ew === false) return;
          try { drawEWCoverage(); drawCounterBatteryMarks(); } catch (e) { console.error('[ew] draw', e); }
        });
      }

      console.log('[electronic-warfare] ✔ 电子战模块已就绪（mod）');
    }
  });
})();