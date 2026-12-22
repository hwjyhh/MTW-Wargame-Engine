(function () {
  if (!window.MTSE) return;
  MTSE.defineMod({
    id: 'true-range',
    name: '真实射程与传感器标定',
    version: '1.0',
    setup(api) {
      const G = api.game;
      const UNIT_DEFS = api.units;
      const WEAPON_LIB = api.weapons;

      // ========== 1. 真实射程表（米） ==========
        /* 射程标定已迁入内核 js/core/data-range-true.js（2026-11-18），
     这里不再重复实现，避免两份表各自漂移。 */

  function applyTrueSensors(){
        UNIT_DEFS.forEach(def => {
          const cat = def.cat, cap = def.cap || '';
          if(['INF','SF'].includes(cat)){
            def.sens.v = Math.max(def.sens.v, 5); def.sens.t = Math.max(def.sens.t, 8);
          } else if(cat==='RECON'){
            def.sens.v = Math.max(def.sens.v, 30); def.sens.t = Math.max(def.sens.t, 50);
          } else if(['ARM','IFV','APC','NAV'].includes(cat)){
            def.sens.v = Math.max(def.sens.v, 30); def.sens.t = Math.max(def.sens.t, 40);
          } else if(['HELI','AIR'].includes(cat)){
            def.sens.v = Math.max(def.sens.v, 60); def.sens.t = Math.max(def.sens.t, 100);
          } else if(cat==='UAV'){
            def.sens.v = Math.max(def.sens.v, 100); def.sens.t = Math.max(def.sens.t, 150);
          }
          
          // ★ 修改这里：把 400/500 降低为 30~50，或者直接在下面限制 range ★
          if(cap.includes('反炮兵')) {
            def.sens.radar = Math.max(def.sens.radar, 50); // 原为 400
          } else if(cat==='AD' && def.sens.radar > 0){
            def.sens.radar = Math.max(def.sens.radar * 10, 80); // 原为 * 100 和 500
          } else if(def.sens.radar > 0){
            def.sens.radar = Math.max(def.sens.radar * 10, 30); // 原为 * 100 和 100
          }
        });
        api.log('[真实射程] 传感器已重标定', 'lg-ok');
      }

      // 应用标定：这两个函数原来定义了却从未调用，所以“真实射程”从未生效
      applyTrueSensors();

      // ========== 3. LOD 渲染优化 ==========
      api.override('draw', (orig) => function() {
        if(!G.map){ orig(); return; }
        const z = G.cam.z;
        const prevGrid = G.opt.grid;
        const prevRange = G.opt.range;
        const prevObs = G.opt.obs;
        if(z < 0.55){
          G.opt.grid = false;
          G.opt.obs = false;
        }
        if(z < 0.35){
          G.opt.range = false;
        }
        orig();
        G.opt.grid = prevGrid;
        G.opt.range = prevRange;
        G.opt.obs = prevObs;
      });


      // ========== 4. 摄像机缩放范围扩展 ==========
      const cvEl = document.getElementById('cv');
      if(cvEl && !cvEl._mtseTrueRangeWheel){
        cvEl._mtseTrueRangeWheel = true;
        cvEl.addEventListener('wheel', e => {
          e.preventDefault();
          const rect = cvEl.getBoundingClientRect();
          const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
          const VW = cvEl.clientWidth, VH = cvEl.clientHeight;

          // 自己计算世界坐标，不依赖全局函数
          const beforeX = (sx - VW / 2) / G.cam.z + G.cam.x;
          const beforeY = (sy - VH / 2) / G.cam.z + G.cam.y;
          
          G.cam.z = Math.max(0.15, Math.min(2.5, G.cam.z * (e.deltaY < 0 ? 1.18 : 1/1.18)));
          
          const afterX = (sx - VW / 2) / G.cam.z + G.cam.x;
          const afterY = (sy - VH / 2) / G.cam.z + G.cam.y;
          
          G.cam.x += beforeX - afterX;
          G.cam.y += beforeY - afterY;
          
          api.draw();
          if(typeof window.updateStatus === 'function') window.updateStatus();
          e.stopImmediatePropagation();
        }, {passive:false, capture:true});
      }


      // ========== 5. 武器面板显示真实射程 ==========
      function fmtRange(w){
        const m = w.r_real_m || (w.r * 100);
        if(m >= 1000) return (m/1000).toFixed(m>=10000?0:1) + 'km';
        return m + 'm';
      }
      
      api.override('updateUI', (orig) => function() {
        orig();
        const selInfo = document.getElementById('selInfo');
        if(!selInfo || !G.sel || G.sel.dead) return;
        const d = G.sel.def;
        const wsb = document.getElementById('wpnSelBox');
        if(!wsb) return;
        wsb.querySelectorAll('label.wpnSelRow').forEach((el, i) => {
          const w = d.weapons[i]; if(!w) return;
          const hint = el.querySelector('.hint');
          if(hint){
            hint.textContent = `${fmtRange(w)} ${G.sel.ammo[i]}发${G.sel.fired[i]>=1?' ✔':''}`;
          }
        });
      });


      // ========== 6. 小地图 ==========
      function buildMinimap(){
        const stage = document.getElementById('stage');
        if(!stage || document.getElementById('mtseMinimap')) return;
        const box = document.createElement('div');
        box.id = 'mtseMinimap';
        box.style.cssText = 'position:absolute;right:14px;bottom:14px;z-index:25;background:rgba(13,17,23,.85);border:1px solid #30363d;border-radius:6px;padding:4px;box-shadow:0 2px 12px #000a;pointer-events:auto';
        box.innerHTML = '<canvas id="mtseMinimapCv" style="display:block;cursor:pointer"></canvas>';
        stage.appendChild(box);
        const mmCv = document.getElementById('mtseMinimapCv');
        const mmCtx = mmCv.getContext('2d');

        function resizeMM(){
          if(!G.map) return;
          const maxW = 220, maxH = 160;
          const ar = G.map.cols / G.map.rows;
          let w = maxW, h = Math.round(maxW / ar);
          if(h > maxH){ h = maxH; w = Math.round(maxH * ar); }
          mmCv.width = w; mmCv.height = h;
          mmCv.style.width = w+'px'; mmCv.style.height = h+'px';
        }

        function drawMM(){
          if(!G.map) return;
          const w = mmCv.width, h = mmCv.height;
          if(w === 0 || h === 0) return;
          mmCtx.clearRect(0,0,w,h);
          const cw = w / G.map.cols, ch = h / G.map.rows;
          for(let r = 0; r < G.map.rows; r += 2){
            for(let c = 0; c < G.map.cols; c += 2){
              const t = api.TERRAIN[G.map.cells[r][c].t];
              mmCtx.fillStyle = t.col;
              mmCtx.fillRect(c*cw, r*ch, cw*2+0.5, ch*2+0.5);
            }
          }
          G.units.forEach(u => {
            if(u.dead || u.carriedBy) return;
            if(u.side !== G.side && !u.spotted[G.side]) return;
            mmCtx.fillStyle = u.side === 0 ? '#4a90d9' : '#d9534f';
            mmCtx.fillRect(u.c*cw - 1, u.r*ch - 1, 2.5, 2.5);
          });
          
          const VW = cvEl.clientWidth, VH = cvEl.clientHeight;
          const tlX = (-VW / 2) / G.cam.z + G.cam.x;
          const tlY = (-VH / 2) / G.cam.z + G.cam.y;
          const brX = ( VW / 2) / G.cam.z + G.cam.x;
          const brY = ( VH / 2) / G.cam.z + G.cam.y;

          const vx = Math.max(0, tlX / (window.HS*Math.sqrt(3))) * cw;
          const vy = Math.max(0, tlY / (window.HS*1.5)) * ch;
          const vw = Math.min(w, (brX - tlX) / (window.HS*Math.sqrt(3))) * cw;
          const vh = Math.min(h, (brY - tlY) / (window.HS*1.5)) * ch;
          
          mmCtx.strokeStyle = '#f0b72f';
          mmCtx.lineWidth = 1.5;
          mmCtx.strokeRect(vx, vy, vw, vh);
        }

        mmCv.addEventListener('click', e => {
          const r = mmCv.getBoundingClientRect();
          const cx = (e.clientX - r.left) / r.width;
          const cy = (e.clientY - r.top) / r.height;
          const targetX = cx * G.map.cols * window.HS * Math.sqrt(3);
          const targetY = cy * G.map.rows * window.HS * 1.5;
          G.cam.x = targetX; G.cam.y = targetY;
          api.draw();
        });

        setInterval(() => { resizeMM(); drawMM(); }, 300);
        setTimeout(() => { resizeMM(); drawMM(); }, 200);
      }


      // ========== 7. 启动：只建小地图，不再偷偷换图 ==========
      // 旧逻辑：800ms 后若地图 <100 列，自动 initGame('encounter','strategic')
      // 换成 300×200 战略图 —— 双方相距十几公里，12 回合走不进射程，
      // 表现为“视野内能看到，却永远不交火”。
      setTimeout(buildMinimap, 800);

      console.log('[true-range] ✔ 真实射程与传感器标定加载完成');
    }
  });
})();