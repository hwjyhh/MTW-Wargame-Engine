(function () {
  if (!window.MTSE) return;

  MTSE.defineMod({
    id: 'nato-symbols',
    name: '制式军事符号贴图 (完全纯净版)',
    version: '1.3.0',
    setup(api) {

      // 阵营颜色
      function getSideColor(side, isFilled) {
        if (side === 0) return isFilled ? 'rgba(74, 144, 217, 0.6)' : '#4a90d9'; // 蓝军
        if (side === 1) return isFilled ? 'rgba(217, 83, 79, 0.6)' : '#d9534f';  // 红军
        return isFilled ? 'rgba(122, 201, 67, 0.6)' : '#7ac943';                   // 中立
      }

      // 获取武器主要类型
      function getMainWeaponType(u) {
        if (!u.def.weapons || u.def.weapons.length === 0) return null;
        const types = u.def.weapons.map(w => w.t);
        if (types.includes('mlrs')) return 'mlrs';
        if (types.includes('howitzer')) return 'howitzer';
        if (types.includes('mortar')) return 'mortar';
        if (types.includes('sam') || types.includes('manpads')) return 'sam';
        if (types.includes('atgm')) return 'atgm';
        return types[0];
      }

      // 核心：绘制制式兵种内部符号
      function drawNatoSymbol(ctx, u, cx, cy, size, color) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = Math.max(1.5, size * 0.12);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        const r = size * 0.45;
        const cat = u.def.cat;
        const mob = u.def.mob;
        const mainWpn = getMainWeaponType(u);

        if (['INF', 'SF', 'RECON'].includes(cat)) {
          ctx.beginPath();
          ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
          ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
          ctx.stroke();
        } 
        else if (cat === 'ARM') {
          ctx.beginPath();
          ctx.ellipse(cx, cy, r, r * 0.65, 0, 0, Math.PI * 2);
          ctx.stroke();
        } 
        else if (cat === 'IFV' || (cat === 'INF' && ['wheel', 'track'].includes(mob))) {
          ctx.beginPath();
          ctx.moveTo(cx - r * 0.8, cy - r * 0.8); ctx.lineTo(cx + r * 0.8, cy + r * 0.8);
          ctx.moveTo(cx + r * 0.8, cy - r * 0.8); ctx.lineTo(cx - r * 0.8, cy + r * 0.8);
          ctx.stroke();
          ctx.beginPath();
          ctx.ellipse(cx, cy, r * 0.7, r * 0.45, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        else if (cat === 'APC') {
          ctx.beginPath();
          ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
          ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cx - r * 0.8, cy - r * 0.8);
          ctx.lineTo(cx, cy - r * 0.3);
          ctx.lineTo(cx + r * 0.8, cy - r * 0.8);
          ctx.stroke();
        }
        else if (cat === 'ARTY') {
          if (mainWpn === 'mlrs') {
            ctx.beginPath(); ctx.arc(cx, cy, r * 0.4, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath();
            ctx.moveTo(cx, cy + r * 0.4); ctx.lineTo(cx, cy + r);
            ctx.moveTo(cx - r * 0.3, cy + r * 0.7); ctx.lineTo(cx, cy + r);
            ctx.moveTo(cx + r * 0.3, cy + r * 0.7); ctx.lineTo(cx, cy + r);
            ctx.stroke();
          } else if (mainWpn === 'mortar') {
            ctx.beginPath(); ctx.arc(cx, cy, r * 0.4, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath();
            ctx.moveTo(cx, cy - r * 0.4); ctx.lineTo(cx, cy - r);
            ctx.moveTo(cx - r * 0.3, cy - r * 0.7); ctx.lineTo(cx, cy - r);
            ctx.moveTo(cx + r * 0.3, cy - r * 0.7); ctx.lineTo(cx, cy - r);
            ctx.stroke();
          } else {
            ctx.beginPath(); ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2); ctx.fill();
          }
        }
        else if (cat === 'AD') {
          ctx.beginPath();
          ctx.moveTo(cx, cy + r); ctx.lineTo(cx, cy - r);
          ctx.moveTo(cx - r * 0.6, cy - r * 0.2); ctx.lineTo(cx, cy - r); ctx.lineTo(cx + r * 0.6, cy - r * 0.2);
          ctx.moveTo(cx - r * 0.6, cy + r * 0.5); ctx.lineTo(cx + r * 0.6, cy + r * 0.5);
          ctx.stroke();
        }
        else if (cat === 'HELI') {
          ctx.beginPath();
          ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
          ctx.moveTo(cx, cy - r * 0.6); ctx.lineTo(cx, cy + r * 0.6);
          ctx.moveTo(cx - r * 0.5, cy + r * 0.6); ctx.lineTo(cx + r * 0.5, cy + r * 0.6);
          ctx.stroke();
        }
        else if (cat === 'AIR') {
          ctx.beginPath();
          ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
          ctx.moveTo(cx - r, cy - r * 0.2); ctx.lineTo(cx + r, cy - r * 0.2);
          ctx.moveTo(cx - r * 0.5, cy + r * 0.6); ctx.lineTo(cx + r * 0.5, cy + r * 0.6);
          ctx.stroke();
        }
        else if (cat === 'ENG') {
          ctx.beginPath();
          ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
          ctx.moveTo(cx - r * 0.5, cy - r * 0.5); ctx.lineTo(cx - r * 0.5, cy + r * 0.5);
          ctx.moveTo(cx + r * 0.5, cy - r * 0.5); ctx.lineTo(cx + r * 0.5, cy + r * 0.5);
          ctx.stroke();
        }
        else if (cat === 'NAV') {
          ctx.beginPath();
          ctx.moveTo(cx - r, cy + r * 0.3);
          ctx.quadraticCurveTo(cx - r * 0.5, cy - r * 0.3, cx, cy + r * 0.3);
          ctx.quadraticCurveTo(cx + r * 0.5, cy + r * 0.9, cx + r, cy + r * 0.3);
          ctx.stroke();
        }
        else if (cat === 'UAV') {
          ctx.beginPath();
          ctx.moveTo(cx - r, cy + r * 0.6); ctx.lineTo(cx, cy - r * 0.4); ctx.lineTo(cx + r, cy + r * 0.6);
          ctx.moveTo(cx, cy - r * 0.4); ctx.lineTo(cx, cy + r);
          ctx.stroke();
        }
        else if (cat === 'LOG') {
          ctx.beginPath();
          ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
          ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
          ctx.stroke();
        }
        else {
          ctx.beginPath();
          ctx.moveTo(cx - r * 0.7, cy - r * 0.7); ctx.lineTo(cx + r * 0.7, cy + r * 0.7);
          ctx.moveTo(cx + r * 0.7, cy - r * 0.7); ctx.lineTo(cx - r * 0.7, cy + r * 0.7);
          ctx.stroke();
        }

        const caps = u.def.cap || '';
        if (caps.includes('伞降')) {
          ctx.beginPath();
          ctx.arc(cx, cy - size * 0.8, size * 0.15, Math.PI, 0);
          ctx.moveTo(cx - size * 0.15, cy - size * 0.8); ctx.lineTo(cx - size * 0.15, cy - size * 0.5);
          ctx.moveTo(cx + size * 0.15, cy - size * 0.8); ctx.lineTo(cx + size * 0.15, cy - size * 0.5);
          ctx.stroke();
        }
        if (caps.includes('山地')) {
          ctx.beginPath();
          ctx.moveTo(cx - size * 0.2, cy - size * 0.7);
          ctx.lineTo(cx, cy - size * 0.9);
          ctx.lineTo(cx + size * 0.2, cy - size * 0.7);
          ctx.stroke();
        }
        if (caps.includes('两栖') && cat !== 'NAV') {
          ctx.beginPath();
          ctx.moveTo(cx - size * 0.2, cy + size * 0.9);
          ctx.quadraticCurveTo(cx, cy + size * 0.6, cx + size * 0.2, cy + size * 0.9);
          ctx.stroke();
        }

        ctx.restore();
      }

      // =====================================================================
      // ★ 终极杀招：彻底覆盖 window.drawUnit，绝对不调用任何原版逻辑！
      // =====================================================================
      window.drawUnit = function (u) {
        if (!u || u.dead) return;

        // 使用全局的 unitDrawPos，避免 API 未暴露导致的报错
        const world = (typeof window.unitDrawPos === 'function') ? window.unitDrawPos(u) : {x: u.c, y: u.r};
        const hs = HS * G.cam.z;
        const sc = worldToScreen(world.x, world.y);
        const isSpotted = u.spotted[G.side] || u.side === G.side;

        ctx.save();
        if (!isSpotted) ctx.globalAlpha = 0.4;

        // 移动拖尾
        if (u.moving && u.movePath && u.movePath.length > 1) {
          const idx = Math.min(Math.floor(u.moveProgress), u.movePath.length - 2);
          const a = u.movePath[idx];
          const wa = hexCenter(a.c, a.r, HS);
          const sa = worldToScreen(wa.x, wa.y);
          ctx.strokeStyle = u.side === 0 ? 'rgba(74,144,217,0.6)' : 'rgba(217,83,79,0.6)';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(sa.x, sa.y); ctx.lineTo(sc.x, sc.y); ctx.stroke();
        }

        // 1. 底盘光晕
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, hs * 0.72, 0, Math.PI * 2);
        ctx.fillStyle = u.side === 0 ? 'rgba(30,70,120,0.5)' : 'rgba(120,30,30,0.5)';
        ctx.fill();

        // 2. 纯黑色底板（原版框大小，用来彻底盖住任何潜在的原图残留）
        const bw = hs * 0.95, bh = hs * 0.62;
        ctx.fillStyle = 'rgba(10,15,22,0.95)'; 
        ctx.strokeStyle = getSideColor(u.side, false); // 外边框颜色
        ctx.lineWidth = Math.max(1.2, hs * 0.07);
        ctx.beginPath();
        ctx.rect(sc.x - bw / 2, sc.y - bh / 2, bw, bh);
        ctx.fill();
        ctx.stroke();

        // 3. 制式标识框（内嵌）
        const natoW = hs * 0.85, natoH = hs * 0.55;
        ctx.fillStyle = getSideColor(u.side, true); // 半透明填充
        ctx.strokeStyle = getSideColor(u.side, false);
        ctx.lineWidth = Math.max(1.5, hs * 0.06);
        ctx.beginPath();
        ctx.rect(sc.x - natoW / 2, sc.y - natoH / 2, natoW, natoH);
        ctx.fill();
        ctx.stroke();

        // 4. 内部 STD 兵种符号
        drawNatoSymbol(ctx, u, sc.x, sc.y, hs * 0.5, getSideColor(u.side, false));

        // 5. 朝向箭头
        if (G.opt.face && typeof window.drawFacingArrow === 'function') {
          window.drawFacingArrow(sc.x, sc.y, u.facing, hs * 0.85, '#f0b72f', Math.max(1.5, hs * 0.08));
        }

        // 6. 名称文本
        ctx.fillStyle = isSpotted ? '#e6edf3' : '#6e7681';
        ctx.font = `${Math.max(8, hs * 0.26)}px "Microsoft YaHei",sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const nm = u.def.name.length > 6 ? u.def.name.slice(0, 6) + '..' : u.def.name;
        ctx.fillText(nm, sc.x, sc.y + bh / 2 + 2);

        // 7. 血条
        const hpr = Math.max(0, u.hp / u.maxHp);
        const barW = bw * 0.9, barH = Math.max(2, hs * 0.08);
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(sc.x - barW / 2, sc.y - bh / 2 - barH - 2, barW, barH);
        ctx.fillStyle = hpr > 0.6 ? '#3fb950' : hpr > 0.3 ? '#d29922' : '#f85149';
        ctx.fillRect(sc.x - barW / 2, sc.y - bh / 2 - barH - 2, barW * hpr, barH);

        // 8. 各种状态图标（原版功能的精简保留）
        if (u.def.aps > 0 || u.def.era > 0) {
          let tag = (u.def.aps > 0 ? 'A' : '') + (u.def.era > 0 ? 'E' : '');
          ctx.fillStyle = u.def.aps > 0 ? '#e08bff' : '#d29922';
          ctx.font = `bold ${Math.max(7, hs * 0.22)}px sans-serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(tag, sc.x - bw / 2 + 2, sc.y - bh / 2 - 1);
        }

        if (u.sup > 3) {
          ctx.fillStyle = u.sup > 12 ? '#f85149' : '#d29922';
          ctx.font = `bold ${Math.max(8, hs * 0.3)}px sans-serif`;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText('!', sc.x + bw / 2, sc.y - bh / 2 - 2);
        }

        if (u.jamming > 4 || u.pulseStunned > 0) {
          ctx.fillStyle = '#d0a0e0';
          ctx.font = `bold ${Math.max(8, hs * 0.25)}px sans-serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText('📡', sc.x - bw / 2 - 2, sc.y + bh / 2 + 2);
        }

        if (u.shieldTurns > 0) {
          ctx.strokeStyle = '#7ee787';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(sc.x, sc.y, hs * 0.95, 0, Math.PI * 2); ctx.stroke();
        }

        if (u.cryptoBrokenBy != null) {
          ctx.fillStyle = '#f0883e';
          ctx.font = `bold ${Math.max(7, hs * 0.22)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText('🔐', sc.x, sc.y - bh / 2 - 3);
        }

        if (u.moving) {
          ctx.strokeStyle = 'rgba(255,200,60,0.8)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.arc(sc.x, sc.y, hs * 0.88, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
        }

        if (!isSpotted) {
          ctx.strokeStyle = 'rgba(255,255,255,0.3)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.arc(sc.x, sc.y, hs * 0.85, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
        }

        ctx.restore();
      };

      console.log('[nato-symbols] 制式军事符号贴图 (绝对纯净暴力覆盖版) 加载完毕');
    }
  });
})();