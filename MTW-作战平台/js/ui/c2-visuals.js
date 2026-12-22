/* ============================================================
 * MTSE ui/c2-visuals.js
 * C2 战场可视化：通信链路 + 选中单位雷达覆盖
 * 说明：
 *  - 通信链是“指挥所 → 下属”的战术拓扑示意，链路强度来自 G.commLinks；
 *  - 雷达覆盖按 radarParams() 的真实探测半径绘制，半径超出视野时
 *    以覆盖底色 + “全图覆盖”标签表达，不再依赖一个永远在屏幕外的圆。
 * ============================================================ */
(function () {
  'use strict';
  window.MTSE_C2_VISUALS = true;

  var C2 = window.MTSE_C2 = window.MTSE_C2 || {
    lastLinks: 0,
    lastRadar: null
  };

  var HS_ = 30;
  var SQ3_ = Math.sqrt(3);
  var CMD_RANGE = 9;
  var CMD_MAX_LINKS = 10;

  function hs() { return typeof HS === 'number' ? HS : HS_; }
  function zoom() { return (G && G.cam && G.cam.z) || 1; }
  function screenOf(c, r) {
    var wc = hexCenter(c, r, hs());
    return worldToScreen(wc.x, wc.y);
  }
  function alive(u) {
    return u && !u.dead && !u.carriedBy && u.def;
  }
  function sideColor(side, a) {
    return side === 0 ? 'rgba(74,144,217,' + a + ')' : 'rgba(217,83,79,' + a + ')';
  }
  function isCommand(u) {
    if (!u || !u.def) return false;
    var s = (u.def.cap || '') + ' ' + (u.def.d || '') + ' ' + (u.def.name || '');
    return /指挥所|指挥|c2|通信中继|command/i.test(s);
  }
  function unitScreen(u) {
    return screenOf(u.c, u.r);
  }

  /* ---------- 通信链路：指挥所 → 最近下属 ---------- */
  function renderC2Links() {
    C2.lastLinks = 0;
    if (!G || !G.map || !G.units || typeof ctx === 'undefined') return;
    var panel = document.getElementById('pn_c4i');
    if (!panel || !panel.getClientRects().length) return;
    if (typeof G !== 'undefined' && G.opt && G.opt.commLinks === false) return;

    var bySide = [[], []];
    G.units.forEach(function (u) {
      if (alive(u) && (u.side === 0 || u.side === 1)) bySide[u.side].push(u);
    });

    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.font = '9px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    bySide.forEach(function (units, side) {
      if (units.length < 2) return;
      var hqs = units.filter(isCommand);
      if (!hqs.length) {
        // 没有指挥所时退化为“装甲/步兵最高编制节点”，避免整条链路消失
        var ranked = units.slice().sort(function (a, b) {
          var ea = (a.def.echelon || '').length, eb = (b.def.echelon || '').length;
          return ea - eb;
        });
        if (ranked.length) hqs = [ranked[0]];
      }
      if (!hqs.length) return;
      // 只画一个主指挥节点，避免每个“指挥/中继”都拉一张网
      hqs = [hqs[0]];

      var strength = 100;
      try {
        strength = (G.commLinks && G.commLinks[side] && typeof G.commLinks[side].strength === 'number')
          ? G.commLinks[side].strength : 100;
      } catch (e) {}
      strength = Math.max(0, Math.min(100, strength));
      var color = strength < 35 ? 'rgba(248,81,73,0.78)'
        : strength < 60 ? 'rgba(210,153,34,0.78)'
        : sideColor(side, 0.5);
      ctx.strokeStyle = color;

      var drawn = 0;
      units.forEach(function (u) {
        if (u === hqs[0] || hqs.indexOf(u) >= 0) return;
        if (drawn >= CMD_MAX_LINKS) return;
        var best = null, bestD = 1e9;
        hqs.forEach(function (hq) {
          if (hq === u) return;
          var d = hexDist(hq, u);
          if (d < bestD) { bestD = d; best = hq; }
        });
        if (!best || bestD > CMD_RANGE) return;

        var a = unitScreen(best), b = unitScreen(u);
        if (!isFinite(a.x) || !isFinite(b.x)) return;

        // 宽而淡的底衬 + 虚线，保证在复杂地形上仍能看出链路走向
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(' + (side === 0 ? '74,144,217' : '217,83,79') + ',0.13)';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        // 受干扰的链路在中间标注强度，正常链路保持干净
        if (strength < 80) {
          var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          var txt = strength.toFixed(0) + '%';
          var tw = ctx.measureText(txt).width + 8;
          ctx.fillStyle = 'rgba(5,7,10,0.72)';
          ctx.fillRect(mx - tw / 2, my - 7, tw, 13);
          ctx.fillStyle = strength < 35 ? '#f85149' : '#d29922';
          ctx.fillText(txt, mx, my);
        }
        C2.lastLinks++;
        drawn++;
      });
    });
    ctx.restore();
  }

  /* ---------- 雷达覆盖 ---------- */
  function renderC2Radar() {
    C2.lastRadar = null;
    if (window._showRadarCircles === false) return;
    if (!G || !G.map || typeof ctx === 'undefined') return;
    // 雷达覆盖跟随“雷达”页签显示，切到电子战/通信时不会留一个无主圆圈
    var radarPanel = document.getElementById('radarPanel');
    if (!radarPanel || !radarPanel.getClientRects().length) return;
    var u = G.sel;
    if (!alive(u) || !u.def.sens || !u.def.sens.radar) return;

    var rp = null;
    try { rp = (typeof radarParams === 'function') ? radarParams(u) : null; } catch (e) {}
    if (!rp) {
      rp = { maxRangeHex: 8 + (u.def.sens.radar || 0) * 2.2, band: 'RADAR' };
    }
    if (!rp || !isFinite(rp.maxRangeHex) || rp.maxRangeHex <= 0) return;

    var sc = unitScreen(u);
    if (!isFinite(sc.x) || !isFinite(sc.y)) return;
    var z = zoom();
    var rangePx = rp.maxRangeHex * hs() * SQ3_ * z * 0.9;
    var on = u.radarOn !== false;
    var fullMap = rp.maxRangeHex >= Math.max(G.map.cols, G.map.rows);
    var col = u.side === 0 ? '74,144,217' : '217,83,79';
    var alpha = on ? 0.065 : 0.03;

    ctx.save();

    // 覆盖底色：真实半径可能覆盖全图，此时整幅地图淡色染色即可
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, rangePx, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(' + col + ',' + alpha + ')';
    ctx.fill();

    // 距离环：真实半径常常远超视野，按 10 格一圈画可读的距离刻度
    ctx.strokeStyle = 'rgba(' + col + ',' + (on ? 0.42 : 0.22) + ')';
    ctx.lineWidth = 1.1;
    ctx.setLineDash(on ? [6, 6] : [3, 6]);
    var stepPx = 10 * hs() * SQ3_ * z * 0.9;
    var maxView = Math.max(VW, VH);
    for (var d = 10; d < rp.maxRangeHex; d += 10) {
      var rr = stepPx * (d / 10);
      if (rr > maxView * 1.2) break;
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, rr, 0, Math.PI * 2);
      ctx.stroke();
      if (d === 10 && sc.y - rr > 18) {
        ctx.save();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = 'rgba(' + col + ',0.85)';
        ctx.font = '9px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('10格', sc.x, sc.y - rr - 4);
        ctx.restore();
      }
    }
    // 真实外圈只在可见时画，避免为一条永远在屏幕外的圆弧做无用功
    if (rangePx < maxView * 1.2) {
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, rangePx, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // 扫描模式：旋转光束 + 扇形余晖
    var scanning = !!(on && u._radarScan);
    if (scanning) {
      var beam = Math.min(rangePx, Math.max(VW, VH) * 0.92);
      var ang = u._radarScan.angle || 0;
      ctx.save();
      ctx.fillStyle = 'rgba(' + col + ',0.11)';
      ctx.beginPath();
      ctx.moveTo(sc.x, sc.y);
      ctx.arc(sc.x, sc.y, beam, ang - 0.45, ang);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(' + col + ',0.9)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(sc.x, sc.y);
      ctx.lineTo(sc.x + Math.cos(ang) * beam, sc.y + Math.sin(ang) * beam);
      ctx.stroke();
      ctx.restore();
    }

    // 标牌：屏幕外没圆也能明确告诉用户“覆盖全图”
    var label = '📡 雷达 ' + rp.maxRangeHex.toFixed(0) + ' 格';
    if (!on) label += ' · 关机';
    else if (scanning) label += ' · 扫描中';
    else if (fullMap) label += ' · 全图';
    drawBadge(sc.x + 14, sc.y - 38, label, on ? '#79c0ff' : '#8b949e');

    C2.lastRadar = {
      name: u.def.name, range: rp.maxRangeHex, on: !!on,
      scanning: scanning, radiusPx: Math.round(rangePx), fullMap: !!fullMap
    };
  }

  function drawBadge(x, y, text, color) {
    if (!isFinite(x) || !isFinite(y)) return;
    ctx.save();
    ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
    var w = ctx.measureText(text).width + 14;
    var h = 17;
    x = Math.max(4, Math.min(VW - w - 4, x));
    y = Math.max(4, Math.min(VH - h - 4, y));
    ctx.fillStyle = 'rgba(5,7,10,0.82)';
    ctx.strokeStyle = 'rgba(121,192,255,0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, 3);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 7, y + h / 2 + 0.5);
    ctx.restore();
  }

  window.renderC2Links = renderC2Links;
  window.renderC2Radar = renderC2Radar;
  console.log('[c2-visuals] ✔ 通信链 / 雷达覆盖可视化已就绪');
})();