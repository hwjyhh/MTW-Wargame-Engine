/* ============================================================
 * MTSE render3d/camera-rig.js
 * 正交/自由视角共用相机骨架。
 * 正交作为战术沙盘，透视作为自由环绕；命令层不感知相机类型。
 * ============================================================ */
import * as THREE from 'three';

const PI = Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class CameraRig {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = 'ortho';
    this.yaw = PI * 0.25;
    this.pitch = PI * 0.34;          // 默认约 61°，兵棋桌面常用俯视
    this.minPitch = PI * 0.008;      // 约 1.4°，允许接近地平线
    this.maxPitch = PI * 0.492;      // 约 88.6°，避免万向锁
    this.frustumHeight = 1050;
    this.aspect = 1;
    this.target = new THREE.Vector3();
    this.targetLift = 42;            // 环绕中心抬高到地表之上，低角度时不会盯着桌底
    this.bounds = null;
    this.map = null;
    this.groundAt = null;            // (x,z) => 地表高度，由 bootstrap 注入
    this.clearance = 3.5;            // 相机不钻进地形

    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 9000);
    this.ortho.position.set(0, 2600, 0);

    this.persp = new THREE.PerspectiveCamera(45, 1, 1, 20000);
    this.persp.position.set(0, 1200, 1200);

    this.camera = this.ortho;
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._upGround = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  setMode(mode) {
    if (mode !== 'perspective') mode = 'ortho';
    this.mode = mode;
    this.camera = mode === 'perspective' ? this.persp : this.ortho;
    this.resize(this.canvas.clientWidth || 1, this.canvas.clientHeight || 1);
  }

  resize(w, h) {
    this.aspect = Math.max(0.2, w / Math.max(1, h));
    this.updateProjection();
  }

  updateProjection() {
    if (this.mode === 'perspective') {
      this.persp.aspect = this.aspect;
      this.persp.updateProjectionMatrix();
      return;
    }
    const h = this.frustumHeight;
    const w = h * this.aspect;
    this.ortho.left = -w / 2;
    this.ortho.right = w / 2;
    this.ortho.top = h / 2;
    this.ortho.bottom = -h / 2;
    this.ortho.updateProjectionMatrix();
  }

  setBounds(map) {
    this.map = map || null;
    if (!map) { this.bounds = null; return; }
    const hs = this.B?.HS || 30;
    const mapW = map.cols * hs * Math.sqrt(3);
    const mapH = map.rows * hs * 1.5;
    this.bounds = {
      minX: -mapW * 0.25, maxX: mapW * 1.25,
      minZ: -mapH * 0.25, maxZ: mapH * 1.25
    };
  }

  focusMap(map) {
    if (!map) return;
    const hs = this.B?.HS || 30;
    const mapW = map.cols * hs * Math.sqrt(3);
    const mapH = map.rows * hs * 1.5;
    this.target.set(mapW / 2, 0, mapH / 2);
    this.snapTargetHeight();
    this.frustumHeight = clamp(Math.max(mapH * 1.12, mapW / this.aspect * 0.72), 420, 2600);
    this.setBounds(map);
    this.updateProjection();
    this.updateCamera();
  }

  from2D(cam, vw, vh) {
    if (!cam) return;
    this.target.set(cam.x, 0, cam.y);
    this.snapTargetHeight();
    const visibleH = (vh || 760) / Math.max(0.2, cam.z || 1);
    this.frustumHeight = clamp(visibleH, 220, 3000);
    this.updateProjection();
    this.updateCamera();
  }

  /** 把环绕中心抬到当前地表之上；低角度自由视角不会一直盯着桌底。 */
  snapTargetHeight() {
    const ground = this.groundAt ? this.groundAt(this.target.x, this.target.z) : 0;
    this.target.y = ground + this.targetLift;
  }

  to2D(cam, vh) {
    if (!cam) return;
    cam.x = this.target.x;
    cam.y = this.target.z;
    cam.z = clamp((vh || 760) / Math.max(200, this.frustumHeight), 0.35, 3.2);
  }

  zoom(deltaY) {
    const factor = Math.exp(clamp(deltaY, -600, 600) * 0.0012);
    this.frustumHeight = clamp(this.frustumHeight * factor, 80, 5000);
    this.updateProjection();
    this.updateCamera();
  }

  orbit(dx, dy) {
    this.yaw -= dx * 0.008;
    this.pitch = clamp(this.pitch + dy * 0.006, this.minPitch, this.maxPitch);
    this.updateCamera();
  }

  /** Home：回到默认 45° 环绕角并重新框住地图。 */
  resetView(map) {
    this.yaw = PI * 0.25;
    this.pitch = PI * 0.34;
    if (map) this.focusMap(map);
    else this.updateCamera();
  }

  panPixels(dx, dy) {
    const scale = this.frustumHeight / Math.max(1, this.canvas.clientHeight);
    this.camera.updateMatrixWorld();
    this._right.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this._right.y = 0;
    if (this._right.lengthSq() < 1e-8) this._right.set(1, 0, 0);
    this._right.normalize();

    this._upGround.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this._upGround.y = 0;
    if (this._upGround.lengthSq() < 1e-8) this._upGround.set(0, 0, -1);
    this._upGround.normalize();

    // 拖动内容：鼠标向右，镜头目标向左；鼠标向下，目标向屏幕上方地面移动。
    this.target.addScaledVector(this._right, -dx * scale);
    this.target.addScaledVector(this._upGround, dy * scale);
    this.clampTarget();
    this.updateCamera();
  }

  clampTarget() {
    if (!this.bounds) return;
    this.target.x = clamp(this.target.x, this.bounds.minX, this.bounds.maxX);
    this.target.z = clamp(this.target.z, this.bounds.minZ, this.bounds.maxZ);
  }

  update(dt, keys) {
    if (keys) {
      if (keys['home']) this.resetView(this.map);
      let mx = 0, mz = 0;
      if (keys['w'] || keys['arrowup'])    mz += 1;
      if (keys['s'] || keys['arrowdown'])  mz -= 1;
      if (keys['a'] || keys['arrowleft'])  mx -= 1;
      if (keys['d'] || keys['arrowright']) mx += 1;
      if (mx || mz) {
        const speed = this.frustumHeight * 0.95 * dt * (keys['shift'] ? 2 : 1);
        const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
        const rx =  Math.cos(this.yaw), rz = -Math.sin(this.yaw);
        this.target.x += (fx * mz + rx * mx) * speed;
        this.target.z += (fz * mz + rz * mx) * speed;
        this.clampTarget();
      }
    }
    this.updateCamera();
  }

  updateCamera() {
    const dist = this.mode === 'perspective'
      ? this.frustumHeight / (2 * Math.tan(PI * 22.5 / 180))
      : 2600;
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * dist,
      this.target.y + sp * dist,
      this.target.z + Math.cos(this.yaw) * cp * dist
    );
    // 自由视角允许贴近地平线；用同一套地表高度把相机抬到地形之上，避免钻进山体。
    if (this.groundAt) {
      const ground = this.groundAt(this.camera.position.x, this.camera.position.z);
      const minY = ground + this.clearance;
      if (this.camera.position.y < minY) this.camera.position.y = minY;
    }
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }
}