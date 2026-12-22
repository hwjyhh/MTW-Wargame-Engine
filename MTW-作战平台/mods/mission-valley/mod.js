(function () {
  if (!window.MTSE) return;

  MTSE.defineMod({
    id: 'mission-valley',
    name: '剧本：高加索山谷阻击战',
    version: '1.0.0',
    setup(api) {

      let missionActive = false;
      const MAX_TURNS = 12; // 坚守 12 回合
      let VICTORY_POINT = { c: 22, r: 26 }; // 假设地图中下方村镇为防守核心

      // 开局注入战役简报
      setTimeout(() => {
        if (!G.map) return;
        missionActive = true;
        
        api.log('=========== 战役开始 ===========', 'lg-hit');
        api.log('【任务目标】甲军必须在12回合内守住南方核心城镇 (22,26)', 'lg-ok');
        api.log('【任务目标】丙军必须在12回合内占领该区域', 'lg-ok');

        // 弹窗简报
        const briefing = document.createElement('div');
        briefing.id = 'missionBriefing';
        briefing.style.cssText = 'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); background:rgba(13,17,23,0.95); border:2px solid #d29922; border-radius:8px; padding:20px; width:400px; z-index:9999; box-shadow:0 10px 30px rgba(0,0,0,0.8); text-align:center;';
        briefing.innerHTML = `
          <h2 style="color:#d29922; margin-bottom:10px;">⚔ 高加索山谷阻击战</h2>
          <p style="font-size:12px; color:#c9d1d9; text-align:left; line-height:1.6; margin-bottom:15px;">
            <b>背景：</b>你部在穿越山谷时遭遇丙军重装部队伏击。退路已被切断，后方村镇是唯一的防线。<br>
            <b>蓝方（甲军）胜利条件：</b>坚守至第 ${MAX_TURNS} 回合结束，或全歼敌方装甲部队。<br>
            <b>红方（丙军）胜利条件：</b>在第 ${MAX_TURNS} 回合前，占领地图中下方的村镇核心区。
          </p>
          <button id="startMissionBtn" class="active" style="padding:6px 20px; cursor:pointer;">接受任务，进入战斗</button>
        `;
        document.body.appendChild(briefing);

        document.getElementById('startMissionBtn').onclick = () => {
          briefing.remove();
          // 建议使用新增的视野 Mod，否则开局迷雾下很难打
          if (typeof window.sensorRange === 'function') {
             api.log('战役启动，战术雷达与视野系统已上线', 'lg-sys');
          }
        };
      }, 2000);

      // 拦截回合结束，进行胜负判定
      api.override('endTurn', orig => function () {
        const result = orig.apply(this, arguments);
        
        if (missionActive && !G.gameOver) {
          // 检查核心区域是否被占领
          const vpOwner = G.units.find(u => !u.dead && u.c === VICTORY_POINT.c && u.r === VICTORY_POINT.r);
          
          if (vpOwner && vpOwner.side === 1) {
             G.gameOver = true;
             showResult('丙军胜利', '防线被突破，核心区失守！', '#f85149');
             missionActive = false;
          } else if (G.turn > MAX_TURNS) {
             G.gameOver = true;
             showResult('甲军胜利', `成功坚守至第 ${MAX_TURNS} 回合，援军已抵达！`, '#3fb950');
             missionActive = false;
          }
        }
        return result;
      });

      // 渲染控制点标记
      api.override('draw', orig => function () {
        orig();
        if (missionActive && G.map) {
          const wc = hexCenter(VICTORY_POINT.c, VICTORY_POINT.r, HS);
          const sc = worldToScreen(wc.x, wc.y);
          const hs = HS * G.cam.z;
          
          ctx.save();
          ctx.strokeStyle = '#d29922';
          ctx.lineWidth = 3;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, hs * 1.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          
          ctx.fillStyle = 'rgba(210, 153, 34, 0.2)';
          ctx.fill();
          
          ctx.fillStyle = '#d29922';
          ctx.font = 'bold 14px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('🏁 核心区', sc.x, sc.y - hs * 1.8);
          ctx.restore();
        }
      });

      function showResult(title, desc, color) {
        const res = document.createElement('div');
        res.style.cssText = 'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); background:rgba(13,17,23,0.95); border:2px solid ' + color + '; border-radius:8px; padding:30px; width:400px; z-index:9999; box-shadow:0 10px 40px rgba(0,0,0,0.9); text-align:center;';
        res.innerHTML = `
          <h1 style="color:${color}; margin-bottom:10px;">${title}</h1>
          <p style="font-size:14px; color:#c9d1d9; margin-bottom:20px;">${desc}</p>
          <button onclick="this.parentElement.remove()" style="padding:8px 20px; cursor:pointer;">查看战场</button>
        `;
        document.body.appendChild(res);
      }

      api.log('[mission-valley] 战役剧本加载完毕', 'lg-ok');
    }
  });
})();