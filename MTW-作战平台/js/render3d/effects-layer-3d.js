/* ============================================================
 * MTSE render3d/effects-layer-3d.js
 * 把 2D 现有的 G.effects（muzzle / explosion / hit / smoke / tracer / shell）
 * 映射成 3D 广告牌粒子 + 曳光线。
 *
 * 2D 特效仍是权威；3D 只读 G.effects 做视觉表现，不写模拟状态。
 * ============================================================ */
import * as THREE from 'three';

const MAX_QUADS = 256;
const MAX_VERTS = 4096;

function radialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.32, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.28)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class EffectsLayer3D {
  constructor(scene, terrain, bridge, cameraRig) {
    this.scene = scene;
    this.terrain = terrain;
    this.B = bridge;
    this.cameraRig = cameraRig;
    this._colorCache = new Map();
    this._dummy = new THREE.Object3D();
    this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._tmpColor = new THREE.Color();

    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: radialTexture(),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_QUADS);
    this.mesh.name = 'MTSE_3DEffects';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_QUADS; i++) this.mesh.setColorAt(i, white);
    if (this.mesh.instanceColor) this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.mesh);

    this.pos = new Float32Array(MAX_VERTS * 3);
    this.col = new Float32Array(MAX_VERTS * 3);
    this.lineGeo = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    const ca = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.lineGeo.setAttribute('position', pa);
    this.lineGeo.setAttribute('color', ca);
    this.lineGeo.setDrawRange(0, 0);
    this.line = new THREE.LineSegments(this.lineGeo, new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    }));
    this.line.name = 'MTSE_3DEffectTracers';
    this.line.frustumCulled = false;
    this.line.renderOrder = 6;
    this.scene.add(this.line);

    this.quadCount = 0;
    this.vertCount = 0;
  }

  cacheColor(hex) {
    const key = String(hex || '#ff9020');
    let c = this._colorCache.get(key);
    if (!c) {
      try { c = new THREE.Color(key); }
      catch (_) { c = new THREE.Color(0xff9020); }
      this._colorCache.set(key, c);
    }
    return c;
  }

  surfaceY(x, z) {
    return this.terrain.surfaceHeightAtWorld(x, z);
  }

  addLine(ax, ay, az, bx, by, bz, col) {
    if (this.vertCount + 2 > MAX_VERTS) return;
    const i = this.vertCount * 3;
    this.pos[i] = ax; this.pos[i + 1] = ay; this.pos[i + 2] = az;
    this.pos[i + 3] = bx; this.pos[i + 4] = by; this.pos[i + 5] = bz;
    this.col[i] = col.r; this.col[i + 1] = col.g; this.col[i + 2] = col.b;
    this.col[i + 3] = col.r; this.col[i + 4] = col.g; this.col[i + 5] = col.b;
    this.vertCount += 2;
  }

  cell(c, r) {
    return this.B.hexCenter(c, r, this.B.HS);
  }

  update() {
    const G = this.B.G;
    const cam = this.cameraRig && this.cameraRig.camera;
    this.quadCount = 0;
    this.vertCount = 0;

    if (!G || !Array.isArray(G.effects) || !G.effects.length || !cam) {
      this.flush();
      return;
    }

    const HS = this.B.HS;
    this._q.copy(cam.quaternion);
    this._dummy.quaternion.copy(this._q);

    for (const e of G.effects) {
      if (this.quadCount >= MAX_QUADS && this.vertCount >= MAX_VERTS) break;
      if (!e) continue;
      const delay = e.delay || 0;
      if (e.t < delay) continue;
      const p = Math.max(0, Math.min(1, (e.t - delay) / Math.max(1, e.dur || 20)));
      const base = this.cell(e.c, e.r);
      const type = e.type;

      if (type === 'tracer' || type === 'shell') {
        const a = type === 'tracer'
          ? this.cell(e.c - (e.ox || 0), e.r - (e.oy || 0))
          : this.cell(e.fromC != null ? e.fromC : e.c, e.fromR != null ? e.fromR : e.r);
        const b = this.cell(e.c, e.r);
        const ay = this.surfaceY(a.x, a.y) + HS * 0.46;
        const by = this.surfaceY(b.x, b.y) + HS * 0.46;
        const head = type === 'tracer' ? Math.min(1, p * 1.8) : p;
        const hx = a.x + (b.x - a.x) * head;
        const hz = a.y + (b.y - a.y) * head;
        const hy = ay + (by - ay) * head;
        const col = this._tmpColor.copy(this.cacheColor(e.color || '#ffcc44')).multiplyScalar(1 - p * 0.55);
        this.addLine(a.x, ay, a.y, hx, hy, hz, col);
        continue;
      }

      if (type === 'text') continue;
      if (this.quadCount >= MAX_QUADS) continue;

      let scale = HS * 0.5 * (e.size || 1);
      let lift = HS * 0.25;
      let fade = 1;

      if (type === 'explosion') {
        scale = HS * (e.size || 1) * (0.55 + p * 1.9);
        lift = HS * 0.24;
        fade = 1 - p;
      } else if (type === 'muzzle') {
        scale = HS * 0.5 * (e.size || 1) * (1 - p * 0.55);
        lift = HS * 0.56;
        fade = 1 - p;
      } else if (type === 'hit') {
        scale = HS * 0.34 * (e.size || 1) * (1 + p * 0.8);
        lift = HS * 0.42;
        fade = 1 - p;
      } else if (type === 'smoke') {
        scale = HS * 0.7 * (e.size || 1) * (0.6 + p * 1.1);
        lift = HS * (0.3 + p * 0.8);
        fade = (1 - p) * 0.34;
      } else {
        scale = HS * 0.3 * (e.size || 1);
        lift = HS * 0.4;
        fade = 1 - p;
      }

      const x = base.x;
      const z = base.y;
      const y = this.surfaceY(x, z) + lift;
      this._dummy.position.set(x, y, z);
      this._dummy.scale.set(scale, scale, 1);
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(this.quadCount, this._dummy.matrix);

      const col = this._tmpColor.copy(this.cacheColor(e.color || '#ff9020')).multiplyScalar(Math.max(0, fade));
      this.mesh.setColorAt(this.quadCount, col);
      this.quadCount++;
    }

    this.flush();
  }

  flush() {
    this.mesh.count = this.quadCount;
    this.mesh.visible = this.quadCount > 0;
    if (this.quadCount > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }

    this.line.visible = this.vertCount > 0;
    this.lineGeo.setDrawRange(0, this.vertCount);
    if (this.vertCount > 0) {
      this.lineGeo.attributes.position.needsUpdate = true;
      this.lineGeo.attributes.color.needsUpdate = true;
    }
  }
}