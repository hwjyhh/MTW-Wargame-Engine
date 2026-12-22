/* ============================================================
 * MTSE render3d/unit-layer-3d.js
 * 方形棋子 + InstancedMesh。
 *
 * 所有可见单位共用一张棋子图集和一个 InstancedMesh：
 *   - 每个实例有自己的 UV 矩形（aUvOffset / aUvScale）
 *   - 地形是平滑网格，棋子贴着 surfaceHeightAtWorld 放置
 *   - 选中/悬停只用方形框，不再画六边形边框
 * ============================================================ */
import * as THREE from 'three';

const HP_BUCKETS = 20;
const MAX_COUNTERS = 256;
const ATLAS_CELL = 128;
const ATLAS_COLS = 8;

export class UnitLayer3D {
  constructor(scene, terrain, bridge) {
    this.scene = scene;
    this.terrain = terrain;
    this.B = bridge;
    this.group = new THREE.Group();
    this.group.name = 'units3d';
    scene.add(this.group);

    this.views = new Map();
    this.atlasEntries = new Map();
    this.atlasMeta = new Map();
    this.atlasCanvas = null;
    this.atlasTexture = null;
    this.mesh = null;
    this._dummy = new THREE.Object3D();
    this._up = new THREE.Vector3(0, 1, 0);
    this._q = new THREE.Quaternion();
    this._off = new THREE.Vector3();

    this.selection = this.makeSquareLine(0x79c0ff, 0.95);
    this.hoverSquare = this.makeSquareLine(0x66c8d0, 0.55);
    this.selectionGhost = this.makeSquareLine(0x79c0ff, 0.2);
    this.selectionGhost.material.depthTest = false;
    this.selectionGhost.renderOrder = 6;
    this.group.add(this.selection);
    this.group.add(this.hoverSquare);
    this.group.add(this.selectionGhost);
    this._hoverKey = '';
  }

  makeSquareLine(color, opacity) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    const line = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false
    }));
    line.visible = false;
    return line;
  }

  setSquare(line, x, y, z, size) {
    const h = size / 2;
    const a = line.geometry.attributes.position.array;
    a[0] = x - h; a[1] = y; a[2] = z - h;
    a[3] = x + h; a[4] = y; a[5] = z - h;
    a[6] = x + h; a[7] = y; a[8] = z + h;
    a[9] = x - h; a[10] = y; a[11] = z + h;
    line.geometry.attributes.position.needsUpdate = true;
  }

  clear() {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      this.mesh = null;
    }
    this.atlasTexture?.dispose();
    this.atlasTexture = null;
    this.atlasEntries.clear();
    this.atlasMeta.clear();
    this.atlasCanvas = null;
    this.views.clear();
    this.selection.visible = false;
    this.hoverSquare.visible = false;
    this.selectionGhost.visible = false;
    this._hoverKey = '';
  }

  rebuild() {
    this.clear();
  }

  ensureMesh() {
    if (this.mesh) return this.mesh;

    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.setAttribute('aUvOffset', new THREE.InstancedBufferAttribute(new Float32Array(MAX_COUNTERS * 2), 2));
    geo.setAttribute('aUvScale', new THREE.InstancedBufferAttribute(new Float32Array(MAX_COUNTERS * 2), 2));
    const blank = document.createElement('canvas');
    blank.width = 1; blank.height = 1;
    const bx = blank.getContext('2d');
    bx.fillStyle = '#888'; bx.fillRect(0, 0, 1, 1);
    const blankTex = new THREE.CanvasTexture(blank);
    blankTex.colorSpace = THREE.NoColorSpace;

    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: blankTex } },
      vertexShader: `
        attribute vec2 aUvOffset;
        attribute vec2 aUvScale;
        varying vec2 vUv;
        void main() {
          vUv = aUvOffset + uv * aUvScale;
          vec4 wp;
          #ifdef USE_INSTANCING
            wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          #else
            wp = modelMatrix * vec4(position, 1.0);
          #endif
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec2 vUv;
        void main() {
          vec4 c = texture2D(uMap, vUv);
          if (c.a < 0.06) discard;
          gl_FragColor = c;
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_COUNTERS);
    this.mesh.name = 'unit-counters';
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.group.add(this.mesh);
    return this.mesh;
  }

  ensureAtlas(keys, metaMap) {
    if (!keys.length) return;
    const unique = [...new Set(keys)];
    if (this.atlasEntries.size && unique.every(k => this.atlasEntries.has(k))) return;

    const rows = Math.ceil(unique.length / ATLAS_COLS);
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_COLS * ATLAS_CELL;
    canvas.height = rows * ATLAS_CELL;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);

    this.atlasEntries.clear();
    this.atlasMeta.clear();
    unique.forEach((key, idx) => {
      const u = metaMap.get(key);
      const col = idx % ATLAS_COLS;
      const row = Math.floor(idx / ATLAS_COLS);
      const x = col * ATLAS_CELL;
      const y = row * ATLAS_CELL;
      this.drawCounterCell(g, x, y, u);
      const u0 = x / canvas.width;
      const u1 = (x + ATLAS_CELL) / canvas.width;
      const v1 = 1 - y / canvas.height;
      const v0 = 1 - (y + ATLAS_CELL) / canvas.height;
      this.atlasEntries.set(key, { u0, v0, u1, v1 });
      this.atlasMeta.set(key, u);
    });

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;

    this.atlasTexture?.dispose();
    this.atlasTexture = tex;
    this.atlasCanvas = canvas;
    this.ensureMesh();
    this.mesh.material.uniforms.uMap.value = tex;
  }

  drawCounterCell(g, x, y, u) {
    const C = ATLAS_CELL;
    const pad = 5;
    const sideCol = u.side === 0 ? '#4a90d9' : '#d9534f';
    const cat = this.B.CAT_INFO?.[u.def?.cat] || { col: '#9aa4ae' };
    const hp = Math.max(0, Math.min(1, u.hp / Math.max(1, u.maxHp)));

    g.save();
    g.clearRect(x, y, C, C);

    // 方形棋子底板
    g.fillStyle = 'rgba(6,13,19,0.96)';
    g.beginPath();
    g.rect(x + pad, y + pad, C - pad * 2, C - pad * 2);
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = sideCol;
    g.stroke();

    // 顶部阵营/兵种色条
    g.fillStyle = cat.col || '#9aa4ae';
    g.fillRect(x + pad + 2, y + pad + 2, C - pad * 2 - 4, 8);

    // 兵种符号
    g.fillStyle = '#e9f1f6';
    g.font = 'bold 44px "Microsoft YaHei",sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(this.B.CAT_SYM?.[u.def?.cat] || '?', x + C / 2, y + 60);

    // 单位简称
    g.fillStyle = '#c9d6df';
    g.font = 'bold 13px "Microsoft YaHei",sans-serif';
    let name = u.def?.name || '单位';
    if (name.length > 6) name = name.slice(0, 5) + '…';
    g.fillText(name, x + C / 2, y + 92);

    // 血量条
    g.fillStyle = 'rgba(0,0,0,0.7)';
    g.fillRect(x + 16, y + 104, C - 32, 9);
    g.fillStyle = hp > 0.6 ? '#3fb950' : hp > 0.3 ? '#d29922' : '#f85149';
    g.fillRect(x + 16, y + 104, (C - 32) * hp, 9);

    // 我方/敌方
    g.fillStyle = sideCol;
    g.font = '11px "Microsoft YaHei",sans-serif';
    g.textAlign = 'left';
    g.fillText(u.side === this.B.G.side ? '我方' : '敌方', x + 16, y + 122);

    g.restore();
  }

  textureKey(u) {
    const hp = Math.max(0, Math.min(HP_BUCKETS, Math.round((u.hp / Math.max(1, u.maxHp)) * HP_BUCKETS)));
    return `${u.def?.id || '?'}|${u.side}|${hp}`;
  }

  /**
   * 方格棋子的底面积会覆盖整格；只取中心高度时，坡面/山脊会从
   * 平面的一角穿出来。按棋子的实际倾斜姿态取四角/边中点，返回
   * 让整个平面都高于地表所需的中心 y。
   */
  counterTopAt(x, z, size, normal) {
    const r = size * 0.5;
    const offsets = [
      [0, 0], [-r, -r], [r, -r], [-r, r], [r, r],
      [-r, 0], [r, 0], [0, -r], [0, r]
    ];
    if (!normal) {
      let top = this.terrain.surfaceHeightAtWorld(x, z);
      for (const [ox, oz] of offsets) {
        const h = this.terrain.surfaceHeightAtWorld(x + ox, z + oz);
        if (h > top) top = h;
      }
      return top;
    }

    this._q.setFromUnitVectors(this._up, normal);
    let required = this.terrain.surfaceHeightAtWorld(x, z);
    for (const [ox, oz] of offsets) {
      const off = this._off.set(ox, 0, oz).applyQuaternion(this._q);
      const h = this.terrain.surfaceHeightAtWorld(x + off.x, z + off.z);
      const need = h - off.y;
      if (need > required) required = need;
    }
    return required;
  }

  update(dt = 0) {
    const G = this.B.G;
    if (!G || !G.map) return;
    const step = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.08) : 0;
    this.animTime = (this.animTime || 0) + step;

    const raw = [];
    for (const u of G.units || []) {
      if (!u || u.dead || u.carriedBy) continue;
      if (!this.B.isVisible(u, G.side)) continue;
      const p = this.B.unitDrawPos(u);
      raw.push({
        u,
        p,
        skip: !!(this.skipUnit && this.skipUnit(u)),
        key: this.textureKey(u),
        cellKey: u.c + ',' + u.r
      });
    }

    // 同格多单位（编辑器/沙盘里常见）错开一点，避免棋子完全重叠。
    const cellGroups = new Map();
    raw.forEach(s => {
      if (!cellGroups.has(s.cellKey)) cellGroups.set(s.cellKey, []);
      cellGroups.get(s.cellKey).push(s);
    });

    const states = [];
    const metaMap = new Map();
    this._offsets = new Map();
    for (const group of cellGroups.values()) {
      const n = group.length;
      group.forEach((s, i) => {
        const u = s.u;
        const air = u.def?.mob === 'air';
        let x = s.p.x;
        let z = s.p.y;
        let size = this.B.HS * 1.08;
        if (n > 1) {
          const a = (i / n) * Math.PI * 2 - Math.PI / 2;
          const rad = this.B.HS * (n === 2 ? 0.2 : 0.24);
          x += Math.cos(a) * rad;
          z += Math.sin(a) * rad;
          size *= n === 2 ? 0.84 : 0.72;
        }
        const normal = air
          ? this._up
          : this.terrain.surfaceNormalAtWorld(x, z);
        const ground = this.counterTopAt(x, z, size, air ? null : normal);
        const topExtra = s.skip ? (this.skipHeight?.(u) || 0) : 0;
        const key = s.key;
        const animT = this.animTime || 0;
        const phase = animT * 1.6 + (u.uid % 13) * 0.47;
        const moving = !!u.moving;
        const selected = !!(G.sel && G.sel.uid === u.uid);
        // 方棋待机轻微起伏；移动时步频更快；选中时轻微呼吸。模型单位不参与。
        const bob = s.skip ? 0
          : Math.sin(phase) * 0.09 + (moving ? Math.sin(phase * 3.1) * 0.16 + 0.06 : 0);
        const pulse = s.skip ? 1
          : 1 + Math.sin(phase * 0.85) * 0.012 + (selected ? (Math.sin(animT * 5) * 0.5 + 0.5) * 0.05 : 0);
        if (!metaMap.has(key)) metaMap.set(key, u);
        this._offsets.set(u.uid, {x, z, size});
        states.push({
          uid: u.uid, u, key, normal, skip: s.skip,
          x, y: ground + (air ? this.B.HS * 2.4 : 0) + topExtra + 0.62 + bob, z,
          size: size * pulse
        });
      });
    }

    this.ensureAtlas(states.map(s => s.key), metaMap);
    const mesh = this.ensureMesh();
    const drawn = states.filter(s => !s.skip);
    const count = Math.min(drawn.length, MAX_COUNTERS);
    mesh.count = count;

    const off = mesh.geometry.attributes.aUvOffset;
    const scl = mesh.geometry.attributes.aUvScale;
    this.views.clear();

    for (let i = 0; i < count; i++) {
      const s = drawn[i];
      this._dummy.position.set(s.x, s.y, s.z);
      this._dummy.quaternion.setFromUnitVectors(this._up, s.normal);
      this._dummy.scale.set(s.size, 1, s.size);
      this._dummy.updateMatrix();
      mesh.setMatrixAt(i, this._dummy.matrix);

      const e = this.atlasEntries.get(s.key);
      if (e) {
        off.array[i * 2] = e.u0;
        off.array[i * 2 + 1] = e.v0;
        scl.array[i * 2] = e.u1 - e.u0;
        scl.array[i * 2 + 1] = e.v1 - e.v0;
      } else {
        scl.array[i * 2] = 0;
        scl.array[i * 2 + 1] = 0;
      }
      this.views.set(s.uid, { uid: s.uid, x: s.x, y: s.y, z: s.z, key: s.key });
    }
    // 模型单位不画方棋，但仍保留视图位置，供标签/信息卡使用。
    for (const s of states) {
      if (s.skip) this.views.set(s.uid, { uid: s.uid, x: s.x, y: s.y, z: s.z, key: s.key });
    }

    mesh.instanceMatrix.needsUpdate = true;
    off.needsUpdate = true;
    scl.needsUpdate = true;

    this.updateSelection(G);
    this.updateHover(G);
  }

  updateSelection(G) {
    const u = G.sel && !G.sel.dead ? G.sel : null;
    if (!u) {
      this.selection.visible = false;
      this.selectionGhost.visible = false;
      return;
    }
    const p = this.B.unitDrawPos(u);
    const o = this._offsets && this._offsets.get(u.uid);
    const x = o ? o.x : p.x;
    const z = o ? o.z : p.y;
    const size = (o ? o.size : this.B.HS * 1.08) * 1.1;
    const air = u.def?.mob === 'air' ? this.B.HS * 2.4 : 0;
    const top = this.counterTopAt(x, z, size) + (this.skipHeight?.(u) || 0);
    this.setSquare(this.selection, x, top + air + 0.9, z, size);
    this.setSquare(this.selectionGhost, x, top + air + 0.9, z, size);
    this.selection.visible = true;
    this.selectionGhost.visible = true;
    this.selection.material.opacity = 0.62 + Math.sin(performance.now() * 0.004) * 0.18;
  }

  updateHover(G) {
    const h = G.hover;
    if (!h || !this.B.inBounds?.(h.c, h.r)) { this.hoverSquare.visible = false; return; }
    const key = h.c + ',' + h.r;
    this.hoverSquare.visible = true;
    if (this._hoverKey === key) return;
    this._hoverKey = key;
    const p = this.B.hexCenter(h.c, h.r, this.B.HS);
    const size = this.B.HS * 0.96;
    const y = this.counterTopAt(p.x, p.y, size) + 0.62;
    this.setSquare(this.hoverSquare, p.x, y, p.y, size);
  }
}