/* ============================================================
 * mods/radar/mod.js
 * 雷达与探测（从 core 的 js/systems/radar.js + js/ui/radar-panel.js 拆出）
 *
 * 关闭方式：index.json 移除本项，或 MTSE.modules.setOn('radar', false)
 * 核心侧全部调用点都有 typeof 保护，本模块缺席时游戏照常运行（无雷达）。
 * ============================================================ */
(function () {
  if (!window.MTSE) return;

  MTSE.defineMod({
    id: 'radar',
    name: '雷达与探测',
    version: '1.0.0',
    setup(api) {
      const G = api.game;

      /* ---------- 模块开关（运行时可关） ---------- */
      function radarEnabled() {
        return !(window.MTSE && window.MTSE.modules && !window.MTSE.modules.isOn('radar'));
      }

      /* ---------- 目标 RCS 外观朝向判定 ---------- */
      function aspectFromRadar(radar, target) {
        const t = hexCenter(target.c, target.r, 1);
        const r = hexCenter(radar.c, radar.r, 1);
        const dx = r.x - t.x, dy = r.y - t.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        const fwd = DIR_PIX[target.facing % 6];
        const dot = ux * fwd[0] + uy * fwd[1];
        if (dot >  0.35) return 'front';
        if (dot < -0.35) return 'rear';
        return 'side';
      }

      /* ---------- RCS 查询 ---------- */
      function unitRCS(u, aspect) {
        const ov = RCS_OVERRIDE[u.def.id];
        const base = ov || RCS_BY_CAT[u.def.cat] || {front: 5, side: 8, rear: 6};
        return base[aspect] !== undefined ? base[aspect] : base.front;
      }

      /* ---------- 高度层 ---------- */
      function unitAltitudeMeters(u) {
        if (u.def.mob !== 'air') return 0;
        return ALT_HEIGHT_M[AIR_ALTITUDE[u.def.cat] || 2];
      }

      /* ---------- 雷达物理参数（由 sens.radar 推导） ---------- */
      function radarParams(u) {
        if (!radarEnabled()) return null;
        if (!u.def.sens.radar || u.def.sens.radar <= 0) return null;
        const base = u.def.sens.radar;
        const defaultRange = 8 + base * 2.2;
        const range = (typeof u.radarRangeHex === 'number' && isFinite(u.radarRangeHex))
          ? Math.max(1, u.radarRangeHex) : defaultRange;
        return {
          power: 50 * base,
          gain: 30 + base * 1.2,
          bandwidth: 1e6 * (1 + base * 0.3),
          freqGHz: 3 + (base % 3),
          band: base >= 6 ? 'VHF' : 'X',
          maxRangeHex: range,
          maxRangeDefault: defaultRange,
          killRadiusM: 30 + base * 4,
          fovAngle: 60
        };
      }

      /* ---------- 雷达 SNR（四次方定律 + 隐身 + 3D 视线） ---------- */
      function radarSNR(radarUnit, targetUnit) {
        const rp = radarParams(radarUnit);
        if (!rp) return 0;

        const d = hexDist(radarUnit, targetUnit);
        if (d <= 0.01) return 999;

        let sigma = unitRCS(targetUnit, aspectFromRadar(radarUnit, targetUnit));
        if (rp.band === 'VHF') sigma *= 10;                 // 米波反隐身增益

        const sigNorm = Math.max(0.001, sigma / 5);
        const effRange = rp.maxRangeHex * Math.pow(sigNorm, 0.25);

        if (!hasLOS3D(radarUnit, targetUnit, unitAltitudeMeters(targetUnit) / 100)) return 0;
        return Math.pow(effRange / Math.max(d, 0.5), 4);
      }

      /* ---------- 每帧雷达探测累积（锁定） ---------- */
      function radarDetectTick(dt) {
        if (!radarEnabled()) return;
        G.units.forEach(radar => {
          if (radar.dead || radar.carriedBy || !radar.radarOn) return;
          const rp = radarParams(radar);
          if (!rp) return;

          G.units.forEach(tgt => {
            if (tgt.dead || tgt.side === radar.side || tgt.carriedBy) return;

            const snr = radarSNR(radar, tgt);
            if (snr <= 10) return;

            const rate = Math.min(2, Math.log10(snr)) * 0.5 * dt;
            tgt.trackProgress = tgt.trackProgress || [0, 0];
            tgt.trackProgress[radar.side] = (tgt.trackProgress[radar.side] || 0) + rate;

            if (tgt.trackProgress[radar.side] >= 1.0 && !tgt.lockedBy[radar.side]) {
              tgt.lockedBy[radar.side] = true;
              tgt.spotted[radar.side] = true;
              tgt.lastKnown[radar.side] = {c: tgt.c, r: tgt.r};
              log(`📡 ${radar.def.name} 雷达锁定 ${tgt.def.name}`, 'lg-comm');
            }
          });
        });
      }

      /* ---------- 每帧雷达自身暴露度累积 ---------- */
      function radarExposureTick(dt) {
        if (!radarEnabled()) return;
        G.units.forEach(u => {
          if (u.dead || u.carriedBy) return;
          const rp = radarParams(u);
          if (!rp) return;

          if (!u.radarOn) {
            u.exposureLevel = Math.max(0, (u.exposureLevel || 0) - dt);
            return;
          }

          u.exposureLevel = (u.exposureLevel || 0) + dt * (rp.power / 500);

          if (u.exposureLevel > 1) {
            G.units.forEach(e => {
              if (e.dead || e.side === u.side || e.carriedBy) return;
              const canARM = e.def.cap.includes('反辐射') ||
                             e.def.weapons.some(w => w.n.includes('反辐射'));
              if (canARM && hexDist(e, u) < 20) {
                u.lastKnown[e.side] = {c: u.c, r: u.r};
                u.spotted[e.side] = true;
              }
            });
          }
        });
      }

      /* ---------- 间歇开机（每 0.6s 关 200ms，降低暴露度） ---------- */
      function radarIntermittentTick(dt) {
        if (!radarEnabled()) return;
        G.units.forEach(u => {
          if (u.dead || u.carriedBy || !u.radarIntermittent) return;
          u._itTimer = (u._itTimer || 0) + dt;
          if (u._itTimer > 0.6) {
            u._itTimer = 0;
            u.radarOn = false;
            setTimeout(() => {
              if (!u.dead && u.radarIntermittent) u.radarOn = true;
            }, 200);
          }
        });
      }

      /* ---------- 开关雷达 ---------- */
      function toggleRadar(u) {
        if (!radarEnabled()) { log('雷达模块已关闭', 'lg-sys'); return; }
        u.radarOn = !u.radarOn;
        if (u.radarOn) u.exposureLevel = 0;
        else {
          // 关机时立即停止扫描，避免画面里残留一束无主扫描线
          u._radarScan = null;
          if (u._radarScanRaf) cancelAnimationFrame(u._radarScanRaf);
          u._radarScanRaf = 0;
        }
        log(`📡 ${u.def.name} 雷达${u.radarOn ? '开机' : '关机'}`, 'lg-comm');
      }

      /* ---------- 扫描：旋转扫描线 + 发现接触 ---------- */
      function startRadarScan(u) {
        if (!radarEnabled()) { log('雷达模块已关闭', 'lg-sys'); return; }
        if (!u || u.dead || !u.radarOn) { log('雷达关机：先开机再扫描', 'lg-sys'); return; }
        const rp = radarParams(u);
        if (!rp) return;
        if (u._radarScanRaf) cancelAnimationFrame(u._radarScanRaf);
        const started = performance.now();
        const duration = 1800;
        u._radarScan = { angle: 0, started, until: started + duration };
        let contacts = 0;
        G.units.forEach(t => {
          if (!t || t === u || t.dead || t.carriedBy || t.side === u.side) return;
          if (hexDist(u, t) > rp.maxRangeHex) return;
          t.spotted[u.side] = true;
          t.lastKnown[u.side] = { c: t.c, r: t.r };
          contacts++;
        });
        const tick = () => {
          if (!u._radarScan) return;
          const t = Math.min(1, (performance.now() - started) / duration);
          u._radarScan.angle = t * Math.PI * 2;
          try { draw(); } catch (e) {}
          if (t >= 1) {
            u._radarScan = null;
            u._radarScanRaf = 0;
            try { updateUI(); } catch (e) {}
            try { draw(); } catch (e) {}
            updateRadarPanel();
            log(`📡 ${u.def.name} 扫描完成：发现 ${contacts} 个接触`, 'lg-comm');
            return;
          }
          u._radarScanRaf = requestAnimationFrame(tick);
        };
        u._radarScanRaf = requestAnimationFrame(tick);
        log(`📡 ${u.def.name} 开始扫描（${rp.maxRangeHex.toFixed(0)} 格）`, 'lg-comm');
        updateRadarPanel();
      }

      /* ---------- 雷达 / 导弹控制面板 ---------- */
      function buildRadarPanel() {
        const aside = document.getElementById('right');
        if (!aside || document.getElementById('radarPanel')) return;
        const panel = document.createElement('div');
        panel.id = 'radarPanel';
        panel.className = 'panel';
        panel.innerHTML = `<h3>雷达 / 导弹</h3><div id="radarPanelContent"><div class="hint">选中带雷达的单位</div></div>`;
        const first = aside.querySelector('.panel');
        if (first) first.after(panel);
        else aside.prepend(panel);
      }

      function updateRadarPanel() {
        const box = document.getElementById('radarPanelContent');
        if (!box) return;
        const u = G.sel;
        if (!u || u.dead) {
          box.innerHTML = '<div class="hint">选中带雷达的单位，地图会显示覆盖底色与距离环</div>' +
            '<button id="btnRadarPick" class="sm" style="width:100%;margin-top:4px">🎯 选择本方雷达单位</button>';
          const pick = document.getElementById('btnRadarPick');
          if (pick) pick.onclick = () => {
            const cand = G.units.find(t => !t.dead && !t.carriedBy && t.side === G.side &&
              t.def && t.def.sens && t.def.sens.radar > 0);
            if (!cand) { box.innerHTML = '<div class="hint">本方没有可用的雷达单位</div>'; return; }
            G.sel = cand;
            try { updateUI(); } catch (e) {}
            try { draw(); } catch (e) {}
            updateRadarPanel();
          };
          return;
        }
        const rp = radarParams(u);
        if (!rp) { box.innerHTML = '<div class="hint">该单位无雷达</div>'; return; }

        const expo = Math.min(100, (u.exposureLevel || 0) * 100);
        const locks = G.units.filter(t =>
          !t.dead && t.side !== u.side &&
          t.trackProgress && t.trackProgress[u.side] >= 1
        ).length;
        const fullMap = rp.maxRangeHex >= Math.max(G.map.cols, G.map.rows);

        box.innerHTML = `
    <div class="row"><span class="k">状态</span><span class="v" style="color:${u.radarOn ? '#3fb950' : '#6e7681'}">${u.radarOn ? '开机' : '关机'}</span></div>
    <div class="row"><span class="k">频段</span><span class="v">${rp.band}</span></div>
    <div class="row"><span class="k">探测距离</span><span class="v">${rp.maxRangeHex.toFixed(1)} 格</span></div>
    <div class="row"><span class="k">地图覆盖</span><span class="v">${fullMap ? '全图' : '局部'}${u.radarOn ? '' : '（关机）'}</span></div>
    <div class="row"><span class="k">暴露度</span><span class="v" style="color:${expo > 50 ? '#f85149' : expo > 10 ? '#d29922' : '#3fb950'}">${expo.toFixed(0)}%</span></div>
    <div class="row"><span class="k">已锁定</span><span class="v">${locks}</span></div>
    <div class="row"><span class="k">扫描范围</span><span class="v" id="radarRangeVal">${Math.round(rp.maxRangeHex)} 格 / 最大 ${Math.ceil(rp.maxRangeDefault)}</span></div>
    <input id="radarRange" type="range" min="1" max="${Math.max(1, Math.ceil(rp.maxRangeDefault))}" step="1" value="${Math.round(rp.maxRangeHex)}" style="width:100%;margin:2px 0 4px" ${u.radarOn ? '' : 'disabled'}>
    <div style="display:flex;gap:4px;margin-top:4px">
      <button id="btnRadarToggle" class="sm" style="flex:1">${u.radarOn ? '📡 关机' : '📡 开机'}</button>
      <button id="btnRadarInt" class="sm" style="flex:1">${u.radarIntermittent ? '⏸ 关间歇' : '⏱ 间歇开机'}</button>
    </div>
    <button id="btnRadarScan" class="sm" style="width:100%;margin-top:4px" ${(!u.radarOn || u._radarScan) ? 'disabled' : ''}>${u._radarScan ? '⌛ 扫描中…' : '🔍 扫描一次'}</button>
    <div class="hint" style="margin-top:4px">地图: 选中单位周围淡色区域 = 雷达覆盖；拖动范围会实时收缩/扩大；扫描会旋转光束并标记范围内的敌方接触。</div>
    <div class="hint" style="margin-top:2px">保持开机 → 暴露位置 → 敌方反辐射导弹锁定</div>
  `;
        const rangeEl = document.getElementById('radarRange');
        if (rangeEl) rangeEl.oninput = () => {
          const max = Math.max(1, Math.ceil(rp.maxRangeDefault));
          const v = Math.max(1, Math.min(max, Number(rangeEl.value) || 1));
          u.radarRangeHex = v;
          const vv = document.getElementById('radarRangeVal');
          if (vv) vv.textContent = `${Math.round(v)} 格 / 最大 ${max}`;
          try { draw(); } catch (e) {}
        };
        document.getElementById('btnRadarToggle').onclick = () => { toggleRadar(u); updateRadarPanel(); draw(); };
        document.getElementById('btnRadarInt').onclick = () => { u.radarIntermittent = !u.radarIntermittent; updateRadarPanel(); };
        const scanBtn = document.getElementById('btnRadarScan');
        if (scanBtn) scanBtn.onclick = () => startRadarScan(u);
      }

      /* ---------- 雷达圈绘制（S3：从核心 overlays.js 搬来） ---------- */
      function drawRadarOverlays() {
        // 新 C2 可视化只画“选中单位”的覆盖，旧的全体雷达圈会遮挡战场
        if (window.MTSE_C2_VISUALS) return;
        if (window._showRadarCircles === false) return;
        const hs = HS * G.cam.z;
        G.units.forEach(u => {
          if (u.dead || u.carriedBy || !u.radarOn) return;
          const rp = radarParams(u);
          if (!rp) return;

          const wc = hexCenter(u.c, u.r, HS);
          const sc = worldToScreen(wc.x, wc.y);
          const range = rp.maxRangeHex * HS * SQ3 * G.cam.z * 0.9;
          const col = u.side === 0 ? '74,144,217' : '217,83,79';

          // 极淡的内部底色
          ctx.fillStyle = `rgba(${col}, 0.03)`;
          ctx.beginPath(); ctx.arc(sc.x, sc.y, range, 0, Math.PI * 2); ctx.fill();

          // 虚线雷达外圈
          ctx.save();
          ctx.strokeStyle = `rgba(${col}, 0.6)`;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, range, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          // 暴露度警告
          if (u.exposureLevel > 0.5) {
            ctx.fillStyle = `rgba(255,80,80,${Math.min(1, u.exposureLevel) * 0.5})`;
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('📡', sc.x, sc.y + 15);
          }
        });
      }

      /* ---------- 挂到全局（核心通过 typeof 探测后调用） ---------- */
      Object.assign(window, {
        radarEnabled, aspectFromRadar, unitRCS, unitAltitudeMeters,
        radarParams, radarSNR, radarDetectTick, radarExposureTick,
        radarIntermittentTick, toggleRadar, startRadarScan, buildRadarPanel, updateRadarPanel
      });

      /* 模块注册表：别的 mod / 核心可以通过 MTSE.modules.get('radar') 拿到实现 */
      if (window.MTSE.modules) {
        window.MTSE.modules.provide('radar', {
          snr: radarSNR, params: radarParams, rcs: unitRCS,
          detect: radarDetectTick, exposure: radarExposureTick, toggle: toggleRadar, scan: startRadarScan
        });
      }

      /* main.js 的 boot() 早于 mod 加载，面板由模块自己补建 */
      if (document.readyState === 'loading') {
        window.addEventListener('DOMContentLoaded', buildRadarPanel);
      } else {
        buildRadarPanel();
      }

      /* S3：雷达圈改由模块自己在每帧绘制后叠加 */
      if (api && typeof api.on === 'function') {
        api.on('postDraw', () => {
          if (!radarEnabled()) return;
          try { drawRadarOverlays(); } catch (e) { console.error('[radar] draw', e); }
        });
      }

      console.log('[radar] ✔ 雷达模块已就绪（mod）');
    }
  });
})();