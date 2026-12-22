# 3D 战术视图（Three.js）

当前已进入**第二阶段**：可选正交沙盘 + 平滑高程网格 + 卫星/高程双纹理 + 方形实例化棋子 + 基础战术覆盖层 + 2D 特效映射。2D 仍是默认和保底视图，模拟、命令、编队、WE-GO、存档不依赖 3D。

Three.js 运行时固定为 **0.180.0**，本地放在 `vendor/three/`，不依赖 CDN；`three.module.js` 依赖同目录的 `three.core.js`。

## 1. 为什么是可选视图

- 不重写现有 2D 渲染，避免一次改动同时影响四模式；
- 3D 只读 `G`，点击仍走 `handleClick` / `handleMapRightClick`；
- 单 RAF：由 `main.js` 的 `frame()` 调用 `MTSE_3D.frame(dt)`，不另起循环；
- WebGL 不可用或渲染异常时自动切回 2D，不影响开局。

## 2. 入口与文件

```text
index.html
  importmap: "three" -> vendor/three/three.module.js
  #cv3d 与 #cv 叠放
  js/render3d/bridge.js     经典脚本 → 模块的只读桥
  js/render3d/bootstrap.js  ES Module 入口，暴露 window.MTSE_3D

js/render3d/
  bridge.js         G / HS / 命令函数 / 地形与兵种表的 getter
  bootstrap.js      场景、按钮、输入、生命周期
  camera-rig.js     正交/透视相机骨架
  terrain-view.js   平滑高程网格、卫星/高程纹理、晕渲、虚线格网/等高线、拾取
  unit-layer-3d.js  方形棋子图集 + InstancedMesh、方形选中/悬停框
  overlay-layer-3d.js 射程圈、可达范围边界、路径、LOS、编队框、目标点、WE-GO 规划
  effects-layer-3d.js 2D G.effects 的 3D 广告牌/曳光线映射
  model-layer-3d.js 按单位 ID 绑定的 GLTF 模型层（静态按材质实例化，v13 动画主角）
  picker.js         屏幕 → 射线 → 地形/地面 → 六角格

vendor/three/
  three.module.js / three.core.js / LICENSE
  loaders/GLTFLoader.js
  utils/BufferGeometryUtils.js

assets/models/
  tank_15_v11.glb       15式 v11 静态模型（cn_15，6 个材质批次）
  tank_zbd04.glb        ZBD-04A 静态模型（cn_04a，7 个材质批次）
  tank_m113_lod.glb     M113 简化 LOD（us_m113a3，6 个材质批次）
  tank_15_v13_anim.glb  15式 v13 60 秒动画（cn_type15_light，炮塔/炮管/炮口焰）
  tank_hwj7_55_lod.glb  旧版 hwj7.55 静态 LOD，保留作回退/对比
```

### 加载顺序

所有原有脚本仍是 classic；只有 3D 入口是 `type="module"`。模块在 DOM 解析后执行，不阻塞 2D 启动。`bridge.js` 必须放在模块之前、所有游戏脚本之后。

## 3. 世界坐标与地形

```text
2D 世界坐标 (x, y)  →  3D (x, height, y)

height = 1.6 + pow((dem - minDem) / (maxDem - minDem), 0.92) * 158
```

- `HS = 30`，`hexCenter(c,r)` 直接给 3D 的 x/z；地形贴图矩形按 odd-r 行带外接矩形对齐 DEM。
- 3D 的 y 轴向上，高程差被放大到约 155 个世界单位，所以山脊/沟谷在等距视角下也明显。
- 地形是**连续三角网格**（每格约 5 段，当前地图约 1.8 万顶点、3.5 万三角形），不是每格一个棱柱。
- 网格向地图外扩约 2.2×HS，外缘顶点逐步压到 `BASE_HEIGHT`，形成收坡，避免侧面断崖和缝隙。
- 外扩部分已经离开 DEM/卫星图范围，因此边缘改用无纹理暗色沙盘边；不再让 UV 在边界外 clamp，避免最外圈卫星像素被拉成长条。
- 地表下面是一张**方形沙盘桌**：桌体为 `BoxGeometry`，顶面在 `BASE_HEIGHT - 0.02`（地形最低点之下），向下延伸 18 个世界单位；四边有略高的桌沿。从低角度、侧面或下方看都是封闭实体，不再看到悬浮的地形背面。桌面同时作为 `terrain.base` 的射线兜底。
- 点击：`Raycaster` → 连续地形网格/桌体 → `pixelToHex(hit.x, hit.z, HS)`；不再使用 `instanceId` 映射。
- 高程采样始终用同一套 `surfaceHeightAtWorld()`，棋子、等高线、相机对地判断不会各算一套。

### 纹理

- **卫星图**：复用现有 `MTSE_TEX.img`（Esri World Imagery，本地瓦片拼合），按同一地理矩形采样。
- **高程图**：从 `DEM_DATA` 生成 256×256 高程配色纹理（低地青绿 → 高地黄褐/米白）。
- 默认 `uSatMix = 0.80`，即卫星 80% + 高程配色 20%；高程配色不是简单叠色，还和法线晕渲一起提供起伏。
- 控制台可切换：

```js
MTSE_3D.setSurfaceMode('blend'); // 默认
MTSE_3D.setSurfaceMode('sat');   // 偏卫星
MTSE_3D.setSurfaceMode('elev');  // 纯高程配色
```

- 不再绘制实心六边形边框；只保留暗色虚线：细虚线是格网参考，较明显的虚线是 30 m 等高线。悬停和选中也是方形框。

## 4. 相机

`CameraRig` 现在同时支持：

```js
cameraRig.setMode('ortho' | 'perspective');
cameraRig.orbit(dx, dy);
cameraRig.panPixels(dx, dy);
cameraRig.zoom(deltaY);
cameraRig.from2D(G.cam, VW, VH);
cameraRig.to2D(G.cam, VH);
cameraRig.focusMap(G.map);
cameraRig.resetView(G.map);
```

默认 `ortho`，yaw 45°、pitch 约 61°。自由环绕已接入：yaw 不受限，pitch 约 1.4°–88.6°，正交/透视都能环绕；环绕中心会抬到当前地表上方 42 个单位，相机再用同一套 `surfaceHeightAtWorld()` 抬到地形之上，低角度不会钻进山体。透视模式在 HUD 里显示“自由”；命令层不感知相机类型。

开发时可在控制台验证透视路线：

```js
MTSE_3D.setCameraMode('perspective');
MTSE_3D.setCameraMode('ortho');
```

## 5. 操作

| 操作 | 作用 |
|---|---|
| 左键轻点 | 选择 / 下命令（走原 `handleClick`） |
| 左键拖拽 | select 模式下框选己方单位；框选后仍可用原侧栏/编队命令 |
| Shift + 左键 | 选中单位时追加 3D 路径点（不可达/超 MP 会拒绝） |
| Enter / Esc | 执行 / 清除 3D 路径草稿 |
| 右键轻点 | 编队快捷移动/集火（走原 `handleMapRightClick`） |
| 右键拖拽 | 平移镜头 |
| 中键拖拽 / Alt + 左键拖拽 | 自由环绕/俯仰（约 1.4°–88.6°） |
| 滚轮 | 缩放 |
| WASD / 方向键 | 平移镜头 |
| Home | 回到默认 45° 俯视并重新框住地图 |
| 左下角 HUD | 切换纹理混合/卫星/高程，开关格网和等高线，正交/自由透视切换，全部标签开关，高/低画质，单位模型/方棋切换 |

3D 框选直接投影己方单位到屏幕矩形；不通过格坐标近似，镜头旋转/透视时也能选中。

### 3D 路径点

- `select` 模式下选中单个单位，`Shift+左键`可达格追加路径点；直接拖动已有路径点可改到另一个可达格。每个点用 `reachableCells` 逐段 Dijkstra 校验，累计 MP 不够或不可达就拒绝。
- 顶部路径条显示点数、预计 MP；`执行`/`Enter` 把草稿路径写入原 `unit.movePath`，仍由 `tickMovement` 推进；`Esc`/`清除`放弃。
- 草稿只存在 3D 模块变量里，不写 `G`、不进存档；切换单位/世界、单位开始移动、进入 WE-GO 都会清空。
- WE-GO 页面/阶段禁用；规划阶段也不走这条 3D 路径，避免绕过 WE-GO 的命令队列和命令锁。

## 6. 方形棋子与实例化

当前所有可见棋子共用一张图集 + 一个 `InstancedMesh`：

- 方棋每帧只改实例矩阵：待机有轻微上下浮动，`u.moving` 时步频更快，选中时额外做轻微呼吸缩放；模型单位跳过方棋，不参与这组动画。

```text
UnitLayer3D
  group
    ├─ unit-counters   InstancedMesh（方形平面 + 图集 UV）
    ├─ selection       方形选中框
    └─ hoverSquare     方形悬停框
```

- 每个实例有 `aUvOffset` / `aUvScale`，指向图集中的“兵种 + 阵营 + 血量段”格子；
- 棋子尺寸、地面高度、空中单位高度逐帧更新，全部只更新实例矩阵和两个 UV 属性；
- 地面棋子按地表法线倾斜，并按整块棋子的四角/边中点取最高地面后抬升，移动经过坡面/山脊时不会切进地形。
- 当前地图 67 个棋子仍是 **1 个 draw call**，不再为每个棋子建 Sprite；
- `cn_15` / `cn_04a` / `us_m113a3` / `cn_type15_light` 由 `model-layer-3d.js` 接管为 GLTF；其余单位继续用 `unit-counters`。模型加载失败或 HUD 关闭模型时，这些单位保留图集棋子作为回退。

模型和相机状态不写入存档；存档只保存战术状态。

## 7. 3D 战术覆盖层

`overlay-layer-3d.js` 只读 `G` 和 2D 已有的几何函数，不复制命令逻辑。当前包含：

- 选中单位的传感器射程圈（绿）和最大武器射程圈（橙）；受 `G.opt.range` 控制；
- 选中单位的可达范围**外轮廓**，按六角格边界逐段贴地绘制；
- move / attackMove 模式下的悬停路径预览与终点圈；
- fire / ranged 模式下的 LOS 预览，通视绿色、遮挡红色；
- 选中编队或多选单位的矩形框与四角括号；
- 占点模式下的目标点圆环、占领进度弧和垂直信标；
- WE-GO 规划阶段（青）和执行阶段（金）的移动路径，以及射击/面打击连线。

实现上所有覆盖线合并进一个 `LineSegments`，使用顶点色和单一材质，正常只增加 **1 个 draw call**；线段按地表高度细分，避免从山体中间穿过。覆盖层不写 `G`，不进入存档。

### 单位信息卡与特效

- 3D 右下角信息卡优先显示悬停单位，否则显示选中单位；含兵种、阵营、HP、MP、士气、姿态和压制状态。
- 选中/悬停单位额外显示屏幕空间名称 + 血条标签（最多 6 个），不随镜头缩放变小；HUD「标签」可切换显示全部可见单位（最多 24 个）。同格多单位按环形自动错开，选中单位另有一条 `depthTest:false` 的低透明描边，被山体遮住时仍能看到位置。完整遮挡外轮廓仍待做。
- `effects-layer-3d.js` 只读 `G.effects`：爆炸/枪口焰/命中/烟尘用一块实例化广告牌，曳光/炮弹用批量线段；不改变 2D 特效与伤害结算。
- 特效使用加色混合和低深度写入，不遮挡棋子/地形；`text` 类特效暂不映射。

## 8. GLTF 单位模型

- 按**具体单位 ID** 绑定，不做全兵种替换：
  - `cn_15` → `tank_15_v11.glb`
  - `cn_04a` → `tank_zbd04.glb`
  - `us_m113a3` → `tank_m113_lod.glb`
  - `cn_type15_light` → `tank_15_v13_anim.glb`
- 三款静态模型从 Blender 3.1 导出为 Y-up glTF 2.0，原始 `.blend` 不改；载入后按材质合并：15式 6 批、ZBD 7 批、M113 6 批，共 19 个 `InstancedMesh`。同一模型的多辆车不会按车复制 draw call。
- 静态模型长轴归一到 `HS × 0.88`，以格心为原点、底部贴地；按 `u.facing` 的 60° 六方向旋转并按地形法线倾斜。源模型车头为 Blender +Y，导出后为 glTF -Z；15式/M113 用 `yaw: Math.PI`，ZBD-04A 车头方向相反，用 `yaw: 0`。
- ZBD-04A 的 `MAT_Body_Green` / `MAT_Turret_Green` 在 Blender 里是噪波 + ColorRamp 程序化迷彩，glTF 不导出节点也没有图片，所以原模型没有迷彩。现在按源色板在浏览器生成 256×256 可平铺的绿色数码迷彩，只挂到车体/炮塔材质；其他材质保持原色。
- `cn_type15_light` 使用独立节点树 + `AnimationMixer`，当前只保留一辆动画主角。v13 动画 60 秒，保留 3 条轨道：`CTRL_Gun.quaternion`、`CTRL_Gun.position`、`FX_MuzzleFlash.scale`；`CTRL_Turret.quaternion` 已从 clip 中移除。
- 炮塔不再连续扫射：`orderFire()` / WE-GO 射击时调用 `window.MTSE_3D.notifyAttack(shooter, target)`，模型层记录目标世界坐标，每帧把炮塔平滑转向目标；`AIM_HOLD_MS` 约 3.2 秒后回正。2D/无 3D 时该通知是空操作，不参与结算。
- v13 的源 `.blend` 里车体和负重轮由驱动器控制，glTF 导出没带出这些驱动器；所以现有动画是**炮管俯仰/后坐/炮口焰**，不是完整行驶动画。要做行驶+履带，需要先把驱动器烘焙为 Action 再导出。
- 加载失败或 HUD「模型」关闭时，`unit-layer-3d.js` 自动恢复对应单位的方形棋子；模型层不写 `G`、不进入存档。M113 原始模型 1.88M 顶点、156MB，当前使用 5% Decimate 的 8.47MB LOD。

## 9. 当前限制

- 只有 `cn_15` / `cn_04a` / `us_m113a3` / `cn_type15_light` 四个具体单位使用 GLTF，其余单位仍是方形图集平面；v13 动画只有炮管俯仰/后坐/炮口焰，炮塔由攻击事件驱动，没有车体行驶和履带/负重轮动画；
- 没有真实 3D 弹道/物理，只有 2D `G.effects` 的广告牌与曳光映射；
- 覆盖层已有射程/路径/LOS/编队框/目标点，路径点支持 Shift+点击追加和拖拽调整；
- 3D 框选已支持；`Shift+拖拽`为追加框选，`Shift+单击`仍用于追加路径点，按是否发生拖拽区分；
- 默认只给选中/悬停单位显示标签；HUD「标签」可显示全部可见单位（最多 24 个），完整遮挡外轮廓待做；同格堆叠已用环形偏移处理；
- 编辑器固定 2D；沙盒地形编辑后 3D 不会实时重建地形；
- 卫星瓦片还没加载完时先显示高程配色，加载完成后自动切到混合纹理；
- 软件 WebGL（SwiftShader）下性能较低，属测试环境限制。

## 10. 下一阶段

1. 3D Shift 框选加选与路径点拖拽预览；
2. 完整遮挡外轮廓和标签避让；
3. 地形编辑后的增量重建与更多特效类型；
4. 其余单位模型、多级 LOD，以及把 v13 的车体/负重轮驱动器烘焙成真正的行驶+履带动画。
