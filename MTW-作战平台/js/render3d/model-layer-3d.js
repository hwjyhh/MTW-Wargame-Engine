/* ============================================================
 * MTSE render3d/model-layer-3d.js
 * 可选 GLTF 单位模型层：按单位 ID 绑定四款模型。
 *
 * 约束：
 *  - 模型只做视觉，单位状态、命令、存档仍以 G / 2D 为准；
 *  - 静态模型按材质合并后 InstancedMesh，避免按单位复制 draw call；
 *  - v13 只有一个动画主角，使用 Object3D 克隆 + AnimationMixer；
 *  - 模型未加载/加载失败/关闭时，单位层继续画方形棋子；
 *  - 不启动独立 RAF，由 main.js 的 frame() 调用 update()。
 * ============================================================ */
import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/three/loaders/GLTFLoader.js';
import { mergeGeometries } from '../../vendor/three/utils/BufferGeometryUtils.js';

const MAX_STATIC = 128;
const TARGET_LENGTH = 0.88; // × HS
const DEFAULT_YAW_OFFSET = Math.PI; // Blender +Y 车头导出到 glTF 为 -Z
const MAX_ANIMATED = 1;
const AIM_HOLD_MS = 3200;
const AIM_TURN_SPEED = 4.8;
const AIM_RETURN_SPEED = 2.0;
const CAMO_PALETTES = {
  // 04A 源材质是程序化绿色数码迷彩，glTF 不会导出节点，这里生成可平铺的近似纹理。
  'zbd-green': ['#303a22', '#46512e', '#5e5b35', '#1d2418', '#6f6843']
};
const camoCache = new Map();

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCamoTexture(kind) {
  if (camoCache.has(kind)) return camoCache.get(kind);
  const palette = CAMO_PALETTES[kind] || CAMO_PALETTES['zbd-green'];
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rnd = mulberry32(kind === 'zbd-green' ? 0x04A04A : 0x1515);

  ctx.fillStyle = palette[0];
  ctx.fillRect(0, 0, size, size);

  const blob = (x, y, r, color) => {
    ctx.fillStyle = color;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = x + ox;
        const py = y + oy;
        if (px + r < 0 || px - r > size || py + r < 0 || py - r > size) continue;
        ctx.beginPath();
        const n = 5 + Math.floor(rnd() * 4);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          const rr = r * (0.55 + rnd() * 0.7);
          const vx = px + Math.cos(a) * rr;
          const vy = py + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  for (let i = 0; i < 46; i++) {
    blob(rnd() * size, rnd() * size, 10 + rnd() * 30, palette[1 + Math.floor(rnd() * (palette.length - 1))]);
  }
  // 细碎噪点，模拟织物/喷涂的颗粒。
  for (let i = 0; i < 280; i++) {
    ctx.globalAlpha = 0.18 + rnd() * 0.22;
    ctx.fillStyle = rnd() < 0.5 ? palette[3] : palette[4];
    const w = 2 + rnd() * 5;
    ctx.fillRect(rnd() * size, rnd() * size, w, w);
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.name = 'camo-' + kind;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = false;
  tex.repeat.set(2.2, 2.2);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  camoCache.set(kind, tex);
  return tex;
}

function applyCamo(cfg, mat, sourceName) {
  if (!cfg.camo || mat.map) return;
  if (!/(body|turret|camo)/i.test(sourceName || mat.name || '')) return;
  mat.map = makeCamoTexture(cfg.camo);
  mat.color.set(0xffffff);
  mat.needsUpdate = true;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function makeNormMatrix(box, scale) {
  const cx = (box.min.x + box.max.x) * 0.5;
  const cz = (box.min.z + box.max.z) * 0.5;
  return new THREE.Matrix4()
    .makeTranslation(-cx * scale, -box.min.y * scale + 0.06, -cz * scale)
    .multiply(new THREE.Matrix4().makeScale(scale, scale, scale));
}

function cleanGeometry(geo) {
  for (const name of Object.keys(geo.attributes)) {
    if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
  }
  geo.morphAttributes = {};
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  if (!geo.getAttribute('uv')) {
    const count = geo.getAttribute('position')?.count || 0;
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  return geo.index ? geo.toNonIndexed() : geo;
}

export class ModelLayer3D {
  constructor(scene, terrain, bridge, configs, unitLayer) {
    this.scene = scene;
    this.terrain = terrain;
    this.B = bridge;
    this.unitLayer = unitLayer;
    this.group = new THREE.Group();
    this.group.name = 'unit-models-3d';
    scene.add(this.group);

    this.configs = (Array.isArray(configs) ? configs : [configs]).filter(c => c && c.url);
    this.models = new Map();
    this.parts = [];
    this.ready = false;
    this.failed = false;
    this.enabled = true;
    this.loading = 0;
    this.loaded = 0;
    this.animatedTemplate = null;
    this.animatedMeshCount = 0;
    this.hero = null;
    this.aims = new Map();
    this._dummy = new THREE.Object3D();
    this._qTilt = new THREE.Quaternion();
    this._qYaw = new THREE.Quaternion();
    this._up = new THREE.Vector3(0, 1, 0);

    for (const cfg of this.configs) {
      this.models.set(cfg.id, {
        config: cfg,
        status: 'loading',
        parts: [],
        error: null
      });
    }
    for (const cfg of this.configs) this._load(cfg);
  }

  _match(u, cfg) {
    if (!u || !u.def) return false;
    if (Array.isArray(cfg.ids)) return cfg.ids.includes(u.def.id);
    if (cfg.cat) return u.def.cat === cfg.cat;
    return false;
  }

  _modelFor(u) {
    if (!u || !u.def) return null;
    for (const rec of this.models.values()) {
      if (rec.status === 'ready' && this._match(u, rec.config)) return rec;
    }
    return null;
  }

  _animatedRec() {
    for (const rec of this.models.values()) {
      if (rec.config.animated && rec.status === 'ready' && rec.config.clip !== false) return rec;
    }
    return null;
  }

  hidesCounter(u) {
    if (!this.enabled || !this.ready || !u || !u.def) return false;
    const rec = this._modelFor(u);
    if (!rec) return false;
    if (rec.config.animated) return !!(this.hero && this.hero.uid === u.uid);
    return rec.parts.length > 0;
  }

  setEnabled(on) {
    this.enabled = !!on;
    this.group.visible = this.enabled;
  }

  _load(cfg) {
    this.loading++;
    const loader = new GLTFLoader();
    loader.load(cfg.url, gltf => {
      const rec = this.models.get(cfg.id);
      try {
        if (cfg.animated) this._buildAnimated(cfg, rec, gltf);
        else this._buildStatic(cfg, rec, gltf.scene);
      } catch (e) {
        rec.error = String(e);
        console.warn('[MTSE 3D] model build failed', cfg.id, e);
        this.B.log?.(`模型 ${cfg.label || cfg.id} 构建失败，已回退方棋`, 'lg-warn');
      }
      this._finishLoad(rec);
    }, undefined, err => {
      const rec = this.models.get(cfg.id);
      rec.error = String(err);
      console.warn('[MTSE 3D] model load failed', cfg.id, err);
      this.B.log?.(`模型 ${cfg.label || cfg.id} 加载失败，已回退方棋`, 'lg-warn');
      this._finishLoad(rec);
    });
  }

  _finishLoad(rec) {
    this.loading = Math.max(0, this.loading - 1);
    this.loaded++;
    if (!rec.error && (rec.parts.length || this.animatedTemplate)) rec.status = 'ready';
    else if (!rec.error) rec.error = 'empty';
    this.ready = this.parts.length > 0 || !!this.animatedTemplate;
    this.failed = this.loaded >= this.configs.length && !this.ready;
    if (this.ready) {
      const n = this.parts.length;
      this.B.log?.(`GLTF 单位模型：${n} 个静态批次 + ${this.animatedTemplate ? '1 个动画主角' : '无动画'}`, 'lg-ok');
    } else if (this.failed) {
      this.B.log?.('GLTF 单位模型全部加载失败，保持方形棋子', 'lg-warn');
    }
    this.group.visible = this.enabled;
    this.onReady?.();
  }

  _buildStatic(cfg, rec, root) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 1e-6);
    const scale = (this.B.HS * (cfg.length || TARGET_LENGTH)) / span;
    const norm = makeNormMatrix(box, scale);

    // 同一材质合并成一个 InstancedMesh；无法合并时保留独立批次兜底。
    const groups = new Map();
    root.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!mat) return;
      let geo = o.geometry.clone();
      geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(norm, o.matrixWorld));
      geo = cleanGeometry(geo);
      geo.clearGroups();
      const key = mat.uuid || mat.name || 'mat';
      if (!groups.has(key)) groups.set(key, { mat, geos: [] });
      groups.get(key).geos.push(geo);
    });

    const parts = [];
    for (const { mat, geos } of groups.values()) {
      let merged = null;
      try {
        merged = mergeGeometries(geos, false);
      } catch (e) {
        console.warn('[MTSE 3D] merge failed, fallback per-mesh', cfg.id, e);
      }
      if (!merged) {
        for (const geo of geos) parts.push(this._makePart(geo, mat, cfg));
      } else {
        parts.push(this._makePart(merged, mat, cfg));
      }
    }
    if (!parts.length) throw new Error('no renderable meshes');

    const union = new THREE.Box3();
    for (const inst of parts) {
      inst.geometry.computeBoundingBox();
      union.union(inst.geometry.boundingBox);
    }
    if (union.isEmpty()) throw new Error('empty model bounds');
    const shift = new THREE.Vector3(
      -(union.min.x + union.max.x) * 0.5,
      -union.min.y + 0.06,
      -(union.min.z + union.max.z) * 0.5
    );
    for (const inst of parts) {
      inst.geometry.translate(shift.x, shift.y, shift.z);
      inst.geometry.computeBoundingBox();
      inst.geometry.computeBoundingSphere();
    }
    rec.height = Math.max(0, union.max.y - union.min.y);
    rec.parts = parts;
    rec.status = 'ready';
    this.parts.push(...parts);
  }

  _makePart(geo, srcMaterial, cfg) {
    geo.computeBoundingSphere();
    const mat = srcMaterial.clone();
    applyCamo(cfg, mat, srcMaterial.name);
    mat.side = THREE.DoubleSide;
    mat.needsUpdate = true;
    const inst = new THREE.InstancedMesh(geo, mat, MAX_STATIC);
    inst.name = 'unit-model-part';
    inst.count = 0;
    inst.frustumCulled = false;
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(inst);
    return inst;
  }

  _buildAnimated(cfg, rec, gltf) {
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 1e-6);
    const scale = (this.B.HS * (cfg.length || TARGET_LENGTH)) / span;
    root.scale.setScalar(scale);
    root.position.set(
      -(box.min.x + box.max.x) * 0.5 * scale,
      -box.min.y * scale + 0.06,
      -(box.min.z + box.max.z) * 0.5 * scale
    );

    const template = new THREE.Group();
    template.name = 'unit-animated-template';
    template.add(root);
    template.visible = false;
    this.group.add(template);

    let meshes = 0;
    template.traverse(o => { if (o.isMesh) meshes++; });
    const srcClip = gltf.animations?.[0] || null;
    // 炮塔改为由攻击事件驱动；只保留炮管俯仰/后坐和炮口焰。
    rec.clip = srcClip
      ? new THREE.AnimationClip(
        srcClip.name,
        srcClip.duration,
        srcClip.tracks.filter(t => !/CTRL_Turret/i.test(t.name))
      )
      : null;
    rec.animatedTemplate = template;
    rec.animatedMeshes = meshes;
    rec.height = Math.max(0, size.y * scale);
    rec.status = rec.clip ? 'ready' : 'failed';
    if (!rec.clip) rec.error = 'no animation clip';
    this.animatedTemplate = rec.animatedTemplate;
    this.animatedMeshCount = rec.animatedMeshes;
  }

  _removeHero() {
    if (!this.hero) return;
    this.group.remove(this.hero.root);
    this.hero.mixer?.stopAllAction();
    this.hero = null;
  }

  _createHero(rec, u) {
    this._removeHero();
    const root = rec.animatedTemplate.clone(true);
    root.visible = true;
    root.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
    this.group.add(root);
    const mixer = new THREE.AnimationMixer(root);
    const action = mixer.clipAction(rec.clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    this.hero = {
      uid: u.uid, root, mixer, rec,
      turret: root.getObjectByName('CTRL_Turret') || null
    };
  }

  _updateAnimated(rec, G, dt) {
    let target = null;
    for (const u of G?.units || []) {
      if (!u || u.dead || u.carriedBy || !this._match(u, rec.config)) continue;
      if (!this.B.isVisible(u, G.side)) continue;
      target = u;
      break;
    }
    if (!target) {
      this._removeHero();
      return;
    }
    if (this.hero && this.hero.uid !== target.uid) this._removeHero();
    if (!this.hero) this._createHero(rec, target);
    if (!this.hero) return;

    const p = this.B.unitDrawPos(target);
    const normal = this.terrain.surfaceNormalAtWorld(p.x, p.y);
    const a = Math.PI / 180 * (60 * (target.facing || 0) + 30);
    const fx = Math.cos(a);
    const fz = Math.sin(a);
    const yaw = Math.atan2(fx, fz) + (rec.config.yaw ?? DEFAULT_YAW_OFFSET);
    this._qTilt.setFromUnitVectors(this._up, normal);
    this._qYaw.setFromAxisAngle(this._up, yaw);
    const size = this.B.HS * (rec.config.length || TARGET_LENGTH);
    const ground = this.unitLayer
      ? this.unitLayer.counterTopAt(p.x, p.y, size, normal)
      : this.terrain.surfaceHeightAtWorld(p.x, p.y);
    this.hero.root.position.set(p.x, ground + 0.05, p.y);
    this.hero.root.quaternion.copy(this._qTilt).multiply(this._qYaw);
    this.hero.mixer.update(dt || 0);

    const turret = this.hero.turret;
    if (turret) {
      const aim = this.aims.get(target.uid);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let want = 0;
      let turning = false;
      if (aim && now < aim.until) {
        turning = true;
        const dx = aim.x - p.x;
        const dz = aim.z - p.y;
        // 世界方向转到车体局部（root yaw 含模型的 yaw 偏移）。
        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        const lx = cy * dx - sy * dz;
        const lz = sy * dx + cy * dz;
        want = Math.atan2(-lx, -lz);
      } else if (aim) {
        this.aims.delete(target.uid);
      }
      const speed = turning ? AIM_TURN_SPEED : AIM_RETURN_SPEED;
      const maxStep = speed * Math.max(0, dt || 0);
      const delta = wrapAngle(want - turret.rotation.y);
      turret.rotation.y += Math.abs(delta) <= maxStep ? delta : Math.sign(delta) * maxStep;
    }
  }

  _updateStatic(rec, G) {
    const list = [];
    for (const u of G?.units || []) {
      if (!u || u.dead || u.carriedBy) continue;
      if (!this._match(u, rec.config)) continue;
      if (!this.B.isVisible(u, G.side)) continue;
      list.push(u);
      if (list.length >= MAX_STATIC) break;
    }
    const count = list.length;
    for (const inst of rec.parts) inst.count = count;
    if (!count) {
      for (const inst of rec.parts) inst.instanceMatrix.needsUpdate = true;
      return;
    }
    for (let i = 0; i < count; i++) {
      const u = list[i];
      const p = this.B.unitDrawPos(u);
      const normal = this.terrain.surfaceNormalAtWorld(p.x, p.y);
      const a = Math.PI / 180 * (60 * (u.facing || 0) + 30);
      const fx = Math.cos(a);
      const fz = Math.sin(a);
      const yaw = Math.atan2(fx, fz) + (rec.config.yaw ?? DEFAULT_YAW_OFFSET);
      this._qTilt.setFromUnitVectors(this._up, normal);
      this._qYaw.setFromAxisAngle(this._up, yaw);
      const size = this.B.HS * (rec.config.length || TARGET_LENGTH);
      const ground = this.unitLayer
        ? this.unitLayer.counterTopAt(p.x, p.y, size, normal)
        : this.terrain.surfaceHeightAtWorld(p.x, p.y);
      this._dummy.position.set(p.x, ground + 0.05, p.y);
      this._dummy.quaternion.copy(this._qTilt).multiply(this._qYaw);
      this._dummy.scale.set(1, 1, 1);
      this._dummy.updateMatrix();
      for (const inst of rec.parts) inst.setMatrixAt(i, this._dummy.matrix);
    }
    for (const inst of rec.parts) inst.instanceMatrix.needsUpdate = true;
  }

  update(G, dt) {
    if (!this.ready || !this.group.visible) return;
    const anim = this._animatedRec();
    for (const rec of this.models.values()) {
      if (rec.status !== 'ready' || rec.config.animated) continue;
      this._updateStatic(rec, G);
    }
    if (anim) this._updateAnimated(anim, G, dt);
    else this._removeHero();
  }

  modelHeight(u) {
    const rec = this._modelFor(u);
    return rec?.height || 0;
  }

  /**
   * 攻击事件只负责记录“往哪打”；炮塔每帧平滑转向，避免直接套用 v13 里
   * 60 秒连续扫炮塔的烘焙轨道。非动画主角也记录，切换主角后仍能复用。
   */
  notifyAttack(shooter, target) {
    if (!shooter || !target) return;
    if (!this.B?.unitDrawPos) return;
    const a = this.B.unitDrawPos(shooter);
    const b = this.B.unitDrawPos(target);
    if (!a || !b) return;
    this.aims.set(shooter.uid, {
      x: b.x,
      z: b.y,
      until: (typeof performance !== 'undefined' ? performance.now() : Date.now()) + AIM_HOLD_MS
    });
  }

  get drawParts() {
    return this.ready
      ? this.parts.length + (this.animatedTemplate ? this.animatedMeshCount : 0)
      : 0;
  }

  get heroRoot() {
    return this.hero?.root || null;
  }
}