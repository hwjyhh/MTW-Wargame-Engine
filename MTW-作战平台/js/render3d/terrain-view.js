/* ============================================================
 * MTSE render3d/terrain-view.js
 * 平滑高程沙盘：连续三角网格 + 卫星影像 + 高程配色 + 晕渲 +
 * 暗色虚线等高线。地形整体外扩并向下收坡，避免边界出现断崖/缝隙。
 *
 * 不再绘制六角格边框；拾取由 Raycaster 命中连续网格后换算六角格。
 * ============================================================ */
import * as THREE from 'three';

const BASE_HEIGHT = 1.6;
const HEIGHT_RANGE = 158;       // 高程差映射到世界 y 的总高度，放大后地形更明显
const EDGE_BORDER_K = 2.2;      // 地图边缘向外的斜坡宽度（×HS）
const SEG_PER_HEX = 5;          // 每个六角格宽度上的网格分段数
const CONTOUR_STEP_M = 30;      // 等高线间隔（米）
const SUN_DIR = new THREE.Vector3(-0.46, 0.82, 0.34).normalize();

const ELEV_STOPS = [
  [0.00, 0x244d58],
  [0.12, 0x4d7357],
  [0.32, 0x7d8a5a],
  [0.55, 0xa58c65],
  [0.75, 0xc2a782],
  [0.90, 0xded2ba],
  [1.00, 0xf1ede4]
];

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

function colorAtElevation(t) {
  t = clamp01(t);
  for (let i = 1; i < ELEV_STOPS.length; i++) {
    const a = ELEV_STOPS[i - 1], b = ELEV_STOPS[i];
    if (t <= b[0]) {
      const k = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      // 直接按 sRGB 字节插值，避免 THREE.Color 把调色板转成线性空间后变暗。
      const ar = (a[1] >> 16) & 255, ag = (a[1] >> 8) & 255, ab = a[1] & 255;
      const br = (b[1] >> 16) & 255, bg = (b[1] >> 8) & 255, bb = b[1] & 255;
      return {
        r: (ar + (br - ar) * k) / 255,
        g: (ag + (bg - ag) * k) / 255,
        b: (ab + (bb - ab) * k) / 255
      };
    }
  }
  const c = ELEV_STOPS[ELEV_STOPS.length - 1][1];
  return { r: ((c >> 16) & 255) / 255, g: ((c >> 8) & 255) / 255, b: (c & 255) / 255 };
}

export class TerrainView {
  constructor(scene, bridge) {
    this.scene = scene;
    this.B = bridge;
    this.group = new THREE.Group();
    this.group.name = 'terrain3d';
    scene.add(this.group);

    this.mesh = null;
    this.base = null;
    this.contours = null;
    this.grid = null;
    this.material = null;
    this.satTexture = null;
    this.elevTexture = null;
    this._satImg = null;
    this.map = null;
    this.dem = null;
    this.raycaster = new THREE.Raycaster();

    this.hs = 30;
    this.minX = 0; this.maxX = 0;
    this.minZ = 0; this.maxZ = 0;
    this.texW = 1; this.texH = 1;
    this.edgeBorder = 60;
    this.minRaw = 0; this.maxRaw = 1;
    this.rawSpan = 1;
  }

  build(map) {
    this.clear();
    if (!map || !map.cells || !map.cells.length) return;

    this.map = map;
    this.hs = this.B.HS || 30;
    this.setupHeightField(map);

    this.buildMesh();
    this.buildContours();
    this.buildGrid();
    this.buildBase();

    this.updateTextures(true);
  }

  /* ------------------------------------------------------------
   * 高程范围 / 地图贴图范围
   * 贴图矩形按 odd-r 行带的外接矩形对齐 DEM：
   *   x: [-半格宽, -半格宽 + cols*√3*HS]
   *   z: [-0.75*HS, (rows-0.25)*1.5*HS]
   * 这样 2D 卫星图和 3D 高程采样使用同一个地理范围。
   * ------------------------------------------------------------ */
  setupHeightField(map) {
    const hs = this.hs;
    const hexW = hs * Math.sqrt(3);
    const halfW = hexW / 2;
    this.texW = map.cols * hexW;
    this.texH = map.rows * 1.5 * hs;
    this.minX = -halfW;
    this.maxX = this.minX + this.texW;
    this.minZ = -0.75 * hs;
    this.maxZ = this.minZ + this.texH;
    this.edgeBorder = hs * EDGE_BORDER_K;

    this.dem = this.B.DEM;
    let lo = Infinity, hi = -Infinity;

    if (this.dem && this.dem.h && this.dem.cols > 1 && this.dem.rows > 1) {
      if (Number.isFinite(this.dem.minH) && Number.isFinite(this.dem.maxH) && this.dem.maxH > this.dem.minH) {
        lo = this.dem.minH;
        hi = this.dem.maxH;
      } else {
        for (let i = 0; i < this.dem.h.length; i++) {
          const v = Number(this.dem.h[i]);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    } else {
      for (let r = 0; r < map.rows; r++) {
        for (let c = 0; c < map.cols; c++) {
          const cell = map.cells[r] && map.cells[r][c];
          if (!cell) continue;
          const v = this.rawOfCell(cell);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    }

    if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 1; }
    this.minRaw = lo;
    this.maxRaw = Math.max(lo + 1, hi);
    this.rawSpan = this.maxRaw - this.minRaw;
  }

  rawOfCell(cell) {
    if (!cell) return this.minRaw;
    if (Number.isFinite(cell.h)) return cell.h;
    if (Number.isFinite(cell.elev)) return cell.elev * 20;
    return 0;
  }

  /** 世界坐标 → 原始高程（米），DEM 双线性；无 DEM 时退化为格心值 */
  rawAtWorld(x, z) {
    const dem = this.dem;
    if (dem && dem.h && dem.cols > 1 && dem.rows > 1) {
      const u = clamp01((x - this.minX) / this.texW);
      const v = clamp01((z - this.minZ) / this.texH);
      const fx = u * dem.cols - 0.5;
      const fy = v * dem.rows - 0.5;
      const x0 = Math.max(0, Math.min(dem.cols - 1, Math.floor(fx)));
      const y0 = Math.max(0, Math.min(dem.rows - 1, Math.floor(fy)));
      const x1 = Math.min(dem.cols - 1, x0 + 1);
      const y1 = Math.min(dem.rows - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const H = (xx, yy) => Number(dem.h[yy * dem.cols + xx]) || 0;
      return (H(x0, y0) * (1 - tx) + H(x1, y0) * tx) * (1 - ty)
        + (H(x0, y1) * (1 - tx) + H(x1, y1) * tx) * ty;
    }

    const h = this.B.pixelToHex(x, z, this.hs);
    if (!h || h.c < 0 || h.r < 0 || h.c >= this.map.cols || h.r >= this.map.rows) return this.minRaw;
    return this.rawOfCell(this.map.cells[h.r] && this.map.cells[h.r][h.c]);
  }

  /** 原始高程 → 世界高度（放大高程差） */
  heightOfRaw(raw) {
    const t = clamp01((raw - this.minRaw) / this.rawSpan);
    return BASE_HEIGHT + Math.pow(t, 0.92) * HEIGHT_RANGE;
  }

  /**
   * 地表高度：地图内连续采样；地图外把边缘高程拉向 BASE_HEIGHT，
   * 形成一圈向下的缓坡。网格本身也外扩，因此不会露出地图底边。
   */
  surfaceHeightAtWorld(x, z) {
    const cx = Math.max(this.minX, Math.min(this.maxX, x));
    const cz = Math.max(this.minZ, Math.min(this.maxZ, z));
    const inner = this.heightOfRaw(this.rawAtWorld(cx, cz));
    const dx = Math.max(this.minX - x, 0, x - this.maxX);
    const dz = Math.max(this.minZ - z, 0, z - this.maxZ);
    const d = Math.hypot(dx, dz);
    if (d <= 0) return inner;
    const k = clamp01(1 - d / this.edgeBorder);
    return BASE_HEIGHT + (inner - BASE_HEIGHT) * k;
  }

  heightAt(c, r) {
    const p = this.B.hexCenter(c, r, this.hs);
    return this.surfaceHeightAtWorld(p.x, p.y);
  }

  heightAtWorld(x, z) {
    return this.surfaceHeightAtWorld(x, z);
  }

  /**
   * 连续地表法线。单位棋子用它贴合坡面，避免方形平面在斜面上切进地形。
   */
  surfaceNormalAtWorld(x, z) {
    const e = Math.max(1.2, this.hs * 0.08);
    const hL = this.surfaceHeightAtWorld(x - e, z);
    const hR = this.surfaceHeightAtWorld(x + e, z);
    const hN = this.surfaceHeightAtWorld(x, z - e);
    const hS = this.surfaceHeightAtWorld(x, z + e);
    return new THREE.Vector3(hL - hR, 2 * e, hN - hS).normalize();
  }

  /* ----------------------------- 连续地形网格 ----------------------------- */
  buildMesh() {
    const step = Math.max(4, this.hs * Math.sqrt(3) / SEG_PER_HEX);
    const edge = this.edgeBorder;
    const x0 = this.minX - edge, x1 = this.maxX + edge;
    const z0 = this.minZ - edge, z1 = this.maxZ + edge;
    const nx = Math.ceil((x1 - x0) / step) + 1;
    const nz = Math.ceil((z1 - z0) / step) + 1;
    const count = nx * nz;

    const pos = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const edgeAttr = new Float32Array(count);
    const insideAttr = new Float32Array(count);
    let p = 0, q = 0;

    for (let iz = 0; iz < nz; iz++) {
      const z = z0 + (z1 - z0) * (iz / (nz - 1));
      for (let ix = 0; ix < nx; ix++) {
        const x = x0 + (x1 - x0) * (ix / (nx - 1));
        const y = this.surfaceHeightAtWorld(x, z);
        pos[p++] = x;
        pos[p++] = y;
        pos[p++] = z;

        uv[q++] = clamp01((x - this.minX) / this.texW);
        uv[q++] = 1 - clamp01((z - this.minZ) / this.texH);

        const dx = Math.max(this.minX - x, 0, x - this.maxX);
        const dz = Math.max(this.minZ - z, 0, z - this.maxZ);
        const inside = dx === 0 && dz === 0 ? 1 : 0;
        edgeAttr[(iz * nx + ix)] = clamp01(1 - Math.hypot(dx, dz) / (edge * 1.4));
        insideAttr[(iz * nx + ix)] = inside;
      }
    }

    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let k = 0;
    for (let iz = 0; iz < nz - 1; iz++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = iz * nx + ix;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b;
        idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aEdge', new THREE.BufferAttribute(edgeAttr, 1));
    geo.setAttribute('aInside', new THREE.BufferAttribute(insideAttr, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    this.elevTexture = this.makeElevationTexture();
    const blank = this.makeBlankTexture();

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        satMap: { value: blank },
        elevMap: { value: this.elevTexture },
        uSatMix: { value: 0.80 },
        uHasSat: { value: 0 },
        uFogNear: { value: 3600 },
        uFogFar: { value: 9000 }
      },
      vertexShader: `
        attribute float aEdge;
        attribute float aInside;
        varying vec2 vUv;
        varying float vEdge;
        varying float vInside;
        varying vec3 vNormalW;
        varying float vDepth;
        void main() {
          vUv = uv;
          vEdge = aEdge;
          vInside = aInside;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vec4 mv = viewMatrix * wp;
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform sampler2D satMap;
        uniform sampler2D elevMap;
        uniform float uSatMix;
        uniform float uHasSat;
        uniform float uFogNear;
        uniform float uFogFar;
        varying vec2 vUv;
        varying float vEdge;
        varying float vInside;
        varying vec3 vNormalW;
        varying float vDepth;
        void main() {
          vec3 elev = texture2D(elevMap, vUv).rgb;
          vec3 sat = texture2D(satMap, vUv).rgb;
          vec3 base = uHasSat > 0.5 ? mix(elev, sat, uSatMix) : elev;

          // 外扩的斜坡不在 DEM 范围内。UV 在边界之外会被 clamp，
          // 若继续采样就会把最外圈卫星像素拉成很长的条纹；这里直接
          // 改用无纹理的暗色沙盘边，只保留法线晕渲。
          vec3 border = vec3(0.055, 0.085, 0.075);
          base = mix(border, base, step(0.5, vInside));

          vec3 n = normalize(vNormalW);
          float ndl = max(dot(n, normalize(vec3(-0.46, 0.82, 0.34))), 0.0);
          float shade = 0.62 + 0.54 * ndl;

          // 网格外扩的边缘压暗，模拟沙盘边缘收坡。
          float edgeShade = mix(0.55, 1.0, smoothstep(0.0, 0.45, vEdge));
          base *= shade * edgeShade;

          float fog = smoothstep(uFogNear, uFogFar, vDepth);
          base = mix(base, vec3(0.019, 0.043, 0.066), fog);
          gl_FragColor = vec4(base, 1.0);
        }
      `,
      side: THREE.DoubleSide
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'terrain-smooth';
    this.group.add(this.mesh);
  }

  makeBlankTexture() {
    const c = document.createElement('canvas');
    c.width = 1; c.height = 1;
    c.getContext('2d').fillStyle = '#777'; c.getContext('2d').fillRect(0, 0, 1, 1);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.NoColorSpace;
    return tex;
  }

  makeTextureFromImage(img) {
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  makeElevationTexture() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    const img = g.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const wx = this.minX + (x + 0.5) / size * this.texW;
        const wz = this.minZ + (y + 0.5) / size * this.texH;
        const raw = this.rawAtWorld(wx, wz);
        const col = colorAtElevation((raw - this.minRaw) / this.rawSpan);
        const i = (y * size + x) * 4;
        img.data[i] = col.r * 255;
        img.data[i + 1] = col.g * 255;
        img.data[i + 2] = col.b * 255;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    return tex;
  }

  updateTextures(force) {
    if (!this.material) return;
    const texApi = this.B.MTSE_TEX;
    const img = texApi && texApi.img;
    if (img && (force || img !== this._satImg)) {
      this._satImg = img;
      this.satTexture?.dispose();
      this.satTexture = this.makeTextureFromImage(img);
      this.material.uniforms.satMap.value = this.satTexture;
      this.material.uniforms.uHasSat.value = 1;
    }
    if (!img && this.material.uniforms.uHasSat.value > 0.5) {
      this.material.uniforms.uHasSat.value = 0;
      this.material.uniforms.uSatMix.value = 0;
    }
  }

  /* ----------------------------- 暗色虚线等高线 ----------------------------- */
  buildContours() {
    if (!this.dem || !this.dem.h || this.dem.cols < 2 || this.dem.rows < 2) return;
    const dem = this.dem;
    const cols = dem.cols, rows = dem.rows;
    const H = (x, y) => Number(dem.h[y * cols + x]) || 0;
    const lo = Math.ceil(this.minRaw / CONTOUR_STEP_M) * CONTOUR_STEP_M;
    const hi = Math.floor(this.maxRaw / CONTOUR_STEP_M) * CONTOUR_STEP_M;
    const levels = [];
    for (let v = lo; v <= hi; v += CONTOUR_STEP_M) levels.push(v);
    if (!levels.length) return;

    const positions = [];
    const wx = x => this.minX + x / (cols - 1) * this.texW;
    const wz = y => this.minZ + y / (rows - 1) * this.texH;
    const edgePoint = (x0, y0, h0, x1, y1, h1, level) => {
      const t = (level - h0) / (h1 - h0 || 1e-6);
      return [wx(x0 + (x1 - x0) * t), wz(y0 + (y1 - y0) * t)];
    };

    for (let y = 0; y < rows - 1; y++) {
      for (let x = 0; x < cols - 1; x++) {
        const h00 = H(x, y), h10 = H(x + 1, y), h11 = H(x + 1, y + 1), h01 = H(x, y + 1);
        const vmin = Math.min(h00, h10, h11, h01);
        const vmax = Math.max(h00, h10, h11, h01);
        for (const lv of levels) {
          if (lv < vmin || lv > vmax) continue;
          const pts = [];
          if ((h00 - lv) * (h10 - lv) < 0) pts.push(edgePoint(x, y, h00, x + 1, y, h10, lv));
          if ((h10 - lv) * (h11 - lv) < 0) pts.push(edgePoint(x + 1, y, h10, x + 1, y + 1, h11, lv));
          if ((h11 - lv) * (h01 - lv) < 0) pts.push(edgePoint(x + 1, y + 1, h11, x, y + 1, h01, lv));
          if ((h01 - lv) * (h00 - lv) < 0) pts.push(edgePoint(x, y + 1, h01, x, y, h00, lv));
          if (pts.length !== 2) continue;
          for (const p of pts) {
            positions.push(p[0], this.surfaceHeightAtWorld(p[0], p[1]) + 0.28, p[1]);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

    const mat = new THREE.LineDashedMaterial({
      color: 0x0a151b,
      transparent: true,
      opacity: 0.42,
      dashSize: this.hs * 0.30,
      gapSize: this.hs * 0.24,
      depthWrite: false
    });
    this.contours = new THREE.LineSegments(geo, mat);
    this.contours.computeLineDistances();
    this.contours.name = 'terrain-contours';
    this.group.add(this.contours);
  }

  buildGrid() {
    if (!this.map) return;
    const hs = this.hs;
    const corners = (cx, cz, i) => {
      const a = Math.PI / 180 * (60 * i + 30);
      return [cx + hs * Math.cos(a), cz + hs * Math.sin(a)];
    };
    const seen = new Set();
    const positions = [];
    const pushEdge = (x1, z1, x2, z2) => {
      const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
      const y1 = this.surfaceHeightAtWorld(x1, z1) + 0.12;
      const y2 = this.surfaceHeightAtWorld(x2, z2) + 0.12;
      const ym = this.surfaceHeightAtWorld(mx, mz) + 0.12;
      positions.push(x1, y1, z1, mx, ym, mz);
      positions.push(mx, ym, mz, x2, y2, z2);
    };
    const round = v => Math.round(v * 10) / 10;

    for (let r = 0; r < this.map.rows; r++) {
      for (let c = 0; c < this.map.cols; c++) {
        if (!this.map.cells[r]?.[c]) continue;
        const center = this.B.hexCenter(c, r, hs);
        const pts = [];
        for (let i = 0; i < 6; i++) pts.push(corners(center.x, center.y, i));
        for (let i = 0; i < 6; i++) {
          const a = pts[i], b = pts[(i + 1) % 6];
          const ka = round(a[0]) + ',' + round(a[1]);
          const kb = round(b[0]) + ',' + round(b[1]);
          const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
          if (seen.has(key)) continue;
          seen.add(key);
          pushEdge(a[0], a[1], b[0], b[1]);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mat = new THREE.LineDashedMaterial({
      color: 0x07151b,
      transparent: true,
      opacity: 0.26,
      dashSize: hs * 0.18,
      gapSize: hs * 0.24,
      depthWrite: false
    });
    this.grid = new THREE.LineSegments(geo, mat);
    this.grid.computeLineDistances();
    this.grid.name = 'terrain-grid';
    this.group.add(this.grid);
  }

  buildBase() {
    // 方形沙盘桌：桌面在地形最低点之下 0.02，桌体向下延伸，
    // 从低角度/侧下方看也是实体，不再露出悬浮地形的底面。
    const side = Math.max(this.texW, this.texH) + this.edgeBorder * 2 + 64;
    const cx = (this.minX + this.maxX) / 2;
    const cz = (this.minZ + this.maxZ) / 2;
    const top = BASE_HEIGHT - 0.02;
    const depth = 18;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0a171b, roughness: 0.82, metalness: 0.12
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(side, depth, side), bodyMat);
    body.position.set(cx, top - depth / 2, cz);
    body.name = 'terrain-table';
    this.base = body;
    this.group.add(body);

    // 桌面外沿的方形边框，让“地图在桌上”这件事从侧上方也能读出来。
    const rimW = Math.max(4, this.hs * 0.22);
    const rimH = Math.max(1.2, this.hs * 0.06);
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x1d302e, roughness: 0.52, metalness: 0.42
    });
    const rimY = top + rimH / 2 - 0.04;
    const edge = side / 2 - rimW / 2;
    const rimGeoTemplate = new THREE.BoxGeometry(side, rimH, rimW);
    for (const [x, z, rot] of [
      [cx, cz - edge, 0], [cx, cz + edge, 0],
      [cx - edge, cz, Math.PI / 2], [cx + edge, cz, Math.PI / 2]
    ]) {
      const rim = new THREE.Mesh(rimGeoTemplate, rimMat);
      rim.position.set(x, rimY, z);
      rim.rotation.y = rot;
      rim.name = 'terrain-table-rim';
      this.group.add(rim);
    }
  }

  setSurfaceMode(mode) {
    if (!this.material) return;
    const m = String(mode || 'blend');
    if (m === 'elev' || m === 'height') {
      this.material.uniforms.uSatMix.value = 0;
    } else if (m === 'sat' || m === 'satellite') {
      this.material.uniforms.uSatMix.value = this.material.uniforms.uHasSat.value > 0.5 ? 0.96 : 0;
    } else {
      this.material.uniforms.uSatMix.value = this.material.uniforms.uHasSat.value > 0.5 ? 0.80 : 0;
    }
  }

  /** 屏幕射线 → 六角格。连续网格只负责命中位置，格坐标仍走 pixelToHex。 */
  pick(raycaster) {
    if (this.mesh) {
      const hits = raycaster.intersectObject(this.mesh, false);
      if (hits.length) return this.cellAtPoint(hits[0].point.x, hits[0].point.z);
    }
    if (this.base) {
      const hits = raycaster.intersectObject(this.base, false);
      if (hits.length) return this.cellAtPoint(hits[0].point.x, hits[0].point.z);
    }
    return null;
  }

  cellAtPoint(x, z) {
    if (!this.map) return null;
    const h = this.B.pixelToHex(x, z, this.hs);
    if (!h || h.c < 0 || h.r < 0 || h.c >= this.map.cols || h.r >= this.map.rows) return null;
    if (!this.map.cells[h.r] || !this.map.cells[h.r][h.c]) return null;
    return h;
  }

  update() {
    this.updateTextures(false);
  }

  clear() {
    for (const child of this.group.children.slice()) {
      this.group.remove(child);
      this.disposeObject(child);
    }
    this.satTexture?.dispose();
    this.elevTexture?.dispose();
    this.satTexture = null;
    this.elevTexture = null;
    this.mesh = null;
    this.base = null;
    this.contours = null;
    this.grid = null;
    this.material = null;
    this.map = null;
    this.dem = null;
    this._satImg = null;
  }

  disposeObject(obj) {
    obj.traverse?.(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
        else o.material.dispose();
      }
    });
  }
}