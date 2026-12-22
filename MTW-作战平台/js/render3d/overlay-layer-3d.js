/* ============================================================
 * MTSE render3d/overlay-layer-3d.js
 * 3D 战术覆盖层：射程圈 / 移动范围边界 / 路径 / LOS / 编队框 / 目标点 / WE-GO 规划。
 *
 * 只读 G 和 2D 已有的几何函数，不写模拟状态，不复制命令逻辑。
 * 所有线段合并进一个 LineSegments，正常情况下只增加 1 个 draw call。
 * ============================================================ */
import * as THREE from 'three';

const MAX_VERTS = 24000;

function color(hex) {
  return new THREE.Color(hex);
}

export class OverlayLayer3D {
  constructor(scene, terrain, bridge) {
    this.scene = scene;
    this.terrain = terrain;
    this.B = bridge;
    this.count = 0;

    this.pos = new Float32Array(MAX_VERTS * 3);
    this.col = new Float32Array(MAX_VERTS * 3);

    this.geometry = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.pos, 3);
    const colAttr = new THREE.BufferAttribute(this.col, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', posAttr);
    this.geometry.setAttribute('color', colAttr);
    this.geometry.setDrawRange(0, 0);

    this.material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      depthTest: true,
      toneMapped: false
    });

    this.line = new THREE.LineSegments(this.geometry, this.material);
    this.line.name = 'MTSE_TacticalOverlayLines';
    this.line.frustumCulled = false;
    this.line.renderOrder = 4;

    this.group = new THREE.Group();
    this.group.name = 'MTSE_TacticalOverlay';
    this.group.add(this.line);
    this.scene.add(this.group);

    this.c = {
      sensor: color(0x78dca0),
      weapon: color(0xe6a050),
      move: color(0x4a90d9),
      moveEnemy: color(0xd9534f),
      path: color(0xf0b72f),
      pathAttack: color(0xff783c),
      losOk: color(0x3fb950),
      losBad: color(0xf85149),
      plan: color(0x8ad6ff),
      execute: color(0xffc857),
      fire: color(0xff7b72),
      obj0: color(0x4a90d9),
      obj1: color(0xd9534f),
      objN: color(0x8b949e),
      bracket0: color(0x74b9ff),
      bracket1: color(0xff8a80),
      draft: color(0x2ee6c8)
    };
    this.pathDraft = null;
  }

  setPathDraft(draft) {
    this.pathDraft = draft || null;
  }

  clear() {
    this.count = 0;
    this.geometry.setDrawRange(0, 0);
    this.line.visible = false;
  }

  addVertex(x, y, z, col) {
    if (this.count >= MAX_VERTS) return;
    const i = this.count * 3;
    this.pos[i] = x;
    this.pos[i + 1] = y;
    this.pos[i + 2] = z;
    this.col[i] = col.r;
    this.col[i + 1] = col.g;
    this.col[i + 2] = col.b;
    this.count++;
  }

  addSegment(x1, y1, z1, x2, y2, z2, col) {
    if (this.count + 2 > MAX_VERTS) return;
    this.addVertex(x1, y1, z1, col);
    this.addVertex(x2, y2, z2, col);
  }

  surfaceY(x, z, lift) {
    return this.terrain.surfaceHeightAtWorld(x, z) + (lift == null ? 0.34 : lift);
  }

  /* 沿地表把一段线细分，避免直线从山坡中间穿过去。 */
  addSurfaceSegment(x1, z1, x2, z2, col, steps) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.001) return;
    const n = Math.max(1, steps || Math.ceil(len / Math.max(8, this.B.HS * 0.42)));
    let px = x1;
    let pz = z1;
    let py = this.surfaceY(px, pz);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const x = x1 + dx * t;
      const z = z1 + dz * t;
      const y = this.surfaceY(x, z);
      this.addSegment(px, py, pz, x, y, z, col);
      px = x;
      pz = z;
      py = y;
    }
  }

  addSurfacePolyline(points, col, closed) {
    if (!points || points.length < 2) return;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      this.addSurfaceSegment(a.x, a.z, b.x, b.z, col);
    }
    if (closed) {
      const a = points[points.length - 1];
      const b = points[0];
      this.addSurfaceSegment(a.x, a.z, b.x, b.z, col);
    }
  }

  addRing(cx, cz, radius, col, segments, lift) {
    if (!(radius > 0.5) || !isFinite(radius)) return;
    const n = Math.max(32, Math.min(160, segments || 64));
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push({
        x: cx + Math.cos(a) * radius,
        z: cz + Math.sin(a) * radius
      });
    }
    this.addSurfacePolyline(pts, col, true);
    return pts;
  }

  addArc(cx, cz, radius, start, end, col, segments) {
    const n = Math.max(8, Math.min(96, segments || 32));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = start + (end - start) * (i / n);
      pts.push({
        x: cx + Math.cos(a) * radius,
        z: cz + Math.sin(a) * radius
      });
    }
    this.addSurfacePolyline(pts, col, false);
  }

  addBeacon(x, z, height, col) {
    const y = this.surfaceY(x, z, 0.3);
    this.addSegment(x, y, z, x, y + height, z, col);
  }

  cellPoint(c, r) {
    const p = this.B.hexCenter(c, r, this.B.HS);
    return {x: p.x, z: p.y};
  }

  /* ---------- 选中单位：射程、移动范围、路径、LOS ---------- */
  updateSelected(G, sel) {
    const B = this.B;
    const hs = B.HS;

    if (G.opt && G.opt.range) {
      const p = this.cellPoint(sel.c, sel.r);
      let sr = 0;
      try { sr = B.sensorRange(sel) || 0; } catch (_) {}
      if (sr > 0) {
        this.addRing(p.x, p.z, sr * hs * B.SQ3 * 0.92, this.c.sensor,
          Math.round(Math.max(48, Math.min(140, sr * 14))), 0.34);
      }

      let maxR = 0;
      const weapons = sel.def && Array.isArray(sel.def.weapons) ? sel.def.weapons : [];
      weapons.forEach(w => { if (w && w.r > maxR) maxR = w.r; });
      if (maxR > 0) {
        this.addRing(p.x, p.z, maxR * hs * B.SQ3 * 0.92, this.c.weapon,
          Math.round(Math.max(48, Math.min(140, maxR * 14))), 0.34);
      }
    }

    // 移动范围边界：只画外轮廓，避免每个格子都描一遍。
    if ((G.mode === 'select' || G.mode === 'move' || G.mode === 'attackMove') &&
        !sel.moving && sel.mp > 0) {
      this.addMoveBoundary(sel);
    }

    if ((G.mode === 'move' || G.mode === 'attackMove') &&
        G.hover && !sel.moving) {
      this.addMovePath(G, sel);
    }

    if ((G.mode === 'fire' || G.mode === 'ranged') && G.hover) {
      this.addLOS(G, sel);
    }
  }

  addMoveBoundary(sel) {
    const B = this.B;
    let reach;
    try { reach = B.reachableCells(sel, sel.mp); } catch (_) { return; }
    if (!reach || reach.size < 2) return;

    const keys = new Set(reach.keys());
    const col = sel.side === 0 ? this.c.move : this.c.moveEnemy;
    let edges = 0;

    for (const info of reach.values()) {
      if (!info) continue;
      let nbs = [];
      try { nbs = B.hexNeighbors(info.c, info.r); } catch (_) {}
      for (const nb of nbs) {
        if (keys.has(nb.c + ',' + nb.r)) continue;
        const a = B.hexCenter(info.c, info.r, B.HS);
        const b = B.hexCenter(nb.c, nb.r, B.HS);
        const dx = b.x - a.x;
        const dz = b.y - a.y;
        const len = Math.hypot(dx, dz);
        if (len < 0.001) continue;
        const mx = (a.x + b.x) * 0.5;
        const mz = (a.y + b.y) * 0.5;
        const ox = (-dz / len) * B.HS * 0.5;
        const oz = (dx / len) * B.HS * 0.5;
        this.addSurfaceSegment(mx - ox, mz - oz, mx + ox, mz + oz, col, 2);
        if (++edges >= 1200) return;
      }
    }
  }

  addMovePath(G, sel) {
    const B = this.B;
    let reach;
    try { reach = B.reachableCells(sel, sel.mp); } catch (_) { return; }
    if (!reach) return;
    const key = G.hover.c + ',' + G.hover.r;
    if (!reach.has(key)) return;

    const path = [];
    let cur = {c: G.hover.c, r: G.hover.r};
    let guard = 0;
    while (cur && guard++ < 160) {
      path.unshift(cur);
      const info = reach.get(cur.c + ',' + cur.r);
      cur = info && info.prev ? info.prev : null;
    }
    if (path.length < 2) return;

    const pts = path.map(p => this.cellPoint(p.c, p.r));
    const col = G.mode === 'attackMove' ? this.c.pathAttack : this.c.path;
    this.addSurfacePolyline(pts, col);
    const end = pts[pts.length - 1];
    this.addRing(end.x, end.z, B.HS * 0.24, col, 24, 0.4);
  }

  addLOS(G, sel) {
    const B = this.B;
    const target = {c: G.hover.c, r: G.hover.r};
    let ok = true;
    try { ok = !!B.hasLOS(sel, target); } catch (_) {}
    const a = this.cellPoint(sel.c, sel.r);
    const b = this.cellPoint(target.c, target.r);
    const col = ok ? this.c.losOk : this.c.losBad;
    this.addSurfacePolyline([a, b], col);
    this.addRing(b.x, b.z, B.HS * 0.22, col, 24, 0.4);
  }

  /* ---------- 目标点 ---------- */
  updateObjectives(G) {
    if (!Array.isArray(G.objectives) || !G.objectives.length) return;
    if (G.mode !== 'mapedit' &&
        (!G.victory || !Array.isArray(G.victory.modes) ||
         G.victory.modes.indexOf('objectives') < 0)) return;

    const B = this.B;
    const need = Math.max(1, (G.victory && G.victory.holdTurns) || 3);

    G.objectives.slice(0, 10).forEach(o => {
      if (!o) return;
      const p = this.cellPoint(o.c, o.r);
      const col = o.owner === 0 ? this.c.obj0 : (o.owner === 1 ? this.c.obj1 : this.c.objN);
      this.addRing(p.x, p.z, B.HS * 0.92, col, 40, 0.38);
      this.addBeacon(p.x, p.z, B.HS * 1.05, col);

      if (o.hold) {
        const h0 = o.hold[0] || 0;
        const h1 = o.hold[1] || 0;
        const best = Math.max(h0, h1);
        if (best > 0) {
          const frac = Math.min(1, best / need);
          const ownerCol = h0 > h1 ? this.c.obj0 : this.c.obj1;
          this.addArc(p.x, p.z, B.HS * 0.92, -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * frac, ownerCol, 32);
        }
      }
    });
  }

  /* ---------- 选中编队 / 多选外框 ---------- */
  updateFormation(G) {
    if (G.showFormations === false) return;
    let units = [];
    if (G.formationSelId && typeof this.B.formationSelectedUnits === 'function') {
      try { units = this.B.formationSelectedUnits() || []; } catch (_) {}
    }
    if (!units.length) units = G.selectedUnits || [];
    units = units.filter(u => u && !u.dead && !u.carriedBy);
    if (units.length < 2) return;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    units.forEach(u => {
      const p = this.cellPoint(u.c, u.r);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    });
    if (!isFinite(minX)) return;

    const pad = this.B.HS * 0.8;
    const x1 = minX - pad;
    const x2 = maxX + pad;
    const z1 = minZ - pad;
    const z2 = maxZ + pad;
    const col = units[0].side === 0 ? this.c.bracket0 : this.c.bracket1;
    this.addSurfacePolyline([
      {x: x1, z: z1}, {x: x2, z: z1},
      {x: x2, z: z2}, {x: x1, z: z2}
    ], col, true);

    // 四角加粗的短括号，和 2D 编队框的视觉语言一致。
    const arm = this.B.HS * 0.55;
    const corners = [
      [x1, z1, 1, 1], [x2, z1, -1, 1],
      [x1, z2, 1, -1], [x2, z2, -1, -1]
    ];
    corners.forEach(([x, z, sx, sz]) => {
      this.addSurfaceSegment(x, z, x + sx * arm, z, col, 2);
      this.addSurfaceSegment(x, z, x, z + sz * arm, col, 2);
    });
  }

  /* ---------- WE-GO 规划 / 执行路径 ---------- */
  updateWego(G) {
    const st = G.wego;
    if (!st || !Array.isArray(st.orders) || !st.orders.length) return;

    const B = this.B;
    const planning = st.phase === 'planning';
    const moveCol = planning ? this.c.plan : this.c.execute;
    let drawn = 0;

    st.orders.forEach(o => {
      if (!o || o.done || o.side !== st.playerSide) return;
      if (drawn++ >= 80) return;
      const u = (G.units || []).find(x => x && x.uid === o.unitUid && !x.dead);
      if (!u) return;

      if (o.type === 'move' && Array.isArray(o.path) && o.path.length > 1) {
        const pts = o.path.map(p => this.cellPoint(p.c, p.r));
        this.addSurfacePolyline(pts, moveCol);
        const end = pts[pts.length - 1];
        this.addRing(end.x, end.z, B.HS * 0.28, moveCol, 24, 0.42);
      } else if (o.type === 'fire' && o.targetUid != null) {
        const t = (G.units || []).find(x => x && x.uid === o.targetUid && !x.dead);
        if (!t) return;
        const a = this.cellPoint(u.c, u.r);
        const b = this.cellPoint(t.c, t.r);
        this.addSurfacePolyline([a, b], this.c.fire);
        this.addRing(b.x, b.z, B.HS * 0.28, this.c.fire, 24, 0.42);
      } else if (o.type === 'area' && o.center) {
        const a = this.cellPoint(u.c, u.r);
        const b = this.cellPoint(o.center.c, o.center.r);
        this.addSurfacePolyline([a, b], this.c.fire);
        this.addRing(b.x, b.z, B.HS * 0.9, this.c.fire, 32, 0.4);
      }
    });
  }

  drawDraft(G) {
    const d = this.pathDraft;
    if (!d || !Array.isArray(d.path) || d.path.length < 2) return;
    const u = (G.units || []).find(x => x && x.uid === d.unitUid && !x.dead);
    if (!u) return;
    const pts = d.path.map(p => this.cellPoint(p.c, p.r));
    this.addSurfacePolyline(pts, this.c.draft);
    const end = pts[pts.length - 1];
    this.addRing(end.x, end.z, this.B.HS * 0.26, this.c.draft, 28, 0.42);
    (d.waypoints || []).forEach(w => {
      const p = this.cellPoint(w.c, w.r);
      this.addRing(p.x, p.z, this.B.HS * 0.17, this.c.draft, 20, 0.44);
    });
  }

  update() {
    this.count = 0;
    const G = this.B.G;
    if (!G || !G.map) {
      this.clear();
      return;
    }

    const sel = G.sel && !G.sel.dead && !G.sel.carriedBy ? G.sel : null;
    if (sel) this.updateSelected(G, sel);
    this.updateObjectives(G);
    this.updateFormation(G);
    this.updateWego(G);
    this.drawDraft(G);

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.geometry.setDrawRange(0, this.count);
    this.line.visible = this.count > 0;
  }
}