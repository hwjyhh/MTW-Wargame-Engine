/* ============================================================
 * MTSE render3d/bootstrap.js
 * 可选 3D 战术视图入口。
 *
 * 设计约束：
 *  - 不替换 2D，只接管 #stage 的战场画面；
 *  - 不启动第二个 RAF，由 main.js 的 frame() 调用；
 *  - 不改模拟/命令，点击仍走 handleClick / handleMapRightClick；
 *  - CameraRig 已同时支持 ortho / perspective，后续可加自由视角；
 *  - UnitLayer 的 root/visualRoot 结构为 GLTF 模型预留。
 * ============================================================ */
import * as THREE from 'three';
import { CameraRig } from './camera-rig.js';
import { TerrainView } from './terrain-view.js';
import { UnitLayer3D } from './unit-layer-3d.js';
import { OverlayLayer3D } from './overlay-layer-3d.js';
import { EffectsLayer3D } from './effects-layer-3d.js';
import { ModelLayer3D } from './model-layer-3d.js';
import { Picker3D } from './picker.js';

const B = window.MTSE_3D_BRIDGE;
const canvas = document.getElementById('cv3d');
const stage = document.getElementById('stage');

let renderer = null;
let scene = null;
let cameraRig = null;
let terrain = null;
let units = null;
let models = null;
let tactical = null;
let effects = null;
let picker = null;
let active = false;
let unavailable = false;
let lastG = null;
let lastMap = null;
let lastPage = null;
let drag = null;
let hoverPending = false;
let btn = null;
let hasActivated = false;
let box3d = null;
let hud3d = null;
let info3d = null;
let infoKey = '';
let labels3d = null;
let labelPool = [];
let path3d = null;
let pathDraft = null;
let surfaceMode = 'blend';
let showAllLabels = false;
let highQuality = true;

function webglSupported() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (_) {
    return false;
  }
}

function buildToggle() {
  if (!document.getElementById('view3dTop')) {
    const row = document.createElement('div');
    row.id = 'view3dTop';

    btn = document.createElement('button');
    btn.id = 'btnView3D';
    btn.type = 'button';
    btn.textContent = '🧊 3D';
    btn.title = '切换 3D 战术视图（正交沙盘，保留 2D 作为默认视图）';
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => toggle());
    row.appendChild(btn);

    const anchor = document.getElementById('autoAttackTop') || document.getElementById('btnEnd');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(row, anchor);
    else document.getElementById('topbar')?.appendChild(row);
  } else {
    btn = document.getElementById('btnView3D');
  }

  if (unavailable) {
    btn.disabled = true;
    btn.title = '当前浏览器/WebGL 不可用，已保持 2D 视图';
  }
}

function buildHud3D() {
  hud3d = document.getElementById('hud3d');
  if (!hud3d) {
    hud3d = document.createElement('div');
    hud3d.id = 'hud3d';
    hud3d.innerHTML =
      '<button type="button" data-hud="surface" title="卫星图 / 高程配色混合">混合</button>' +
      '<span class="hud-sep"></span>' +
      '<button type="button" data-hud="grid" title="虚线六角格网">格网</button>' +
      '<button type="button" data-hud="contour" title="30 m 等高线">等高线</button>' +
      '<span class="hud-sep"></span>' +
      '<button type="button" data-hud="camera" title="正交沙盘 / 自由视角">正交</button>' +
      '<button type="button" data-hud="labels" title="显示全部可见单位名称/血条">标签</button>' +
      '<button type="button" data-hud="quality" title="高画质 / 省性能">高</button>' +
      '<button type="button" data-hud="models" title="单位 GLTF 模型 / 方形棋子">模型</button>';
    stage.appendChild(hud3d);

    hud3d.addEventListener('click', e => {
      const act = e.target?.dataset?.hud;
      if (!act) return;
      if (act === 'surface') {
        const modes = ['blend', 'sat', 'elev'];
        surfaceMode = modes[(modes.indexOf(surfaceMode) + 1) % modes.length];
        terrain.setSurfaceMode(surfaceMode);
      } else if (act === 'grid' && terrain.grid) {
        terrain.grid.visible = !terrain.grid.visible;
      } else if (act === 'contour' && terrain.contours) {
        terrain.contours.visible = !terrain.contours.visible;
      } else if (act === 'camera') {
        cameraRig.setMode(cameraRig.mode === 'ortho' ? 'perspective' : 'ortho');
      } else if (act === 'labels') {
        showAllLabels = !showAllLabels;
      } else if (act === 'quality') {
        highQuality = !highQuality;
        applyQuality();
      } else if (act === 'models') {
        if (models) models.setEnabled(!models.enabled);
      }
      updateHud3D();
    });
  }
  updateHud3D();
}

function applyQuality() {
  if (!renderer) return;
  const dpr = window.devicePixelRatio || 1;
  // 自由视角会看到更多地形/桌面，高 DPI 下不再按 1.5x 渲染；1x 已足够清晰，
  // 显卡吃力时用户还可以切“低”（0.65x）。这是这次卡顿最直接的来源。
  renderer.setPixelRatio(highQuality ? Math.min(dpr, 1.0) : Math.min(dpr, 0.65));
  if (active) resize();
}

function updateHud3D() {
  if (!hud3d) return;
  const labels = {blend: '混合', sat: '卫星', elev: '高程'};
  const surface = hud3d.querySelector('[data-hud="surface"]');
  if (surface) surface.textContent = labels[surfaceMode] || '混合';
  const grid = hud3d.querySelector('[data-hud="grid"]');
  if (grid) grid.classList.toggle('on', !!terrain?.grid?.visible);
  const contour = hud3d.querySelector('[data-hud="contour"]');
  if (contour) contour.classList.toggle('on', !!terrain?.contours?.visible);
  const camera = hud3d.querySelector('[data-hud="camera"]');
  if (camera) {
    const persp = cameraRig?.mode === 'perspective';
    camera.textContent = persp ? '自由' : '正交';
    camera.classList.toggle('on', persp);
    camera.title = persp
      ? '自由视角：中键/Alt+左键拖拽环绕，右键拖拽平移，滚轮缩放，Home 重置；点击切回正交沙盘'
      : '正交沙盘：中键/Alt+左键自由环绕，右键拖拽平移；点击切换自由透视';
  }
  const labelBtn = hud3d.querySelector('[data-hud="labels"]');
  if (labelBtn) {
    labelBtn.classList.toggle('on', showAllLabels);
    labelBtn.textContent = showAllLabels ? '标签·全' : '标签';
  }
  const quality = hud3d.querySelector('[data-hud="quality"]');
  if (quality) {
    quality.textContent = highQuality ? '高' : '低';
    quality.classList.toggle('on', !highQuality);
    quality.title = highQuality
      ? '高画质：最高 1x 像素比；点击切低画质省性能'
      : '低画质：0.65x 像素比；点击恢复高画质';
  }
  const modelBtn = hud3d.querySelector('[data-hud="models"]');
  if (modelBtn) {
    const on = !!(models && models.ready && models.enabled);
    modelBtn.classList.toggle('on', on);
    modelBtn.textContent = models && models.failed ? '模型×' : (on ? '模型' : '模型·关');
    modelBtn.title = models && models.failed
      ? 'GLTF 单位模型加载失败，当前使用方形棋子'
      : (on ? '15式 / ZBD-04A / M113 / 15式动画已启用，其他单位方棋；点击切回方形棋子' : '当前使用方形棋子，点击尝试 GLTF 模型');
  }
}

function buildInfo3D() {
  info3d = document.getElementById('info3d');
  if (!info3d) {
    info3d = document.createElement('div');
    info3d.id = 'info3d';
    info3d.innerHTML =
      '<div class="i3d-head"><span class="i3d-dot"></span><span class="i3d-name"></span><span class="i3d-side"></span></div>' +
      '<div class="i3d-hp"><i></i></div>' +
      '<div class="i3d-meta"></div>' +
      '<div class="i3d-sub"></div>';
    stage.appendChild(info3d);
  }
  infoKey = '';
  updateInfo3D();
}

function hideInfo3D() {
  infoKey = '';
  if (info3d) info3d.classList.remove('show');
}

function updateInfo3D() {
  if (!info3d) return;
  const G = B.G;
  let u = null;
  if (G && G.hover) {
    u = (G.units || []).find(x =>
      x && !x.dead && !x.carriedBy && x.c === G.hover.c && x.r === G.hover.r);
  }
  if (!u && G && G.sel && !G.sel.dead && !G.sel.carriedBy) u = G.sel;
  if (!u) {
    hideInfo3D();
    return;
  }
  if (!B.isVisible(u, G.side)) {
    hideInfo3D();
    return;
  }

  const hpMax = Math.max(1, u.maxHp || u.def?.men || 1);
  const hpPct = Math.max(0, Math.min(100, (u.hp / hpMax) * 100));
  const key = [u.uid, u.hp, u.mp, u.side, u.stance || '', u.suppressed ? 1 : 0].join('|');
  if (key === infoKey) {
    info3d.classList.add('show');
    return;
  }
  infoKey = key;

  const name = info3d.querySelector('.i3d-name');
  const side = info3d.querySelector('.i3d-side');
  const dot = info3d.querySelector('.i3d-dot');
  const bar = info3d.querySelector('.i3d-hp > i');
  const meta = info3d.querySelector('.i3d-meta');
  const sub = info3d.querySelector('.i3d-sub');

  const sideCol = u.side === 0 ? '#79c0ff' : '#ff7b72';
  name.textContent = u.def?.name || '未命名单位';
  side.textContent = u.side === 0 ? '蓝方' : '红方';
  side.style.color = sideCol;
  dot.style.background = sideCol;
  bar.style.width = hpPct.toFixed(1) + '%';
  bar.style.background = hpPct > 55 ? '#3fb950' : (hpPct > 25 ? '#d29922' : '#f85149');
  meta.textContent = `HP ${Math.max(0, Math.round(u.hp))}/${hpMax} · MP ${u.mp ?? 0}` +
    (u.morale != null ? ` · 士气 ${Math.round(u.morale)}` : '');
  const mobNames = {leg: '徒步', wheel: '轮式', track: '履带', air: '空中', nav: '水上'};
  const stanceNames = {defense: '防御', move: '行进', attack: '攻击', assault: '突击', hold: '坚守'};
  const catName = B.CAT_INFO?.[u.def?.cat]?.n || u.def?.cat || '';
  sub.textContent = catName +
    (u.def?.mob ? ` · ${mobNames[u.def.mob] || u.def.mob}` : '') +
    (u.stance ? ` · ${stanceNames[u.stance] || u.stance}` : '') +
    (u.suppressed ? ' · 压制' : '');
  info3d.classList.add('show');
}

function buildLabels3D() {
  labels3d = document.getElementById('labels3d');
  if (!labels3d) {
    labels3d = document.createElement('div');
    labels3d.id = 'labels3d';
    stage.appendChild(labels3d);
  }
  labels3d.innerHTML = '';
  labelPool = [];
  for (let i = 0; i < 24; i++) {
    const el = document.createElement('div');
    el.className = 'u3d-label';
    el.innerHTML = '<span class="u3d-name"></span><i class="u3d-hp"><b></b></i>';
    labels3d.appendChild(el);
    labelPool.push(el);
  }
}

function updateLabels3D() {
  if (!labelPool.length || !cameraRig) return;
  const G = B.G;
  let list = [];
  if (G) {
    if (showAllLabels) {
      list = (G.units || []).filter(u =>
        u && !u.dead && !u.carriedBy && B.isVisible(u, G.side)
      ).slice(0, 24);
    } else {
      const sel = (G.selectedUnits || []).filter(u => u && !u.dead && !u.carriedBy);
      list = sel.slice(0, 5);
      if (G.hover) {
        const h = (G.units || []).find(u =>
          u && !u.dead && !u.carriedBy && u.c === G.hover.c && u.r === G.hover.r);
        if (h && list.indexOf(h) < 0) list.push(h);
      }
      if (!list.length && G.sel && !G.sel.dead && !G.sel.carriedBy) list = [G.sel];
    }
  }

  const rect = canvas.getBoundingClientRect();
  const v = new THREE.Vector3();
  for (let i = 0; i < labelPool.length; i++) {
    const el = labelPool[i];
    const u = list[i];
    if (!u || !B.isVisible(u, G.side)) {
      el.style.display = 'none';
      continue;
    }
    const p = B.unitDrawPos(u);
    const visual = units && units._offsets ? units._offsets.get(u.uid) : null;
    if (visual) { p.x = visual.x; p.y = visual.z; }
    const air = u.def && u.def.mob === 'air';
    const h = terrain.surfaceHeightAtWorld(p.x, p.y) +
      (air ? B.HS * 2.4 : 0) + B.HS * 0.8;
    v.set(p.x, h, p.y).project(cameraRig.camera);
    if (v.z < -1 || v.z > 1) {
      el.style.display = 'none';
      continue;
    }
    const sx = (v.x + 1) * 0.5 * rect.width;
    const sy = (1 - v.y) * 0.5 * rect.height;
    if (sx < -80 || sx > rect.width + 80 || sy < -30 || sy > rect.height + 30) {
      el.style.display = 'none';
      continue;
    }

    const hpMax = Math.max(1, u.maxHp || u.def?.men || 1);
    const hpPct = Math.max(0, Math.min(100, (u.hp / hpMax) * 100));
    const key = [u.uid, u.hp, u.side].join('|');
    if (el.dataset.key !== key) {
      el.dataset.key = key;
      el.querySelector('.u3d-name').textContent = u.def?.name || '单位';
      el.querySelector('.u3d-name').style.color = u.side === 0 ? '#cfe6ff' : '#ffd4d0';
      const bar = el.querySelector('.u3d-hp > b');
      bar.style.width = hpPct.toFixed(1) + '%';
      bar.style.background = hpPct > 55 ? '#3fb950' : (hpPct > 25 ? '#d29922' : '#f85149');
    }
    el.style.left = Math.max(52, Math.min(rect.width - 52, sx)).toFixed(1) + 'px';
    el.style.top = Math.max(20, Math.min(rect.height - 2, sy - 4)).toFixed(1) + 'px';
    el.style.display = 'block';
  }
}

function hideLabels3D() {
  labelPool.forEach(el => { el.style.display = 'none'; });
}

/* ---------- 3D 路径点草稿 ----------
 * 只在 3D 里做“先摆点、后执行”的路径编辑；不写 G、不进入存档。
 * 执行时仍复用原移动系统的 movePath / tickMovement。
 */
function pathEditingBlocked() {
  const G = B.G;
  if (!G || !G.sel || G.sel.dead || G.sel.moving || G.sel.carriedBy) return true;
  if (G.mode !== 'select') return true;
  if (G.wego && G.wego.active) return true;
  // WE-GO 页面规划/执行/暂停都由命令队列接管，3D 路径不能绕过命令锁。
  if (document.body.dataset.page === 'wego') return true;
  return false;
}

function buildWaypointPath(unit, waypoints) {
  if (!unit || !Array.isArray(waypoints) || !waypoints.length) return null;
  let cur = {c: unit.c, r: unit.r};
  let remaining = unit.mp;
  let total = 0;
  const path = [{c: cur.c, r: cur.r}];

  for (const wp of waypoints) {
    if (!wp || !B.inBounds(wp.c, wp.r)) return null;
    if (wp.c === cur.c && wp.r === cur.r) continue;
    const temp = Object.assign({}, unit, {c: cur.c, r: cur.r, mp: remaining});
    let cells;
    try { cells = B.reachableCells(temp, remaining); }
    catch (_) { return null; }
    const info = cells && cells.get(wp.c + ',' + wp.r);
    if (!info) return null;

    const leg = [];
    let node = {c: wp.c, r: wp.r};
    let guard = 0;
    while (node && guard++ < 600) {
      leg.unshift({c: node.c, r: node.r});
      const it = cells.get(node.c + ',' + node.r);
      node = it && it.prev ? it.prev : null;
    }
    if (!leg.length || leg[0].c !== cur.c || leg[0].r !== cur.r) return null;
    for (let i = 1; i < leg.length; i++) path.push(leg[i]);
    total += info.cost;
    remaining -= info.cost;
    cur = {c: wp.c, r: wp.r};
  }

  const steps = path.length - 1;
  if (steps <= 0) return null;
  return {path, totalCost: total, remaining, steps};
}

function clearPathDraft() {
  pathDraft = null;
  tactical?.setPathDraft(null);
  updatePathUI();
}

function updatePathUI() {
  if (!path3d) return;
  if (!pathDraft) {
    path3d.classList.remove('show');
    return;
  }
  path3d.classList.add('show');
  path3d.querySelector('.path3d-label').textContent =
    `路径 ${pathDraft.waypoints.length} 点`;
  path3d.querySelector('.path3d-hint').textContent =
    `${pathDraft.cost.toFixed(1)} MP · Shift+左键加点 · 拖拽点调整`;
}

function refreshPathDraft(unit) {
  const built = buildWaypointPath(unit, pathDraft.waypoints);
  if (!built) return false;
  pathDraft.path = built.path;
  pathDraft.cost = built.totalCost;
  pathDraft.steps = built.steps;
  pathDraft.startC = unit.c;
  pathDraft.startR = unit.r;
  tactical?.setPathDraft(pathDraft);
  updatePathUI();
  return true;
}

function addPathWaypoint(c, r) {
  if (pathEditingBlocked()) {
    if (B.G?.wego?.active || document.body.dataset.page === 'wego') {
      B.log?.('WE-GO 阶段不能编辑 3D 路径', 'lg-warn');
    }
    return false;
  }
  const G = B.G;
  const unit = G.sel;
  if (!pathDraft || pathDraft.unitUid !== unit.uid) {
    pathDraft = {unitUid: unit.uid, waypoints: [], path: [], cost: 0, steps: 0};
  }
  pathDraft.waypoints.push({c, r});
  if (!refreshPathDraft(unit)) {
    pathDraft.waypoints.pop();
    if (!pathDraft.waypoints.length) clearPathDraft();
    else refreshPathDraft(unit);
    B.log?.('无法加入该路径点：不可达或超出移动力', 'lg-warn');
    return false;
  }
  B.log?.(`路径点 ${pathDraft.waypoints.length} · 预计 ${pathDraft.cost.toFixed(1)} MP`, 'lg-sys');
  return true;
}

function movePathWaypoint(index, c, r) {
  if (!pathDraft || pathEditingBlocked()) return false;
  const unit = B.G?.sel;
  if (!unit) return false;
  const wps = pathDraft.waypoints;
  if (index < 0 || index >= wps.length) return false;
  const old = {c: wps[index].c, r: wps[index].r};
  if (old.c === c && old.r === r) return false;
  wps[index] = {c, r};
  if (!refreshPathDraft(unit)) {
    wps[index] = old;
    refreshPathDraft(unit);
    B.log?.('路径点调整无效：不可达或超出移动力', 'lg-warn');
    return false;
  }
  B.log?.(`路径点 ${index + 1} 已调整`, 'lg-sys');
  return true;
}

function waypointAtScreen(clientX, clientY) {
  if (!pathDraft || !pathDraft.waypoints.length || !cameraRig) return null;
  const r = canvas.getBoundingClientRect();
  const v = new THREE.Vector3();
  let best = null;
  for (let i = 0; i < pathDraft.waypoints.length; i++) {
    const wp = pathDraft.waypoints[i];
    const p = B.hexCenter(wp.c, wp.r, B.HS);
    const h = terrain.surfaceHeightAtWorld(p.x, p.y) + 0.9;
    v.set(p.x, h, p.y).project(cameraRig.camera);
    if (v.z < -1 || v.z > 1) continue;
    const sx = r.left + (v.x + 1) * 0.5 * r.width;
    const sy = r.top + (1 - v.y) * 0.5 * r.height;
    const d = Math.hypot(clientX - sx, clientY - sy);
    if (d <= 18 && (!best || d < best.d)) best = {index: i, d};
  }
  return best;
}

function executePathDraft() {
  if (!pathDraft || pathEditingBlocked()) return false;
  const G = B.G;
  const unit = G.sel;
  const built = buildWaypointPath(unit, pathDraft.waypoints);
  if (!built) {
    B.log?.('路径无效，无法执行', 'lg-warn');
    return false;
  }
  unit.movePath = built.path;
  unit.moving = true;
  unit.moveProgress = 0;
  unit.moveTarget = {
    c: built.path[built.path.length - 1].c,
    r: built.path[built.path.length - 1].r,
    cost: built.totalCost
  };
  unit.attackingMove = false;
  unit.mp = Math.max(0, unit.mp - built.totalCost);
  unit.moved += built.steps;
  B.log?.(`执行 3D 路径：${pathDraft.waypoints.length} 个路径点 / ${built.steps} 格`, 'lg-ok');
  clearPathDraft();
  B.draw?.();
  B.updateUI?.();
  B.updateStatus?.();
  return true;
}

function validatePathDraft() {
  if (!pathDraft) return;
  const G = B.G;
  const unit = G && G.sel;
  if (!unit || unit.dead || unit.moving || unit.carriedBy ||
      unit.uid !== pathDraft.unitUid || G.mode !== 'select' ||
      (G.wego && G.wego.active) || document.body.dataset.page === 'wego' ||
      unit.c !== pathDraft.startC || unit.r !== pathDraft.startR) {
    clearPathDraft();
  }
}

function buildPath3D() {
  path3d = document.getElementById('path3d');
  if (!path3d) {
    path3d = document.createElement('div');
    path3d.id = 'path3d';
    path3d.innerHTML =
      '<span class="path3d-label"></span>' +
      '<span class="path3d-hint"></span>' +
      '<button type="button" data-path="exec">执行</button>' +
      '<button type="button" data-path="clear">清除</button>';
    stage.appendChild(path3d);
    path3d.addEventListener('click', e => {
      const act = e.target?.dataset?.path;
      if (act === 'exec') executePathDraft();
      else if (act === 'clear') clearPathDraft();
    });
  }
  updatePathUI();
}

function ensureScene() {
  if (renderer) return true;
  if (!canvas) return false;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050b11);
    // 正交相机离目标约 2600 世界单位；雾从 2800 之后才开始，避免整张沙盘被雾洗灰。
    scene.fog = new THREE.Fog(0x050b11, 2800, 7000);

    scene.add(new THREE.HemisphereLight(0xbdd8ff, 0x1b2a1f, 1.75));
    const sun = new THREE.DirectionalLight(0xffe2b8, 2.15);
    sun.position.set(-600, 900, 450);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0x8fbcff, 0.45);
    fill.position.set(700, 500, -500);
    scene.add(fill);

    cameraRig = new CameraRig(canvas);
    cameraRig.B = B;
    terrain = new TerrainView(scene, B);
    cameraRig.groundAt = (x, z) => (terrain.map ? terrain.surfaceHeightAtWorld(x, z) : 0);
    units = new UnitLayer3D(scene, terrain, B);
    const modelBase = new URL('../../assets/models/', import.meta.url);
    models = new ModelLayer3D(
      scene, terrain, B,
      [
        {
          id: 'cn_15', label: '15式 v11',
          url: new URL('tank_15_v11.glb', modelBase).href,
          ids: ['cn_15'], yaw: Math.PI
        },
        {
          id: 'cn_04a', label: 'ZBD-04A',
          url: new URL('tank_zbd04.glb', modelBase).href,
          ids: ['cn_04a'], yaw: 0, camo: 'zbd-green'
        },
        {
          id: 'us_m113a3', label: 'M113',
          url: new URL('tank_m113_lod.glb', modelBase).href,
          ids: ['us_m113a3'], yaw: Math.PI
        },
        {
          id: 'cn_type15_light', label: '15式 v13 动画',
          url: new URL('tank_15_v13_anim.glb', modelBase).href,
          ids: ['cn_type15_light'], yaw: Math.PI, animated: true
        }
      ],
      units
    );
    units.skipUnit = u => !!(models && models.hidesCounter(u));
    units.skipHeight = u => (models && models.modelHeight(u)) || 0;
    models.onReady = () => updateHud3D();
    tactical = new OverlayLayer3D(scene, terrain, B);
    effects = new EffectsLayer3D(scene, terrain, B, cameraRig);
    picker = new Picker3D(canvas, cameraRig, terrain);
    bindInput();
    bindResize();
    resize();
    buildHud3D();
    buildInfo3D();
    buildLabels3D();
    buildPath3D();
    return true;
  } catch (err) {
    console.error('[3D] init failed:', err);
    unavailable = true;
    renderer = null;
    if (btn) {
      btn.disabled = true;
      btn.title = '3D 初始化失败，已保持 2D 视图';
    }
    B.log?.('3D 初始化失败，已保持 2D 视图', 'lg-warn');
    return false;
  }
}

function rebuild(center) {
  const G = B.G;
  if (!G || !G.map) return;
  terrain.build(G.map);
  units.rebuild();
  cameraRig.setBounds(G.map);
  if (center) cameraRig.from2D(G.cam, B.VW, B.VH);
  lastG = G;
  lastMap = G.map;
  lastPage = document.body.dataset.page;
  updateHud3D();
}

function activate() {
  if (active) return;
  const page = document.body.dataset.page;
  if (page === 'edit') {
    B.log?.('编辑器使用 2D 视图，3D 视图暂不开放', 'lg-sys');
    return;
  }
  const G = B.G;
  if (!G || !G.map) {
    B.log?.('地图尚未生成，无法打开 3D 视图', 'lg-warn');
    return;
  }
  if (!ensureScene()) return;
  rebuild(false);
  if (!hasActivated) {
    // 第一次打开 3D 时先给一张完整沙盘全景，之后保留用户自己的镜头。
    cameraRig.focusMap(G.map);
    hasActivated = true;
  } else {
    cameraRig.from2D(G.cam, B.VW, B.VH);
  }
  document.body.classList.add('mtse-3d');
  active = true;
  hideBox3D();
  updateButton();
  resize();
  requestAnimationFrame(() => resize());
  B.log?.('已切换到 3D 战术视图（右键拖拽平移、中键拖拽旋转、滚轮缩放）', 'lg-sys');
}

function deactivate(silent) {
  if (!active) return;
  const G = B.G;
  if (cameraRig && G && G.cam) cameraRig.to2D(G.cam, B.VH);
  active = false;
  hideBox3D();
  hideInfo3D();
  hideLabels3D();
  clearPathDraft();
  document.body.classList.remove('mtse-3d');
  updateButton();
  if (!silent) B.draw?.();
  if (!silent) B.log?.('已切回 2D 视图', 'lg-sys');
}

function fail(message) {
  console.error('[3D]', message);
  unavailable = true;
  deactivate(true);
  if (btn) {
    btn.disabled = true;
    btn.title = message || '3D 渲染异常';
  }
  B.log?.(message || '3D 渲染异常，已切回 2D', 'lg-warn');
  B.draw?.();
}

function toggle() {
  if (unavailable) return;
  if (active) deactivate(false);
  else activate();
}

function updateButton() {
  if (!btn) return;
  btn.classList.toggle('on', active);
  btn.textContent = active ? '🗺 2D' : '🧊 3D';
  btn.title = active
    ? '切回 2D 战术视图'
    : '切换 3D 战术视图（正交沙盘，保留 2D 作为默认视图）';
  btn.setAttribute('aria-pressed', active ? 'true' : 'false');
}

function resize() {
  if (!renderer) return;
  const w = Math.max(1, stage?.clientWidth || canvas.clientWidth || 1);
  const h = Math.max(1, stage?.clientHeight || canvas.clientHeight || 1);
  renderer.setSize(w, h, false);
  cameraRig.resize(w, h);
  cameraRig.updateCamera();
}

function bindResize() {
  window.addEventListener('resize', resize);
  if (window.ResizeObserver && stage) {
    const ro = new ResizeObserver(() => { if (active) resize(); });
    ro.observe(stage);
  }
}

function cellAtEvent(e) {
  return picker?.cellAt(e.clientX, e.clientY) || null;
}

function ensureBox3D() {
  if (box3d || !stage) return box3d;
  box3d = document.getElementById('boxSel3d');
  if (!box3d) {
    box3d = document.createElement('div');
    box3d.id = 'boxSel3d';
    stage.appendChild(box3d);
  }
  return box3d;
}

function hideBox3D() {
  if (box3d) box3d.style.display = 'none';
}

function updateBox3D(start, end) {
  const el = ensureBox3D();
  if (!el) return;
  const r = canvas.getBoundingClientRect();
  const x1 = Math.min(start.x, end.x);
  const y1 = Math.min(start.y, end.y);
  const x2 = Math.max(start.x, end.x);
  const y2 = Math.max(start.y, end.y);
  el.style.left = (x1 - r.left) + 'px';
  el.style.top = (y1 - r.top) + 'px';
  el.style.width = Math.max(1, x2 - x1) + 'px';
  el.style.height = Math.max(1, y2 - y1) + 'px';
  el.style.display = 'block';
}

function selectInBox3D(x1, y1, x2, y2, additive) {
  const G = B.G;
  if (!G || !G.units || !cameraRig) return 0;
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const rect = canvas.getBoundingClientRect();
  const v = new THREE.Vector3();
  const picked = [];

  G.units.forEach(u => {
    if (!u || u.dead || u.carriedBy || u.side !== G.side) return;
    if (!B.isVisible(u, G.side)) return;
    const p = B.unitDrawPos(u);
    const air = u.def && u.def.mob === 'air';
    const h = terrain.surfaceHeightAtWorld(p.x, p.y) +
      (air ? B.HS * 2.4 : 0) + B.HS * 0.36;
    v.set(p.x, h, p.y).project(cameraRig.camera);
    if (v.z < -1 || v.z > 1) return;
    const sx = rect.left + (v.x + 1) * 0.5 * rect.width;
    const sy = rect.top + (1 - v.y) * 0.5 * rect.height;
    if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) picked.push(u);
  });

  G.formationSelId = null;
  G.selectedWeapons = [];

  if (additive) {
    const keep = (G.selectedUnits || []).filter(u =>
      u && !u.dead && !u.carriedBy && u.side === G.side);
    const seen = new Set(keep.map(u => u.uid));
    for (const u of picked) {
      if (!seen.has(u.uid)) { keep.push(u); seen.add(u.uid); }
    }
    if (keep.length) {
      G.selectedUnits = keep;
      G.sel = keep[keep.length - 1];
      B.log?.(`框选加选 ${picked.length} 个，当前共 ${keep.length} 个单位`, 'lg-ok');
    } else {
      G.selectedUnits = [];
      G.sel = null;
    }
  } else if (picked.length) {
    G.selectedUnits = picked;
    G.sel = picked[picked.length - 1];
    B.log?.(`框选 ${picked.length} 个单位`, 'lg-ok');
  } else {
    G.selectedUnits = [];
    G.sel = null;
  }
  B.updateUI?.();
  B.updateStatus?.();
  B.draw?.();
  return picked.length;
}

function setHover(cell) {
  const G = B.G;
  if (!G) return;
  G.hover = cell ? { c: cell.c, r: cell.r } : null;
  B.updateStatus?.();
}

function queueHover(e) {
  if (hoverPending) return;
  hoverPending = true;
  requestAnimationFrame(() => {
    hoverPending = false;
    if (!active || drag) return;
    setHover(cellAtEvent(e));
  });
}

function bindInput() {
  if (!canvas) return;

  canvas.addEventListener('contextmenu', e => e.preventDefault());

  canvas.addEventListener('pointerdown', e => {
    if (!active) return;
    canvas.setPointerCapture?.(e.pointerId);
    // 中键或 Alt+左键 = 自由环绕；右键仍是平移，左键保留选择/框选。
    const orbitDrag = e.button === 1 || (e.button === 0 && e.altKey);
    const wpHit = e.button === 0 && !e.shiftKey && !e.altKey && !pathEditingBlocked()
      ? waypointAtScreen(e.clientX, e.clientY)
      : null;
    drag = {
      button: e.button,
      orbit: orbitDrag,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      shift: e.shiftKey,
      waypoint: wpHit ? wpHit.index : -1,
      box: e.button === 0 && !orbitDrag && !wpHit && B.G?.mode === 'select',
      boxActive: false
    };
    canvas.style.cursor = wpHit ? 'grabbing' : orbitDrag ? 'grabbing'
      : e.button === 2 ? 'move' : 'crosshair';
    if (e.button !== 0 || orbitDrag) e.preventDefault();
  });

  canvas.addEventListener('pointermove', e => {
    if (!active) return;
    if (!drag) { queueHover(e); return; }

    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) drag.moved = true;

    if (drag.waypoint >= 0) {
      canvas.style.cursor = 'grabbing';
      return;
    }

    if (drag.orbit) cameraRig.orbit(dx, dy);
    else if (drag.button === 2) cameraRig.panPixels(dx, dy);
    else if (drag.box && drag.moved) {
      drag.boxActive = true;
      updateBox3D(
        {x: drag.startX, y: drag.startY},
        {x: e.clientX, y: e.clientY}
      );
    }
  });

  const finishDrag = e => {
    if (!drag) return;
    const d = drag;
    drag = null;
    hideBox3D();
    canvas.style.cursor = 'crosshair';
    if (!active || d.orbit) return;

    if (d.waypoint >= 0) {
      if (d.moved) {
        const cell = cellAtEvent(e);
        if (cell) movePathWaypoint(d.waypoint, cell.c, cell.r);
      }
      return;
    }

    if (d.button === 0 && d.boxActive) {
      selectInBox3D(d.startX, d.startY, e.clientX, e.clientY, d.shift);
      return;
    }

    if (d.button === 0 && d.shift && !d.moved) {
      const cell = cellAtEvent(e);
      if (cell && B.G?.sel && !B.G.sel.dead && B.G.mode === 'select') {
        addPathWaypoint(cell.c, cell.r);
        return;
      }
    }

    if (!d.moved) {
      const cell = cellAtEvent(e);
      if (!cell) {
        if (d.button === 2) { B.resetInteractionModes?.(); B.draw?.(); }
        return;
      }
      if (d.button === 0) {
        B.handleClick(cell.c, cell.r);
      } else if (d.button === 2) {
        if (!B.handleMapRightClick?.(cell.c, cell.r)) {
          B.resetInteractionModes?.();
          B.draw?.();
        }
      }
    }
  };

  canvas.addEventListener('pointerup', finishDrag);
  canvas.addEventListener('pointercancel', () => {
    drag = null;
    hideBox3D();
    canvas.style.cursor = 'crosshair';
  });

  canvas.addEventListener('wheel', e => {
    if (!active) return;
    e.preventDefault();
    cameraRig.zoom(e.deltaY);
  }, { passive: false });

  window.addEventListener('keydown', e => {
    if (!active || !pathDraft) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'Enter') {
      e.preventDefault();
      executePathDraft();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      clearPathDraft();
    }
  });
}

function frame(dt) {
  if (!active) return;
  const page = document.body.dataset.page;
  if (page === 'edit') { deactivate(false); return; }
  const G = B.G;
  if (!G || !G.map) { fail('地图状态丢失，已切回 2D'); return; }

  if (G !== lastG || G.map !== lastMap || page !== lastPage) {
    const changedWorld = G !== lastG || G.map !== lastMap;
    rebuild(false);
    if (changedWorld) {
      clearPathDraft();
      cameraRig.focusMap(G.map);
    }
  }

  cameraRig.update(dt, B.keys);
  validatePathDraft();
  terrain.update();
  units.update(dt);
  models?.update(G, dt);
  tactical.update();
  effects.update();
  updateInfo3D();
  updateLabels3D();
  renderer.render(scene, cameraRig.camera);
}

// 页面切换后，2D 世界被替换；按钮状态保持不变，frame 会自动重建。
buildToggle();
unavailable = !webglSupported();
if (unavailable) {
  if (btn) {
    btn.disabled = true;
    btn.title = '当前浏览器/WebGL 不可用，已保持 2D 视图';
  }
} else {
  // 初始只创建按钮，不初始化 WebGL；第一次点击才加载显卡资源。
  updateButton();
}

window.MTSE_3D = {
  get active() { return active; },
  ready: true,
  frame,
  activate,
  deactivate,
  toggle,
  fail,
  resize,
  resizeCanvas: resize,
  pickAt(clientX, clientY) { return picker?.cellAt(clientX, clientY) || null; },
  selectInBox(x1, y1, x2, y2, additive) { return selectInBox3D(x1, y1, x2, y2, !!additive); },
  addPathWaypoint(c, r) { return addPathWaypoint(c, r); },
  executePathDraft,
  clearPathDraft,
  get pathDraft() { return pathDraft; },
  setCameraMode(mode) {
    if (!ensureScene()) return;
    cameraRig.setMode(mode);
    if (active) resize();
  },
  setSurfaceMode(mode) {
    if (!ensureScene()) return;
    terrain.setSurfaceMode(mode);
  },
  notifyAttack(shooter, target) { models?.notifyAttack(shooter, target); },
  get renderer() { return renderer; },
  get scene() { return scene; },
  get camera() { return cameraRig?.camera || null; },
  get cameraRig() { return cameraRig; },
  get cameraMode() { return cameraRig?.mode || null; },
  get unitLayer() { return units; },
  get modelLayer() { return models; },
  get terrainLayer() { return terrain; },
  get overlayLayer() { return tactical; },
  get effectLayer() { return effects; }
};