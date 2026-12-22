/* ============================================================
 * MTSE render3d/picker.js
 * 屏幕坐标 → 3D 射线 → 地形/地面 → 六角格。
 * 正交和透视相机共用；以后自由视角不会改点击层。
 * ============================================================ */
import * as THREE from 'three';

export class Picker3D {
  constructor(canvas, cameraRig, terrain) {
    this.canvas = canvas;
    this.cameraRig = cameraRig;
    this.terrain = terrain;
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hit = new THREE.Vector3();
  }

  cellAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.cameraRig.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, this.cameraRig.camera);

    const cell = this.terrain.pick(this.raycaster);
    if (cell) return cell;

    if (this.raycaster.ray.intersectPlane(this.groundPlane, this._hit)) {
      const h = window.MTSE_3D_BRIDGE.pixelToHex(this._hit.x, this._hit.z, window.MTSE_3D_BRIDGE.HS);
      const map = window.MTSE_3D_BRIDGE.G?.map;
      if (map && h.c >= 0 && h.r >= 0 && h.c < map.cols && h.r < map.rows) return h;
    }
    return null;
  }
}