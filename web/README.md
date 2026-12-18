# ARK-9「棱镜」可动预览站 · Vite + Three.js（单机 · 纯前端）

在浏览器中实时预览 `blender/ARK9_MASTER.blend` 导出的可动模型：8 套写实 PBR 贴图（BaseColor / Normal / ORM）、
履带差速行驶与转向、炮塔/火炮瞄准、主炮后坐与弹道、**本地 240 Hz 火控求解（零后端、零网络请求）**、落点爆炸、RCWS 点射、战斗姿态展开。

**v15 去 LOD 低模 · 全景声重制 · 敌我碰撞 · 光影/体积雾 · 沙丘与飞沙 · 粒子环特效 · APS 弹舱移植 · 瞄具与 UI 修复 · 履带压痕 · AI 与残骸碰撞（最新）**：① **去 LOD 低模**——`tank.ts` 不再派生/切换低模，`setLod()` 恒 L0，原 `LOD_TIER1/2` 只作逐帧开销档，`lod().template = null`；② **声音合成器重制**（`audio.ts`）——20 条音效峰值归一化 + 独立 MIX 权重、`DynamicsCompressor` 总线限幅、沙漠卷积混响 0.3 s、`PannerNode` HRTF 随相机朝向的 3D 声源、引擎/履带/沙粒三层程序化层（浏览器为立体声输出，**杜比 Atmos 需系统直通，网页端不可达**，此处以 HRTF + 混响近似）；③ **敌我坦克碰撞**——`resolveTankContacts()` 圆盘分离 + 相对速度撞击火花（`stepSim` 与 `frame()` 双路径）；④ **光影**——自绘无混合泛光 `src/bloom.ts` 替换 `UnrealBloomPass`（修掉 high/ultra 整屏黑屏，亮度 59→9.3 的覆盖回归）、阴影 30 Hz 节流、`DESERT_THEME` 重配（抬高太阳压低长影、haze 0.26、env 0.44）；⑤ **黄沙天气**——`weatherIntensity/windGust/saltation` 驱动 1,500 粒贴地飞沙 + 沙尘幕 + 雾距联动；⑥ **环带贴图改粒子**（`effects.ts` 96 粒环系统 + `smokeScreen()`）；⑦ **远景岩石碰撞**（台地已删，`DesertRocks_*` 全量写入 `obstacles` rock 单元）；⑧ **Echo 贴地扫描带**（128 段环形条带逐帧按地形重建、遇障碍抬升，1.9 s 释放）；⑨ **APS/烟雾弹舱移植**（直接绑定 GLB 的 `ARK9_APS_L/R`、`ARK9_SMOKE_L/R`，4 管 + 24 s 烟幕冷却）；⑩ **APS 甜甜圈拦截**（`apsDonut()` 双层空心粒子环 + 34 切线等离子点）；⑪ **右键炮长镜重做**（炮盾上方镜位、`fov 2·atan(tan21°/zoom)`、2–12× 档位、镜内鼠标随动、圈外仅轻微渐晕不涂黑）；⑫ **转向灯自动**（转向角阈值 + 回正 0.9 s 熄灭，删除 J/K 与按钮）；⑬ **UI 去重**（`#hint-bar` 5 项、动作栏 12 键）；⑭ **菜单鼠标修复**（`body.ui-cursor` + `syncUiCursor()`，面板打开时系统光标、准星隐藏）；⑮ **山体改沙丘 + 沙面写实化**（删 16 座 Mesa、径向沙丘过渡、风纹 λ2.6/7.4 m、值噪声砂粒与砾石、`normalMap:null`）；⑯ **飞沙流体解算**（盐跃层粒子受地形法线偏折、阵风脉冲）；⑰ **体积雾远场**（`uFarDensity` 线性消光 + 天空按仰角加权，修掉整片橘色平板）；⑱ **移除浮空落点指示器**（`indicator() → null`）；⑲ **准心/命中一致性排查**（遮挡截断 / 限位 / 提前量三类原因显式回显，实测 4 辆在屏敌坦 3 辆 `canHit tank`、1 辆属遮挡体真实挡弹）；⑳ **履带压痕凹陷**（贴地下压 + Sobel 法线 + `MeshLambertMaterial`，修掉掠射 Fresnel 白线）；㉑ **敌方 AI 修复**（方位误差 <0.085 rad + 6 段视线检查、提前量 0.7–1.0、冷却 3.2–5.0 s、战术 AI 接入）；㉒ **追加：残骸不参与碰撞**（`getCollisionUnits()` 只返回存活，实测 `enemies 6→5 / deadEnemies 0→1`）。终版 `dist/assets/index-BT5sqWGL.js` 1,038.97 kB，ultra `triangles 6,766,035 / calls 3,161`。详见 8.15、截图 `renders/web_preview/v15_final2_*.png`。

**v13（上一版）LOD 细节层级 · 渲染管线快路径 · 首屏关键样式内联 · 右键炮长镜（炮管前向 + 2–12× 可调倍率）**：① **LOD**（新增 `src/tank_lod.ts`）：在 TankRig 改写层级之前从原始 GLB 场景派生两档坦克简化几何——**LOD1 中模** 64,388 三角形 / 23 网格（保留主装甲 `DeckDetails / EngineDeck / FenderTiles / FrontPlow / Glacis / SideDetails / TurretRing`、炮塔 `Bustle / Core / GunSocket / SideArmor_L,R / RoofArmor / RCWS_YawBody / RCWS_Gun / MAST_Head`、火炮 `Mantlet_G2 / Barrel_G3 / MuzzleBrake_G6 / Evacuator_G4`，另以 L0 实测包围盒生成 2 条履带盒 + 2 块侧裙盒；剔除 148 节履带链节、14 组轮系/悬挂与全部小型附件），**LOD2 远模** 104 三角形 / 7 网格（车体盒 + 侧裙盒 ×2 + 履带盒 ×2 + 炮塔盒 + 8 棱柱炮管，UV 按米制重排）；LOD 组挂在 `ARK9_ROOT / RIG_Turret_Yaw / RIG_Gun_Pitch` 局部系，远距下炮塔旋转 / 火炮俯仰照常可见。`tank.ts` `updateLod(camPos, enabled, zoomBoost)`：阈值 `LOD_TIER1_DIST = 40 m`、`LOD_TIER2_DIST = 240 m`、15% 迟滞、一步跨档；炮长镜内按倍率给 LOD 距离增益 `lodZoomBoost() = 1 + (min(4, max(1, z·0.5)) − 1)·scopeK`。步兵 LOD1 `public/models/enemy_soldier_lod1.glb`（599,884 B / 8,500 三角形，共享骨架，150 m / 12% 迟滞）。沙漠道具（`desert.ts`）：岩石 170 m / 灌木 95 m 近远双 InstancedMesh，碎石 420 实例全程简化，残骸 300 m 克隆体（顶点聚类 `clusterSimplify`：残骸 26,676→2,755、枯灌木 1,760→90、岩石 320→169、碎石 320→25）。画质面板新增 `#q-lod`「LOD 细节层级（远距自动低模）」（low / medium / high 默认开，ultra 默认关）。实测默认车后视角 low 预设：**LOD 开 2,202,423 三角形 / 861 calls / 871 可见网格；LOD 关 5,720,554 三角形 / 950 calls / 998 网格（−61.5% 三角形）**，high 预设 6,274,730 → 2,416,604。② **渲染管线**：体积雾 / Bloom / 热浪 / FXAA 全部关闭且 MSAA = 0 时，跳过 EffectComposer 的 RenderPass + OutputPass 两次全屏 RT 往返，直接 `renderer.setRenderTarget(null); renderer.render(scene, camera)`（three 在 RT=null 时按 ACESFilmic + sRGB 输出，与 OutputPass 等价），任一后期开启仍走完整后期链。③ **首屏关键样式内联**：`index.html` `<head>` 新增 `<style id="critical-css">`（2,026 字符：`:root` 变量、`body` 深色底 `rgb(4,9,14)` + `cursor:none`、`#loading` 载入层全套——切角面板 520×160 / 进度条 / 扫描线径向背景 / `z-index:90`）。外部 JS/CSS 全部中止的冷启动首帧即为完整深色载入界面（实测 `document.styleSheets.length = 1`、`#loading` display flex / z-index 90、`.load-box` clipPath 切角生效、标题 22px/700），移除内联样式对照为浏览器默认白底裸 DOM（`v13_loading_critical.png` / `v13_loading_nocss.png`）。④ **右键炮长镜（v12 的 `setViewOffset` 方案整体废弃）**：按住右键 → 相机在 ≈0.25 s 内从轨道视角 slerp 到炮塔顶瞄准镜位（炮塔回转中心 + 水平前向 −1.15 m + 上 0.95 m），视线 = 炮管当前世界指向（`alignDeg = 0`），`fov = 2·atan(tan(21°)/倍率)`；滚轮在档位表 `[2,3,4,6,8,10,12]` 调倍率（默认 4×，0.5 步进钳 2–12），镜内鼠标移动冻结瞄准（炮管角度不变），松开右键精确回到入镜前轨道位（相机与目标点随车平移，不跳回旧位）；`camera.view` 恒为 null。实测 ×2 → 21.73°、×4 → 10.96°、×10 → 4.40°、×12 → 3.66°；退出后 fov 42 / cam [2.6, 6.462, −11.5] / target [0, 4.212, 0] 与入镜前逐位一致。详见 8.13、截图 `renders/web_preview/v13_*.png`。

**v12 引擎加力 50 km/h · 行驶震动 · 右键 4× 瞄具 · 可命中红准星 · 命中三维剖面 · 沙漠 ×5 + 10 车友军集群冲锋**：① **Shift 引擎加力**（`tank.ts` `BOOST_SPEED = 50/3.6 = 13.889 m/s`）：`DriveInput.boost` 仅在前进油门 > 0.05 时生效，巡航仍为 22.3 km/h（6.2 m/s），加力段按 3.6 m/s² 建压爬升、松开后按 3.2 m/s² 泄压回落到巡航，倒车/无油门不触发；`boostK` 指数跟随驱动 HUD「引擎加力」读数与涡轮音效（`audio.updateEngine` 第 4 参：音调/滤波/履带音量随 `smoothstep((|v|−6.2)/7.689)` 抬升）。实测 22.32 → 28.8 (0.5 s) → 41.76 (1.5 s) → **50.0 km/h (3.0 s)**，持续 20 s 钳在 50.0 km/h；松开 4 s 回落 22.32；加力 + 右转 3 s 转 −2.197 rad；倒车 + Shift 仅 12.24 km/h 且 `boost=false`。② **行驶震动**：`applyRideVibration()` 在 `controls.update()` 之后叠加 3 个非整数倍频正弦到相机位移 + 微滚转（`v=|speed|/13.889`，`amp = 0.004 + 0.05v² + 0.008v`，50 km/h 实测相机 x/y ±0.12 m、z ±0.012 m），同时写 `:root --ui-shake = 0..1` 驱动 `@keyframes uiShake`（`.topbar/.panel/.action-bar/.battle-strip/.hint-bar/.dpad`，用独立 `translate/rotate` 属性，不覆盖 `battle-strip` 的 `translateX(-50%)`）；静止时 `--ui-shake` 归 0。③ **鼠标右键 = 4× 光学瞄具（以准星为放大中心）**：`controls.mouseButtons = { LEFT: ROTATE, MIDDLE: ROTATE }`（右键不再参与 OrbitControls），右键按住 `scopeHeld=true` → `scopeK` 指数趋近 `1−exp(−14dt)` → 倍率 `z = 1 + 3·smoothstep(scopeK)`（1 → 4×，有效视场 42° → 10.98°）；放大用投影视口偏移 `camera.setViewOffset(W·z, H·z, W/2·(z−1)(ndcX+1), H/2·(z−1)(1−ndcY), W, H)` 实现，`camera.fov` 恒为 42°、相机位置/朝向不动，光标下的世界方向放大前后保持不动（4× 不会把准星下的目标甩出屏幕），松开右键 `clearViewOffset`；`#scope-overlay` 显示鼠标位置圆孔暗角 + 240 px 分划环 + 倍率/读数「视场 11.0° · 放大 ×4.00 · 光标锁定 · 放大中心跟随准星」；按住右键移动鼠标仍可瞄准（viewDragging 为假），**中键拖动 / 左键拖动**绕车旋转视角（实测右键拖动 az 2.9198→2.9196 不足 2e-4，中键拖动 2.92→2.1977，左键拖动 2.1977→1.0562，滚轮 dist 10.95→7.91）；`camera.far 8000→18000`、天空球 3500→8600 适配 ×5 地图。④ **可命中 → 准心变红**：`updateCanHit()`（20 Hz）用当前炮口位姿的弹道预测与敌坦（位置 + 速度×飞行时间提前量 ≤3.8 m 或 `pred.kind==='tank'`）/步兵（≤1.9 m）比对，命中则 `#cursor-reticle.hit`（SVG stroke → `--red` + 红色 drop-shadow + 「可命中」徽标 + 读数尾缀「· 可命中 敌坦 α…」+ HUD `#val-canhit`）。⑤ **命中敌方坦克三维剖面**（新增 `armor.ts` + `hitcam.ts`）：`ARMOR_ZONES` 9 部位（炮塔正面 620 / 侧面 130 / 尾舱 90 / 顶 55；车体正面 480 / 侧面 110 / 后 70 / 顶 45；履带 40 mm），`penetrationMm(v) = 760·(v/260)^1.2`，斜入射 `effective = armor / max(0.28, cosθ)`、`residual = pen − effective`、`cosθ<0.3` 跳弹；沿入射路径步进 0.04 m 取首个模块：尾舱弹药架（殉爆即毁）/ 自动装弹机转盘（装填 ×2.2，12 s）/ 炮闩（卡死 8 s）/ 燃气轮机（失去机动 8 s）/ 燃油箱（起火 6 s）/ 乘员舱（装填 ×1.6，10 s）/ 驾驶舱（机动 −40%，8 s）/ 履带（瘫痪 6 s）；`HitCam` 用独立 `WebGLRenderer`（局部裁剪面切开车体壳 + 8 个内部模块盒 + 弹道线/入射点/停止点）渲染到 `#hitcam-panel`（304×170，9 s 自动关闭或 × 关闭）；敌坦 `damageAt(pos, radius, maxDmg, ctx?)` 返回 `HitReport`，按模块写 `immoT/slowT/gunJamT/reloadMulT/burnT`。Debug：`hitZone(zone, tankId?)` 走真实解算全流程。⑥ **沙漠地图 ×5 + 友军 10 车集群冲锋 + 敌坦 6 辆**：`desert.ts` `MAP_SCALE = √5 ≈ 2.2361`（`MAP_AREA_RATIO = 5`）同时缩放地形高度场外圈衰减、网格分区（289×380 ≈ 11 万顶点）、河床、晶柱/残骸/台地/环轨/岩石 230/砾石 420/枯灌木 260/沙暴幕/雾距/光照范围；新增 `friendly_tanks.ts`：10 辆友军楔形队列（`SLOTS` 10 槽位）锚点朝存活敌坦质心转向、距最近敌坦 >165 m 以 8.2 m/s 推进、各车独立转向/油门/炮塔跟踪并带提前量开火（260 m/s、冷却 5.6–8.4 s、伤害 44），`noShake` 不触发玩家镜头震动；敌坦 `ENEMY_SPAWNS` 6 辆（α–ζ），小地图新增友军方块标记与图例；友军/敌坦共用合并后的 simple 模板几何（`TankRig` `preMerged` 选项 + `ARK9_INT_*` 内部件剔除）。详见 8.12、截图 `renders/web_preview/v12_*.png`。

**v11 主动防御实弹拦截 · 雷达联动 · 无人机舱盖弹射 · 气动激波 · 真实光影与画质细分 · 小地图 / Echo / 转向灯 · 科幻 HUD**：① **APS 重写为真实拦截弹**（`aps.ts`）：炮塔两侧 `RIG_APS_Launcher_L/R` 双联装发射器 4 个发射管，每管一发可见拦截弹，发射后管内变空（`roundVisible=false`）3.0 s 后自动再装填；拦截解算 `solveIntercept` 用 48 段扫描 + 24 次二分取**最早正根**（修复“掠过型”交汇被误判 too-late），拦截弹出管 185 m/s、二次阻力 `k=4.3e-4`、过载限制 260 m/s²、240 Hz 子步、2.6 m 近炸引信、`interceptClear` 地形净空约束（交汇点及发射管→交汇点视线不擦地），命中后 `airBurst` + 16 枚破片 + 敌坦 suppressed 3.6 s + 音效；发射瞬间管口闪光/燃气/12 枚 3D 金属碎屑/激波前缘；实测默认高画质下拦截 1/1、0 脱靶，10 轮专项可靠性试验 10/10 轮 `misses=0`。② **雷达-威胁联动**：`tank.setRadarThreat(1 − d/110)` → `radarSpinRate = 1.15 + deploy·0.95 + 8.2·threat²` rad/s，来袭弹越近转越快（实测 1.15 → 1.47 → 2.63 → 4.24 rad/s），发射器云台随提前量预瞄。③ **无人机舱盖 + 物理弹射**（`drone.ts`）：`RIG_DroneCap_01..06` 装甲翻盖 0.16 s 上翻 105°（6% 过冲回弹）后才开始弹射；活塞行程 0.36 m 恒加速 80.2 m/s²（≈8.2 g）→ 出管 7.6 m/s → 重力 + 二次阻力 `k=0.019` 自由减速 + 旋翼 0.42 s 加转推力接管 → 近顶点（vy ≤ 0.15 m/s）转入 0.5 s 展翼 → 倾转前飞 → 绕车 R=17 m / 高度 10.5 m **常驻巡航（无续航时限，仅被击落才消失）**，每 7.5 s 一次 Echo 脉冲（半径 110 m）扫描地形/物体/敌方单位；实测顶点 1.292 s / 升高 3.456 m，被击落后自由下坠 1.6 s 消失、其余弹射管不受影响。④ **炮口激波按空气动力学解算**（`effects.ts` `blastSample`）：Sedov–Taylor 强激波相 `R=β(E t²/ρ)^{1/5}` → 强激波半径 `R_t` 外按声速 343 m/s 扩张、超压 `Δp = Δp_t(R_t/R)^{1.15}` 衰减；爆源能量 主炮 1.35 MJ / 制退器侧喷 290 kJ ×2 / 后向泄流 110 kJ / APS 160 kJ；实测主炮 t=0.0002 s → R 0.557 m M3.25 Δp 1216 kPa，0.005 s → 2.449 m，0.02 s → 7.594 m，0.05 s → 17.884 m。⑤ **真实光影**：`applyLighting` 3 档（基础 / Room IBL + 补光 / 电影级：由天空穹顶着色器实时烘焙 PMREM 天空环境贴图 + 轮廓光 + 敌军单位投影），`VolumetricFogPass`（新增 `volumetric.ts`：指数高度雾 + Henyey–Greenstein 太阳前向散射，2 档）。⑥ **画质细分**：4 预设 + **10 项全手动**（分辨率倍率 / 阴影贴图 / 阴影滤波 PCF 锐利·PCF 柔化·VSM / 光照档 / 体积雾档 / 抗锯齿 关·FXAA·MSAA 4×·MSAA+FXAA / 各向异性 / 特效密度 / Bloom / 热浪），`autoAdjust:false` 禁止自动降画质；13 组逐项实测 0 报错。⑦ **小地图 / 战术态势屏**（新增 `minimap.ts`）：车头朝上 230 m 雷达图，地形高程带 + 障碍物点云 + 敌方接触（雷达扫掠 ±7° 点亮红色 12 s / Echo 点亮琥珀色 / 24 m 内目视）+ 我方无人机青色菱形 / 拦截弹 / 来袭弹红色三角 / Echo 扩散环。⑧ **科幻 HUD 重绘**：切角面板、扫描线、遥测 01 / 火控 02 / 战况条（装甲·主动防御充能·30mm 索敌·敌步兵波次·敌坦·APS 拦截数）/ 动作栏 14 键 / 键位提示条；关卡面板改为竖版徽标 + 2D 缩略图（修复 `.level-thumb` 在 `<button>` 里宽度塌成 0 的问题）。⑨ **转向灯**：4 只琥珀灯罩（前左/前右/后左/后右），`J`/`K` 切换、同向再按关闭、关闭即刻熄灭。⑩ **履带轨迹按地表/场景自适应**：`setProfile('sand'|'concrete')` + `surfaceAt()` 5 种地表档案（sand/gravel/hardpack/rock/concrete 各半宽·颜色·不透明度·留痕时长）。⑪ 新调试钩子 `stepSim / fxStep / blastSeries / solveInterceptTest / minimap / echo / signal / volFog / lightingInfo / droneCaps / podsVisible`。详见 8.11、截图 `renders/web_preview/v11_*.png`。

**v10 弹药 / 炮口特效 / 无人机 / 履带轨迹**：① **主炮炮弹 3D 模型**（`effects.ts`：`LatheGeometry` 16 点母线旋转体船尾 + 弹带 + 尖拱风帽，4 片尾翼、铜弹带、曳光示踪环、尾部示踪发光球共 8 个子对象，总长 1.08 m / 口径半径 0.078 m，+Z 为飞行方向；对象池 `shellPool{player,enemy}` 复用，逐帧按弹道切线 `setFromUnitVectors(Z,dir)` 定向，落地/取消自动回收）。② **炮口激波与硝烟**（`muzzleFlash`：垂直炮膛轴线的马赫盘激波环 ×2 —— 终态半径 1.9 m / 1.15 m、0.20 / 0.30 s 极快扩张；前推激波锥 `sx 0.85 / 0.36 / 1.8×`；高速径向烟团 12 + 滞留烟幕 5）。③ **炮口制退效果**（`getBrakeInfo()` 从 `gunRecoil` 矩阵求制退器中心与左/右/后/前四向：左右侧喷闪光 + 侧向激波环×2 + 侧向激波锥（0.36/0.34/1.2×）+ 每侧 6 团侧向烟柱 + 后向泄流闪光与后向烟 + 后坐 0.32 m；`stats.brakeJets` 计数）。④ **雷达常转**（`tank.ts`：`radarAngle` 每帧无条件积分 `radarSpinRate = 1.15 + deploy·0.95` rad/s，行军 1.15 / 战斗姿态 2.1，写 `RIG_Mast_Spin.rotation.y`）。⑤ **无人机建模与放飞**（新文件 `drone.ts` `DroneSquad`：六棱隐身机身 + 尖拱机头 + 光电球 + 双进气道 + V 型双垂尾 + 后掠主翼/翼尖小翼/挂架/倾转短舱（3 叶桨 + 桨盘模糊），总长 0.64 m、展开翼展 ≈1.04 m；状态机 `eject`(0.62 s 气压弹射升高 1.85 m，转子 0→255 rad/s) → `unfold`(0.5 s 机翼后掠 1.22→0.06 rad，再升 0.42 m) → `transition`(0.72 s 短舱 −π/2→−0.10，加速到 15 m/s、爬向 10.5 m) → `cruise`(绕车 R=17 m 盘旋，按 yawRate 压坡度 ≤0.6 rad，续航 34 s，pod 奇偶反向) → `retire`(3.2 s 加速离场并复位弹射管)；`B` 键 / 「无人机」按钮放飞，6 个弹射管 `RIG_Drone_D01..06` 独立保留并随放飞的管口隐藏/复位；音效 `droneLaunch` / `droneFly`）。⑥ **履带轨迹**（新文件 `trackmarks.ts` `TrackMarks`：左右两条贴地压痕带，环形缓冲 420 点/侧、采样间距 0.32 m、半宽 0.30 m、`TILE_LEN=0.5`、保持 30 s + 淡出 15 s、瞬移 >6 m 断链；程序化 Canvas 人字纹履带花纹 128²；单帧位移大于采样间距时沿位移线段等距补点（低帧率下密度不变，弯道按段切线转向）；RGBA 顶点色逐点老化淡出）。⑦ **机枪子弹建模**（`effects.ts`：30 mm 弹长 0.17 m，黄铜弹壳 + 弹头锥 + 尾部示踪发光球，对象池上限 72，`MgTracer.mesh` 逐帧随速度移动）。详见 8.10、截图 `renders/web_preview/v10_*.png`。

**v9 履带与机械悬挂重设计**：玩家坦克改为 **14 轮独立摆臂悬挂 + 车身弹簧阻尼 + 逐帧自适应履带闭合环（含诱导轮张紧器）**——负重轮各自挂到轮后 0.33 m 的摆臂枢轴上，上跳 0.16 m / 下垂 0.16 m，摆臂角 `−asin(c/0.33)`、轮心沿圆弧偏移，`ARK9_SUSP_ARM_*` 随枢轴摆动；车身按 14 点支撑（地形 + 可翻越矮岩）最小二乘拟合目标位姿、硬限位上抬、ω=11/ζ=0.52（垂向）与 ω=10/ζ=0.58（俯仰/侧倾）弹簧阻尼逼近；每侧 74 节链节沿「诱导轮弧 → 8 段下公切线 + 7 段负重轮底包弧 → 主动轮弧 → 上支直线」的实时闭合环等弧长重采样（名义环长 13.9712 m，下支按 0.085 m 采样把履带垂坠顶到沙面/矮岩上，上限 0.14 m），诱导轮张紧器在 −0.16…+0.22 m 间滑动维持环长；`obstacles.ts` 新增 `obstacleTopAt / climbableTopAt`（`rockCells` 单元索引），顶面高出地面 ≤ **0.8 m** 的岩石可翻越，更高岩石/残骸/晶柱/台地由 12 个车体轮廓探针挡住并停车。无头验收：沙丘侧坡 roll −6.35°、14 轮全接触；矮岩翻越车体抬升 +0.26 m、单轮压缩打满 0.16 m、环长偏差 ≤0.9%、越过后 14 轮复位；晶柱前停稳 speed=0；单次 `update()` 0.71–0.75 ms。详见 8.9、截图 `renders/web_preview/susp_01…09*.png`。

**v8 哔哩哔哩 Toy 上架打包**：① **包体从 82 MB 压到 31 MB**（Toy 默认整包上限 50 MB、`index.html` ≤ 1 MB、图片任一边 < 10000 px）：`web/public/pbr` 与 `web/public/levels/desert` 的 Normal / ORM PNG（30 MB）改为 JPEG q=92 / 4:4:4（分辨率不变，ORM 三通道独立不抽样），BaseColor q=90，`materials.ts` / `desert.ts` 改引用 `.jpg`；`blender/build_enemy_soldier.py` 增加 `DECIMATE_TO_TRIS = 68000`（Blender Decimate COLLAPSE，279k → 68k 三角面，保留 UV 与 24 骨骼权重并限制每顶点 ≤4 权重归一化），`enemy_soldier.glb` 13.8 MB → 5.0 MB。② **Toy 容器 / 触屏适配**：`controls.touches = { ONE: PAN(enablePan=false→空操作), TWO: DOLLY_ROTATE }`——单指在画面上拖动 = 移动准星「指哪打哪」（不锁炮管、不转视角），轻点 = 开火（阈值 550 ms，低帧率机型不被长帧误判），双指捏合缩放 + 旋转视角；`pointerleave` 对触屏保留准星，多指手势取消轻点开火；`style.css` 新增 `@media (max-height:560px)`（横屏手机：隐藏遥测/火控面板与键位提示）、`@media (max-width:560px) and (orientation:portrait)`（竖屏：顶部「横屏游玩体验更佳 · 单指拖动瞄准 / 轻点开火 / 双指缩放旋转视角」提示 + 精简 HUD + 方向键/动作栏并排不重叠）、`@media (pointer:coarse)`（隐藏 SPACE/V/F·开 等键位提示）。③ **上架工具**：`tools/toy/toy.exe`（官方 toy CLI v0.9.0，Windows amd64，sha256 校验）、`tools/toy/toy_doctor.py` 静态预检通过（`ok:true, findings:[]`）；`toy/poster_1200x900.jpg`（4:3 封面，立绘裁切 + 底部压暗 + 字标）、`toy/icon_512.png`（512×512 图标，327 KB ≤ 512 KB）。所有资源均为 `./` 相对路径，可在 `/toy/<slug>/` 子路径下运行（用 `tools/_tmp/serve_subpath.mjs` 在 4188 端口模拟验证）。详见 8.8 / 第 9 节。

**v7 纯前端单机 + 遮挡体感知**：① **移除 Rust 后端**——`server/` 目录已删除，`start_preview.*` 改为 `vite preview`（默认 4173 端口），火控/弹道求解整体改写为 `api.ts` 内的纯前端 `solveFire()`（240 Hz 半隐式欧拉 + 二次阻力，`drags 1.8e-4 / g 9.81 / v0 260`，命中结果带 `hit_kind`），页面运行期间 **0 条 `/api` 请求**，HUD 求解器显示「本地 · local-euler-240Hz」并新增「命中表面」读数（地形 / 棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨 / 敌坦）。② **遮挡物系统** `obstacles.ts`：在 `desert.ts` 构建道具的同一循环里按 GLB 实测尺寸同步生成 159 个静态碰撞体（晶柱 12 球链随实例缩放/倾斜、残骸偏航 OBB、台地竖直圆柱、岩石 130 椭球、环轨圆环面）+ 2 个敌坦动态包围球，40 m 空间哈希网格（1521 单元）加速；鼠标拾取（`solveMouseAim`）按「敌军包围球 → 遮挡体表面 → 地形」取最近，遮挡体命中时以真实表面高度反解仰角；弹道积分每步同时检测地形跨越与遮挡体 `segmentHit` 取更早命中；试炼场清空碰撞体（`obstacles() → 0`）。③ **落点指示器不再穿透遮挡物**：图钉精灵、竖直标线、落点环、脉冲环全部 `depthTest:true`，落点环改为 20×20 细分平面逐顶点贴合沙面（命中遮挡体时置于命中高度），`isOccludedFrom` 逐帧给出 CPU 视线遮挡标记 `occluded`。

**v5.5 关卡选择 + 「赤漠棱镜」沙漠关卡**：支持多关卡选择并**默认进入沙漠关卡「赤漠棱镜」**（原试炼场保留为可切换关卡）。顶部状态条新增「关卡 · 赤漠棱镜」chip、右下动作栏新增「关卡」按钮（键盘 `L`），弹出关卡选择窗口（两张图文卡片：赤漠棱镜 / 试炼场，含缩略图、描述、标签与「当前关卡」标记；点击卡片或 `__ARK9__.setLevel('trial'|'desert')` 即时切换，写入 `localStorage['ark9_level_v1']` 与 URL `?level=`，重置坦克/弹药/敌军/特效/相机并弹出提示；`Esc` 优先关闭关卡面板）。沙漠关卡依据已交付的「赤漠棱镜」立绘与场景设计方案实现：Blender 5.2 无头脚本 `blender/build_desert_assets.py` 生成 5 个 GLB（黑曜棱镜晶柱+琥珀发光内核、锈蚀货运舱残骸、分层砂岩台地与岩石、枯灌木、断裂巨环 `RiftRing`，共 20.5k 三角形）并以 Blender Python + numpy 生成 4 套 1024² 程序化 PBR 贴图（沙地风纹 / 含车辙与鹅卵石的砾石河床 / 弱层理砂岩 / 脱漆流锈钢板，各 BaseColor+Normal+ORM，共 12 张）；`web/src/desert.ts` 的 `DesertLevel` 负责 3600 m 风成沙丘地形（世界空间 UV + 顶点色）、砾石河床通道（RGBA 顶点色羽化 + 两道车辙）、12 处棱镜晶柱群 + 碎屑/地面光晕、6 处残骸、10 座台地、130 块岩石、150 丛枯灌木、断裂巨环、双层 GLSL FBM 沙暴幕（翻滚云头 + 金边 + 暗部尘体）、三层风沙粒子、动态 `DESERT_THEME`（雾/天空/半球/太阳/补光/轮廓光/曝光/Bloom/环境反射强度，并给天空着色器新增低空橙→高空钢蓝渐变与收紧的太阳圆盘，试炼场参数全为 0 保持原画面）；`audio.ts` 增加随环境调制的风声循环（试炼场 wind=0，沙漠 ≈0.10）。3 张立绘见 `renders/desert_concept/`，设计方案见 `renders/desert_concept/沙漠战场_场景设计方案.md`。详见 8.5。

**v5.4 手动画质分级菜单（禁止自动降低画质）**：彻底移除 v5.3 的自动动态分辨率（DRS）逻辑——帧率只用于状态显示，不再触发任何自动降档。顶部状态条新增「画质 · 高」chip、右下动作栏新增「画质」按钮（键盘 `P` 也可开关），点击弹出「画质设置」窗口：**4 档预设**（低 / 中 / 高（默认）/ 极致）＋ **6 项独立手动调节**——渲染分辨率倍率（0.6×–2.0×，固定不随帧率变化）、阴影质量（关 / 1024 / 2048 / 4096）、各向异性过滤（1×–16×，超出 GPU 上限的档位禁用）、特效粒子密度（0.25×–1.50×）、泛光 Bloom 开关、尾部空气热浪开关；任意单项改动后预设自动变为「自定义」；设置即时生效并持久化到 `localStorage['ark9_quality_v2']`，刷新/重开自动恢复；模型与步兵贴图全部入场后按当前画质强制刷新各向异性与阴影参数。实测（无头 Edge 1280×720 + SwiftShader，默认「高」）：DPR 1.0（1280×720）、阴影 2048、各向异性 8×（PBR 材质贴图生效）、Bloom/热浪开、粒子密度 1.0×；约 1 fps 低帧率下连续运行 5.8 s 后所有画质项**完全不变**，`__ARK9__.quality().autoAdjust === false`；点「低」预设后 DPR 0.75（960×540）、阴影关、Bloom/热浪关、各向异性 2×、粒子 0.5×，整帧 draw call **695 → 367**；逐项调到自定义（DPR 1.25 → 1600×900、阴影 2048、各向异性 8×、粒子 1.40×）后刷新页面完整恢复；Esc 关闭面板、W 行驶与主炮同步出膛均正常，控制台 0 错误。详见 8.4。

**v5.3 零延迟开火 + 性能优化**：主炮开火改为**同步出膛**——`fireMain()` 同一调用栈内完成本地 240 Hz 弹道解算并立即生成弹丸/曳光/炮口焰/后坐/HUD（实测 `fire()` 同步耗时 5.1 ms，返回瞬间 `fx()` 已是 `kind=player, progress=0, elapsed=0`，下一帧正常推进 0.4 s），Rust `/api/fire` 退到后台仅做权威解算回填（最终 `lastShot.solver = "rust-euler-240Hz"`，射程与本地解算一致 313.37 m）。性能：场景 Mesh **3311 → 381**（履带链节 592 primitive → 8 InstancedMesh；玩家静态车体/炮塔按材质合并；敌坦 simple 模式合并）、三角形 3.61M → 2.62M/帧、点光源池 10 → 3、特效对象全面池化、地面标线 75 → 1、关闭画布 MSAA、瞄准解算零分配并节流 30 Hz、步兵视锥剔除 + 远距隔帧动画；无头 SwiftShader 同条件帧率 **0.4 → 1.67 fps（约 4.2×）**，boot 9053 → 8154 ms，控制台 0 错误（v5.3 曾加入 DRS 自动动态分辨率与 1024 阴影，v5.4 已移除 DRS、默认「高」阴影恢复 2048）。此前 v5.2 鼠标指哪打哪（射线拾取 + 240 Hz 弹道反解），v5 战场升级（默认车后视角、APS 主动防御、RCWS 仅对步兵自动索敌、三三制写实高模步兵 ×9、敌坦 AI ×2、热浪、软体天线、程序化音效）均保持有效。详见 8.3。

## 1. 一键启动（单机 · 无需任何后端）

项目根目录运行（UI 入口为 `启动预览站.bat`，或直接执行 PowerShell）：

```powershell
powershell -ExecutionPolicy Bypass -File .\start_preview.ps1
```

脚本会：若 `web/dist` 不存在则执行 `npm run build`；随后以 `npm run preview -- --port 4173 --strictPort`
在 `http://127.0.0.1:4173/` 托管 `web/dist` 纯静态文件并打开浏览器。**没有后端进程、没有 API 端口**——弹道与火控全部在浏览器里本地计算。

### 手动启动

```powershell
# 1) 前端构建（TypeScript 类型检查 + Vite 打包到 web/dist）
cd D:\sgames\blender-work\scifi_tank_ARK9\web
npm install          # 首次
npm run build

# 2) 本地静态预览（vite preview，默认 4173）
npm run preview -- --port 4173 --strictPort
# 或开发模式：npm run dev（Vite 5173，热更新）
```

打开 <http://127.0.0.1:4173/>（`?level=trial` 可直达试炼场）。也可以把 `web/dist` 直接丢到任意静态服务器 / 用 `file://` 以外的静态托管打开。
环境：Node v22 / npm 10、现代桌面浏览器（WebGL2）。已在 Windows + Edge/Chrome 验证。

## 2. 操作

| 输入 | 功能 |
|---|---|
| `W` / `S`（或按钮 前进/后退） | 加速前进 / 制动并倒车（前进 6.2 m/s ≈ 22 km/h，倒车 3.4 m/s） |
| `Shift`（按住，同时 `W`） | **v12 引擎加力**：巡航之上按 3.6 m/s² 建压，最高 **50 km/h（13.889 m/s）**，松开按 3.2 m/s² 泄压回落巡航；倒车 / 无油门不触发；HUD「引擎加力」行显示 `加力 n%` 并高亮，速度读数变橙，涡轮音效随速度升频 |
| `A` / `D`（或按钮 左转/右转） | 左转 / 右转（`A` 增大航向角、`D` 减小航向角，已修正左右方向）；原地差速转向，两侧履带反向，履带链节与轮系同步滚动 |
| 鼠标移动（在场景上） | **指哪打哪，自动解算弹道**：光标射线指向的地面点、敌军单位或**遮挡物表面**（棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨）就是炮弹预期落点；拾取顺序「敌军包围球 → 遮挡体表面 → 地形」取最近，遮挡体命中时用真实表面高度反解仰角；炮塔方位（相对车体 ±135°）与火炮仰角（−8°…+22°）自动反解；目标过近或超出角度范围时钳制到边界并标注“限位”；落点指示器与实际弹着点一致；尚未移动鼠标时保持正前方 320 m 落点补偿瞄准 |
| `Q` / `E` | 手动向左 / 向右旋转炮塔（1.15 rad/s，0.9 s 后回到鼠标控炮；方向与鼠标一致，E 右旋 = yaw 减小） |
| `C` / `Z` | 手动压低 / 抬高炮口（范围 −8°…+22°，与鼠标仰角共用同一垂直限位） |
| `空格` 或点击场景 / 「开火」按钮 | 发射 140 mm 主炮：后坐 0.32 m、炮口焰与烟、**本地 `solveFire()` 求解弹道**（240 Hz 欧拉 + 二次阻力 + 地形/遮挡体碰撞）、曳光飞行、落点爆炸；火控记录标注命中表面（地形 / 棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨 / 敌坦） |
| `V` 或「机枪」按钮 | 手动机枪：12 发 30 mm 点射（有 RCWS 自动目标时自动点射命中，无目标时直射 + 锥形命中判定）；每发带 3D 子弹模型（v10：黄铜弹壳 + 弹头锥 + 曳光发光尾） |
| `B` 或「无人机」按钮 | **无人机放飞 + 常驻侦察（v11）**：从 6 个弹射管取空闲管（`D01→D06`）——① 装甲舱盖 `RIG_DroneCap_0x` 0.16 s 上翻 105° → ② 气动活塞以 80.2 m/s² 恒加速推出 0.36 m、出管 7.6 m/s，随后重力 + 二次阻力自由减速、旋翼加转推力接管 → ③ 近弹道顶点（vy ≤ 0.15 m/s）展翼 0.5 s → ④ 短舱倾转前飞 → ⑤ **绕车 R=17 m / 高 10.5 m 常驻巡航（无时限，只有被击落才消失）**，每 7.5 s 自动 Echo 扫描一次；按钮副标签 `B · n/6` 显示可用弹射管数 |
| `N` 或「Echo 扫描」按钮 | 手动触发一次无人机 Echo 脉冲（半径 110 m）：世界内青色扩散环 + 小地图圈内敌方接触/障碍物/地形全部点亮（结果写入遥测「Echo 侦察」行：`巡航 n · 脉冲 m` / `最近扫描 N 物体 / M 敌军`） |
| `J` / `K` 或「◀ 左灯 / 右灯 ▶」按钮 | 左 / 右转向灯（同向再按即关闭）：对应一侧前、后两只琥珀灯罩点亮并以 1.1 Hz 闪烁，关闭时灯罩立即熄灭（`#val-signal` 显示 `◀ 左闪` / `右闪 ▶` / `—`） |
| `F` 或「主动防御」按钮 | 主动防御 APS（默认开启，v11 真实拦截弹）：来袭炮弹进入 110 m 预警 / 拦截点最远距车 62 m 时，双联装发射器（4 管）以 0.9 s 间隔电磁弹射拦截弹（185 m/s、240 Hz 制导弹道、过载 ≤26 g、2.6 m 近炸引信），命中即空爆 + 破片 + 取消来袭弹 + 敌坦 `suppressed` 3.6 s；发射后管内为空、3.0 s 自动再装填；来袭弹越近雷达转得越快（`1.15 + 8.2·threat²` rad/s）并联动发射器预瞄 |
| `T` 或「自动索敌」按钮 | RCWS 自动索敌（默认开启）：520 m 内自动锁定最近存活步兵并 4 发点射，**仅对步兵有效**（绝不攻击敌坦） |
| `M` 或「音效」按钮 | 静音 / 恢复程序化 WebAudio 音效 |
| `X` 或「战斗姿态」按钮 | 展开 / 收起：桅杆举升 +0.75 m 并旋转、尾舱盖开启、左右 6 段侧裙外展 70° |
| `G` 或「装填」按钮 | 主炮装填（1.6 s，24 发弹舱） |
| `R` 或「视角复位」按钮 | 相机回到**车后 3/4 偏移 (2.6, 3.6, −11.5)**（随车体航向旋转），默认进入场景即为车后视角 |
| 鼠标指向敌军 | **自动锁定敌坦 / 步兵** | 光标射线先与敌坦包围球（中心高 1.45 m、半径 5.6 m）和步兵包围球（中心高 0.95 m、半径 1.05 m）解析求交，命中且不晚于地面交点时锁定该单位地面中心；移动敌坦按 2 次迭代做提前量 `(vx·tof, vz·tof)`；读数显示“锁定 敌坦/步兵”，步兵目标未加提前量（移速慢且爆炸杀伤半径 16 m） |
| 鼠标左键 / 中键拖动 | **绕坦克轨道旋转视角（v12：右键让位给 4× 瞄具）** | `OrbitControls.enablePan = false`，`mouseButtons = { LEFT: ROTATE, MIDDLE: ROTATE }`，`controls.target` 始终锁定车体中心上方 (pos + 0, 1.25, 0) 并随车体平移；**不再平移舞台**。垂直视角限位：极角 18°–88.2°（`minPolarAngle 0.10π`、`maxPolarAngle 0.49π`），不会翻顶或钻入地面；拖动期间冻结鼠标控炮，炮口指向保持不变；左键轻点（未拖动且 < 380 ms）仍触发开火 |
| 鼠标右键（按住） | **v13 炮长镜（炮管直线前方视野 + 2–12× 可调倍率）**：按住右键 → 相机在 ≈0.25 s 内以 slerp 从轨道视角切到炮塔顶瞄准镜位（炮塔回转中心 + 水平前向 −1.15 m + 上 0.95 m），视线沿炮管当前世界指向（`alignDeg = 0`），`fov = 2·atan(tan(21°)/倍率)`；**滚轮调倍率**（档位 `[2,3,4,6,8,10,12]`，默认 4×，范围 2–12×）；镜内鼠标移动不改变炮管角度（冻结瞄准），松开右键精确回到入镜前轨道位并恢复鼠标瞄准；`#scope-overlay` 全屏暗角 + 360 px 密位分划环 + `#scope-mag`（`×N.N`）+ `#scope-readout`（`视场 xx.x° · 放大 ×N.N · 滚轮 2–12× 调倍率`）；不再使用 `camera.view` 偏移 |
| 滚轮 | 轨道视角距离缩放（4.5–170 m）；**按住右键（炮长镜）时为倍率调节 2–12×** | OrbitControls / `stepScopeZoom()` |
| 指示器 | **仅保留鼠标瞄准指示器 + 弹道落点指示器（深度遮挡 v7 · 可命中变红 v12）** | ① 鼠标瞄准指示器：跟随指针的 64 px SVG 准星（`#cursor-reticle`，隐藏系统光标）与实时读数（`#aim-readout`：`炮塔 ±x° · 仰角 ±x° · 落点 xxx m`，锁定敌军显示 `锁定 敌坦/步兵`，指向遮挡物显示 `· 遮挡 棱镜晶柱/货运残骸/岩石/台地/环轨`，限位时追加 `· 限位`）；**v12：当前炮口位姿的弹道预测会命中敌军时准星变红**（`#cursor-reticle.hit`：红色描边 + 红色辉光 + 「可命中」徽标，读数尾缀 `· 可命中 敌坦 α`，HUD 火控「可命中目标」同步显示）；② 橙色弹道落点指示器：贴地双层虚线环（20×20 细分平面逐顶点贴合沙面）+ 扩散脉冲环 + 悬浮菱形图钉 + 竖直标线。**图钉 / 标线 / 落点环 / 脉冲环全部 `depthTest:true`**：被沙丘脊、棱镜晶柱、残骸、岩石、台地挡住的部分逐像素隐藏，不再穿透遮挡物渲染；命中遮挡体时落点环与脉冲环置于命中表面高度。落点用与开火完全相同的本地 240 Hz 半隐式欧拉 + 二次阻力模型（v0=260 m/s、g=9.81、drag=0.00018），且每步同时检测地形与全部遮挡体取最早命中；遥测面板“预测落点”行显示水平射程与飞行时间；超出弹道时间上限（40 s）时隐藏 |
| 顶部「画质 · 高/中/低/极致/自定义」chip、动作栏「画质」按钮或 `P` | **打开 / 关闭画质分级菜单（v11：全部手动，10 项细调，不自动降档）** | 4 档预设：低（0.75× / 阴影关 / 光照基础 / 体积雾关 / AA 关 / Bloom 关 / 热浪关 / 粒子 0.5× / 各向异性 2×）、中（1.0× / 1024 PCF / 光照标准 / 高度雾 / FXAA / 开 / 开 / 0.75× / 4×）、高（默认，min(设备 DPR,1.5) / 2048 PCF 柔化 / 电影级天空 IBL / 高度雾 + 太阳散射 / FXAA / 开 / 开 / 1.0× / 8×）、极致（2.0× / 4096 PCF 柔化 / 电影级 / 体积雾 2 档 / MSAA 4× + FXAA / 开 / 开 / 1.5× / 16×）；**10 项独立手调**：渲染分辨率倍率 0.6–2.0× `#q-dpr`、阴影贴图 `#q-shadows`（关/1024/2048/4096）、阴影滤波 `#q-shadow-filter`（PCF 锐利 / PCF 柔化半径 3.2 / VSM 方差阴影）、光照档 `#q-lighting`（基础直射光 / 标准 Room IBL + 补光 / 电影级天空穹顶 PMREM 环境贴图 + 轮廓光 + 敌军单位投影）、体积雾 `#q-volfog`（关 / 指数高度雾 / 高度雾 + HG 太阳散射）、抗锯齿 `#q-aa`（关 / FXAA / MSAA 4× / MSAA 4× + FXAA）、各向异性 `#q-aniso`（1–16×）、粒子/特效密度 0.25–1.50× `#q-fx`、Bloom `#q-bloom`、尾部热浪 `#q-heat`；改任一项预设变「自定义」；即时生效并保存到 `localStorage['ark9_quality_v2']`；`autoAdjust` 恒为 `false`（帧率只作显示，绝不自动改变任何画质项）；`Esc` 关闭，滑杆/下拉聚焦时不会触发开火/驾驶热键；「恢复默认（高）」一键重置；面板底部实时显示渲染分辨率、各档实效值与「全部手动设定，不会自动降低画质」 |
| 顶部「关卡 · 赤漠棱镜/试炼场」chip、动作栏「关卡」按钮或 `L` | **打开 / 关闭关卡选择（v5.5）** | 两张关卡卡片：赤漠棱镜（默认，沙漠战场）与试炼场（原工业试炼场）；点击卡片即时切换（350 ms 防抖）：切换显隐地面/沙漠组、应用主题（雾/天空/光照/阴影范围/Bloom/曝光）、设置坦克活动边界、重置坦克/炮塔/弹药/敌军部署/特效/相机、切换环境风声并弹出提示；写入 `localStorage['ark9_level_v1']` 并在 URL 追加 `?level=desert|trial`（URL 参数优先）；点击当前关卡仅关闭面板；`Esc` 关闭顺序：关卡面板 → 画质面板 |
| `H` | 显示 / 隐藏底部键位提示条 |

屏幕左下为方向键（按住），右下为动作按钮，适配触屏。URL 追加 `?fxscale=0.3` 可让特效慢动作（演示/截图用）。

## 3. 目录结构

```
web/
├─ index.html                 页面骨架（全屏 canvas + 遥测/火控面板 + 动作栏 + 画质设置弹窗 + 按钮）
├─ src/
│  ├─ main.ts                 渲染器/灯光/天空/地面/后期(Bloom+热浪)、手动画质分级菜单（预设/单项/持久化）、输入、主循环、零延迟开火、HUD、调试钩子（__ARK9__.quality/preset/setQuality/perf）
│  ├─ tank.ts                 TankRig：可动部件装配与运动学（行驶/履带 InstancedMesh/轮系/炮塔/后坐/展开/软体天线/RCWS；v12：boost 50 km/h、simple 模板 preMerged 共享几何）
│  ├─ armor.ts                v12 命中解算：9 部位装甲/着角/剩余穿深/侵入深度、7 个内部模块盒 + 履带模块、沿入射路径取首个模块、破坏效果表
│  ├─ hitcam.ts               v12 三维剖面渲染：独立 WebGLRenderer + 局部裁剪面带走进度/模块盒/弹道线 → `#hitcam-panel`
│  ├─ friendly_tanks.ts       v12 友军装甲群 ×10：楔形队列、锚点推进 8.2 m/s、独立转向/炮塔/提前量开火、友军涂装与模板克隆
│  ├─ tank_opt.ts             按材质合并静态网格（mergeMeshesByMaterial，仅保留 position/normal/uv）
│  ├─ materials.ts            将 GLB 占位材质替换为 8 套 PBR 贴图材质 + 玻璃/自发光
│  ├─ effects.ts              炮口焰、弹道曳光、爆炸、烟尘、扬尘、APS 空爆、热气流（固定 3 点光源池 + Sprite/Ring/Cone 对象池 + 全特效预热 + `density` 粒子密度缩放）
│  ├─ indicators.ts           弹道落点预测（`predictImpact` / 零分配 `predictImpactRange`，240 Hz）+ 橙色落点地面环/脉冲环/悬浮图钉/标线
│  ├─ audio.ts                程序化 WebAudio 音效（主炮/爆炸/机枪/步枪/APS/引擎/履带，无音频文件）
│  ├─ heatHaze.ts             尾部散热空气热浪 ShaderPass（屏幕空间椭圆羽流 + 上升湍流折射）
│  ├─ enemy_soldier.ts        三三制敌军步兵 ×9、写实高模 GLB、6 段动画状态机、RCWS 目标/伤害/波次重生
│  ├─ enemy_tanks.ts          敌军坦克 ×2、复杂状态机 AI、240Hz 弹道解法器（二分仰角）、炮弹/伤害/重生
│  ├─ aps.ts                  主动防御系统（威胁排序 / 拦截包线 / 冷却 / 压制敌坦）
│  ├─ drone.ts                v10 无人机小队 DroneSquad：6 弹射管状态机（eject/unfold/transition/cruise/retire）+ 程序化折叠翼倾转旋翼无人机模型
│  ├─ trackmarks.ts           v10 履带压痕带 TrackMarks：左右环形缓冲条带 + 程序化人字纹贴图 + 逐点老化淡出 + 低帧率补点
│  ├─ desert.ts               沙漠关卡 DesertLevel：风成沙丘地形 / 砾石河床 / 棱镜晶柱 / 残骸 / 台地 / 沙暴幕 / 风沙粒子 / 主题与地形高度函数 / 静态碰撞体 `colliders`
│  ├─ obstacles.ts            v7 遮挡体系统：球链 / OBB / 椭球 / 圆柱 / 圆环面碰撞体、40 m 空间哈希网格、射线拾取 `rayObstacles`、弹道线段求交 `segmentHit`、点包含 `pointInAny`、视线遮挡 `isOccludedFrom`
│  ├─ api.ts                  v7 纯前端火控：`solveFire / quickImpact / integrateShot / blockerAt`（240 Hz 半隐式欧拉 + 二次阻力 + 地形/遮挡体碰撞，零 fetch）
│  └─ style.css               工业深色玻璃拟态 UI（响应式）+ 自定义准星 + 关卡选择弹窗
├─ public/
│  ├─ models/ark9.glb         从 .blend 导出的可动 GLB（358 节点 / 156 网格 / 11 材质 / 0 贴图）
│  ├─ models/enemy_soldier.glb 敌军步兵 GLB（279k 三角高模 / 24 骨骼 / 2K PBR 贴图 / 6 段动画，13.8 MB）
│  ├─ pbr/*.{jpg,png}         8 套 × 3 张（BaseColor / Normal / ORM，共 24 文件 ≈ 27.2 MB）
│  ├─ levels/desert/          沙漠关卡素材：5 个 GLB（prism_shards / cargo_wreck / desert_rocks / desert_bushes / prism_ring）、12 张 1024² PBR 贴图（tex_{sand,gravel,sandstone,rust}_{basecolor,normal,orm}.png）、thumb_desert.jpg、thumb_trial.jpg
│  └─ favicon.svg
├─ scripts/
│  ├─ prepare_web_textures.py 从 textures/ 生成 Web 贴图（1024²，PolymerCable/RadarRadome 512²）
│  ├─ verify_site.mjs         playwright-core + 无头 Edge 交互回归（驱动/炮塔/展开/开火/装填）
│  └─ capture_showcase.mjs    交付级截图采集（输出到 renders/web_preview/）
└─ dist/                      npm run build 产物（纯静态，vite preview 直接托管）
```

> v7 起 **不再有 `server/` 目录**：原零依赖 Rust HTTP 服务（8787 端口，`/api/health` `/api/spec` `/api/fire` `/api/shots`）已整体删除，预览站改为纯前端单机。

模型数据管线：

```
textures/generate_pbr_textures.py  →  textures/T_*.png（48 张源贴图，打包进 .blend）
blender/build_ark9.py              →  blender/ARK9_MASTER.blend（377 对象 / 69 驱动）
blender/export_web_glb.py          →  web/public/models/ark9.glb（仅 ARK9_ROOT 子树 + 148 履带节）
web/scripts/prepare_web_textures.py→  web/public/pbr/（ORM 打包：R=AO G=Roughness B=Metallic）

# 沙漠关卡素材（v5.5，本机 Blender 5.2 无头运行，dummy 贴图由 three 运行时替换）
blender/build_desert_assets.py     →  web/public/levels/desert/{prism_shards,cargo_wreck,desert_rocks,desert_bushes,prism_ring}.glb
textures/generate_desert_textures.py → web/public/levels/desert/tex_{sand,gravel,sandstone,rust}_{basecolor,normal,orm}.png
```

## 4. 单机本地火控（v7：无后端、无网络）

| 模块 | 说明 |
|---|---|
| `api.ts` `solveFire(req)` | 入参 `{origin:[x,y,z], dir:[x,y,z], muzzle_velocity?=260, power?=1, gravity?=9.81, drag?=0.00018}`；返回 `{ok, shot_id, solver:"local-euler-240Hz", time_of_flight, range, apex, steps, impact, hit_kind, samples, dir}`；与开火同一调用栈同步执行，0 帧延迟 |
| 积分模型 | `dir` 归一化为初速方向；240 Hz 半隐式欧拉；加速度 `g + (−drag·|v|·v)`；每 8 步记录一个采样点（上限 1200 点）；每步同时做**地形跨越检测**（`prevY ≥ groundAt(x,z)` → `y < groundAt(x,z)`，线性插值落点）与**遮挡体线段求交**（`segmentHit`），取更早命中并写入 `hit_kind` |
| `quickImpact(ox,oy,oz,dx,dy,dz,v0,g,drag)` | 零分配快速版（落点指示器/仰角二分专用），与 `solveFire` 同一物理与碰撞规则 |
| 遮挡体 `obstacles.ts` | 静态：晶柱球链 ×12、残骸偏航 OBB ×6、台地竖直圆柱 ×10、岩石偏航椭球 ×130、环轨圆环面 ×1（共 159 个，按 GLB 实测尺寸 × 实例缩放）；动态：敌坦包围球 ×2（每帧 `setDynamicSpheres` 更新）；40 m 单元空间哈希（1521 单元）；`rayObstacles` 2D DDA + 解析求交；`segmentHit` 弹道线段求交（起点在体内不触发，9 次二分）；`isOccludedFrom` 1.4 m 步长视线采样 |
| 关卡切换 | 沙漠关卡注入 `desertLevel.colliders`；试炼场 `clearObstacles()`（静态 0，仅保留敌坦动态球） |
| 调试接口 | `__ARK9__.obstacles()`（`{staticCount, cells, dynamic}`）、`__ARK9__.blockerAt(x,y,z)`（点所在遮挡体类型或 null）、`__ARK9__.project(x,y,z)`（世界坐标 → NDC）、`__ARK9__.indicator()`（含 `occluded / pinDepthTest / stemDepthTest`）、`state().solverMode === 'local-frontend'` |

## 5. 可动实现要点

- **节点装配**（`tank.ts`）：GLB 场景根为 `ARK9_ROOT` 与 148 节履带 `ARK9_TRACK_L/R_01…74`（履带节在 GLB 中为根级节点）；
  `TankRig` 新建 `root` Group 并把它们重挂到一起。坐标为 Three.js Y-up：车头 +Z、+Y 向上、−X 为驾驶员右侧（+X 为左侧），`rotation.y` 正方向 = 向左/逆时针。
- **行驶**：`vL = speed + yawRate·0.9`、`vR = speed − yawRate·0.9`；履带链节按相位在 74 节环上循环
  `lerp/slerp` 推进（节距 0.1888 m），负重轮/主动轮/诱导轮/托带轮按 `v/r·dt` 绕 X 滚转，悬挂托架带微幅起伏。
- **炮塔/火炮**：`RIG_Turret_Yaw.rotation.y` 跟踪目标方位；`RIG_Gun_Pitch.rotation.x = −elev`；
  仰角按预览初速 260 m/s 的抛物线落点补偿 `atan2(dy + ½g(dist/v)², dist)`，由 `RIG_Gun_Recoil` 沿局部 −Z 后坐 0.32 m。
- **战斗姿态**：`RIG_Mast_Lift` 局部 +Y 抬升 0.75 m、`RIG_Mast_Spin` 自转、`RIG_Bustle_Hatch` 绕 X 翻开、
  12 段侧裙 `RIG_Skirt_L/R_01…06` 绕局部 Z 外展（左 −70°、右 +70°），1.35/s 平滑过渡。
- **开火流程**：`getMuzzle()` 读取 `RIG_Gun_Recoil` 局部 (0,0,6.95) 的炮口标记世界位姿 → `apiFire` →
  `effects.spawnShot(sol)` 按 `samples` 生成曳光弹与轨迹线，按 `time_of_flight` 推进并在落点触发爆炸。
- **低帧率保护**：主循环按 `rawDt` 子步进（最多 8×0.05 s）更新运动学，特效按 `dtSim·fxscale` 推进；软件渲染下仍接近实时。

## 6. 验收记录（本机）

- `npm run build`（v5.4，最新）：`tsc --noEmit` 0 错误，Vite 8.4.4 产出 `dist/assets/index-UhGBXsy_.js`（791.18 KB，gzip 207.39 KB）与 `index-DdVhOd9_.css`（15.42 KB，gzip 4.16 KB）。
- `npm run build`（v5.3，历史）：`tsc --noEmit` 0 错误，产出 `dist/assets/index-Uj_zqxZL.js`（784.97 KB，gzip 205.33 KB）与 `index-C_kwe-eU.css`（12.38 KB）。
- `cargo build --release`：Rust 1.99.1 编译通过（仅 2 个 unused_assignments 警告）。
- `web/scripts/verify_site.mjs`（playwright-core 1.49.1 + 无头 Edge + SwiftShader，1600×900）：
  `meshes 1053 / pbr 1026 / special 27 / missing 0`；前进、倒车、右转、原地左转、炮塔 E/Q、俯仰 Z/C、展开 X、
  装填 G、机枪 V、视角复位 R、拖拽旋转/滚轮缩放、方向键长按、按钮开火全部通过；控制台 0 错误。
- 开火请求由 Rust 求解：`solver: "rust-euler-240Hz"`、`backend: true`；例如瞄准 320 m 前景时
  `range ≈ 311 m`、`tof ≈ 1.23 s`、`apex ≈ 3.0 m`、落点与瞄准点偏差约 2–3 m（由仰角平滑与仰角补偿近似导致）。
- 转向与鼠标操炮回归（无头 Edge 1280×720）：`W+D` 前进右转 `yawRate = −0.632 rad/s`、`yaw = −10.5°`；`W+A` 前进左转 `yawRate = +0.632 rad/s`、`yaw = +10.5°`。
  鼠标垂直控炮：光标移到顶部/底部稳定后仰角 **+21.9° / −7.5°**（设计限位 ±135°、+22°…−8°）。
- 本轮（右键旋转 / 鼠标水平反向修复 / 指示器）无头验收（Edge 1280×720，`?fxscale=0.3`）：
  - 右键拖动 220 px：`targetDelta = 0.0000`、`camMove = 16.25 m`、相机-目标距离 `17.179 → 17.179 m` 不变、目标 XZ 与车体偏差 0.0000、目标 Y 恒为 1.25 → **绕车旋转而非平移**；左键拖动同样 `targetDelta = 0.0000`、距离不变。
  - 鼠标水平瞄准（真实 pointermove）：光标在左侧 (x=360) 收敛 `turretYaw = +69.0°`（车体左侧），右侧 (x=920) 收敛 `−69.0°`（车体右侧）；垂直上/下分别为正/负仰角，方向已修正。
  - 指示器：`aimVisible=true, impactVisible=true`；正前方仰角 0° 预测 `157.5 m / 0.614 s`，18.3° 仰角预测 `2824.15 m / 15.001 s`（与随后 Rust `/api/fire` 实算 `range 2824.15 m、tof 15.001 s、impact [0.01, 0, 2831.6]` **误差 0.00% / 0.00 m**）；最大仰角 20.3° 预测 `2999 m / 16.44 s` 仍可见；HUD “预测落点”行同步显示。
  - 截图 `renders/web_preview/web_07_indicators.png`：右键拖到车后视角，橙色菱形落点图钉 + 竖直标线 + 地面虚线环、青色准星 + 炮口指向线与 HUD “预测落点 51 m · 0.20 s” 同框。
- 交付截图：`renders/web_preview/web_01…06_*.png`（1600×900，由 `capture_showcase.mjs` 无头采集；采集使用 `aimAt()` 调试接口锁定地面瞄准点）与 `web_07_indicators.png`（1280×720，指示器特写）。

## 7. 已知限制（如实披露）

1. Web 端使用预览初速 260 m/s（实装 1750 m/s 在 300 m 场景下飞行时间仅 0.17 s，不适合演示）；HUD 与 `/api/spec` 已注明。
2. 悬挂为运动学微幅起伏，未做物理仿真；履带链节随行驶相位循环但未做逐节碰撞。
3. GLB 不含骨骼/动画（动画 0 条），全部可动由 `tank.ts` 运行时按节点名驱动；GLB 不含内嵌贴图，PBR 贴图由 `materials.ts` 运行时加载并按材质名替换。
4. 模型没有独立炮膛内壁开口网格（`mantlet_body` 布尔切通孔、炮管各段与炮口制退器为真实中空环管，炮尾有底窝塞），Web 预览中炮口内部为深色内衬材质。
5. 无头软件渲染（SwiftShader）下帧率较低，仅用于自动化验收；真实 GPU 浏览器可流畅 60 fps。
6. ~~v13 起按距离切 LOD~~ **v15 已取消低模切换**：坦克/步兵恒用原始高模（`lod().template = null`），`LOD_TIER1/2_DIST` 只用于逐帧开销档；代价是 `ultra` 下三角形 6.77 M / calls 3.16 k，集成显卡需下降分辨率倍率或阴影档。
7. 敌方炮弹的弹着伤害以弹着点水平距判定（直击 < 4.2 m：−26 装甲；< 10 m 溅射递减），不使用逐顶点穿透模型；主炮对敌坦投用 13.5 m 爆炸半径、衰减至 5.2 m 内满伤 72。
8. **「杜比」不可真正实现**：浏览器 Web Audio 输出为立体声双声道，无法输出 Dolby Atmos 码流（需系统级直通 / 专用渲染器）。v15 的环绕听感来自 `PannerNode` HRTF 双耳定位 + 沙漠卷积混响 + 总线限幅压缩，属“可感知方向与空间”的近似，而非杜比认证。
9. 泛光为自绘 Pass（`src/bloom.ts`，两级模糊 + 无混合相加），未使用 `UnrealBloomPass`：后者在 HalfFloat HDR 主缓冲上会把泛光以覆盖方式写回（实测整屏亮度 59 → 9.3），故替换；代价是没有镜头污迹/变形等镜头级效果。

## 8. v5 战场升级（本轮 10 项）实现与验收

| # | 要求 | 实现 | 无头验收实测 |
|---|---|---|---|
| 1 | 默认进入场景，镜头在车后方 | `CAM_BEHIND_OFFSET = (2.6, 3.6, −11.5)`、目标高度 1.35 m；`resetCamera()` 按车体航向旋转偏移；boot 完成时直接落到车后 | 车体坐标偏移 `[2.6, 3.6, −11.49]`，`behindDot = −11.49` |
| 2 | 主动防御 | `aps.ts`：威胁按剩余飞行时间排序，进入 42 m 或剩余 ≤0.17 s 时在弹道前方触发冷白空爆 + `cancelShot` + `notifyIntercepted`，冷却 1.7 s，来源敌坦进入 `suppressed`；HUD 显示待命/冷却/拦截数 | 两次拦截成功（`intercepted = 2`，拦截点贴近玩家前方弹道），发射方敌坦进入 `suppressed`；开关切换正常 |
| 3 | RCWS 射程内自动索敌（仅步兵） | 每帧 `pickRcwsTarget(520 m)` 写入 `tank.rcwsTarget`，`TankRig` 的 RCWS 偏航/俯仰独立指向胸部；4 发点射（0.075 s 间隔），命中率随距离 0.42–0.86；目标集合仅步兵 | 自动击杀 3–4 名步兵、`Death` 动作播放，敌坦 HP 全程 100 |
| 4 | 随机 3-3 制步兵 + Mixamo 动画 + 写实高模（禁止卡通低模） | 3 组 × 3 人楔形队形，方位/距离/交火距离每波随机；角色改用 **Grab3D CC0 写实高模**（279k 三角、2K PBR 基色/金属粗糙度/法线贴图、头盔/战术背心/护膝/手套/军靴），以世界旋转增量重定向 Mixamo 6 段步枪动作（`Idle/Walk/Run/Aim/Fire/Death`）；右手持程序化步枪并随状态指向目标 | 9 人 3/3/3、位置唯一、最小距离 232 m；开枪/死亡动作切换正常；截图见 `renders/web_preview/final_02_soldier_closeup.png`、`final_04_infantry_squad.png` |
| 5 | 敌军坦克 + 复杂 AI | 敌坦 ×2（α 310 m / β 355 m）克隆玩家 GLB 并染赤红涂装 + 血条 Sprite；状态机 `advance / hold / flank / evade / suppressed / dead`；用与玩家一致的 240 Hz 弹道物理 + 二分仰角弹道解法器（含提前量与散布）发射 260 m/s 炮弹；被重创倒车放烟反击、死亡爆炸残骸 22 s 后随机重生；被拦截则 3.6 s 倒车压制 | 正常进入 hold/advance/flank/suppressed 并互相开火；弹道顶点 3.2 m、TOF 1.3 s；玩家主炮 75 m 命中 −72 HP 并触发 `evade` |
| 6 | 仅保留鼠标瞄准指示器 + 弹道落点指示器；鼠标位置决定炮管角度与炮弹落点；隐藏系统光标；右键拖动视角时炮管不变 | 场景只保留橙色弹道落点指示器（删除原 3D 青色瞄准准星 Sprite 与炮口指向线）；`#cursor-reticle`（64 px 青色 SVG 准星）+ `#aim-readout` 跟随指针；鼠标横向 → 炮塔 ±135°、纵向 → 仰角 +22°…−8° 并由实际炮口位姿实时解算落点；`#scene { cursor: none !important }`；`pointerdown` 进入 `viewDragging`，松开前冻结 `mouseAimYaw / mouseAimElev` | `cursor = none`；准星 `translate3d` 跟随指针；`indicator` 仅含 `impactVisible`（无 `aimVisible`）；右键拖动中 yaw/elev 变化量 0.00000；开火由 Rust 求解，弹着点与落点指示器预测误差 0.00 m |
| 7 | 修复开炮瞬间卡顿 | `effects.ts` 重写：固定 10 盏常驻 `PointLight` 池（仅改强度/位置，不再增删灯）；`warmup()` 在远处生成全部特效（炮口焰/弹道/机枪曳光/爆炸/空爆/火花/尘土/热气流），`renderer.compileAsync` 预编译；泥土颗粒改用已预热的精灵粒子，消除运行时首次 `PointsMaterial` 编译；开火时武器站/爆炸不再触发新着色器 | 开火前后 `programs = 45 / 45`、`PointLight = 10 / 10`、`lightsCreated = 10`，无新增程序 |
| 8 | 尾部散热空气热浪 | `heatHaze.ts` 自定义 `ShaderPass` 插入 Bloom 之后：把尾排口投影到屏幕 UV，椭圆羽流 + 上升湍流噪声做色散折射扰动；主循环同时从发动机甲板后部生成热气流粒子（`effects.heatPuff`） | 热浪强度 0.83，热点屏幕坐标 `[0.42, 0.57]`，随速度增强 |
| 9 | 天线软体弯曲并匹配运动 | `tank.ts` 对 `ARK9_ANTENNA_L/R` 克隆几何，按车体纵向/横向加速度、偏航角加速度、速度²后掠与风扰做弹簧-阻尼（K=105, C=7.2, 子步 8 ms）求解，顶点按 t² 弯曲、天线顶标记同步；主炮后坐给冲量 | 行驶+转向时最大弯曲 0.215 m、天线顶位移 0.219 m；后坐冲量使速度 −0.14 → +1.11 |
| 10 | 音效 | `audio.ts` 纯 WebAudio 程序化合成（无外部音频文件）：cannon / explosion / mg / rifle / enemyCannon / aps / metalHit / reload / deploy / ui / alarm，距离衰减 + 左右声道；循环发动机低频与履带噪声随速度/转向变化；首次点击/按键后解锁 AudioContext | `state = running, unlocked = true`；主炮/爆炸/机枪/APS 播放计数递增，行驶时 engine 0.154 / track 0.111 |

验收脚本（临时）在无头 Edge + SwiftShader 下 16 项检查全部 PASS（默认车后视角、三三制步兵、敌坦部署、光标隐藏与准星跟随、右键锁炮、开火无新程序/灯、音效、软体天线、引擎音、热浪、RCWS 自动击杀、敌坦 AI、APS 拦截与开关、玩家主炮命中敌坦、动作剪辑），结束时无 console/page error。交付截图（1280×720）：
`renders/web_preview/final_01_boot.png`（默认车后视角 + 完整 HUD）、`final_02_soldier_closeup.png`（写实高模步兵近景）、`final_03_enemy_tank_closeup.png`（敌坦赤红涂装 + 血条）、`final_04_infantry_squad.png`（三三制步兵小队）、`final_05_drive_fire.png`（行驶中开火 + 鼠标准星/落点指示器 + 尾部热浪）。

### 8.1 v5.1 指示器精简与验收（无头 Edge 1280×720，`?fxscale=0.3`）

- 改动：`indicators.ts` 删除 `makeReticleTexture`、`aimSprite`、`aimLine` 及相关调试字段，只保留落点指示器；`main.ts` 恢复并保留鼠标位置直接映射（横向 ±135°、纵向 +22°…−8°）驱动炮管角度，落点指示器由实际炮口位姿实时预测；`index.html` 键位提示改为“鼠标 瞄准落点（炮塔 / 仰角自动解算）”。
- 实测（`_test_aim.mjs`，结束后已清理）：光标左低 (340,560) → 炮塔 +74.4° / 仰角 −5.6° / 预测 12.3 m；光标中下 (640,400) → 0° / −1.1° / 70.8 m；光标右高 (900,250) → −64.3° / +8.4° / 1634 m（Tof 7.39 s）；鼠标 (720,330) → −19.9° / +2.3° / 552.8 m，开火后 Rust 返回 `impact [-186.14, 0, 528.79]`，与落点指示器预测 `[-186.14, 0, 528.79]` **误差 0.00 m**，射程 552.8 m、TOF 2.238 s。
- 准星：`cursor = none`、`#cursor-reticle.visible = true` 且 `translate3d(340px,560px,0)` 等逐点跟随；`indicator` 仅返回 `{impactVisible, predRange, predTof}`，`aimVisible` 字段不存在。
- 右键拖动视野 140 px：`viewDragging = true`、读数“视角旋转中 · 炮管锁定”，拖动前后 `yawDelta = 0.00000`、`elevDelta = 0.00000`；控制台/pageerror 0。
- 已重拍 `final_01_boot.png` 与 `final_05_drive_fire.png`（不再出现 3D 青色准星/指向线；`final_05` 中鼠标准星位于 (700,300) 读数“炮塔 −15° · 仰角 +4.6°”，预测落点 998 m，开火后 Rust 落点 `[-258.3, 0, 972.6]`）。

### 8.2 v5.2 鼠标指哪打哪（最新，取代 8.1 的归一化位置映射）

- **拾取**：`main.ts` `solveMouseAim()` 每帧在 `pointerInside && !viewDragging` 时用 `THREE.Raycaster.setFromCamera(pointerNdc, camera)` 生成光标射线。先对 `enemyTanks.getAimTargets()`（包围球 `y=1.45, r=5.6`，含速度 `vx/vz`）与 `enemySoldiers.getAimTargets()`（`y=0.95, r=1.05`）做解析射线-球求交（交点不得晚于地面交点 `groundT+0.05`）；命中即锁定该敌军地面中心。否则取射线与 `y=0` 平面交点；射线指向地平线以上（`dir.y ≥ −1e-4`）时沿水平投影取 3100 m 远点。
- **弹道反解**：`solveFor(px, pz)` 以 `tank.getTurretWorldPos()` 为方位基准，计算相对车体炮塔方位并钳制在 ±135°（越界时把落点投影到同距离的边界方位并标记 `clamped`）；再以实际炮口 `tank.getMuzzle().origin` 为起点，用 `predictImpact`（240 Hz 半隐式欧拉 + 二次阻力，v0=260 m/s、g=9.81、drag=0.00018）在 `−8°…+22°` 内对仰角做 18 次二分，使射程等于目标水平距离；过近/过远时钳制到 −8°/+22° 并标记 `clamped`。移动敌坦用当前解的 `tof` 迭代 2 次提前量 `(vx·tof, vz·tof)`。
- **读数与调试**：`#aim-readout` 显示 `炮塔 ±x° · 仰角 ±x° · 落点 xxx m`，锁定敌军时改为 `· 锁定 敌坦/步兵`，限位追加 `· 限位`；`__ARK9__.aim()` 与 `state().aim` 返回 `{picked, targetX, targetZ, wantRange, clamped, yawDeg, elevDeg}`；`viewDragging` 期间不更新瞄准目标（炮管锁定）。
- **无头验收**（Edge 1280×720 + SwiftShader，`?fxscale=0.3`，真实 `pointermove`；结束时临时脚本与 profile 已清理）：
  - 地面点精确度：光标 (480,240) → 鼠标地面点 `[-0.63, 47.86]`，预测 `[-0.65, 0, 48.03]`，**误差 0.16 m**，炮塔 −0.8° / 仰角 −2.12°，读数“炮塔 -1° · 仰角 -2.1° · 落点 40 m”；光标 (600,280) → 鼠标地面点 `[-3.62, 22.67]`，预测 `[-3.39, 0, 22.5]`，**误差 0.28 m**，读数“炮塔 -9° · 仰角 -4.5° · 落点 15 m”。
  - 开火实测：在 (600,280) 对应的地面点开火，Rust `rust-euler-240Hz` 返回 `impact [-3.6, 0, 22.73]`、range 15.2 m，**与鼠标地面点误差 0.06 m**、与预测误差 0.31 m。
  - 地平线以上：光标 (640,100) → `picked=sky`，仰角 +21.52°、预测射程 3092.7 m，读数“炮塔 -13° · 仰角 +21.5° · 落点 3093 m”。
  - 近距限位：光标压在车体下方 (400,600) → `picked=ground`、`wantRange 4 m`、`clamped=true`，炮塔方位 +135°（边界）、仰角 −8°（下限），读数“炮塔 +135° · 仰角 -8.0° · 落点 7 m · 限位”。
  - 锁定步兵：将目标置于屏幕中心 → `picked=soldier`，目标 `[-147.87, 199.32]`，预测 `[-147.48, 0, 199.72]`（误差 0.56 m），开火后 Rust 弹着 `[-147.85, 0, 199.34]`，**距目标 0.03 m**，击杀 2 人（存活 8→6）。
  - 锁定敌坦：`picked=tank`，目标 `[143.13, 274.94]`，预测 `[142.6, 275.2]`（误差 0.6 m），Rust 弹着 `[143.05, 274.97]`；静止时直击 HP 100→28 并触发 `evade`，另一次开火前静止、飞行中 AI 转机动只造成溅射 HP 100→74。
  - 右键拖动视野：读数“视角旋转中 · 炮管锁定”、`locked=true`，拖动期间瞄准目标角冻结，实际炮管残余转动 ≤0.002 rad（约 0.07°，受收敛阈值内尾差影响）；控制台/pageerror 0。
- **界面与截图**：`index.html` 键位提示第 4 项改为“鼠标 指哪打哪（自动解算炮塔 / 仰角 / 弹道）”；重拍 `final_01_boot.png`（默认车后视角，光标 (556,246) → “炮塔 -6° · 仰角 -2.5° · 落点 34 m”，准星 + 橙色图钉/标线/虚线环同框）与 `final_05_drive_fire.png`（行驶 16.4 km/h，光标 (648,218) → “炮塔 -13° · 仰角 -1.0° · 落点 77 m”，开火 `shot_id 20`、Rust 射程 73.7 m / TOF 0.286 s，命中点橙光与火控记录同框）。构建产物 `dist/assets/index-D3xBmb8k.js` 772.17 KB（gzip 201.51 KB）、`index-C_kwe-eU.css` 12.38 KB。

### 8.3 v5.3 零延迟开火与性能优化（v5.3；其中 DRS 已在 v5.4 移除）

**A. 炮弹延迟发射修复**

- **根因**：v5.2 `fireMain()` 是 `async`，先做炮口焰/音效/后坐，再 `await apiFire()`（Rust `/api/fire` 往返 + 主线程阻塞期间实测约 45 ms，低帧率时更久），拿到响应后才 `effects.spawnShot(sol)`——网络/主线程阻塞期间曳光弹与弹丸根本不存在；开火后立刻查看 `fx()` 返回的是上一条敌方炮弹，而非玩家刚射出的炮弹。
- **修复**（`web/src/main.ts`）：
  1. `fireMain()` 改为同步函数：同一调用栈内完成 `effects.muzzleFlash` → `sound.play('cannon')` → `tank.triggerRecoil` → `localFallbackFire(req)`（与 Rust 服务端完全一致的 240 Hz 半隐式欧拉 + 二次阻力 `solve_projectile`）→ `effects.spawnShot(solLocal)` → 写入 `lastShotView / localShots / renderShotList / updateHud`；
  2. 后台异步 `apiFire(req)` 仅作权威遥测回填：用递增 `fireSeq` 守卫，只采纳最新一次射击的响应；回填后刷新 `lastShotView`（`solver: "rust-euler-240Hz"`、`backend: true`）、把火控记录里的本地占位 `shot_id` 替换为服务端 `shot_id` 并 `refreshShotList()`；后端离线时 `.catch` 将状态切到 `backendOnline=false`、更新状态指示并保留本地解算结果（不再有任何延迟或异常）。
- **实测（无头 Edge 1280×720 + SwiftShader）**：
  - `A.fire()` 同步调用耗时 **5.1 ms**；返回瞬间 `A.fx()` = `{ kind: "player", progress: 0, elapsed: 0, tof: 1.240, exploded: false }`，`state().lastShot = { solver: "euler-240Hz", range: 313.37, backend: true }`；下一帧 `elapsed: 0.4, progress: 0.323` 正常推进；Rust 回填后 `solver: "rust-euler-240Hz"`、`range: 313.37`、`tof: 1.24`、`impact: [0, 0, 321.17]`——本地与 Rust 射程完全一致；
  - 瞄准 56.6 m 目标（TOF 0.219 s，`?fxscale=0.3`）：`fire()` 后立即 `fx()` = `{ kind: "player", elapsed: 0, progress: 0, tof: 0.219 }`；1 帧后 `elapsed: 0.12, progress: 0.548, exploded: false`（正在飞行中）；Rust 回填 `rust-euler-240Hz, range 56.634, tof 0.219`；`final_05_drive_fire.png` 即在该飞行中途帧截取；
  - 弹着验证：近距（落点 6.7 m）开火后 `exploded: true`，主炮爆炸回调正常触发（敌方步兵击杀与后续 RCWS 击杀计数增长），控制台/pageerror 0。

**B. 性能优化（减少卡顿）**

| 瓶颈（v5.2 实测） | 优化（v5.3） | 文件 |
|---|---|---|
| 场景 3311 个 Mesh（每辆坦克 1053 个，其中履带链节 148×4=592 个 primitive，三辆约 3159 个） | 履带链节改 `InstancedMesh`（每侧 1 个，玩家共 8 个实例网格）；玩家车体/炮塔静态件按材质合并（`mergeMeshesByMaterial`，仅保留 position/normal/uv）；敌坦使用 `TankRig { simple: true }` 合并全部静态件、跳过天线/裙板/轮系/悬挂，保留 `RIG_Turret_Yaw / RIG_Gun_Pitch / RIG_Gun_Recoil` 与炮口标记 | `tank_opt.ts`, `tank.ts`, `enemy_tanks.ts` |
| `getMuzzle/getTurretWorldPos/getRcwsMuzzle` 每次调用 `root.updateMatrixWorld(true)` 递归整棵 300+ 节点树 | 新增 `TankRig.syncWorld()`，每帧/每次开火前同步一次；三个取值方法不再自行更新矩阵 | `tank.ts`, `main.ts`, `enemy_tanks.ts` |
| 每帧 45 个着色器程序、10 盏常驻 `PointLight` 让全部 PBR 片元多跑 10 次点光循环 | 点光源池 10 → 3（开火/爆炸并发需求由复用队列满足，视觉保留主光+烟尘泛光）；`Sprite / Ring / Cone` 全部对象池化并共享单位几何，运行时不再 new/dispose 材质几何 | `effects.ts` |
| 每次开火/爆炸/曳光 new `SpriteMaterial / RingGeometry / ConeGeometry`，结束后 dispose → GC 与首帧卡顿 | 同上，池按 `tex.uuid｜blending｜depthTest` 复用，`clearAll()` 与过期回收只回池不销毁 | `effects.ts` |
| 地面标线 75 个 Mesh + 75 个材质 | 烘焙到 1 张 1024² CanvasTexture 的单个 30 m 平面（75 draw call → 1） | `main.ts` |
| 画布 MSAA 对离屏后期管线无效；2048 阴影贴图 + 全部网格投射 | `antialias: false`；阴影贴图 2048 → 1024；敌坦/步兵关闭 castShadow/receiveShadow（步兵高模不再进阴影通道）；`renderer.info.autoReset=false` 每帧手动 reset 统计整帧 | `main.ts`, `enemy_tanks.ts`, `enemy_soldier.ts` |
| 9 名步兵各 27.9 万三角，`frustumCulled=false` + castShadow → 画外也全量渲染/进阴影 | 关闭 SkinnedMesh 阴影；`soldiers.update(dt, tank, camera)` 按视锥整组显隐（球心 y=1.1、r=3.4；隐藏时跳过 mixer 与持枪姿态，AI 照常推进）；>170 m 可见步兵动画隔帧更新；步枪 7 个 primitive 合并为 1 个顶点色网格（9×7→9×1 draw call） | `enemy_soldier.ts`, `main.ts` |
| `poseRifle` 每子步大量 new Vector3/Quaternion/Matrix4 与 `updateMatrixWorld(true)`；步枪网格逐个更新矩阵 | 全部改模块级 scratch 零分配；临时向量改类字段；步兵/敌坦/APS 子步上限由 8 降为 2（玩家单车仍保持 20 Hz×最多 8 子步） | `enemy_soldier.ts`, `main.ts` |
| 瞄准解算每帧 18 次二分 × 240 Hz 全弹道（含 Vector3 分配） | `predictImpact` 改标量零分配；新增导出 `predictImpactRange()`；二分 18 → 16 次；鼠标移动时立即重解、静止时限流 30 Hz | `indicators.ts`, `main.ts` |
| 敌坦 `solveAimDir` 每发 20 次二分 × 最多 4 轮提前量 | 20 → 11 次二分 + `Math.sqrt` 优化；玩家静止时跳过 3 轮提前量迭代 | `enemy_tanks.ts` |
| 每帧无条件写准星 DOM 样式/文案；低帧率无降级 | 准星 DOM 写入缓存（位置/文案/锁定态变化才写）；扬尘/热浪粒子复用 scratch 向量；`__ARK9__.perf()` 暴露帧率/DPR/calls/三角形/显存对象统计（v5.3 曾加入动态分辨率 DRS，**v5.4 已彻底移除并改为手动画质分级菜单**，见 8.4） | `main.ts` |

**C. 性能对比（v5.3 历史记录：同一无头 Edge 1280×720 + SwiftShader，DPR=1，固定分辨率；v5.4 已移除 DRS，默认「高」恢复 2048 阴影）**

| 指标 | v5.2 基线（`index-D3xBmb8k.js`） | v5.3（`index-Uj_zqxZL.js`） | 变化 |
|---|---|---|---|
| 启动到可交互 `bootMs` | 9053 ms | 8154 ms | −10% |
| 场景 Mesh 总数 / 可见 | 3311 / 3311 | **381 / 375** | **−88.5%** |
| SkinnedMesh | 9（全部不可剔除） | 9 总数 / 可见 6（视锥剔除） | 画外不再渲染 |
| InstancedMesh | 0 | 8（148 链节×2 侧 → 每侧 1 个） | — |
| 整帧三角形（renderInfo） | 约 3.61M（全部可见） | **2.62M**（含阴影/后期） | −27% |
| 整帧 draw call（renderInfo） | —（v5.2 未手动累计） | **687**（开火帧 697） | — |
| 着色器程序 | 45 | 48（含合并后新 program 变体） | +3 |
| 常驻点光源 | 10 | 3（+太阳/半球共 7 灯） | −70% |
| 软件渲染帧率（avgMs） | **0.4 fps**（2576.6 ms，p95 4833.2 ms） | **1.67 fps**（600.6 ms） | **约 4.2×** |
| 开火同步耗时 / 出膛延迟 | `await apiFire` ≈ 45 ms，期间无玩家弹丸 | **5.1 ms** 同步返回，0 帧延迟出膛 | 消除延迟 |
| DRS 自适应（v5.3 曾引入） | 无 | 3 帧 / 9.4 s 内 DPR 1 → 0.55 | **v5.4 已移除**，改为手动菜单，永不自动降档（8.4） |
| 控制台/pageerror | — | **0** | — |

**D. 功能回归（v5.3 无头实测）**

- 行驶与转向：`W+D` 5 s → `speed 3.84 m/s`（加速中）、`yaw 0 → −0.4618 rad`、`pos [0,0,0] → [−0.46, 0, 1.55]`、里程 1.632 m；软体天线顶位移 `1.3644`（随行驶/转向弯曲摆动）。
- 鼠标瞄准与指示器：真实 `pointermove` (793.6, 504) → `picked=ground, clamped=true, yaw −135°, elev −8°`；`indicator.predRange 6.73 m` 与 `prediction.range 6.73 m` 一致，落点图钉可见。
- 敌军与 APS：步兵 9 人 3×3 全部存活推进（`advance/Run`）；敌坦 α/β 正常状态机（`hold → suppressed / flank`）；APS 开启时强制敌坦连射 → `intercepted = 2`（α、β 各 1 发），发射方进入 `suppressed`，玩家装甲 74%；RCWS 自动索敌仅击杀步兵（击杀计数随测试推进）。
- 交付截图已按 v5.3 重拍（`renders/web_preview/`）：`final_01_boot.png`（默认车后视角，光标 (556,244) → “炮塔 -6° · 仰角 -2.4° · 落点 36 m”，HUD 预测 36 m · 0.14 s，青色准星 + 橙色图钉同框）；`final_05_drive_fire.png`（行驶 22.3 km/h，目标 56.6 m，鼠标读数“炮塔 -9° · 仰角 -1.5° · 落点 55 m”，HUD 预测 55 m · 0.21 s，Rust 火控 `rust-euler-240Hz` 射程 56.6 m / TOF 0.219 s / 落点 (−10.2, 79.6)，开火后 1 帧弹丸 progress 0.548 正在飞行，炮口焰与冲击波环同框，火控记录 #88）。
- 备注：无头 SwiftShader 为纯 CPU 软件渲染（无 GPU），帧率仅用于同条件对比；真实 GPU 浏览器可流畅运行，画质与性能取舍由用户在画质菜单中手动选择（不再自动降档）。步兵写实高模（279k 三角/人）为满足“禁止卡通低模”要求而保留，仍是 GPU 三角形负载的主要来源（6 名不可剔除前可见步兵约 1.67M 三角）；若需进一步降载，可减少同屏波次人数或增加显式 LOD（本轮未做，避免降低写实外观）。

### 8.4 v5.4 禁止自动降低画质 + 手动画质分级菜单

**A. 需求与改动**

- 用户明确要求“**禁止自动降低画质，添加画质分级菜单，可以调节具体画质**”。v5.3 的 DRS（连续 1.5 s < 40 fps 时把 DPR 从 1.0 自动降到 0.55）已从 `web/src/main.ts` 彻底删除：`DRS_ENABLED / baseDpr / drsTimer / drsCooldown` 及主循环中的自动降档/升档代码全部移除；`perfFrames / perfEmaMs / perfFps` 仅保留用于状态显示与调试，源码中不再存在任何根据帧率改写画质参数的路径（`__ARK9__.quality().autoAdjust` 恒为 `false`）。`?drs=0` 参数一并废弃，无需再传。
- 入口：顶部状态条 `#quality-chip`（显示「画质 · 高 / 中 / 低 / 极致 / 自定义」）、右下动作栏「画质」按钮（`data-action="quality"`，标注 `P · 高`）、键盘 `P`；`Esc` 或右上角 `×` / 「完成」关闭。
- **画质预设**（`QUALITY_PRESETS`）：

| 预设 | 渲染分辨率倍率 DPR | 阴影质量 | 各向异性 | 特效粒子密度 | Bloom | 尾部热浪 |
|---|---|---|---|---|---|---|
| 低 `low` | 0.75× | 关（`castShadow=false`） | 2× | 0.50× | 关 | 关 |
| 中 `medium` | 1.00× | 1024 | 4× | 0.75× | 开 | 开 |
| 高 `high`（默认/重置） | `min(devicePixelRatio, 1.5)`（头显/普通屏 DPR 1 时为 1.00×） | 2048 | 8× | 1.00× | 开 | 开 |
| 极致 `ultra` | 2.00× | 4096 | 16× | 1.50× | 开 | 开 |

- **6 项独立手动调节**（`#quality-panel`）：渲染分辨率倍率滑块 0.6–2.0（步进 0.05，固定像素比，不自动变化；实时显示实际渲染尺寸“窗口 WxH × 倍率”）；阴影质量下拉（关 / 1024 / 2048 / 4096）；各向异性下拉（1× / 2× / 4× / 8× / 16×，超出 `renderer.capabilities.getMaxAnisotropy()` 的选项禁用）；特效粒子密度滑块 0.25–1.50（步进 0.05）；泛光 Bloom 复选；尾部空气热浪复选。任一单项经 `patchQuality()` 修改后 `preset` 变为 `custom`，顶部 chip 与按钮显示「自定义」。滑杆拖动（`input`）只更新数值标签，松手（`change`）才应用并失焦，避免边拖边重建阴影贴图。
- **生效链路**（`setQuality()` / `applyPixelRatio()` / `applyShadowQuality()` / `applyAnisotropy()`）：`renderer.setPixelRatio()` + `onResize` 同步后期管线尺寸；切换太阳 `castShadow` 时遍历场景材质 `needsUpdate=true` 一次，改变阴影贴图尺寸或开关时 `sun.shadow.dispose()` 并在下一帧重建；遍历全部 Mesh 材质的 `map / normalMap / roughnessMap / metalnessMap / aoMap / emissiveMap` 设置 `anisotropy` 与 `needsUpdate=true`；`bloom.enabled`、`heatPass.enabled`、`effects.density` 即时切换；`boot()` 在模型、PBR 贴图与步兵全部加载完成后执行 `appliedAniso = -1; setQuality(quality, false)` 强制刷新，再预热着色器。
- **持久化**：`localStorage['ark9_quality_v2']` 保存 `{ preset, dpr, shadows, bloom, heat, fxDensity, anisotropy }`，`loadQuality()` 对每项做范围与白名单校验（损坏值回退默认「高」）；刷新/重开页面自动恢复上次设置并立即在加载阶段应用。
- **热浪与粒子**：主循环中仅当 `quality.heat` 为真才更新热浪羽流与热气流粒子，关闭时 `heatAcc = 0`、`heatPass.enabled = false`、调试 `heat()` 返回 `enabled:false, strength:0`；履带扬尘生成率、炮口硝烟、空爆火花与硝烟、爆炸火球/黑烟/尘土/泥土块数量统一乘以 `quality.fxDensity`（`effects.dn(n)=max(1, round(n×clamp(density,0.25,1.5)))`）。
- **输入隔离**：全局 `keydown` 对 `INPUT / SELECT / TEXTAREA` 聚焦直接返回（`Escape` 时主动失焦），因此在滑块/下拉上操作不会误触航天键（空格开火、W/S 行驶等）；`P` 在面板打开时同样可关闭。
- **调试钩子**（`web/src/main.ts` 的 `__ARK9__`）：新增 `quality()`（返回当前设置、实际渲染分辨率、实际阴影开关与贴图尺寸、Bloom/热浪开关、已应用粒子密度、`maxAnisotropy`、`panelOpen`、`autoAdjust:false`）、`preset(name)`、`setQuality(patch)`、`openQuality(bool)`；`perf()` 与 `state()` 新增 `quality / autoAdjust / shadowEnabled / shadowMapSize / bloomEnabled / heatEnabled / fxDensity / qualityPanelOpen`，并删除已废弃的 `baseDpr / drs`；`heat()` 新增 `enabled`。

**B. 无头验收（Edge 1280×720 + SwiftShader，全新 profile 清空 localStorage，临时脚本/截图已清理）**

| 检查项 | 结果 |
|---|---|
| 默认「高」 | `preset=high, dpr=1.00, resolution=1280×720, shadows=2048, anisotropy=8, bloom=true, heat=true, fxDensity=1.0, autoAdjust=false`；PBR 材质 `M_ARK9_Armor_CeramicWhite.map.anisotropy = 8`（模型/步兵加载后各向异性已生效）；整帧 calls 690–695、triangles 2.62M |
| **禁止自动降画质** | 在软件渲染约 1 fps（frameMs ≈ 880 ms）下继续运行 **5.77 s / ≥4 帧**（`frames 2 → 6`），`dpr / shadowMapSize / bloom / heat / anisotropy / fxDensity` 全部保持默认值不变，`autoAdjust=false`；整帧 calls 仍 695 |
| 面板开关（真实点击） | 点击 `#quality-chip` → `panelOpen=true`、`#quality-panel` 移除 `hidden`；按 `Esc` → `panelOpen=false` |
| 预设「低」（真实点击 `.q-preset[data-preset=low]`） | `preset=low, dpr=0.75, resolution=960×540, shadowEnabled=false, shadowMapSize=0, bloom=false, heatEnabled=false, fxDensity=0.5, anisotropy=2`（`map.anisotropy=2`），`heat().strength=0`；整帧 calls **695 → 367**、triangles 2.62M → 2.41M（阴影通道关闭） |
| 面板外观 / 状态文案 | 四档预设卡片、滑块与下拉均可操作；底部状态条实时显示当前项与「全部手动设定，不会自动降低画质」；顶部 chip 与按钮同步显示当前档位（高 → 低 → 自定义 → 高） |
| 逐项手动调节（DOM 触发 input/change） | DPR 1.25 → `resolution=1600×900`；阴影 2048；各向异性 8；粒子 1.40；Bloom 开；热浪开 → `preset=custom`，`pbrAniso=8`、`calls≈705`（含 Bloom/热浪额外通道） |
| 预设「极致」参数 | 立即读取：`dpr=2.0, resolution=2560×1440, shadows=4096, bloom=true, heat=true, fxDensity=1.5, anisotropy=16`（随即切回「高」） |
| 持久化 | 将自定义 `{dpr:1.25, shadows:2048, bloom:true, heat:true, fxDensity:1.4, anisotropy:8}` 写入后 `page.reload()`：恢复 `preset=custom`、1600×900、阴影 2048、热浪/Bloom 开、粒子 1.4、`pbrAniso=8` |
| 操作回归 | 关闭面板后按住 `W` 两帧：`speed 2.40 m/s, odo 0.66 m`；`A.fire()` 返回瞬间 `fx={kind:"player", elapsed:0, progress:0}`、`lastShot.solver=euler-240Hz`；全程控制台 / pageerror **0** |
| 构建产物 | `index.html` 11.16 kB（gzip 3.78）、`dist/assets/index-UhGBXsy_.js` 791.18 kB（gzip 207.39）、`index-DdVhOd9_.css` 15.42 kB（gzip 4.16）；Rust 服务 HTTP 200 托管新 bundle |
| 新增截图 | `renders/web_preview/final_01_boot.png` 已按 v5.4 重拍（默认车后视角，顶部显示「画质 · 高」chip、动作栏「画质 P · 高」、提示条「P 画质」）；`final_06_quality_menu.png`（默认「高」打开画质设置面板）、`final_07_quality_custom.png`（手动调至 1.25×/2048/8×/1.40×「自定义」面板与顶部 chip 同步） |

**C. 说明**：无头 SwiftShader 为纯 CPU 渲染，帧率噪声大，故性能验收以确定性的分辨率倍率、阴影开关、draw call 与三角形计数为准；“低”预设可把渲染像素量降到默认的 56%（0.75²）并省去整遍阴影通道与 Bloom/热浪后期。画质档位由用户完全掌控，低帧率下程序不会替用户做任何降低。
### 8.5 v5.5 关卡选择 + 「赤漠棱镜」沙漠关卡

**A. 需求与改动**

1. **关卡选择**：新增 `LevelId = 'desert' | 'trial'`，默认 `desert`（`resolveInitialLevel()`：URL `?level=` 优先，其次 `localStorage['ark9_level_v1']`，否则 desert）。入口：顶部 `#level-chip`（「关卡 · 赤漠棱镜 / 试炼场」）、右下动作栏「关卡」按钮（`data-action="level"`、`L · 赤漠 / L · 试炼`）、键盘 `L`；`#level-panel` 弹窗含两张 `.level-card`（`thumb_desert.jpg` 主视觉 640×360、`thumb_trial.jpg` 无 UI 干净试炼场截图），带徽标、标题、英文副标、描述、标签、当前关卡高亮与底部说明。点击卡片（350 ms 防抖）或 `__ARK9__.setLevel(id, { silent, reset, persist })` 切换；`switchLevel()` 依次：持久化 localStorage 与 URL `?level=`、显隐 trial `ground/farGround/groundMarks` 与 `desertLevel.group`、`applyTheme()` 同步雾/背景/天空 uniforms/半球光/太阳颜色·强度·偏移·阴影范围/Bloom/曝光/环境反射强度、设置 `tank.bounds`、`resetBattleForLevel()` 重置坦克/炮塔/弹药/装甲/敌方兵力/特效/相机、切换环境风声并弹 toast；原试炼场画面与参数完全保留。
2. **沙漠关卡「赤漠棱镜」**：严格对应 `renders/desert_concept/` 的 3 张立绘与 `沙漠战场_场景设计方案.md`——低角度夕阳（暖橙地平线→玫紫→钢蓝天顶、收紧的太阳圆盘）、干涸砾石河床通道（两道车辙 + 鹅卵石 + RGBA 顶点色羽化）、屏幕左侧（+X）黑曜棱镜晶柱群（琥珀裂纹发光 + 碎屑 + 地面光晕）、屏幕右侧（−X）锈蚀货运舱残骸带（白漆 + 橙条带 + 脱漆流锈）、远处分层砂岩台地与巨岩、横跨天际的断裂环轨 `RiftRing`、贴地翻滚的暗褐色沙暴幕（双层 GLB 程序化 FBM 圆柱弧：起伏云头 + 金边 + 暗部尘体 + 内部天光缝隙）、三层随风飘移的风沙粒子、枯灌木点缀；`desertHeight(x,z)` 战斗平坦区内恒 0，外圈 560 m 过渡为 3–60 m 风成沙丘（地形 3600 m / 150×150 段，世界空间 UV 6 m 平铺 + 顶点色）；风声音效随环境调制（`sound.setEnvironment` / `updateEnv`）。
3. **Blender 素材管线**（本机 Blender 5.2.2 LTS 无头运行）：`blender/build_desert_assets.py` 以 bmesh 程序化搭建并导出 5 个 GLB（`prism_shards.glb` 75 KB：PrismShard_A/B/C 三棱黑曜外壳+发光内核；`cargo_wreck.glb` 448 KB：CargoWreck_A/B；`desert_rocks.glb` 120 KB：Mesa_A/B/C + Rock_A/B/C；`desert_bushes.glb` 119 KB：Bush_A/B/C；`prism_ring.glb` 56 KB：RiftRing 半径 150 m），并对残骸/台地/岩石做 smart_project UV 缩放（1.35 / 1.15 / 1.5）保证 TEXCOORD_0 可用；`textures/generate_desert_textures.py`（Blender 自带 Python + numpy，自写 PNG 编码器）生成 12 张 1024² 可平铺 PBR 贴图到 `web/public/levels/desert/`：`tex_{sand,gravel,sandstone,rust}_{basecolor,normal,orm}.png`（ORM：R=AO G=Rough B=Metal；沙地风纹、砾石双车辙+鹅卵石、弱层理风蚀砂岩、大片漆面+剥落裸钢/底漆边/流锈滴痕锈蚀钢板）。

**B. 视觉迭代（v1 → v5，无头 SwiftShader 截图核对）**

| 版本 | 发现 | 调整 |
|---|---|---|
| v1 | 棱镜出现在屏幕右侧（车后视角看 +Z 时屏幕左 = +X，方向反了）；沙暴墙过高遮满天空；台地惨白；内核过曝 | 翻转全部道具 X 位置；沙暴高度 620 m → 300/190 m；台地压暗；初始降低发光强度 |
| v2 | 砾石河床在车后默认视角不显示（抬高相机才可见）；近景内核白光溢出；残骸锈贴图花杂像锡纸；台地砂岩呈"玛瑙纹"；太阳圆盘巨大惨白；沙暴幕几乎不可见 | 确认河床透明材质与共面偏移正常（v3 起默认视角稳定显示）；定位白光来自黑曜外壳切面高光而非内核；重写砂岩/锈钢贴图降低对比；UV 缩放；太阳圆盘收紧为 ~1.3° + 900 次幂光晕；沙暴着色器重写云头/暗部/金边 |
| v3 | 天空上部仍偏棕、缺少冷暖对比；内核仍偏白；沙暴幕仍过淡 | 天空加低空橙→高空钢蓝渐变与更饱和地平线；内核发光降至 1.35 并改深橙；沙暴幕加高到 420/260 m、配色压深（深褐体 + 琥珀脊） |
| v4 | 排查白光：隐藏 PrismEmber 网格后白光仍在、隐藏 PrismObsidian 后消失 → 确认为黑曜外壳 clearcoat 高光 | 黑曜外壳 roughness 0.1→0.3、clearcoat 1.0→0.5、envMapIntensity 2.3→1.25；沙暴幕边缘 alpha、云头形态与色阶再调 |
| v5（验收） | 车后默认视角可见河床砾石与车辙；棱镜黑色玻璃质感 + 橙色裂纹；沙暴暗褐云墙压境；夕阳渐变天空；残骸、环轨、台地层次完整 | 定稿并生成两张关卡缩略图（`thumb_desert.jpg` 取自无 UI 英雄视角、`thumb_trial.jpg` 取自无 UI 干净试炼场） |

**C. 无头验收（Edge 1440×810 + SwiftShader，`?level=desert`，临时脚本/截图已清理）**

| 检查项 | 实测 |
|---|---|
| 默认进入沙漠 | boot 10.8 s；`level().current = "desert"`，`desert.ready=true, visible=true, children=50, textures=12, windLayers=3, stormLayers=2`；主题 `exposure 1.0 / sunOffset [-46,20,68] / shadowExtent 108 / shadowFar 380 / fog [240,2600] / bloom {0.36,0.55,0.94} / groundVisible=false / desertVisible=true`；顶部 chip「关卡 · 赤漠棱镜」、动作栏「关卡 L · 赤漠」 |
| 关卡选择弹窗 | 打开 `#level-panel`，两张卡片缩略图/文案/标签完整，赤漠棱镜标记「当前关卡」；点击「试炼场」卡：`setLevel('trial')` 生效，`ground=true, desert=false`，主题恢复 `exposure 0.94 / sunOffset [17,25,11] / shadowExtent 15 / fog [130,2300] / bloom (0.3,0.5,0.92)`，坦克/弹药（24 发）重置，chip「关卡 · 试炼场」、按钮「L · 试炼」，风声 `wind=0, environment=trial` |
| 切回沙漠 | URL 更新为 `?level=desert`，chip/按钮恢复，`wind≈0.08–0.10`，`environment=desert`；整帧 calls 773 / tris 3.10M / programs 70 / meshes 476 / visible 467（较试炼场约 +90 calls，主要来自沙漠贴图集与道具实例） |
| 控制台 | 仅 3 条既有 warning（Clock deprecated / KHR_parallel_shader_compile / PCFSoftShadowMap removed），0 error、0 pageerror |
| 构建产物 | `tsc --noEmit` 0 错误；`dist/assets/index-C6kTBLD-.js`（820.62 kB，gzip 218.28 kB）、`index-CFjvMhQV.css`（18.50 kB）；Rust `127.0.0.1:8787` HTTP 200 托管 |
| 交付截图（`renders/web_preview/`） | `desert_v5_01_boot.png`（默认进入沙漠关卡 + 完整 HUD）、`desert_v5_02_level_panel.png`（关卡选择弹窗）、`desert_v5_03_hero_wide.png`（无 UI 主视觉：左棱镜/右残骸与环轨/沙暴压境/夕阳）、`desert_v5_04_prism.png` + `desert_v5_05_prism_alt.png`（棱镜群近景）、`desert_v5_06_wreck.png`（残骸带与沙暴）、`desert_v5_07_aerial.png`（俯瞰布局：砾石河床/棱镜区/残骸带/台地环）、`desert_v5_08_storm_sky.png`（河床远端 + 沙暴 + 太阳）、`desert_v5_09_trial.png`（试炼场回切） |

**D. 说明**：沙漠关卡道具全部为实景三维网格 + three.js PBR 贴图（GLB 内仅占位材质，加载后由 `desert.ts` 按材质名替换为贴图材质并调参）；沙暴幕与风沙粒子为程序化 GLSL/Points，无额外贴图文件；Blender 仅作为素材生成器使用，不参与运行时。

### 8.6 v6 地形重塑：多尺度沙丘起伏 + 细沙质感

**A. 地形（`web/src/terrain.ts` + `web/src/desert.ts`）**
- 新增 `terrain.ts` 活动地面高度提供者：`setGroundProvider(fn|null)`、`groundAt(x,z)`、`hasRelief()`、`rayGroundT(...)`（自适应步长行进 + 14 次二分；平坦时退化为解析求交，试炼场逻辑与旧版等价）。沙漠关卡注册 `desertHeight`，试炼场为 `null`（恒 0）。
- `desertInnerHeight(x,z)` 重写为多尺度风成沙丘：d1 主沙丘（λ≈350 m，×8.2）、d2 斜向沙丘（λ≈180 m，×3.4）、d3 中尺度（×0.85）、d4 细起伏（×0.22）；`away=smoothstep(24,210,rx)`，`amp=0.50+0.50*away`；窄干河谷 `riverCenter(z)=24+6.5sin(z·0.0075+0.25)+2.8sin(z·0.018+0.1)`（移到战斗走廊 +X 侧）、`riverHalfWidth(z)=4.1+1.05sin(z·0.011+1.1)+0.55sin(z·0.031)`（宽 6–11 m），浅沟下切 `0.80·(1−smoothstep(rhw−3.5, rhw+11, rx))`。区内坡度均值 ≈3.2°、p95 ≈6.5°、最大 ≈11°；`h(0,0)=2.87 m`。区外 6→520 m 过渡为 30–60 m 大沙丘。
- 地形网格由 150×150 均匀 24 m 改为非均匀坐标轴规则网格（核心区 6 m/格，远景逐级放粗至 60 m，总跨度 3600 m）：verts 48246 / tris 95604，minY −6.8 / maxY 60.8。顶点色按沙脊/坡度/噪声着色。`terrain.castShadow=false`（避免 108 m 阴影相机在低太阳角下对沙丘产生 shadow acne），只接收阴影。`farPlane.y = -7.6`。

**B. 细沙着色器 v3（`sandMat.onBeforeCompile`，cacheKey `ark9-sand-finesand-v3`）**
- 基础贴图：`tex_sand_*` 重生成 2048²（6 m 平铺 ≈2.93 mm/纹素），主波痕 λ≈0.43 m + 次级 0.21 m + 弱三级 0.10 m，柔化法线（strength 0.0088），颗粒法线与颜色差极小，石英/重矿物点 ±;粗糙度 0.84–1.0（哑光）。`normalScale=1.0`。
- 关键结论：v6 前两轮近景“斑驳粗砂”的真因是 **36 m 宽砾石河床铺满整个战斗走廊**，并非沙面法线——掠射角下砾石贴图被 mip 抹成糊状斑块；将河床收窄为 6–11 m 干河谷后近景恢复纯细沙。
- 解析式风纹（不依赖贴图 mip / 各向异性过滤）：`sandWave()` 两层——A 层 λ≈0.36 m（方向 (0.978,0.208)，`pow(s,1.35)` 非对称波脊，三重正弦域扭曲），B 层 λ≈1.32 m（方向 (0.927,−0.375)）；用 `fwidth(d)` 做逐像素抗锯齿衰减（0.03→0.085 m 与 0.10→0.30 m 像素足迹），近处锐利、远处自然淡出。两层同时驱动：世界空间法线扰动（A 坡度幅值 0.0150、B 0.0620，`uSandRipple` 总倍率）、明暗着色（脊线 +8.5%/+6.5% 暖金，谷底 −5.5/−8.5% 红褐细尘）、粗糙度微调（脊线略滑 −0.07）。另有贴图细节法线层（1.45 m 平铺、旋转 16°，`uSandPert=0.15`）与 20–130 m 宏观色差 tint（±4–6%）。`sandMat.userData.sandUniforms` 暴露 `uSandDetail/uSandPert/uSandDetailScale/uSandRipple` 供调试。
- 干河谷材质 `gravelMat`：`opacity 0.88`、`color 0xead2b4`（暖沙色调和）、`normalScale 1.25`、边缘顶点 alpha 羽化 `1−smoothstep(0.60,1.0,|t|)`、`dz=2.0` 细条带。

**C. 地形贯通**
- `tank.ts`：`tiltPitch/tiltRoll`、`TERRAIN_HALF_LEN=3.4 / TERRAIN_HALF_WID=1.9`，四点采样求俯仰/侧倾并平滑（dt*6），`root.rotation.order='YXZ'`；`snapToTerrain()`；mouseAim 下把世界射向用 root 四元数逆变换到车体局部再求 `turretYawTarget/elevTarget`。
- `indicators.ts`：`predictImpact/predictImpactRange` 地形感知（每 2 步采样 `groundAt` 并插值）；新增 `trajectoryHeightAt`（纯弹道高度采样）。
- `api.ts`：`FireRequest.terrain?: 'desert'|'flat'`；`localFallbackFire` 用 `groundAt` 碰撞。`enemy_tanks.ts`：`integrateShell` 地形碰撞、`solveAimDir.heightAt` 纯弹道、瞄准点 `groundAt+0.05`。`enemy_soldier.ts`：出生/贴地/瞄准/枪口贴地。`effects.ts`：地面环 `pos.y+0.12`。
- `main.ts`：`applyLevelEnvironment` 注册 `setGroundProvider(desert?desertHeight:null)`；`resetCamera` 与 `clampCameraAboveTerrain()`（离地 ≥1.15 m）；`solveMouseAim` 改为 `rayGroundT` 求地面交点 → `trajectoryHeightAt` 在 −8°…+22° 间 16 次二分求仰角（`hLo>=0→eLo`、`hHi<=0→eHi` 夹取），移动敌坦提前量迭代 2 次；`fireMain` 请求带 `terrain`；`__ARK9__` 新增 `groundY(x,z)`，删除临时 `aimDbg`。阴影 bias 恢复 `-0.0007/0.04`（大范围）/`-0.0005/0.03`。
- `server/src/main.rs`：`FireRequest.terrain`；`river_center/river_half_width/desert_inner_height/desert_height` 与 TS 逐项一致；弹道落点用 `ground_at` 碰撞并按 `prev_g→ng` 插值 `impact.y`；`SPEC_JSON.ballistics_note` 补地形说明。

**D. 验收（无头 Edge 1440×810 + SwiftShader，`?level=desert`）**
- 构建：`tsc --noEmit && vite build` 通过，`dist/assets/index-BQU3Q2QV.js`（829.94 kB，gzip 222.32 kB）、`index-CFjvMhQV.css`；Rust `cargo build --release` 通过并重启（health ok，uptime 正常）。
- boot ≈14.2 s；`level().desert.terrain`：verts 48246 / tris 95604 / minY −6.8 / maxY 60.8 / stepX 6 / h00 2.87 / hOuter 6.8；`sandDetail` 为 finesand-v3；`state0`：`pos.y=2.872`、`tilt=[-2.45°, +2.51°]`、`indicator.predRange 262.9 m / tof 1.04 s`。
- 鼠标瞄准探测（鼠标位置 → 目标距离 want / 预测落点 predRange，m）：(720,255) 46.5/46.6；(720,285) 26.7/26.7；(720,320) 11.8/12.1；(900,275) 48.5/48.5；(540,285) 28.4/28.6；(720,360) 夹取 −8°，pred 7.9；落点 `impact.y≈2.6–3.3` 与地面高度一致。`clamped` 仅在目标近于最小射程或超出俯仰限位时为 true。
- 试炼场回切：`pos [0,0,0], ground 0, tilt [0,0]`（无地形提供者，与旧版等价）。
- perf：calls ≈437–700、tris ≈2.6–2.9 M、programs 68–70、textures 72–84；控制台仅 3 条既有 warning，0 error。
- 交付截图（`renders/web_preview/`）：`desert_v6_01_boot.png`（默认进入 + HUD）、`desert_v6_02_level_panel.png`（关卡面板）、`desert_v6_03_hero.png`（车后英雄视角：沙纹 + 沙丘起伏）、`desert_v6_04_dunes_low.png`（离地 1.7 m 低机位沙纹与棱镜群）、`desert_v6_05_sand_closeup.png`（离地 1.25 m 近景细沙）、`desert_v6_06_aerial.png`（俯瞰：窄干河谷/棱镜/残骸）、`desert_v6_07_prism.png`、`desert_v6_08_wreck.png`、`desert_v6_09_backlit.png`（侧逆光沙丘）、`desert_v6_10_front_tank.png`（车头正面）、`desert_v6_11_trial.png`（试炼场）、`desert_v6_12_vista.png`（高位远景沙丘）。缩略图 `web/public/levels/desert/thumb_desert.jpg`（640×360）已用新英雄视角重裁。

### 8.7 v7 纯前端单机 + 遮挡体感知 + 指示器深度遮挡

**A. 去后端（单机游戏不应有后端）**
- 删除 `server/`（原 Rust 1.99 零依赖 HTTP 服务：8787 端口、`/api/health` `/api/spec` `/api/fire` `/api/shots`、静态托管）；终止旧 `ark9-server` 进程；`vite.config.ts` 删除 `/api` 代理并显式 `preview.port 4173`；`start_preview.ps1/.bat` 改为 `npm run build`（按需）→ `npm run preview -- --port 4173 --strictPort`；`web/scripts/verify_site.mjs`、`capture_showcase.mjs` 默认地址改 4173。
- `api.ts` 整体重写为纯前端火控（零 `fetch`）：`integrateShot / quickImpact / solveFire / blockerAt`，`FireSolution.solver = "local-euler-240Hz"`，新增 `hit_kind`；`effects.ts` / `enemy_tanks.ts` 自建解算对象适配（`at?`、`hit_kind?` 可选）。
- `main.ts`：删除 `backendOnline / healthInfo / specInfo / setBackendPill / initBackend / refreshShotList / apiFire` 回填与 `fireSeq`；`fireMain()` = 同一调用栈 `effects.muzzleFlash → sound → triggerRecoil → solveFire → effects.spawnShot → lastShotView`（0 帧出膛）；HUD `val-solver` 显示「本地 · local-euler-240Hz」，新增 `val-hit` 命中表面（地形 / 棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨 / 敌坦）；`state().solverMode = 'local-frontend'`；`index.html` 文案改为「单机离线 · 本地火控 / 纯前端单机：火控弹道由浏览器本地实时求解」。

**B. 遮挡体系统（`web/src/obstacles.ts` 新建 + `desert.ts` 注入）**
- 碰撞体 5 种解析形状：`chain`（球链）/`box`（偏航 OBB）/`ellipsoid`（偏航椭球）/`cylinder`（竖直圆柱）/`torus`（圆环面）；`Collider.kind: ObstacleKind = 'shard'|'wreck'|'rock'|'mesa'|'ring'|'tank'`。
- 沙漠关卡在构建道具的同一循环里按 GLB 实测尺寸 × 实例缩放同步生成碰撞体：棱镜晶柱 12 球链（`SHARD_SHAPE` A/B/C，12 节、半径 1.06 系数，随实例 `rx/yaw/rz` 倾斜）；残骸偏航 OBB（`WRECK_SHAPE` A/B）；台地竖直圆柱（`MESA_SHAPE` A/B/C，y0 = 地面 −10 −2.5s）；岩石偏航椭球（`ROCK_SHAPE` A/B/C，0.94/0.96 收缩）；环轨圆环面（R=124×1.45，r=18×1.45，管径 0.2）。共 **159 个静态碰撞体**（shard 12 / wreck 6 / mesa 10 / rock 130 / ring 1）。
- 加速：40 m 单元空间哈希（`CELL=40`，`cellKey=ix*8192+iz`），沙漠关卡 **1521 个非空单元**；`rayObstacles(ox,oy,oz,dx,dy,dz,maxT)` 2D DDA 逐格 + 各形状解析求交返回最近 `{t,x,y,z,kind}`；`segmentHit(px,py,pz,qx,qy,qz)` 弹道线段求交（起点在体内不触发，9 次二分）返回 `{f,kind}`；`pointInAny(x,y,z)`；`isOccludedFrom(ax..bz)` 1.4 m 步长视线采样（跳过末 2 步）。
- 动态遮挡体：每帧 `setDynamicSpheres(enemyTanks.getAimTargets())`（2 个敌坦包围球）；试炼场 `clearObstacles()` → `{staticCount:0, cells:0, dynamic:2}`。
- 拾取（`main.ts solveMouseAim`）：敌军包围球 > 遮挡体表面（`rayObstacles`） > 地形，取最近且不超过地形交点 +0.5 m；遮挡体命中时以真实表面高度 `solveFor(px,pz,py)` 反解仰角；读数追加「· 遮挡 棱镜晶柱/货运残骸/岩石/台地/环轨」。
- 弹道（`api.ts`）：240 Hz 积分每步做地形跨越检测 + `segmentHit`，取更早命中并写 `hit_kind`；`indicators.predictImpact` 走同一 `quickImpact`。

**C. 落点指示器深度遮挡（`web/src/indicators.ts`）**
- 菱形图钉 `pinMat`、竖直标线 `stemMat` 由 `depthTest:false` 改为 `depthTest:true`（落点环/脉冲环原已为 true）；全部 `depthWrite:false` + `AdditiveBlending`。
- 落点环由 `PlaneGeometry(2,2)` 改为 `PlaneGeometry(2,2,20,20)` 逐顶点重建：地形命中时顶点 Y = `groundAt + lift`（贴合沙丘），组原点 (x,0,z)、无旋转；**遮挡体命中时组移到命中点并旋转为「贴着表面、法线朝向射手」的竖直面**（`Euler(π/2, atan2(nx,nz), 0, 'YXZ')`，n = 弹道水平来向的反方向），半径缩为 `2.4 + range×0.007`，局部 Y 抬升 `lift` 防 Z-fighting；脉冲环在切平面内扩散；图钉沿法线向射手一侧浮出 `1.0 + radius×0.3`、抬高 `stemH×0.5`，不再埋进晶柱/残骸内部。
- 新增 CPU 视线遮挡标记 `occluded = isOccludedFrom(camera, impact)`，`debugState.impactVisible = visible && !occluded`，另暴露 `pinDepthTest / stemDepthTest`（均为 true）。

**D. 验收（无头 Edge 1440×810 + SwiftShader，`?level=desert`，`_probe_v7*.mjs`，验收后已清理）**
- 网络：`API_REQUESTS []`（全程 0 条 `/api` 请求）；请求仅 `index.html / assets/*.js|css / models/*.glb / pbr/* / levels/desert/*`；控制台 0 error。
- boot 12.7–15.2 s；`obstacles {staticCount:159, cells:1521, dynamic:2}`；desert `obstacles {shard:12, wreck:6, mesa:10, rock:130, ring:1}`；`state().solverMode "local-frontend"`。
- 实时鼠标指棱镜晶柱 A (33, 88)：`aim {picked:"obstacle", hitKind:"shard", targetX:31.28, targetY:8.99, targetZ:85.38, yawDeg:20.17, elevDeg:3.00, clamped:false}`，`prediction {kind:"shard", range:83.36, tof:0.324, impact:[30.61, 8.98, 85.74]}`，`indicator.impactVisible:true, occluded:false, pinDepthTest:true, stemDepthTest:true`；`blockerAt` 邻域测试为 `shard`。
- 实时鼠标指货运残骸 A：`aim {picked:"obstacle", hitKind:"wreck", targetX:−26.65, targetY:5.63, targetZ:110.24}`，`prediction {kind:"wreck", range:107.31, impact:[−25.65, 5.75, 112.15]}`，`occluded:false`。
- 实时鼠标指岩石（实例 (227.9, 0.65, 8.45) sx 2.45）：`aim {picked:"obstacle", hitKind:"rock", yawDeg:88.45}`，`prediction {kind:"rock", range:217.73, impact:[225.23, 1.20, 7.44]}`，`blockerAt(岩石中心)="rock"`，`occluded:false`。
- 开阔沙地：`aim {picked:"ground"}`，`prediction {kind:"terrain", range:234.29}`，`occluded:false`。
- 深度遮挡：炮口指向晶柱（预测落点 [31.27, 8.99, 85.38]）后冻结模拟、相机移到晶柱背面 (56, g+8, 124) → `indicator {occluded:true, impactVisible:false}`；移到侧前方 (16, g+15, 104) → `occluded:false`（截图中仅露出晶柱轮廓外的部分环与图钉）。
- 开火（鼠标实时指晶柱）：`fire()` 后 120 ms `fx() = {kind:"player", progress:0, elapsed:0, tof:0.3231}`（0 帧出膛）；`lastShot {solver:"local-euler-240Hz", hit_kind:"shard", range:83.251, tof:0.3231, impact:[31.19, 8.99, 85.42]}`，与开火前预测 [31.27, 8.99, 85.38] 偏差 0.09 m；HUD `val-hit = 棱镜晶柱`、`val-solver = 本地 · local-euler-240Hz`。
- 试炼场回切：`obstacles {staticCount:0, cells:0, dynamic:2}`、`blockerAt(33,8,88)=null`，`prediction {kind:"terrain", range:164.89}`；切回沙漠恢复 159 / 1521 单元。
- 构建：`tsc --noEmit && vite build` 通过，`dist/assets/index-Cim6aNIb.js`（838.52 kB，gzip 225.93 kB）、`index-CFjvMhQV.css`（18.50 kB）。
- 交付截图（`renders/web_preview/`）：`desert_v7_01_aim_shard.png`（鼠标指晶柱：准星 + 贴面落点环/图钉 + 读数「遮挡 棱镜晶柱」）、`desert_v7_02_aim_wreck.png`（指残骸）、`desert_v7_03_aim_rock.png`（指岩石，读数「遮挡 岩石」）、`desert_v7_03b_aim_ground.png`（开阔沙地贴地环）、`desert_v7_04_occluded_backside.png`（晶柱背面视角：指示器被晶柱完全挡住）、`desert_v7_05_occluded_side.png`（侧前方：指示器仅露出轮廓外部分）、`desert_v7_05b_surface_marker_closeup.png`（贴面落点环近景）、`desert_v7_06_shard_live_mouse.png`（实时鼠标指晶柱）、`desert_v7_07_fire_at_shard.png`（开火：火控面板「本地 · local-euler-240Hz / 棱镜晶柱 / 83.3 m / 0.323 s」+ 曳光）。

### 8.8 v8 哔哩哔哩 Toy 上架

**A. 包体压缩（82.2 MB → 31.1 MB，≤ Toy 默认 50 MB 上限）**
- 贴图：新增 `web/scripts/optimize_textures_jpg.py`，把 `web/public/pbr/*_{Normal,ORM}.png`（21 张里的 16 张）与 `web/public/levels/desert/tex_*_{normal,orm,basecolor}.png`（12 张）转 JPEG：**Normal / ORM q=92 `subsampling=0`（4:4:4，不做色度抽样，法线 XYZ 与 ORM 三通道互不混叠）**，BaseColor q=90；分辨率不变（1024²/2048²）。高熵噪点法线图在 Pillow 12 上 `optimize/progressive` 会抛 `Suspension not allowed here`，脚本按 `optimize+progressive → optimize → progressive → 默认` 逐级回退。`prepare_web_textures.py` 同步改为直接输出 `.jpg`；`materials.ts`（`pbr/${set}_Normal.jpg|_ORM.jpg`）与 `desert.ts`（`tex_${key}_basecolor.jpg|_normal.jpg|_orm.jpg`）改引用。
  - pbr：27.2 MB → **11.3 MB**（BaseColor 2.18 + Normal 4.14 + ORM 4.95）；沙漠贴图：34.05 MB → **7.7 MB**（sand basecolor 7.15→0.87 MB、sand normal 7.07→0.75 MB）。
- 步兵减面：`blender/build_enemy_soldier.py` 新增 `DECIMATE_TO_TRIS = 68000`，在 Armature 修改器之前应用 `Decimate(COLLAPSE, use_collapse_triangulate)` → `TERMINATE` 后 `vertex_group_limit_total(4)` + `vertex_group_normalize_all`：**278,969 → 67,999 三角面，171,277 → 58,663 顶点**，6 段 Mixamo 动作重定向照旧烘焙；`enemy_soldier.glb` **13.83 MB → 5.05 MB**（9 名步兵整帧顶点量降 66%，利好手机端 WebView）。
- 最终 `web/dist`：**31.09 MB / 49 个文件**（ark9.glb 7.35 MB、enemy_soldier.glb 5.05 MB、最大贴图 1.51 MB、JS 839.34 kB gzip 226 kB、CSS 21.12 kB、`index.html` 14,420 B ≤ 1 MB）。

**B. Toy 容器（B 站 App WebView）触屏适配**
- `main.ts`：`controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE }`——`enablePan=false` 使单指 PAN 为空操作（不旋转视角），双指 = 捏合缩放 + 旋转。
- 指针事件（`pointerType === 'touch'` 分支，`activeTouches` / `primaryTouchId` / `touchUsed`）：单指按下 → 准星移到手指处并实时解算炮塔方位/仰角/弹道（**不进入 `viewDragging`，炮管不锁**）；拖动 → 准星跟随手指；抬起 → 保留准星与瞄准点（`pointerleave` 触屏忽略）；轻点（位移 ≤6 px 且 `dt < 550 ms`）→ `fireMain()`；第二根手指落下 → 取消轻点开火并忽略第二指的移动，交给 OrbitControls 做双指视角；首次触屏弹 toast「单指拖动移动准星瞄准 · 轻点开火 · 双指缩放/旋转视角」。
- `style.css`：`html,body { overscroll-behavior:none; -webkit-touch-callout:none; -webkit-tap-highlight-color:transparent }`；`#rotate-tip` 横屏提示仅在 `(orientation: portrait) and (pointer: coarse)` 显示；`@media (pointer: coarse)` 隐藏 `.act small` 键位提示；`@media (max-height: 560px)` 横屏手机布局（隐藏 `.telemetry` / `.firelog` / `.hint-bar` 与 `.top-meta .chip`，战斗条居中只留 3 项，方向键 48 px、动作栏 214 px 贴底）；`@media (max-width: 560px) and (orientation: portrait)` 竖屏布局（顶部 44 px 让出提示条、隐藏遥测/火控/顶栏 chip、战斗条收窄居中、隐藏键位提示）。`index.html` 新增 `<div id="rotate-tip">`。
- 资源全部相对路径：`dist/index.html` 仅 `./assets/index-*.js|css`、`./favicon.svg`、`./levels/desert/thumb_*.jpg`；`import.meta.env.BASE_URL='./'`，`baseUrl` 拼接 `models/ pbr/ levels/desert/`，可在 `/toy/<slug>/index.html` 子路径下直接运行。

**C. 上架工具与素材**
- `tools/toy/toy.exe`（官方 CLI v0.9.0，`https://boss.hdslb.com/toy-cli/toy/releases/v0.9.0/toy_windows_amd64.exe`，sha256 与官方 `.sha256` 一致）；`tools/toy/toy_doctor.py`（官方静态预检）：对 `web/dist` 运行 → `{"ok": true, "findings": []}`（0 error / 0 warn / 0 info）。
- `tools/make_toy_assets.py` → `toy/poster_1200x900.jpg`（1200×900，367 KB；立绘 `desert_01_key_visual.png` 裁 4:3 x∈[205,1741] + 底部渐变 + 「ARK-9「棱镜」 / 科幻主战坦克 · 赤漠棱镜战场」字标）与 `toy/icon_512.png`（512×512，327 KB；4K 主视觉裁方形）。

**D. 验收（无头 Edge + SwiftShader，经 `http://127.0.0.1:4188/toy/ark9-prism/index.html` 子路径托管，`_probe_toy.mjs`，验收后已清理）**
- 桌面 1440×810：boot 23.4 s，`level=desert, desertReady=true, solverMode=local-frontend, quality=high, ammo=24`，`indicator.predRange 262.6 m / 1.03 s / terrain / pinDepthTest=true`；`obstacles {159, 1521 cells, 2 dynamic}`；`perf: calls 781 / tris 1.90 M / textures 69 / skinned 6 / programs 68`；**0 个 404、0 个 pageerror**（控制台只有 3 条既有 Three.js 弃用/能力 warning）。
- 减面步兵近景（`toy_02_soldier_closeup.png`）：68k 面写实迷彩步兵奔跑持枪姿态、贴图/法线完好（1 号步兵 pos [-145.3,-4.6,195.7] 距坦克 243.7 m，相机 2.5 m 侧前方近景）。
- 移动端 844×390 @2x 触屏（`hasTouch/isMobile`，`matchMedia('(pointer: coarse)')=true`）：boot 15.2 s；`layout: telemetry display=none, dpad [10,287,164,380], action-bar [620,227,834,380]` 无重叠；**单指按下并拖动**：`viewDragging=false, pointerInside=true`，`turretYaw −0.0064 → −0.0173 → −0.6968 rad`，`predRange 261.6 → 15.3 m`，相机位移 0.055 m（不转视角）；**拖动后松手不开火**（ammo 24→24，shots 0）；**轻点开火**：`ammo 24 → 23, shots 0 → 1, lastShot {range 16.50, hit_kind:"terrain", solver:"local-euler-240Hz"}`；**双指捏合**：相机距离 `12.02 → 4.49 m`（zoom），ammo 不变；**竖屏 390×844**：`#rotate-tip display=block`，`dpad [6,746,134,830]` / `action-bar [188,663,384,830]` 并排不重叠。
- 截图（`renders/web_preview/`）：`toy_01_desktop_desert.png`（桌面版默认进沙漠）、`toy_02_soldier_closeup.png`（减面步兵近景）、`toy_03_mobile_landscape_before.png`（横屏手机初始）、`toy_04_mobile_landscape_aim.png`（单指拖动瞄准：准星 + 「炮塔 −40° · 仰角 −4.9° · 落点 17 m」+ 落点环）、`toy_05_mobile_portrait.png`（竖屏：顶部横屏提示 + 精简 HUD）。

### 8.9 v9 履带与机械悬挂重设计

需求：「重新设计履带，让它能够在起伏地面以及障碍物上行进，要求有机械悬挂形变」。本轮只改 Web 运行时（`web/src/tank.ts` 重写行走系、`web/src/obstacles.ts` 新增支撑探测、`web/src/main.ts` 新增 2 个调试钩子）；`.blend` 与 `ark9.glb` 未动——继续使用模型自带的 74 节链节、7 负重轮（r=0.31）、诱导轮（r=0.292 @ y0.56/z2.95）、主动轮（r=0.332 @ y0.56/z−2.95）、4 托带轮（r=0.108）与 `RIG_Susp_Carrier_* → ARK9_SUSP_ARM_* / ARK9_AXLE_* / ARK9_WHEEL_*` 节点层级。敌方 LOD 坦（`simple` 模式）仍走原四点地形采样，不受影响。

**A. 机械悬挂（14 轮独立摆臂 + 车身三点弹簧阻尼）**
- 每个 `RIG_Susp_Carrier_*` 上移挂到新建摆臂枢轴 `Group`：枢轴位于轮心后方 0.33 m（`lz−0.33`）、`carrier.position=(0,0,0.33)`，`optimizePlayer` 合并静态件时排除这些枢轴。
- 行程：`SUSP_BUMP=0.16 m`（上跳）/ `SUSP_DROOP=0.16 m`（下垂）；摆臂角 `a = −asin(clamp(c/0.33))`，轮心 `cy = 0.36 + c`、`cz = lz − 0.33 + 0.33·cos a`（圆弧偏移，压缩时轮心略向后上方收）。
- 每帧 `updateSuspension(dt)`：14 个轮位 `sampleSupport = max(groundAt, climbableTopAt)` → 正规方程闭式解最小二乘平面目标 `(yT, pT, rT)`（pitch/roll 限 ±0.55 rad）→ 硬限位：任一轮超过上跳行程整车上抬 `emax` → 对 `(pos.y, tiltPitch, tiltRoll)` 做弹簧-阻尼积分（垂向 ω=11 / ζ=0.52；俯仰与侧倾 ω=10 / ζ=0.58）→ `applySuspensionPose()` 逐轮求 `cRaw`、`c = clamp(cRaw, −0.16, 0.16)`、`contact = cRaw ≤ 0.16+0.006`、写枢轴 `rotation.x` 与 `cy/cz`。

**B. 自适应履带闭合环（每侧 74 节，名义节距 0.1888 m → 名义环长 13.9712 m）**
- `buildLoop()`：诱导轮弧（包角半径 0.345）→ 8 段下公切线（诱导轮↔轮1、轮1↔轮2 … 轮7↔主动轮）+ 7 段负重轮底包弧（r=0.31）→ 主动轮弧（0.385）→ 上支直线；切线点与包角全部由当前 `cy/cz` 解析求出（`circleTangent`），轮位/压缩一变履带形状随之变化。
- `pushBottomSegment()`：下支每段按 ~0.085 m 采样，`trackGroundLocalY()` 在履带板宽 ±0.24 m 两点取较高支撑，把履带顶到沙面/矮岩上；单点抬升上限 `DRAPE_MAX=0.14 m`（否则孤立岩肩会让环长涨出张紧器行程）。
- `refreshTrack()`：诱导轮张紧器 `idlerDz ∈ [−0.16, +0.22]`，最多 2 次迭代 `idlerDz += (L_nom − L)·0.5` 使环长回到名义值，诱导轮节点 `position.z = baseZ + idlerDz`。
- `applyTrackLinks()`：链节按 `(dist + i·L/74) mod L` 等弧长重采样到新环（`pointAt` 二分查找 + 末段闭合边），切线角 `θ = atan2(Δy, Δz)` 定姿态 `q = Rx(π − θ)`；链节子网格已合并为 InstancedMesh，逐节写实例矩阵。左右履带弧长 `dist` 用差速轮速 `vL = v + ω·0.9`、`vR = v − ω·0.9` 积分（原地转向履带反向走），负重轮/主动轮/诱导轮/托带轮按各自半径 `rotateX` 滚转。静止且压缩量不再变化（阈值 4e-4 m）时跳过重建。

**C. 障碍物与地形支撑（`obstacles.ts` / `tank.ts`）**
- `obstacles.ts` 新增：`rockCells: Set<number>`（`setStaticColliders` 时对 `kind='rock'` 建索引）、`obstacleTopAt(x,z,fromY,groundY)`（自 `fromY` 向下探测最高障碍面，返回 `{y, kind, collider}`）、`climbableTopAt(x,z,fromY,groundY,maxRise)`（只统计 `kind='rock'` 且 `hit.y − groundY ≤ maxRise` 的顶面；非岩石单元直接跳过）。
- `ROCK_CLIMB_MAX = 0.8 m`：顶面高出地面 ≤0.8 m 的砂岩矮岩是**可翻越障碍**（负重轮上跳 → 硬限位抬起车体 → 履带沿岩面弯折 → 越过）；>0.8 m 的岩石、货运残骸、棱镜晶柱、台地是**不可翻越障碍**——车体 12 个轮廓探针 `blockedAt` 检测，撞挡后 `speed=0`，斜向撞击时只接受真正产生位移的单轴滑动分量并 `speed *= 0.86`。
  - 调参记录：初版阈值 1.2 m + 无垂坠上限时，1.04 m 巨石会被开上去——车体前悬（诱导轮）视觉穿进岩石，且下支履带被岩肩顶起使环长 13.97 → 15.87 m（张紧器打满仍 +13%，链节节距被拉大 13%）。收紧到 0.8 m 并加 `DRAPE_MAX=0.14` 后：越障时环长最大 14.10 m（+0.9%，张紧器 −0.16 打满吸收），越过后回落到 13.9715 m。
- 调试钩子：`__ARK9__.suspension()`（= `tank.getSuspensionDebug()`，含 `wheels[].comp/contact/support/cy`、`contactCount`、`compMin/compMax`、`heaveY/Vel`、`pitchDeg/rollDeg/Vel`、`idlerDz`、`loopLen`、`loopN`、`loopPartsL`（诱导轮弧/下支/主动轮弧/上支 4 段累计弧长）、`linkSampleL`）；`__ARK9__.climbRocks()`（沙漠中 `rise ∈ [0.3, 0.9]` 的岩石碰撞体，按离出生点距离排序取前 24）。

**D. 验收（`web/_probe_susp.mjs` → `web/_probe_susp.log`；无头 Edge + SwiftShader，1440×810，`?level=desert`，boot 18.0 s，`errors=[]`）**

| 场景 | 实测数值 |
|---|---|
| 出生点（沙丘，带 HUD） | pos (0, 2.862, 0) / ground 2.872，pitch −2.49° / roll +2.49°，14 轮接触，comp ∈ [−0.0033, +0.0024]，idlerDz [−0.0771, −0.0779]，loopLen [13.9729, 13.9732] |
| 试炼场平地静置 | pitch/roll = 0，comp 全 0，14 轮接触，idlerDz −0.0729，loopLen 13.9729 / 13.9729（张紧器把履带收到名义长度） |
| 平地直行（0.8 油门 × 90 帧） | speed 4.96 m/s，z 0 → 4.919；底支链节 (x −0.9, y 0.05, z −0.944) 朝向 (0, 0, −1)，主动轮包弧处 (0, 0.615, −0.789) 朝向随弧面转动 |
| 沙丘侧坡 (14, 10) 坡度 0.11 | roll −6.353° / pitch −0.328°，14 轮全接触，comp −0.0021…+0.0120（各轮随坡面高低不同），idlerDz [−0.0892, −0.0992]，loopLen 13.9734 / 13.9730 |
| 沙丘上行驶 2.5 s（0.55 油门） | heaveY 2.526 → 2.597，pitch −0.328° → −0.842°，roll −6.353° → −5.635°，idlerDz −0.0903 → −0.0848（张紧器随地形起伏微调），全程 14 轮接触 |
| 矮岩翻越（岩 (−26.79, −54.91)，rise 0.52 / rx 0.53 / rz 0.34；左履带对正岩心） | 前轮爬上岩肩即触发：compMax **0.16**（上跳打满）、compMin −0.0031、13 轮接触、pitch −0.80° / roll +0.34°、heave 0.90；idlerDz [−0.16（张紧器打满）, −0.0746]，loopLen [14.0978 (+0.9%), 13.9712]，loopPartsL [1.077 诱导轮弧, 7.208 下支, 8.358 主动轮弧, 14.098 上支] |
| 越过矮岩全过程（0.5 油门 5 s，继续前进） | relZ −2.54 → +11.98（**通过**）；车体 heaveY 0.90 → 1.20（+0.26 m 抬升）→ 0.99 回落；pitch −2.96° → +0.86° 后回稳；compMax 0.1467 / compMin −0.16（四轮依次承担）；越过后 14 轮全接触，idlerDz −0.0732，loopLen 13.9715 / 13.9715 |
| 不可翻越障碍（棱镜晶柱 A，中心 z=88） | 车体停在 z=81.10（距晶柱 6.9 m），撞挡后 30 帧起 `speed=0` 并保持 |
| 性能 | `tank.update()` 平均 **0.751 ms**（连续 240 次，含转向与履带重建）；整帧 calls 726 / tris 2.09 M（SwiftShader 软光栅 0.62 fps，仅作记录；boot 784 calls / 1.90 M tris / 0.80 fps） |
| 构建 | `tsc --noEmit` 0 错；`dist/assets/index-UOIYcdbm.js` 849.26 kB（gzip 229.59 kB）、`index-BkaYY7yA.css` 21.12 kB |

- 证据截图（`renders/web_preview/`，02 起全部隐藏 HUD）：`susp_01_boot_rear.png`（沙漠出生点车后默认视角，带 HUD，车体随沙丘俯仰/侧倾）、`susp_02_trial_flat_side.png`（试炼场纯平基准：14 轮贴地、履带平直）、`susp_03_trial_drive_side.png`（平地行驶：链节沿环前移、主动轮包弧）、`susp_04_dune_slope_side.png` + `susp_04b_dune_slope_rear.png`（沙丘侧坡，车后视角可见左右履带落在不同高度、车体侧倾 6.35°）、`susp_05_dune_drive_side.png`（沙丘行驶）、`susp_06_rock_climb_side.png`（爬岩侧侧视：车头第 1 负重轮抬上矮岩、履带绕过岩面）、`susp_07_rock_climb_closeup.png`（爬岩侧近景：前轮上跳 + 诱导轮/前段履带包覆岩石）、`susp_08_after_rock_cross.png`（越过后复位）、`susp_09_blocked_by_shard.png`（被棱镜晶柱挡停）。
- 说明：`_probe_susp.mjs` / `_probe_susp.log` 为验收探针与结果日志（保留作回归依据）；`tools/_tmp/loop_bottom_math.mjs` 为下支解析链长度的复算脚本（排查环长增量来源用）。

### 8.10 v10 弹药建模 · 炮口激波/硝烟 · 制退器喷流 · 雷达常转 · 无人机放飞 · 履带轨迹 · 机枪子弹

需求（7 项）：① 主炮炮弹建模 ② 开火时炮口激波与烟雾 ③ 炮口制退效果 ④ 让雷达转起来 ⑤ 无人机放飞（先垂直弹出 → 展开机翼 → 飞行）并建模 ⑥ 履带轨迹 ⑦ 机枪子弹建模。全部为程序化几何/贴图，未新增外部素材；`.blend` / `ark9.glb` 未改动。

**A. 主炮炮弹 3D 模型（`effects.ts`）**
- `makeShellGroup(kind)`：+Z 为飞行方向、总长 1.08 m、口径半径 0.078 m；`LatheGeometry` 16 点母线旋转体（船尾收敛段 + 弹带 + 圆柱弹体 + 尖拱风帽）+ 4 片 `BoxGeometry` 尾翼 + `TorusGeometry` 弹带铜环 + `TorusGeometry` 曳光示踪环 + 尾部示踪发光球（玩家 0xffb45c / 敌方 0xff5a2c 加法混合）= 8 个子对象；材质 `FX_ShellBody`（metalness 0.94 / roughness 0.32）。
- 对象池 `shellPool{player[], enemy[]}`：`acquireShell(kind)` 取出、`releaseShell(shell, kind)` 归还（落地 / 取消 / `clearAll` 均归还）；`ActiveShot.shell` 逐帧写 `samples[i0]→samples[i1]` 插值位置，四元数 `setFromUnitVectors(Z_AXIS, 弹道切线)` 跟随弹道俯仰。
- 辉光头缩小为贴身示踪光：初始 0.62 m（敌 0.52 m）、随射程 `min(5.5, base + 0.0024·dist)`；飞行点光 35 cd（敌 26 cd）/ 距离 30 m（调参记录：原 240/180 cd · 46 m 把沙漠地面打出直径 >10 m 的白斑并将弹体冲成一片白；现地面只留一圈暖色光斑，钢蓝弹体与铜弹带清晰可读）。
- 实测：`lastShell {kind:"player", pos [−1.44, 5.02, 41.95], dir [−0.032, 0.0035, 0.999], childCount 8}`；补拍 `_probe_v10_shell.log`：`{kind:"player", pos [−0.20, 4.93, 24.83], childCount 8}`，boot 19.98 s，0 错误。

**B. 炮口激波 + 硝烟 + 制退器喷流（`effects.ts` `muzzleFlash(pos, dir, brake)`）**
- 激波环：`acquireShockRing` 池（RingGeometry 0.78–1.0 细环 + 加法混合）垂直炮膛轴线 ×2：主环 0.28 → 1.9 m / 0.20 s / 峰值不透明 0.8；内环 0.16 → 1.15 m / 0.30 s / 0.42；扩张 `e = 1−(1−t)^4`、不透明度 `peak·(1−t)^1.6`。
- 前推激波锥：`acquireCone` 池 `{life 0.16, sx 0.85, sy 0.36, grow 1.8}`（0.7→2.3 倍：底半径 0.33→1.07 m、长 1.13→3.7 m）。（初版主环 1.0→6.2 m、激波锥 sx 2.7 过大——直径 12 m 的白环会盖住坦克并出现在其他截图前景；已按 140 mm 口径收紧到现尺寸。）
- 硝烟：高速径向烟团 `dn(12)` + 滞留烟幕 `dn(5)`；原有炮口焰 sprite / 焰锥保留。
- 制退器：`TankRig.getBrakeInfo()` 从 `gunRecoil.matrixWorld` 求制退器中心（局部 z=6.74）与 left/right/back/forward 四向（实测 center [−0.316, 4.828, 7.504]、left [−0.999, −0.045, −0.031]、right [0.999, 0.045, 0.031]、back [0.031, −0.008, −0.999]、forward [−0.031, 0.008, 0.999]、口径 0.13）；每侧：侧喷闪光 + 暖色光晕 + 侧向激波环（0.18→1.0 m）+ 侧向激波锥（sx 0.36 / sy 0.34 / grow 1.2）+ 侧向烟柱 `dn(6)`（初速 12–25 m/s 沿侧向喷出）；后向泄流闪光 + 后向烟 `dn(5)`；`stats.brakeJets` 每侧 +1；主炮后坐 0.32 m 仍由 `tank.triggerRecoil()` 驱动。
- 实测（`A.fire()` 同步调用前后 + 第 1/2 帧，`fxscale=0.08`）：`shotsSpawned 4→5`、`shellsSpawned 4→5`、`shocksSpawned 2→6`（主环 2 + 每侧 1 环共 2×2）、`brakeJets 0→2`；第 1 帧（t≈0.032 s）`shots 3 / shells 3 / shockRings 4 / cones 4 / particles 364`，第 2 帧 `shots 3 / shells 3 / shockRings 4 / cones 4 / particles 364`；默认车后视角帧 `shots 4 / shells 4 / shockRings 4 / cones 4 / particles 372`。

**C. 雷达常转（`tank.ts`）**
- 新增字段 `radarAngle / radarSpinRate`，update 中无条件 `radarSpinRate = 1.15 + deploy·0.95`（rad/s），`radarAngle` 累加后写 `RIG_Mast_Spin.rotation.y`（原实现仅在 deploy>0.05 时旋转）。`getRadarDebug()` 返回 `{hasNode, angle, rate}`。
- 实测：`hasNode true`，3 帧 `angle 4.296 → 5.676`（Δ1.38 rad；帧间隔 0.4 s × 1.15 = 0.46 rad/帧 ✓）；行军 `rateIdle 1.15`，展开战斗姿态后 `rateCombat 2.10`（`deploy=1`）。

**D. 无人机（`drone.ts` `DroneSquad`；`tank.ts` / `main.ts` 接入）**
- 节点：`RIG_Drone_D01..06` 保持独立（`optimizePlayer` 的 `dynTurret` 排除集合加入这 6 个节点，不并入炮塔静态合并，+24 draw call）；`dronePodCount / getDronePodWorld / setDronePodVisible / getDronePodObject` 供生成时定位、放飞时隐藏弹射管模型、回收时复位。
- 模型 `buildDroneModel(mats)`（总长 0.64 m，展开翼展 ≈1.04 m，+Z 为机头）：六棱柱隐身机身 + 尖拱机头 + 机头下光电玻璃球与青色镜头 + 背部脊线 + 双进气道 + 橙色识别条 + 通信天线 + V 型双垂尾（灰 + 橙尖）+ 尾喷口与橙色内芯；`ExtrudeGeometry` 后掠主翼 + 枪灰前缘条 + 翼尖小翼 + 橙带 + 青色航行灯 + 挂架 + 倾转短舱（筒体 + 环 + 桨毂 + 3 叶桨 + 加法混合桨盘模糊，不透明度上限 0.085、色 0x86b8dd）；左翼组 `scale.x = −1` 镜像；材质从 GLB 的 `ARK9_DRONE_D0x` 节点按材质名收集（Armor_CeramicWhite / TitaniumGrey / Metal_Gunmetal / Metal_Structure / Accent_Orange / Emission_Cyan / Emission_Orange / Glass_Optics），缺失回退标准材质。
- 状态机与时间线（实测 `droneTick(0.05)` 子步）：
  - `eject` 0.62 s：气压弹射升高 1.85 m（`1−(1−u)^2.4`），转子 0→255 rad/s，起飞扬尘 `effects.dust`；
  - `unfold` 0.50 s：机翼由后掠 1.22 rad 展开到上反 0.06 rad，同时再升 0.42 m；
  - `transition` 0.72 s：短舱倾转 `tilt −π/2 → −0.10`，前进加速 0→15 m/s，爬向 10.5 m；
  - `cruise` 34 s：绕车 `ORBIT_R = 17 m` 盘旋（pod 奇偶决定顺/逆时针），坡度 `clamp(−yawRate·0.5, ±0.6)`、俯仰 `−vy·0.07−0.02`，每 1.9 s 续播 `droneFly`；
  - `retire` 3.2 s：斜上加速离场 → 隐藏机体、`setDronePodVisible(pod, true)` 复位弹射管。
  - 实测取样：放飞瞬间 `podsVisible [false,true,true,true,true,true]`（pod0 占用）、`{pod 0, state 'eject', pos [−0.306, 4.776, −1.415], height 1.914, wingOpen 0, tilt −1.571, rotorSpeed 0}`；状态段 `eject t 0.05…0.40 → unfold 0.65…0.80 → transition 1.20…1.60 → cruise 1.95…35.60 → retire 35.95…39.00 → 39.20 回收`；结束 `active 0, podsFree 6`，`podsEnd [true×6]`。
  - 分阶段截图取样：`eject` t=0.3 h 3.385 rpm 79.8；`unfold` t=0.24 wing 0.47 rpm 243.1 h 4.07；`transition` t=0.4 wing 1 tilt −0.713 h 5.421；`cruise` t=2.2 r 15.209 h 10.286 bank −0.573 pos [1.502, 13.148, −15.135]；`cruise` 近景 t=3.3 r 16.35 h 10.445 bank −0.492 pos [−13.229, 13.307, −9.608]。
- 入口：`KeyB` / `[data-action="drone"]` → `launchDrone()`；`pod<0` 时 toast「无人机全部在空中」；HUD 按钮副标签 `B · n/6`；音效 `droneLaunch`（气动弹射）/ `droneFly`（双转子啸叫 + 桨叶拍击）。

**E. 履带轨迹（`trackmarks.ts` `TrackMarks`）**
- 两条贴地压痕带（左 −0.9 / 右 +0.9，`HALF_W = 0.30 m`，`Y_OFFSET = 0.045 m`），环形缓冲 `MAX_POINTS = 420`/侧（≈134 m/侧）、采样间距 `SAMPLE_DIST = 0.32 m`、`JUMP_DIST = 6 m`（瞬移断链）、保持 `HOLD_T = 30 s` + `FADE_T = 15 s` 线性淡出；`MeshBasicMaterial`（transparent / depthWrite false / vertexColors / polygonOffset −3 / DoubleSide / fog）。
- 程序化 Canvas 人字纹 128²（RepeatWrapping，每 0.5 m 重复一次：胶带横向渐变 + 每 32 px 一组 V 形深压痕 + 齿间压实高光）；RGBA 顶点色 `r 0.24 / g 0.17 / b 0.11 / a 0.62`，每帧按 `age > HOLD_T` 逐点评分淡化 alpha。
- 低帧率补点：单帧位移 d ≥ 0.32 m 时沿本帧位移线段等距补点（每点 0.32 m，`s.last` 推进到最后一个补点，余量留到下一帧），弯道按段切线方向生成侧向法线；修复了初版补点直接用实时 `s.last` 叠加导致轨迹越过车体的 bug（`trackEnd.last` 曾跑到车前 8 m 并触发 6 m 断链，现稳定落在车体正后方 ≤0.3 m）。
- 仅 `|speed| > 0.22 || |yawRate| > 0.1` 时发射；静止清 `last`（重新起步接新链）；`reset()` 清空（切关卡 / 复位调用）。
- 实测（`KeyW` 5 帧 → `KeyD` 4 帧，dtSim=0.4 s）：`trackMid emitted 38，L/R 各 19 点 / 108 索引，last L (−0.9, 3.08, 6.19) / R (0.9, 3.12, 6.19)，tank (0, 3.08, 6.25) speed 6.2 m/s`；`trackEnd emitted 99，L 46 点 / 270 索引 last (−4.92, 3.13, 13.31)，R 53 点 / 312 索引 last (−4.34, 3.16, 15.05)，tank (−4.78, 3.14, 14.27) yaw −1.131 rad`（右转外侧的 R 履带行程更长 → 采样点比 L 多 7 个）；`resetCheck` 后 `resets 1, points 0`。

**F. 机枪子弹建模（`effects.ts`）**
- `makeBulletGroup()`：30 mm 弹长 0.17 m（黄铜弹壳 `FX_BulletBody` + 弹头锥 + 尾部曳光发光球，发光材质每发独立设色以区分玩家/敌方）；对象池 `bulletPool` 上限 72，`MgTracer.mesh` 逐帧随速度移动，结束 `releaseBullet`。
- 实测：`mgTracers 36 / bullets 36 / bulletCount 36`（含敌方步枪曳光同池），离坦克最近的玩家子弹 `(0.68, 5.20, 10.03)`。

**G. 调试钩子（`__ARK9__` 新增）**：`launchDrone()`、`droneTick(dt)`（冻结状态下以 0.05 s 子步手动推进无人机，最多 800 步）、`drones()`、`trackMarks()`、`radar()`、`brake()`、`fxDebug()`（shots / shells / shockRings / cones / particles / mgTracers / bullets / lastShell / stats）、`fxClear()`、`podsVisible()`。

**H. 无头验收（`web/_probe_v10.mjs` → `web/_probe_v10.log`；Edge + SwiftShader，1440×810，`?level=desert&fxscale=0.08`，boot 20.65 s，`errors=[]`）**

| 场景 | 实测数值 |
|---|---|
| 雷达 | hasNode true；angle 4.296 → 5.676（3 帧 Δ1.38 rad）；rateIdle 1.15 / rateCombat 2.10（deploy 1） |
| 主炮开火（同步） | stats `shotsSpawned 4→5 / shellsSpawned 4→5 / shocksSpawned 2→6 / brakeJets 0→2`；第 1 帧 `shots 3 / shells 3 / shockRings 4 / cones 4 / particles 364` |
| 炮弹模型 | `lastShell {kind:"player", pos [−1.44, 5.02, 41.95], dir [−0.032, 0.0035, 0.999], childCount 8}`；补拍 `{pos [−0.20, 4.93, 24.83], childCount 8}` |
| 机枪子弹 | `mgTracers 36 / bullets 36`；玩家最近弹 `(0.68, 5.20, 10.03)` |
| 无人机时间线 | podsBefore 6×true → afterLaunch `[false,true×5]`；eject 0.05–0.40 → unfold 0.65–0.80 → transition 1.20–1.60 → cruise 1.95–35.60 → retire 35.95–39.00 → 39.20 回收；end `active 0 / podsFree 6 / pods 6×true` |
| 无人机截图取样 | eject h 3.385 rpm 79.8；unfold wing 0.47 rpm 243.1；transition tilt −0.713 h 5.421；cruise r 15.209 h 10.286 bank −0.573；cruiseClose r 16.35 h 10.445 bank −0.492 |
| 履带轨迹 | trackMid emitted 38、L/R 19 点 108 索引；trackEnd emitted 99、L 46 点 / R 53 点（270 / 312 索引）；reset 后 points 0 |
| 复位（切试炼场） | `tm.resets 1 / points 0`；`drones active 0 / podsFree 6 / launched 2`；`pods 6×true` |
| 性能 | calls 757、tris 1,356,149、programs 74、meshes 555 / visible 413（SwiftShader 0.61 fps，仅作记录；v9 同场景 calls 726） |
| 构建 | `tsc --noEmit` 0 错；终版 `dist/assets/index-wv66iWCX.js` 905.00 kB（gzip 246.78 kB）、`index-BkaYY7yA.css` 21.12 kB |

- 证据截图（`renders/web_preview/`）：`v10_00_boot_hud.png`（带 HUD 首屏：动作栏新增「无人机 B · 6/6」、键位条新增 `B 无人机放飞`）、`v10_01_muzzle_shock_brake.png`（炮口左前上方 7.6 m：激波环 + 激波锥 + 制退器侧向喷流）、`v10_01b_muzzle_gameplay_cam.png`（默认车后视角开火瞬间：炮口闪光 + 激波环 + 硝烟，画面内可见敌坦、残骸与棱镜晶柱）、`v10_02_muzzle_smoke_brake.png`（11.7 m 远：硝烟与制退器烟柱展开）、`v10_03_shell_model.png`（炮弹近景：钢蓝弹体 + 铜弹带 + 4 尾翼 + 尖拱风帽 + 曳光尾）、`v10_03b_shell_in_flight.png`（飞行中景：光束尾迹 + 地面暖色光斑）、`v10_04_mg_bullet_model.png`（30 mm 子弹连发近景）、`v10_05_drone_eject.png`（弹射：折叠翼刚出弹射管，坦克炮塔在前景）、`v10_06_drone_unfold.png`（机翼展开中 wingOpen 0.47）、`v10_07_drone_transition.png`（短舱倾转前飞 tilt −0.713）、`v10_08_drone_cruise.png`（车后上方远景：坦克 + 空中巡航无人机同框）、`v10_08b_drone_cruise_closeup.png`（巡航近景：三角翼 + 橙色翼尖带 + 双垂尾 + 倾转短舱与三叶桨盘）、`v10_09_track_marks.png`（车后上方俯拍：两条人字纹履带压痕沿右弯弧线延伸）、`v10_09b_track_marks_closeup.png`（贴地近景：履齿 V 形压痕与人字纹细节）。
- 说明：`v10_03*.png` 由 `_probe_v10_shell.mjs`（`_probe_v10_shell.log`）在终版构建上补拍；其余截图由主探针在上一构建 `index-ClJ_XBQl.js` 上拍摄——两次构建仅差飞行中炮弹的点光强度 110→35 cd 与辉光头 0.95→0.62 m（开火激波/制退/无人机/履带/机枪逻辑完全相同）。

### 8.11 v11 主动防御实弹拦截 · 雷达联动 · 无人机舱盖弹射 · 气动激波 · 真实光影 · 画质细分 · 小地图 / Echo / 转向灯 · 科幻 HUD

本轮 11 项需求全部为前端逻辑、程序化几何与着色器改动，**未改动 `.blend`、`ark9.glb` 与 PBR 贴图**。新增 `src/minimap.ts`、`src/volumetric.ts`；重写 `src/aps.ts`；扩展 `src/effects.ts`、`src/drone.ts`、`src/tank.ts`、`src/tank_opt.ts`、`src/trackmarks.ts`、`src/terrain.ts`、`src/main.ts`、`index.html`、`style.css`。

#### ① 主动防御：真实拦截弹发射 + 真实弹道拦截（`aps.ts` / `effects.ts` / `tank.ts`）

- **发射装置**：炮塔左右颊 `RIG_APS_Launcher_L / R` 各一座双联装发射器，共 4 管 `L0 / L1 / R0 / R1`（`TUBES_PER_SIDE = 2`）。每管挂一枚可见拦截弹网格 `tube.round`（`roundVisible` 同时控制可见性）；`launch()` 后该管 `loaded=false`、`roundVisible=false`、`reload=3.0 s`，**管内为空**，倒计时结束自动再装填并重新出现拦截弹。
- **拦截弹运动学**：出管 `APS_V0 = 185 m/s`（电磁弹射），二次阻力 `APS_DRAG_K = 4.3e-4 1/m`（按 m≈1.7 kg、A≈π·0.035² m²、Cd 0.32、ρ 1.18 估算），可用过载 `APS_MAX_ACCEL = 260 m/s²`（≈26 g），子步长 `SUBSTEP = 1/240 s`，云台俯仰限位 `GIMBAL_MIN_EL = −0.22 … GIMBAL_MAX_EL = 1.45 rad`。
- **拦截解算** `solveIntercept(p0, v0, tp, tv, remaining)`：来袭弹到达弹道 `targetAt(τ) = tp + tv·τ − ½gτ²ŷ`；拦截弹射程解析式 `interceptReach(T) = ln(1 + k·v0·T)/k`、`interceptGap(T) = interceptReach(T) − |targetAt(T) + ½gT²ŷ − p0|`；在 `[0, tMax]` 上 `SCAN=48` 段均匀扫描找到**第一个** `gap ≥ 0` 的区间，再做 24 次二分求该区间内**最早正根**，返回 `{ok, dir, t, point, fromTank}`。
  - **修复（关键）**：旧实现扫描前有 `if (interceptGap(tMax) < 0) return 'too-late'` 的提前返回——对“掠过型”交汇（gap 在区间内已两次变号、末端又 < 0）会误判 too-late 导致拦截弹空放；删除该早退后，本来失败的用例（如 p0=(1.5,5,0)、tp=(38.4,3.6,70.4)、tv=(−115.52,1.69,−224.57)、rem=1.08）返回 `ok / t=0.182 s / point (17.3, 3.7, 29.5)`（`_probe_v11_solve.mjs` 纯函数核对：用例 a `t=0.26, pt (23.8,3.8,42.0)`；e `t=0.363, pt (−42,2.9,49.8)`）。
  - 制导重解窗口：每个子步用 `solveIntercept(it.pos, speed, tp, tv, rem + 0.02)`（旧传 `rem+1`，窗口过大时偶发解到后面的根而抖动）；求解失败改朝目标当前位置。
- **地形净空（防扎沙）**：`interceptClear(p0, pt, clearance)` —— 交汇点须高于 `groundAt(x,z) + clearance`，且发射管→交汇点连线 14 段采样每点 `y ≥ groundAt + 0.3`；`solveFromTube` 追加约束：`fromTank < 6 || t < 0.06 → 'too-close'`、`!interceptClear(tubePos, point, 0.8) → 'terrain'`；制导段若期望交汇点低于地面 +0.6 m 则不再下压，期望方向 `y < 0.06` 且正前方 6 m 低于 `groundAt + 0.9` 时叠加抬头分量。
- **交战常量**：`ENGAGE_RANGE = 110 m`（预警/威胁归一化）、`MAX_INTERCEPT_RANGE = 62 m`（拦截点最远距车）、`cooldownTime = 0.9 s`（发射间隔）、`KILL_RADIUS = 2.6 m`（近炸引信）、`MAX_FLIGHT = 4.2 s`、`RELOAD_TIME = 3.0 s`；超时 / 过慢 / 擦地回收写入 `lastMiss {reason: 'timeout' | 'slow' | 'ground', age, pos, closest, target, targetAlive}`。
- **命中处理** `onIntercept`：`effects.airBurst(pos)`（2.2→10.5 m 闪光 + 1.6→6.5 m 燃气光晕 + 2→13.5 m 激波环 + 20 火花 + 4 烟 + 点光 700 cd / 52 m / 0.24 s）+ `effects.debrisBurst(pos, −v̂, 16, 24, 0.95)` + 撤除来袭弹 + `enemyTanks.notifyIntercepted(shellId)`（发射敌坦转入 `suppressed` 3.6 s = 紧急倒车 110 m 并切侧翼，冷却 ≥ 3.0 s）+ `sound.play('aps')`。
- **发射瞬间** `effects.apsLaunchFx(pos, dir)`：管口闪光 sprite（0.55→1.5 m）+ 燃气光晕 + `debrisBurst(p, d, 12, 17, 0.62)`（12 枚 3D 金属碎屑，受重力 + 自旋 + 反弹）+ 激波前缘 `E = 1.6e5 J` + 点光；`stats.apsLaunches`、`stats.debrisSpawned`、`stats.blastFrontsSpawned` 计数。
- **云台预瞄**：`gimbal.root` 世界方向每帧对齐 `solveFromTube` 结果（无解时指向威胁当前位置，无威胁回前向待机位），发射时 `recoil` 后坐。

| 验收项 | 实测（`_probe_v11.log`，高画质全量探针；`_probe_v11_aps_rel.mjs` 10 轮可靠性） |
| --- | --- |
| 首次发射 | step 50（t 0.833 s）`launched 1`；发射管 `L0 Lv / L1 Lv / R0 RELOAD(PENDING) reload 3 s / R1 Lv`；拦截弹 `age 0, pos (1.19, 5.06, 0.36), speed 185 m/s, plannedT 0.192` |
| 飞行中段 | step 56（age 0.10 s）`pos (10.04, 4.36, 16.5) speed 183.6 m/s closest 36.68 plannedT 0.192`；`threat 0.463`、`radar.rate 2.63` |
| 拦截结果 | step 61：`intercepted 1 / launched 1 / misses 0`；命中点 `(17.003, 3.741, 29.190)`、`flight 0.179 s`、`dist 4.51 m`、`shellId 3`；`tubes L0:Lv L1:Lv R0:RELOAD R1:Lv`；`apsRender.fx {apsLaunches 2, debrisSpawned 40, debrisNow 28, blastsNow 1}` |
| 雷达联动 | 威胁 0 → 0.235（发射）→ 0.463 → 0.652（命中）；`radar.rate` **1.15 → 1.47 → 2.63 → 4.24 rad/s** |
| 10 轮可靠性（reset + forceEnemyFire，420 步 @60 Hz） | **10/10 轮 `misses = 0`**；launched/intercepted = 2/2, 2/2, 2/2, 1/1, 1/1, 1/1, 1/1, 1/1, 1/1, 2/1（末轮第 2 发仍在飞）；`plannedT` 0.07–0.21 s、`last.flight` 0.13–0.19 s、`last.dist` 1.8–5.6 m |
| 修复前对照 | 多轮出现 `lastMiss.reason 'ground'`（拦截弹追低飞来弹俯冲入沙：age 0.15 s、closest 11.95 m）→ 加 `interceptClear` + 俯冲保护后全部消失 |
| 发射瞬间画面数据（`apsLaunchShot`，R 侧） | step 66：`launcherPos (1.09, 5.08, −0.16)`、`launcherFwd (−0.697, −0.043, 0.716)`、`tubes [L0:Lv, L1:Lv, R0:RELOAD x:3, R1:Lv]`、`interceptor {age 0, pos (0.65, 5.05, 0.18), speed 185}`、`fx {apsLaunches 3, debrisSpawned 52, debrisNow 12, blastsNow 1, particles 104}`、`radar {rate 2.4, threat 0.429}` |
| 拦截后 HUD 读数（`apsHud`） | `intercepted 1 / launched 1 / misses 0 / charge 0.75`；`tubes L0:Lv L1:Lv R0:RELOAD R1:Lv`；`lastIntercept {pos (−17.09, 3.73, 18.17), flight 0.138 s, dist 0.82 m}` |
| 拦截弹飞行（retake） | age 0.087 s `pos (−11.33, 4.51, 13.06) vel (−111.2, −5.6, 146.2) speed 183.7 m/s plannedT 0.125 closest 16.06`；`threat 0.697`、`radar.rate 5.03`；`lastSolve {t 0.079, pt (−9.1, 4.2, 10.6), ok true}` |
| 空爆（retake2） | hit 帧：`intercepted 1 / misses 0`、`pos (17.84, 3.45, 31.32) flight 0.192 s dist 2.45 m shellId 1`；`threat 0.271`、`radar.rate 4.62`；`fx debris 28 / blasts 1 / lastBlast E 1.6e5 t 0.01875 s R 6.79 m Δp 7.08 kPa`（retake 首轮同项：`pos (−15.03, 4.32, 17.93) flight 0.121 s dist 1.74 m`、`threat 0.772`、`radar.rate 5.91`） |

#### ② 雷达转速随来袭弹接近联动（`tank.ts:1395` / `aps.ts` / `main.ts`）

- `ApsSystem.update()` 每帧按最近来袭弹距离取 `threat = clamp(1 − d / ENGAGE_RANGE, 0, 1)` → `tank.setRadarThreat(threat)`（0..1 钳制）。
- `tank.update()`：`radarSpinRate = 1.15 + deploy·0.95 + threat²·8.2` rad/s → 写入 `RIG_Mast_Spin.rotation.y`。v10 的 1.15 / 2.10 只是 `threat = 0` 时的特例；满威胁 10.3 rad/s。
- HUD 遥测「雷达」行同时显示转速与「威胁 n%」；小地图雷达扫掠使用同一方位角，转速越快扫掠越快。
- 实测：1.15（无威胁）→ 1.47（th 0.235）→ 2.63（th 0.463）→ 4.24（th 0.652，命中）；retake 轮 1.51 → 5.03 → 5.91（th 0.772）；retake2 轮命中后回落 4.62（th 0.271）。

#### ③ 无人机舱盖开合 + 活塞物理弹射 + 常驻绕飞 + Echo + 击落（`drone.ts` / `tank.ts` / `minimap.ts`）

- **舱盖**：炮塔尾舱 6 个弹射管顶部各一块装甲翻盖 `RIG_DroneCap_01..06`（铰链在后缘，绕 X 轴上翻 105°）；`TankRig.getDroneCapOpen(i)` / `setDroneCapOpen(i, k)`（k 0→1）；开启 `CAP_T = 0.16 s` 带 6% 过冲回弹（实测峰值 `capMax 1.001`），关闭 `CAP_CLOSE_T = 0.24 s`。
- **状态机** `cap → eject → unfold → transition → cruise → down`：
  - `cap`：翻盖全开后才进入 `eject`（实测与弹射的间隔 0.167 s，起飞后翻盖自动关闭回 0）。
  - `eject`：① **活塞行程段** `EJECT_STROKE = 0.36 m`、出管速度 `EJECT_V0 = 7.6 m/s`、恒加速 `a = v0²/2s = 80.2 m/s²`（≈8.2 g）、用时 `0.0947 s`，出管瞬间继承车体速度；② **自由减速段** 重力 + 二次阻力 `DRAG_K = 0.019 1/m`（`a = −gŷ − k|v|v`），同时旋翼 0→255 rad/s（`ROTOR_SPOOL = 0.42 s`）、推力 `T = (ω/ωmax)²·TWR_MAX·mg`（`TWR_MAX = 1.5`、`DRONE_HP = 100`）从 0 渐增接管；③ `vy ≤ 0.15 m/s`（顶点附近、向上动能耗尽）→ `unfold`。
  - `unfold`（0.5 s）：悬停推力保持高度，主翼由后掠 `FOLD_ANGLE 1.22 rad` 展开到上反 `DIHEDRAL 0.06 rad`。
  - `transition`（0.72 s）：短舱 `−π/2 → −0.1 rad`，推力转水平，加速到 `V_CRUISE = 15 m/s` 并爬升到 `CRUISE_ALT = 10.5 m`。
  - `cruise`：绕车 `ORBIT_R = 17 m` 常驻绕飞，**无续航时限**；每 `ECHO_PERIOD = 7.5 s` 自动 Echo；`bank` 压坡度 ≤ 0.6。
  - `down`：`dronesApi().damageDrone(pod, hp)` 打光 HP → 失去升力，重力自由下坠 + 翻滚 + 黑烟，触地扬尘后消失；该弹射管**不复用**（`podsVisible()[pod]` 保持 `false`）。

| 验收项 | 实测 |
| --- | --- |
| 放飞前 / 后 | `pods 6×true, caps 6×0` → `active 1, podsFree 5, cruising 1, pod0 弹射管隐藏`；`capMax 1.001`（过冲） |
| 舱盖 + 弹射时序 | `cap` 0→1（0.167 s 全开）→ `eject` 活塞段 vy 0 → 1.67 → 3.67 → 5.67 → **7.54 m/s**（0.258 s，h 2.303）→ 自由段 vy 7.27 → … 减速 → 推力接管（0.708 s `thrust 0.01`、1.208 s `thrust 0.8, vy 0.47`） |
| 顶点 / 展翼 / 转平飞 | `apexH 3.456 m、apexT 1.292 s`（相对出管点）；`unfold` 0.217 s `wing 0.401, h 5.388, vy 0.061`；`transition 0.72 s`（`tilt −1.57 → −0.1, wing 1`）；`cruise` t≈2.683 s `h 6.465 → 10.5, r 16.96, bank −0.444` |
| 巡航状态 | `cruising 1, active 1, podsFree 5, h 10.499, r 16.964, tilt −0.1, wing 1, cap 0, echoes 1, hp 100, vExit 7.6` |
| Echo 扫描 | 模拟 57 s 后 `requestEcho()`：`echo {radius 110, terrain {min −5.38, max 3.2, samples 49}, objects {total 15, rock 9, shard 3, wreck 3}, units 3 (soldier 1/2/3)}`；`minimap {contacts 6, radarReveals 7, echoReveals 3, echoRings 1}`（3 个 echo 源 + 3 个 radar 源） |
| 击落 | 双机（pod0 h 10.5、pod1 h 9.33）→ `damageDrone(0, 999)` → `states ['0:down','1:cruise'] downed 1 active 2 podsFree 4`；下坠 y 13.29 → 12.52 → 10.95 → 8.66 → 5.68（0.1 → 1.3 s，重力加速）→ 1.6 s 消失；`afterFall {downed 1, cruising 1, states ['1:cruise:hp100'], pods [false,false,true,true,true,true]}` |

#### ④ 炮口激波：空气动力学解算（`effects.ts`）

- 导出纯函数 `blastSample(E, t)` / `blastSeries(E, times)`（探针与特效共用）：球对称点爆 Sedov–Taylor 强激波自相似解 → 特征时间 `t_t = cbrt(β⁵E / (ρ(2.5c)⁵))`、特征半径 `R_t = 2.5c·t_t`、特征超压 `Δp_t = 0.156E / R_t³`；
  - `t < t_t`（强激波相）：`R = β(E t²/ρ)^{1/5}`、`v = 0.4R/t`、`M = v/c`、`Δp = 0.156E/R³`；
  - `t ≥ t_t`：`R = R_t + c(t − t_t)`、`M = 1`、`Δp = Δp_t(R_t/R)^{1.15}`；
  - 常数 `c = 343 m/s`、`ρ = 1.18 kg/m³`、`β = 1.033`。
- 爆源能量 `BLAST_ENERGY = { muzzle: 1.35e6 J, brakeSide: 2.9e5 J ×2, brakeBack: 1.1e5 J, aps: 1.6e5 J }`。
- 视觉：激波前缘为对象池里的**单位环网格**（`RingGeometry(0.78, 1.0, 56)`，加法混合 `MeshBasicMaterial`，沿爆轰轴摆放），逐帧 `scale = R(t)`、`opacity ∝ Δp`，到寿命回收；全部来自 `spawnBlastFront(E, pos, dir, {life})`。主炮一次开火挂 5 个前缘：炮口 1.35 MJ（`life 0.96 s`）+ 炮口涡环 0.24 + 制退器侧喷 ×2（2.9e5、0.9 s）+ 后向泄流（1.1e5、0.7 s）；旧版 ease-out 贴片环被替换。`airBurst` 另带 2→13.5 m 环。
- 实测（`blastSeries(1.35e6, …)`）：

| t (s) | 0.0002 | 0.0005 | 0.001 | 0.0014 | 0.002 | 0.005 | 0.01 | 0.02 | 0.05 | 0.06 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R (m) | 0.557 | 0.804 | 1.061 | 1.214 | 1.420 | 2.449 | 4.164 | 7.594 | 17.884 | 21.314 |
| M | 3.25 | 1.88 | 1.24 | 1.01 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| Δp (kPa) | 1215.77 | 404.88 | 176.23 | 117.69 | 96.94 | 51.79 | 28.13 | 14.09 | 5.26 | 4.30 |

- `blastSeries(1.6e5, …)`（APS）：t 0.0002 → R 0.364 m M 2.12 Δp 518.0 kPa；0.0005 → 0.525 / 172.5；0.001 → 0.704 / 96.0；0.002 → 1.047 / 60.8；0.005 → 2.076 / 27.7；0.01 → 3.791 / 13.8；0.02 → 7.221 / 6.6；0.03 → 10.65 / 4.2。
- 开火当帧（`fireCloseup`）：`blasts 7 / shockRings 7 / cones 4 / particles 41 / lastBlast {E 1.35e6, t 0.0167 s, R 6.45 m, Δp 17.0 kPa}`；阶段统计 `fireGameplay.stats {shotsSpawned 5, shocksSpawned 11, brakeJets 2, blastFrontsSpawned 6}`、`fireCloseup.stats {shotsSpawned 6, shocksSpawned 18, brakeJets 4, blastFrontsSpawned 10}`。

#### ⑤ 真实光影（`main.ts` `applyLighting` / `skyEnv` + 新文件 `volumetric.ts`）

- **环境反射三档**：0 无（只有太阳直射光）；1 标准 = Room 棚拍环境（`PMREMGenerator` + RoomEnvironment）+ 补光 `fill`；2 **电影级** = 由天空穹顶着色器（渐变天空 + 太阳圆盘 + 沙尘霾）经 `PMREMGenerator.fromScene()` 实时烘焙的 `skyEnvTex`（`skyEnvBakes` 计数，切关卡/主题时重烘；`useSky = level ≥ 2 && theme.useSkyEnv && skyEnvTex`）+ `environmentIntensity = envIntensity × 1.6` + 补光 + 轮廓光 `rimLight`，并调用 `enemyTanks.setUnitShadows(true) / soldiers.setUnitShadows(true)` 让敌军单位投射阴影（档位 < 2 时关闭）。
- **体积雾** `VolumetricFogPass`（离屏全屏 Pass，挂后期链）：逐像素沿相机视线积分**指数高度雾** `density · exp(−falloff · h)`（`heightBase = 0`）；档位 1 仅高度雾，档位 2 追加 **Henyey–Greenstein 太阳前向散射**（按视线与太阳方向夹角，`sunStrength` 系数）；每帧 `volPass.sync(camera, sunDir, sunColor, fogColor, currentVol)`。沙漠主题 `{density 0.0026, falloff 0.038, sunStrength 0.85}`；试炼场 `{density 0.0009, falloff 0.022, sunStrength 0.22}`。
- 实测：沙漠高画质 boot → `lighting {tier 2, envSource 'sky', envIntensity 0.544, fill true, rim true, enemyTankShadows true, soldierShadows true, skyEnvBakes 1}`；`volFog {enabled true, quality 2, uniformDensity 0.0026, sunStrength 0.85}`；切试炼场 → `lighting {tier 2, envSource 'room', envIntensity 0.5, fill true, rim true, skyEnvBakes 9}`、`volFog.params {density 0.0009, falloff 0.022, sunStrength 0.22}`（uniform 由下一帧 `sync()` 写入，同一 evaluate 内读到旧值属预期）、`desertVisible false`；恢复高画质后 `envSource 'sky', skyEnvBakes 10`。

#### ⑥ 画质细分：4 预设 + 10 项全手动（`main.ts` `PRESETS` / `apply*` / 画质面板）

| 预设 | dpr | 阴影 | 阴影滤波 | 光照 | 体积雾 | 抗锯齿 | Bloom / 热浪 | 特效密度 | 各向异性 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 低 `low` | 0.75× | 关 | pcf | 0 基础 | 0 关 | 0 关 | 关 / 关 | 0.50× | 2× |
| 中 `medium` | 1.00× | 1024 | pcf | 1 标准 | 1 高度雾 | 1 FXAA | 开 / 开 | 0.75× | 4× |
| 高 `high`（默认） | min(设备 DPR, 1.5) | 2048 | soft | 2 电影级 | 2 高度雾+HG | 1 FXAA | 开 / 开 | 1.00× | 8× |
| 极致 `ultra` | 2.00× | 4096 | soft | 2 电影级 | 2 高度雾+HG | 3 MSAA4× + FXAA | 开 / 开 | 1.50× | 16× |

- 手动控件（`#quality-panel`，改任一项预设即变「自定义」）：`#q-dpr` 0.6–2.0；`#q-shadows` 关 / 1024 / 2048 / 4096；`#q-shadow-filter` `pcf` 锐利（PCF, radius 1.0）/ `soft` 柔化（PCF + radius 3.2）/ `vsm`（VSMShadowMap, blurSamples 10）；`#q-lighting` 0 / 1 / 2；`#q-volfog` 0 / 1 / 2；`#q-aa` 0 / 1 FXAA / 2 MSAA 4× / 3 MSAA 4× + FXAA；`#q-aniso` 1 / 2 / 4 / 8 / 16；`#q-fx` 0.25–1.50；`#q-bloom`、`#q-heat`。
- 实现要点：`applyAntiAliasing` —— FXAA 为 `FXAAPass`（`three/addons/postprocessing/FXAAPass.js`）挂在 composer 末端，MSAA 为离屏 HDR RT `samples = 4`（切换时 `dispose()` 并重建两个 RT），两者独立可叠加；`applyShadowFilter` / `applyShadowQuality` 仅用户手动切换时一次性重标材质（three r187 已移除 `PCFSoftShadowMap`）；`applyAnisotropy` 遍历全部纹理槽设置 `anisotropy`（上限 `MAX_ANISO`）；`autoAdjust` 恒为 `false`。
- 实测（13 组逐项，`errorsAfterQuality []`）：

| 切换 | 读回 |
| --- | --- |
| 高（默认） | `dpr 1, shadows 2048 soft, lighting 2 (sky@0.544, fill+rim+unitSh), volFog 2 (2/2/true), aa 1 (msaa 0, fxaa true), aniso 8, bloom+heat, fx 1.0, 1440×810` |
| 体积雾 0 / 1 / 2 | `vf 0/0/false` → `vf 1/1/true` → `vf 2/2/true` |
| 光照 0 / 1 / 2 | `li 0 env none@0 fill/rim/unitSh false` → `li 1 room@0.34 fill true rim false unitSh false` → `li 2 sky@0.544 全开` |
| 阴影 VSM / PCF 4096 | `shadows 2048 vsm` / `shadows 4096 pcf` |
| AA 3 / 2 / 0 | `aa 3 msaa 4 fxaa true` / `aa 2 msaa 4 fxaa false` / `aa 0 msaa 0 fxaa false` |
| 各向异性 16 + AA 3 | `aniso 16, aa 3` |
| 低预设 | `dpr 0.75, shadows 0 pcf, li 0, vf 0/0/false, aa 0, env none@0, bloom/heat false, fx 0.5, aniso 2, 1080×608` |
| 恢复高 | `tier 2, sky@0.544, skyEnvBakes 10, volFog 2, density 0.0026 / sunStrength 0.85` |

- 性能记录（恢复高画质后，SwiftShader 软光栅，仅作历史对照）：`fps 0.91, frameMs 1102, dpr 1, calls 984, triangles 3,093,430, programs 187, meshes 687 (visible 602), skinned 9, geometries 1290, textures 152, autoAdjust false`。

#### ⑦ 小地图 / 战术态势屏（新文件 `minimap.ts` + `main.ts` 接入）

- 左侧 HUD 面板 `#minimap-panel`（「03 战术态势 · TAC-MAP · 230m」）：`<canvas id="minimap" width="440" height="440">` 以 200 CSS px 显示，`DRAW_INTERVAL = 0.05 s`（约 20 Hz）节流，`RANGE_M = 230`。
- 内容：车头朝上旋转底图、坦克居中；地形 15×15 高程采样（36 m 步长，仅起伏关卡按高程着色）；障碍物点云；**接触**（步兵 / 敌坦）按点亮来源着色 —— 雷达扫掠 ±7° 且距车 ≤ `RADAR_RANGE = 215 m` → 红；Echo 脉冲内 → 琥珀；≤ `VISUAL_RANGE = 24 m` 目视 → 近白；`CONTACT_HOLD = 12 s`（7 s 全亮 → 5 s 淡出）；记忆规则：**只有被点亮过才显示**；另绘玩家箭头、友方无人机青色菱形、APS 拦截弹青点、来袭敌弹红色三角、Echo 扩散环；外圈 N 字与刻度随车头旋转。
- 联动：`stepSim()` 末尾累计 `gameTime` 并调用 `updateMinimap(dtSim)`；切关卡时清空接触与障碍重新采样。
- 实测：`minimap {contacts 6, radarReveals 7, echoReveals 3, frames 1270, sweeps 1207, echoRings 1}`；切试炼场后 `contacts 0, echoRings 0`、`desertVisible false`。

#### ⑧ 科幻 HUD 重绘（`index.html` / `style.css`）

- 顶栏：`ARK-9` 品牌标 + 状态胶囊「单机离线 · 本地火控」+ 关卡 chip（`赤漠棱镜`）+ 画质 chip（`画质 · 高`）+ `V11` + `THREE r187`；左列：`01 车辆遥测`（新增「转向灯」「Echo 侦察」两行）+ `03 战术态势`（小地图 + 5 项图例 + `#mm-status`）；右列：`02 火控弹道` + 动作栏 14 键（主炮开火 / 主动防御 / 自动索敌 / 机枪 / 无人机 / **Echo 扫描** / **◀ 左灯** / **右灯 ▶** / 战斗姿态 / 装填 / 音效 / 视角复位 / 画质 / 关卡）；顶部居中 `#battle-strip` 战况条（装甲 · 主动防御 · 30mm 索敌 · 敌军步兵 · 敌军坦克 · APS 拦截）；底部键位条新增 `N Echo 扫描`、`J K 左/右转向灯`、`P 画质`、`L 关卡`。
- 面板样式统一为切角 clip-path + 角标编号 + 状态点 + 扫描线；关卡面板 2 张竖版徽标卡（`data-level=desert|trial`），当前关卡青色标签，缩略图 `public/levels/desert/thumb_desert.jpg`（55 KB）/ `thumb_trial.jpg`（23 KB）。
- 修复：`.level-thumb` 在 `<button class="level-card">` 内 fit-content 宽度塌成 0（Chromium UA 对 `<button>` 的 `align-items:flex-start`，缩略图只有绝对定位子元素）→ 背景缩略图不显示；加 `width: 100%` 后 359×118（DOM 静态量测 + `v11_02_level_panel.png`）。

#### ⑨ 转向灯（`tank.ts`）

- 4 只灯罩（材质 `FX_SignalLamp`）：车体局部 `(±1.03, 1.515, +3.2)` 前 / `(±1.03, 1.515, −3.26)` 后；亮：灯罩 `0xffa428` + 辉光精灵 opacity 0.95；灭：`0x3a2410` + 0。
- `setSignal('left' | 'right' | 'off')`：同向再按 → `off`；切换 off 时 `applySignalLamps(false)` 立即熄灭（修复关闭时灯罩残留）；点亮侧按 1.1 Hz 闪烁。
- 实测：`signal('left') → {mode 'left', lit true, blinks 1, lamps 4}`；渲染侧 `litMeshes 2 / totalLamps 4`（同侧前+后两罩）且 `lampWorld (1.03, 4.38, 3.2)`；`sameAgain 'off' / right 'right' rightLit true / off 'off' offLit false`；HUD `#val-signal` = `◀ 左闪`。

#### ⑩ 履带轨迹按地表/场景自适应（`trackmarks.ts`）

- `TrackProfile = 'sand' | 'concrete'`；`setProfile(kind)` 切 128² 程序化贴图（sand：深棕人字纹 + 压实亮边；concrete：黑灰胶印胎纹）；`PROFILE_BY_TRACK` 由主程序在切关卡时调用（desert → sand，trial → concrete）。
- 每个采样点按 `terrain.surfaceAt(x, z)` 取地表档案 `SURFACE_PROFILES`：

| 地表 | halfW (m) | rgb | alpha | hold / fade (s) | contrast |
| --- | --- | --- | --- | --- | --- |
| sand | 0.30 | .24 / .17 / .11 | 0.62 | 30 / 15 | 1.0 |
| gravel | 0.27 | .33 / .29 / .24 | 0.50 | 26 / 14 | 0.9 |
| hardpack | 0.26 | .27 / .22 / .16 | 0.44 | 24 / 12 | 0.85 |
| rock | 0.22 | .42 / .40 / .38 | 0.28 | 16 / 8 | 0.5 |
| concrete | 0.29 | .075 / .08 / .09 | 0.68 | 40 / 20 | 1.0 |

- 实测：沙漠 `profile 'sand', emitted 177, surfaces {sand:177}, L 83 点 / R 94 点`（速度 6.2 m/s、yaw −1.948）；切试炼场后 `profile 'concrete', surfaces {concrete:151}（累计 emitted 328 中含切关前 177）, L 80 点 / R 71 点`。

#### ⑪ 调试钩子（`__ARK9__` 新增）

`stepSim(dt, n, inp?)`、`fxStep(dt, n)`、`blastSeries(E, times)`、`solveInterceptTest(p0, v0, tp, tv, remaining)`、`minimap()`、`echo()`、`requestEcho(pod?)`、`signal(mode?)`、`droneCaps()`、`podsVisible()`、`volFog()`、`lightingInfo()`、`dronesApi()`、`apsApi()`、`tank`、`effects`、`reticle/aim/prediction/indicator`（v10 已有）；`preset(name)` 套整档，`setQuality(patch)` 只合并 patch。

#### ⑫ 无头验收（Playwright + Edge SwiftShader，1440×810）

| 探针 | 结果 |
| --- | --- |
| `_probe_v11.mjs` 全量（high 预设，`?level=desert&fxscale=0.12`，1440×810） | 25 个步骤键（`boot / blastSeries / fireGameplay / fireCloseup / aps / apsRender / apsLaunchShot / apsMidShot / apsHud / drone / droneCap / droneEject / droneApex / droneCruise / echoShot / droneDown / signalShot / signalRender / signalModes / trackSand / switchTrial / trackTrial / qualitySteps / errorsAfterQuality / restore`）全部跑完，`errors []`，`bootMs 23783`；boot：`level 'desert'`、`caps 6×0`、`soldiers 8`、`enemy [敌坦 α hold 309.7 m, 敌坦 β advance 349.3 m]`、`radar.rate 1.15`、`signal {mode off, lamps 4}`、`minimap {contacts 0, sweeps 3, frames 4, hasFrame true}`、`aps {launched 0, tubes 4, range 62, engageRange 110}`；**仅告警**：`THREE.Clock` 弃用、`KHR_parallel_shader_compile` 不支持（SwiftShader） |
| `_probe_v11_fast.mjs`（low 预设无截图） | 全阶段通过 |
| `_probe_v11_aps_rel.mjs`（10 轮可靠性） | 10/10 轮 `misses 0` |
| `_probe_v11_solve.mjs`（solveIntercept 纯函数回归） | 修前 too-late 的用例 c/e 现返回 `ok`；a `ok t 0.26`、b `ok t 0.182` |
| `_probe_v11_retake.mjs` / `_probe_v11_retake2.mjs`（重拍） | `errors []`；retake2 截图脚本发现 `.level-thumb` 宽度 0 → 修 CSS 后重建并复测 359×118 |
| 构建 | `tsc --noEmit` **0 错**；`dist/assets/index-BwHTyked.js` 963.20 kB（gzip 266.10 kB）、`dist/assets/index-DKIhHCix.css` 23.85 kB、`dist/index.html` 18.51 kB |

- 说明：全量探针 `_probe_v11.log` 跑于 `.level-thumb{width:100%}` 修复之前的构建——该修复只改 `style.css` 一行、不涉及任何 TS/JS 逻辑；修复后已重新 `tsc --noEmit`（0 错）+ `npm run build`（终版 `index-BwHTyked.js` / `index-DKIhHCix.css`，13:22），并在终版上跑完 retake2（重拍 `v11_02 / v11_04 / v11_04b / v11_08 / v11_12`）与 DOM 布局量测（缩略图 359×118），`errors []`。
- 证据截图（`renders/web_preview/`，v11 验收图 25 张；另有 smoke 阶段残留 `v11_03_muzzle_blast_closeup.png`、`v11_04_muzzle_gameplay_cam.png`、`v11_05_aps_after_launch_hud.png` 与 4 张 `v11_smoke_*.png`，不作为验收证据）：
  - HUD / 面板：`v11_00_boot_hud.png`（默认车后视角 + 小地图 + 战况条）、`v11_01_quality_panel.png`（画质面板 4 预设 + 10 项手调）、`v11_02_level_panel.png`（关卡面板双缩略图 + 当前关卡徽标）。
  - 激波 / 开火：`v11_03_muzzle_gameplay_cam.png`（默认视角开火瞬间）、`v11_04_muzzle_blast_closeup.png`（侧视 13 m，t=0.00625 s，R=2.88 m，同心激波环 + 前向射流锥）、`v11_04b_muzzle_blast_mid.png`（侧视 28 m，t=0.05 s，R=17.88 m 激波弧 + 坦克侧影）。
  - 主动防御：`v11_05_aps_hud.png`（HUD「APS 拦截 1」「充能 75%」）、`v11_06_aps_launcher_closeup.png`（炮塔前景 + 拦截弹出管 + 激波环）、`v11_06b_aps_launcher_after_shot.png`（0.3 s 后 R0 管空，RELOAD）、`v11_07_aps_interceptor_flight.png`（拦截弹飞行 + 尾焰，HUD 雷达 5.0 rad/s 威胁 70%）、`v11_08_aps_intercept_burst.png`（31 m 外空爆团 + 激波环弧，HUD「APS 拦截 1」）。
  - 无人机：`v11_09_drone_cap_opening.png`（后甲板 6 管 + pod0 舱盖半开）、`v11_10_drone_piston_eject.png`（舱盖全开 + 弹射出管瞬间）、`v11_11_drone_apex_unfold.png`（空中展翼）、`v11_12_drone_cruise_around_tank.png`（默认车后视角，HUD「Echo 侦察 巡航 1 · 脉冲 1」）、`v11_13_echo_scan_desert.png`（俯瞰：Echo 脉冲 10、扫描 15 物体 / 3 敌军、小地图 6 接触）。
  - 转向灯 / 履带 / 画质对照：`v11_14_signal_left_lamp.png`（左翼子板琥珀灯亮 + HUD「◀ 左闪」）、`v11_15_track_sand_curve.png`、`v11_16_track_trial_concrete.png`、`v11_17_q_high_volfog.png`、`v11_18_q_volfog_off.png`、`v11_19_q_lighting0.png`、`v11_20_q_shadow_vsm.png`、`v11_21_q_msaa4.png`、`v11_22_q_low_preset.png`。

### 8.12 v12 引擎加力 50 km/h · 行驶震动 · 右键 4× 瞄具 · 可命中红准星 · 命中三维剖面 · 沙漠 ×5 + 友军 10 车集群冲锋

| # | 需求 | 实现位置 | 关键参数 / 逻辑 | 无头实测 |
| --- | --- | --- | --- | --- |
| ① | 按住 `Shift` 引擎 boost，最高 50 km/h | `tank.ts` `DriveInput.boost` / `BOOST_SPEED`；`audio.ts` `updateEngine(…, boost)`；`index.html` `#val-boost`、`style.css` `.speed-row.boost` | `BOOST_SPEED = 50/3.6 = 13.889 m/s`；`wantBoost = boost && throttle > 0.05`（倒车/无油门不触发）；巡航 6.2 m/s（前进）/ 3.4 m/s（倒车）；加力目标 `throttle·13.889`，建压 3.6 m/s²、泄压 3.2 m/s²（常规加减速 4.8 / 8.0）；可达边界 ±950 → ±6000 m（×5 地图）；`boostK` 指数跟随写 HUD「引擎加力」`加力 n%` + 速度读数橙色；涡轮音效音调/滤波/履带音量随 `smoothstep((|v|−6.2)/7.689)` 抬升 | 22.32 → 28.8 (0.5 s) → 41.76 (1.5 s) → **50.0 km/h (3.0 s)**；持续 20 s 仍钳在 50.0；松开 4 s 回落 22.32；加力 + 右转 3 s yaw −2.197 rad；倒车 + Shift 12.24 km/h 且 `boost=false, boostK=0`；HUD `speed-row boost` / `加力 100%` |
| ② | 行驶震动（相机 + UI 轻微抖动），速度越快越强 | `main.ts` `applyRideVibration()`；`style.css` `@keyframes uiShake` | 在 `controls.update()` + `clampCameraAboveTerrain()` 之后叠加：相机位移 3 个非整数倍频正弦（46 / 71.3 / 53 / 89.7 / 47.5 rad/s）+ `rotation.z` 微滚转，相位取墙钟 `performance.now()/1000`（模拟冻结时仍可跨帧采样）；`v = min(1, |speed|/13.889)`，`amp = 0.004 + 0.05v² + 0.008v`；`:root --ui-shake = round(min(1, v·0.8 + v²·0.25)·100)/100` 驱动 `.topbar / .panel / .action-bar / .battle-strip / .hint-bar / .dpad` 的独立 `translate/rotate` 属性（不覆盖 `translateX(-50%)`） | 50 km/h：相机 x/y ±0.12 m、z ±0.012 m、`uiShake=1`、`.topbar/.panel` `animationName uiShake 0.36s`、CSS 变量 `1`；静止：`uiShake=0`、CSS `0`、相机静止；15.4 km/h：`uiShake 0.27` |
| ③ | 鼠标右键改为瞄具放大索敌；按住中键 / 左键拖动调整视角 | `main.ts` `setScopeHeld` / `applyScopeFov`；`index.html` `#scope-overlay`；`style.css` `body.scope-on` | `controls.mouseButtons = { LEFT: ROTATE, MIDDLE: ROTATE }`（右键不再进入 OrbitControls）；`BASE_FOV 42`、`SCOPE_ZOOM 4`、`SCOPE_FOV ≈ 10.98°`；`pointerdown button 2 → scopeHeld=true`，`pointerup/pointercancel/blur → false`；`scopeK` 指数趋近 `1−exp(−14dt)`，`z = 1 + 3·smoothstep(scopeK)`；**以准星为放大中心**：`camera.setViewOffset(W·z, H·z, W/2·(z−1)(ndcX+1), H/2·(z−1)(1−ndcY), W, H)`（`camera.fov` 恒为 42°、相机位置/朝向完全不动，`Raycaster.setFromCamera` 经 `projectionMatrixInverse` 自动计入偏移）→ 4× 放大不会把准星下的目标甩出屏幕，松开右键 `clearViewOffset`；`camera.far 18000`、天空球 8600 适配 ×5 地图；`#scope-overlay`：`.scope-mask` 光标处径向渐变暗角 + `.scope-ring` 240 px SVG 分划环 + `#scope-mag` + `#scope-readout`「视场 11.0° · 放大 ×4.00 · 光标锁定 · 放大中心跟随准星」 | 右键按住：相机方位角变化 < 2e-4 rad（炮管角度不变，仍可移动鼠标瞄准）；`fov 42 → 10.98`、倍率 ×4.0、`body.scope-on`、overlay `block`；松开后 `fov 42`、`body.scope-on` 消失；中键拖动 az 2.92 → 2.1977、左键拖动 2.1977 → 1.0562、滚轮 dist 10.95 → 7.91（见 ⑫） |
| ④ | 可命中敌方时准心变红 | `main.ts` `updateCanHit()`；`style.css` `#cursor-reticle.hit` | 20 Hz 判定：当前炮口位姿弹道预测落点 `pred.impact` 与敌坦「位置 + 速度 × 飞行时间」提前量水平距 ≤ 3.8 m（或 `pred.kind === 'tank'`）→ `canHitKind='tank'`、`who='敌坦 α…'`；步兵容差 ≤ 1.9 m；命中态：`#cursor-reticle.classList.toggle('hit')` → SVG stroke 切 `--red` `rgb(255,86,72)` + 红色 drop-shadow + `.hit-tag`「可命中」+ `#aim-readout` 尾缀 + HUD `#val-canhit` | `k=15` 起命中：`canHit {kind:'tank', who:'敌坦 α'}`、`reticleClass 'visible hit'`、前 3 条 stroke `rgb(255, 86, 72)`、`.hit-tag` display block「可命中」、`#aim-readout`「炮塔 +24° · 仰角 +0.3° · 可命中 敌坦 α」、`#val-canhit`「可命中 · 敌坦 α」、`cursor none` |
| ⑤ | 命中敌方坦克三维剖面（弹道 / 穿深 / 破坏，不同部位效果不同） | 新增 `armor.ts`（装甲区 / 穿深 / 模块表 / `analyzeHit`）、`hitcam.ts`（剖面渲染面板）、`enemy_tanks.ts`（`HitContext`、`damageAt(…, ctx?) → report`、`resolveDirectHit` / `applyHitReport`、`debugZoneHit`）、`main.ts` `showHitReport` | 见下方 ⑮ 表；`penetrationMm(v) = 760·(v/260)^1.2`，斜入射 `effective = armor / max(0.28, cosθ)`、`residual = pen − effective`、`cosθ < 0.3` 跳弹；沿入射路径 0.04 m 步进取首个模块（尾舱弹药架 / 自动装弹机 / 炮闩 / 燃气轮机 / 燃油箱 / 乘员舱 / 驾驶舱 / 履带）；`HitCam` 独立 `WebGLRenderer` + 局部裁剪面切开壳体贴出内部模块盒 + 弹道线 + 入射点/停止点，304×170 面板显示 9 s 或 × 关闭 | 9 部位全部走通：`turret_rear` → 弹药殉爆 `hp 100→0`（kill）；`hull_side` → 乘员舱 装填×1.6 / 10 s，`hp→28`；`turret_side` → 炮闩卡死 8 s；`turret_front` 620 mm → 击穿过穿 `hp→10`；`turret_top` → 炮闩；`hull_front` 480 mm → 过穿；`hull_rear` → 燃气轮机 失去机动 8 s；`track` → 履带瘫痪 6 s（`hp 100→90`）；`hull_top` → 驾驶舱 `slowT 8 s`；`hitcam active=true` |
| ⑥ | 沙漠地图 ×5、我方 ≥10 辆坦克集团冲锋、增加敌方坦克数量（6 辆） | `desert.ts` `MAP_SCALE / MAP_AREA_RATIO`；新增 `friendly_tanks.ts`；`enemy_tanks.ts` `ENEMY_SPAWNS α–ζ`；`minimap.ts` `friendlies` + `.lg.ally`；`tank.ts` `preMerged` + `ARK9_INT_*` 剔除；`effects.ts` `ShotOptions.noShake` | `MAP_SCALE = √5 ≈ 2.2361`（`MAP_AREA_RATIO = 5`）：地形、散布（晶柱 18 / 残骸 9 / 台地 16 / 岩石 230 / 环轨 1）、雾 `[536.7, 5813.8]`、沙暴幕、阴影范围全部 ×S；友军 10 车楔形队列（`SLOTS`），锚点朝存活敌坦质心，距最近敌坦 > 165 m 以 8.2 m/s 推进，各车独立转向 / 油门 / 炮塔跟踪 + 提前量开火（260 m/s、冷却 5.6–8.4 s、伤害 44、`noShake`）；首次部署克隆玩家车体 → 友军涂装 → 合并为 shared 模板，其余 9 辆 `clone(true)` + `preMerged` | 地形 110,687 顶点 / 220,032 三角形（minY −6.9 / maxY 60.9 / stepX 8）；boot 友军 10/10、敌坦 6；72 s 友军战（`stepSim` + `fxStep` 联动）：推进 384.6 m、alive 10、射击 87、命中 16、击杀 3（敌坦 5/6）；HUD「友军集群 10/10 冲锋」「敌坦 5/6 · 射74」、小地图友军绿块 + 图例；低画质 `calls 995 / tris 7.69M / autoAdjust false` |

#### ⑮ 装甲区与内部模块（`armor.ts` / `hitcam.ts`）

| 部位 `zone` | 名称 | 名义厚度 | 命中模块（路径首个） | 效果 |
| --- | --- | --- | --- | --- |
| `turret_front` | 炮塔正面 | 620 mm | —（过穿 / 跳弹） | 伤害按剩余穿深 ×1.0 |
| `turret_side` | 炮塔侧面 | 130 mm | 炮闩 `breech` | 火炮卡死 8 s |
| `turret_rear` | 炮塔尾舱 | 90 mm | 尾舱弹药架 `ammo` | 弹药殉爆 · 立即摧毁 |
| `turret_top` | 炮塔顶部 | 55 mm | 炮闩 / 自动装弹机 | 卡死 8 s / 装填 ×2.2 12 s |
| `hull_front` | 车体正面 | 480 mm | —（过穿） | 伤害按剩余穿深 |
| `hull_side` | 车体侧面 | 110 mm | 乘员舱 `crew` | 装填 ×1.6，10 s |
| `hull_rear` | 车体后部 | 70 mm | 燃气轮机 `engine` / 燃油箱 `fuel` | 失去机动 8 s / 起火 6 s |
| `hull_top` | 车体顶部 | 45 mm | 驾驶舱 `driver`（尾段为炮闩） | 机动 −40%，8 s |
| `track` | 履带 | 40 mm | 履带 `track` | 瘫痪 6 s |

- `HitReport` 字段：`zone / zoneLabel / zoneEn / armorMm / obliquityDeg / effectiveMm / speed / penMm / residualMm / penetrated / depthM / rangeM / moduleId / moduleName / moduleEffect / moduleKind / kill / dmg / hpBefore / hpAfter / kept…`；`TANK_MODULES` 8 个模块盒（`ammo / autoloader / breech / engine / fuel / crew / driver / track`）与命中区共享同一车体局部坐标系（`ZONE_TEST_LOCAL`），`analyzeHit()` 返回 `{ report, hit, stop }`，`enemy_tanks.applyHitReport()` 写 `immoT / slowT / gunJamT / reloadMulT / burnT`。
- `HitCam`：独立离屏渲染器（`WebGLRenderer` + 局部 `clippingPlanes` 裁剪面 + 高亮壳材质 + 8 个模块盒 + 炮弹飞行轨迹线 + 入射点 / 停止点标记），`holdSec = 9`、≤ 24 Hz 重绘，`#hitcam-panel` 304×170（含部位 / 厚度 / 入射角 / 等效 / 穿深 / 剩余 / 模块 / 前后 HP 读数，关闭按钮 ×）。

#### ⑯ 调试钩子（`__ARK9__` v12 新增）

`friendly()`、`friendlyApi()`、`hitcam()`、`hitReport()`、`hitZone(zone, tankId?)`、`hideHitcam()`、`setScope(on)`、`scope()`（新增 `viewOffset { fullW, fullH, x, y }`）、`setHover(x, y)`、`canHit()`、`uiShake()`、`orbit(azDeg, polarDeg?, dist?)`（`az=0` 在车头 +Z 前方，看敌坦用 `azDeg + 180`）、`preset(name)`、`setLevel(name, { silent, reset, persist })`；`state()` 新增 `boost / boostK / fov（有效视场）/ scopeHeld / scopeK / canHit / uiShake / hitcamActive / hitReport / orbit…`。

#### ⑰ 无头验收（Playwright + Edge SwiftShader，1440×810，`?level=desert&fxscale=0.12`；交互一律低画质，仅截图瞬间切高画质）

| 探针 | 结果 |
| --- | --- |
| `_probe_v12.mjs`（low 交互 + 高画质首图） | `errors []`；boost / 震动 / 右键瞄具 / 9 部位命中 / 剖面截图 / 友军冲锋 / 小地图 / 地形 ×5 全部通过（数据见上表） |
| `_probe_v12c.mjs`（boot / 静止震动归零 / 72 s 友军战 / HUD / 性能 / 地形采样） | `errors []`；boot `friendly 10/10, enemies 6, meshes 1016, geoms 619`；72 s 战斗 `advance 384.6, alive 10, shots 87, hits 16, kills 3`；HUD `友军集群 10/10 冲锋 / 敌坦 5/6 · 射74 / legendAlly true`；静止 `uiShake 0, css 0`；性能 `high calls 1364 / tris 8,520,418 / meshes 995`、`low calls 995 / tris 7,693,935 / programs 111 / textures 107 / autoAdjust false` |
| `_probe_v12e.mjs`（可命中红准星 → 右键 4× 瞄具，高画质截图） | `errors []`；`canHitLoop k=15` 命中 `敌坦 α`；`reticleClass 'visible hit'`、stroke `rgb(255,86,72)`、`.hit-tag`「可命中」；jump 前 fov 42 → 10.96、×3.8；产出 `v12_03_reticle_red_canhit.png`、`v12_02_scope_4x.png`、`v12_07_friendly_charge.png`（中景机位） |
| `_probe_v12f.mjs`（瞄具「以准星为放大中心」：放大前后敌坦屏幕位置对照） | `errors []`；`before`：敌坦 α NDC (−0.0006, 0.2606) → 像素 **[720, 299]**，相机 az −155.965° / polar 82.987° / dist 11.979；按住右键 10 帧后 `scoped`：敌坦 NDC (−0.0023, 0.2572) → 像素 **[718, 301]**（仍在准星处，偏差 ≤ 2 px）、相机 az −155.965° / polar 82.987° / dist 11.979 **完全不变**、有效 `fov 10.96`（×4.0）、`viewOffset {fullW 5760, fullH 3240, x 2160, y 897}`、`reticleHit true`、`canHit {kind:'tank', who:'敌坦 α'}`、读数「视场 11.0° · 放大 ×4.00 · 光标锁定 · 放大中心跟随准星」；松开右键 `released`：fov 42、`scopeK 0`、`bodyScope false`、敌坦回到像素 [720, 299]；`v12_02_scope_4x.png` 重拍 30.4 s（4× 镜内敌坦正落准星 + 红「可命中」徽标） |
| 构建 | `tsc --noEmit` **0 错**；`dist/assets/index-B2pb3Tit.js` 991.17 kB（gzip 276.49 kB）、`dist/assets/index-Deab4Imn.css` 29.34 kB |

v12f 说明：`ViewOffset` 方程取 Three.js `PerspectiveCamera.updateProjectionMatrix` 的视口裁剪映射 `x' = z·x + (z−1) − 2·offX/W`、`y' = z·y − (z−1) + 2·offY/H`，令光标 NDC `(nx, ny)` 映射到自身得 `offX = W/2·(z−1)(nx+1)`、`offY = H/2·(z−1)(1−ny)`（首版误写 `ny+1`，实测 `v12f` 得敌坦像素 [723, −336] 越出屏幕上沿 → 修正符号后复测得 [718, 301]）；`z = 1 + (SCOPE_ZOOM − 1)·smoothstep(scopeK)`，`z ≤ 1.0004` 时 `clearViewOffset()`；`state().fov` / `scope()` 返回有效视场 `scopeFovNow`，`scope()` 另含 `viewOffset`。

- 证据截图（`renders/web_preview/`）：

| 文件 | 内容 |
| --- | --- |
| `v12_00_boot_formation.png` | 默认车后视角：新 V12 HUD + 友军 10 车楔形队列（合并模板） |
| `v12_01_boost_50kmh_hud.png` | 加力 50.0 km/h：速度读数橙色、`加力 100%`、UI 抖动（low 画质探针图） |
| `v12_02_scope_4x.png` | 右键 4× 瞄具：圆孔暗角 + 分划环 + 放大敌坦 + 倍率读数（v12f 重拍） |
| `v12_03_reticle_red_canhit.png` | 可命中：红色准心 +「可命中」徽标 + 读数尾缀 + HUD 行 |
| `v12_04_hitcam_turret_rear_ammo.png` | 三维剖面：炮塔尾舱 → 尾舱弹药架殉爆（100 → 0） |
| `v12_05_hitcam_hull_side_crew.png` | 三维剖面：车体侧面 → 乘员舱（100 → 28） |
| `v12_06_hitcam_turret_front.png` | 三维剖面：炮塔正面 620 mm → 击穿过穿（100 → 10） |
| `v12_07_friendly_charge.png` | 友军 10 车楔形集群冲锋中景（v12f 重拍） |
| `v12_08_hud_minimap_friendlies.png` | 72 s 战斗后 HUD（敌坦 5/6 · 射74）+ 小地图友军绿块 |
| `v12_09_map5_overview.png` | 沙漠地图 ×5 高画质俯瞰（110,687 顶点地形） |

注：`v12_02_scope_4x.png` 由 `_probe_v12f.mjs` 在终版构建 `index-B2pb3Tit.js` 上拍摄；`v12_03_reticle_red_canhit.png`、`v12_07_friendly_charge.png`、`v12_00/08/09` 拍于 `index-BLCagrMe.js`，`v12_01/04/05/06` 拍于 v12 早期构建（`index-5pQ_7ro7.js` 系列）——这些构建与终版的差异仅在 `applyScopeFov`（右键瞄具改为 `setViewOffset` 以准星为中心放大）、`scope()` 钩子与 `state().fov` 读数，红准星 / 剖面 / boost / 震动 / 友军 / ×5 地图逻辑完全相同（`_probe_v12f.mjs` 在终版上重新验证了 `canHit` 红准星 `reticleHit true` 与 `canHit {kind:'tank', who:'敌坦 α'}`）。

### 8.13 v13 LOD 细节层级 · 渲染管线快路径 · 首屏关键样式内联 · 右键炮长镜（炮管前向 + 2–12× 可调倍率）

| # | 需求 | 实现位置 | 关键参数 / 逻辑 | 无头实测（Edge SwiftShader，1440×810，`?level=desert&fxscale=0.12`） |
| --- | --- | --- | --- | --- |
| ① | 支持 LOD（坦克 / 步兵 / 场景道具） | 新增 `src/tank_lod.ts`；`tank.ts` `buildLod / bindExistingLod / collectLodL0 / isLodSubtree / setLod / updateLod / setLodShadows / lodDebug`；`friendly_tanks.ts`（`update(…, lodZoom)`）、`enemy_tanks.ts`（`lodZoom` / `setLodEnabled`）；`enemy_soldier.ts` `setLodModel`；`desert.ts` `addInstLod / addCloneLod / updatePropLod / clusterSimplify`；`index.html` `#q-lod` | 三档定义见下方「LOD 三档」；`LOD_TIER1_DIST = 40`、`LOD_TIER2_DIST = 240`、15% 迟滞（`cur = 0 → 1` 阈值 46 m、`cur ≥ 1 → 0` 34.8 m；`cur < 2 → 2` 276 m、`cur = 2 → 1` 208.8 m）；`updateLod()` 按目标档一步跨档；LOD1/2 网格 `castShadow = receiveShadow = false`，`setLodShadows` 只把 L0 放进阴影通道 | 模板 `l0Tris 365,396 → l1Tris 64,388（23 网格）→ l2Tris 104（7 网格）`；LOD1 保留 / 剔除源网格：hull 28 / 283、turret 43 / 90、gun 11 / 6。60 m：友军 `[1×10]` 643,880 tris、敌坦 `[2×6]` 624 tris、步兵 low 8 / high 0（8,500 tris）；140 m：友军仍 LOD1；420 m（freeCam，cam `[0, 22.1, −380]`）：友军 `[2×10]` **1,040 tris**、敌坦 LOD2；`setQuality({lod:false})` → 友军 / 敌坦全 LOD0（3,653,960 / 2,192,376 tris） |
| ② | 优化渲染管线，提高性能 | `main.ts` frame() 末尾渲染分派 + `lodZoomBoost()`；`tank.ts` 阈值 40 / 240；`desert.ts` 道具分桶；`enemy_soldier.ts` 低模 | 后期全关（`!volPass.enabled && !bloom.enabled && !heatPass.enabled && !fxaaPass.enabled && composerMsaa === 0`）→ `renderer.setRenderTarget(null); renderer.render(scene, camera)` 直出（three 在 RT=null 时按 `toneMapping = ACESFilmic` + `outputColorSpace = sRGB` 输出，与 OutputPass 等价），跳过 RenderPass + OutputPass 两次全屏 RT 往返；任一后期开启仍走 `composer.render()`；`renderer.info.reset()` 在分派前调用以统计整帧 | 默认车后视角 low：LOD 开 **2,202,423 tris / 861 calls / 871 可见网格**（友军分档 `[1,1,1,1,1,1,1,0,0,0]`：7 辆 > 46 m → LOD1，3 辆 32–36 m → L0），LOD 关 **5,720,554 tris / 950 calls / 998 网格**（三角形 −61.5%、draw call −9.4%）；high（体积雾 + Bloom + 热浪 + FXAA + 阴影 2048 → composer 完整链路）：LOD 开 2,416,604 tris / 1,219 calls，LOD 关 6,274,730 / 1,313（−61.5%） |
| ③ | 默认先加载样式，防止白屏 | `index.html` `<head>` `<style id="critical-css">` | 2,026 字符：`:root` 色板 / 字体变量、`*{box-sizing}`、html/body 深色底 `#04090e` + `cursor:none`、`#scene`、`#loading`（fixed inset 0 / z-index 90 / 径向 + 扫描线背景）、`.load-box` 切角 + 顶边高光、`.load-kicker / h1 / .load-bar / #load-fill / #load-text`、`#loading.done / .error` | 拦截并中止 `*.js` / `*.css`（模拟冷启动）：`document.styleSheets.length = 1`、`externalCssLoaded false`、`scriptsExecuted false`、body bg `rgb(4,9,14)` / color `rgb(216,239,248)` / cursor `none`、`#loading` display flex / z-index 90 / 1440×810、`.load-box` 520×160 @ (460,325) + `clip-path` 切角、标题 22px / 700 → `v13_loading_critical.png`；移除 `#critical-css` 对照：body bg `rgba(0,0,0,0)`、color `rgb(0,0,0)`、`#loading` display block / position static → `v13_loading_nocss.png`；解除拦截重载 boot 34.8 s 完成：`#loading` class `hidden`、外部 CSS 生效、`#ui` visible、frames 3 |
| ④ | 右键瞄具 = 放大炮管直线前方视野 + 可调倍率（不是车后轨道视角放大） | `main.ts` `SCOPE_ZOOMS / SCOPE_ZOOM_DEFAULT / SCOPE_ZOOM_MIN / SCOPE_ZOOM_MAX`、`SCOPE_SIGHT_BACK / SCOPE_SIGHT_UP`、`setScopeHeld / setScopeZoom / stepScopeZoom`、`computeGunSightPose`、`applyScopeFov`、`lodZoomBoost`、`#val-scope`；`index.html` `#scope-overlay` SVG 密位分划；`style.css` scope 段 | 见下方「炮长镜」表；v12 的 `camera.setViewOffset` 方案整体删除（`camera.view` 恒为 `null`） | 见下方「炮长镜实测」表 |

#### ①-1 LOD 三档（ARK-9 坦克，`tank_lod.ts`）

| 档位 | 切换阈值（进 / 退） | 三角形 | 网格 | 内容 |
| --- | --- | --- | --- | --- |
| L0 原模 | — / 34.8 m（→ L0）；< 46 m 不升档 | 365,396 | GLB 全量 | 玩家车恒为 L0；友军 / 敌坦仅在相机 35 m 内保持 L0 |
| LOD1 中模 | 46 m（自 L0）/ 34.8 m（回 L0）；208.8 m（自 LOD2） | 64,388 | 23 | 车体 7 节点（`ARK9_HULL_DeckDetails / EngineDeck / FenderTiles / FrontPlow / Glacis / SideDetails / TurretRing`）+ 炮塔 9 节点（`ARK9_TURRET_Bustle / Core / GunSocket / SideArmor_L / SideArmor_R / RoofArmor`、`ARK9_RCWS_YawBody / RCWS_Gun`、`ARK9_MAST_Head`）+ 火炮 4 节点（`ARK9_GUN_Mantlet_G2 / Barrel_G3 / MuzzleBrake_G6 / Evacuator_G4`）按材质合并为 19 个网格 + 履带盒 ×2（`M_ARK9_Rubber_Track`，1.6 m 重排 UV）+ 侧裙盒 ×2（裙板 / 侧甲多数材质，2.2 m 重排 UV） |
| LOD2 远模 | 276 m（自 LOD1）/ 208.8 m（回 LOD1） | 104 | 7 | 车体盒（hull1 包围盒）+ 侧裙盒 ×2 + 履带盒 ×2 + 炮塔盒（上缘取主体 82% 高度，削掉 RCWS / 雷达罩凸起）+ 8 棱柱炮管（长度取火炮包围盒 z 向长度）；盒体 UV 按米制重排（2.4 m / 1.8 m） |

- glTF 节点名解析：GLTFLoader r187 对多 primitive 网格会建 Group（`name = userData.name = glTF 节点名`）+ 子 Mesh（`name` 取自 `meshDef.name`，如 `eng_frame_1`、`g3_barrel`、`tile_frame003`），因此 `tank_lod.ts` 的 `gltfNodeName(o)` 自网格向上找**最近带 `userData.name` 的祖先**再与保留名单（原始 glTF 节点名）比对；履带链节（`ARK9_TRACK_L/R_NN` 148 个）与侧裙 / 侧甲（`ARK9_SKIRT_*` / `ARK9_ARMOR_*`）的包围盒同样按节点名归组，包围盒均在控制节点局部系下用 8 角点变换并入。
- 挂点：LOD1 / LOD2 的车体组挂在 `ARK9_ROOT`、炮塔组挂在 `RIG_Turret_Yaw`、火炮组挂在 `RIG_Gun_Pitch`（`LOD{n}_{parent.name}`），几何位于对应控制节点局部系 → 远距下炮塔旋转 / 火炮俯仰与 L0 同步；全部实例共享同一批 BufferGeometry 与材质，友军 / 敌坦通过 `mapLodMaterial` 换成各自涂装克隆（零额外几何内存）。
- `lodDebug()`：`{ level, hasLod, tris: [l0, l1, l2], meshes }`；`stats` 另含 `l1Kept / l1Dropped / l0Sample` 诊断字段。
- **步兵 LOD**（`enemy_soldier.ts`）：共享骨架的 LOD1 模型 `public/models/enemy_soldier_lod1.glb`（599,884 B / 8,500 三角形 / 无动画无贴图，`u.skins` 共享 `Skeleton` 与 `SkinnedMesh.bind`），`SOLDIER_LOD1_DIST = 150 m`、12% 迟滞、`SOLDIER_LOD1_ON = true`；`setUnitShadows` 跳过 `SoldierLod1`；加载失败则只保留高模；`debug()` 增 `lodLow / lodHigh`。
- **场景道具 LOD**（`desert.ts`）：`clusterSimplify(geo, cell)` 顶点聚类（位置体素哈希 → 格内平均点 → 重建索引丢弃退化 / 重复面 → `computeVertexNormals`，< 72 tris 或结果 < 4 tris 时返回原几何）；岩石 170 m、灌木 95 m 改用近 / 远两个 InstancedMesh（`_LOD0` / `_LOD1`，每 0.3 s 且相机移动 > 2 m 才重新分桶），碎石 420 实例全程简化，9 个残骸克隆体（`WRECK_LOD_DIST = 300 m`）预生成简化克隆体（`castShadow = false`）做 12% 迟滞切换。

| 道具 | 原三角形 | 简化后（LOD1） |
| --- | --- | --- |
| `wreck` 残骸 | 26,676 | 2,755 |
| `rock_0` / `rock_1` / `rock_2` | 320 / 320 / 320 | 169 / 172 / 298 |
| `pebble` 碎石（420 实例全程） | 320 | 25 |
| `bush_0` / `bush_1` / `bush_2` 枯灌木 | 1,760 / 2,000 / 1,792 | 90 / 73 / 57 |

- 实测（`level().desert.lod`）：默认车后视角 `instNear 9 / instFar 481`、`cloneL0 1 / cloneL1 8`；140 m `instNear 8 / instFar 482`、`1 / 8`；420 m `instNear 15 / instFar 475`、`cloneL0 0 / cloneL1 9`；60 m `instNear 2 / instFar 488`、`2 / 7`。
- 画质面板：`#q-lod`「LOD 细节层级（远距自动低模）」（`quality().lod`；low / medium / high 默认 `true`，ultra 默认 `false`；勾选即 `patchQuality({lod})` 并写入 `localStorage`）；探针读数 `{open:true, qlodExists:true, qlodChecked:true, qlodVisible:true}`。

#### ④-1 炮长镜（`main.ts` / `index.html` / `style.css`）

| 项 | 定义 |
| --- | --- |
| 镜位 | 炮塔回转中心（`getTurretWorldPos`）+ 水平前向 × `−SCOPE_SIGHT_BACK(−1.15 m)` + 上 × `SCOPE_SIGHT_UP(0.95 m)`；贴地保护 `≥ groundAt(x,z) + 0.5 m` |
| 视线 | `getMuzzle().dir`（炮管当前世界指向，含俯仰与后坐），`lookAt(sightPos + dir × 1000)` → 与炮管夹角 `alignDeg = 0°` |
| 倍率 | 档位 `SCOPE_ZOOMS = [2, 3, 4, 6, 8, 10, 12]`，默认 `4`，`SCOPE_ZOOM_MIN 2 / SCOPE_ZOOM_MAX 12`（`setScopeZoom` 0.5 步进钳制；`stepScopeZoom(±1)` 按档位表步进） |
| 视场 | `fov = 2·atan(tan(BASE_FOV/2) / z)`，`BASE_FOV = 42°`：2× → 21.73°、3× → 14.48°、4× → 10.96°、6× → 7.35°、8× → 5.49°、10× → 4.40°、12× → 3.66° |
| 过渡 | `k = 1 − exp(−13·dt)`，`s = smoothstep(scopeK)`；`scopeZoomNow = 1 + (scopeZoom − 1)·s`；`camera.position.lerpVectors(scopeOrbitPos, scopeSightPos, s)`、`camera.quaternion.copy(scopeOrbitQuat).slerp(scopeSightQuat, s)`、`camera.fov = scopeFovNow`、`camera.clearViewOffset()`；全程 `controls.enabled = false`（退出时恢复） |
| 输入 | `pointerdown button === 2 → setScopeHeld(true)`；`pointerup / pointercancel / blur → setScopeHeld(false)`；`wheel`（`{passive:false}`）在 `scopeHeld` 时 `preventDefault + stopPropagation` 并 `stepScopeZoom`，否则保持轨道缩放；镜内 `scopeFreeze = scopeHeld || scopeActive` → 跳过 `solveMouseAim`（炮管角度不变） |
| 退出 | 复位 `camera.position / quaternion ← scopeOrbitPos / scopeOrbitQuat`、`controls.target ← scopeOrbitTarget`、`fov = 42`、`scopeZoomNow = 1`、`clearViewOffset`、清空 `#scope-readout`、`aimDirty = true`；入镜期间车体平移量累加到 `scopeOrbitPos / scopeOrbitTarget`（退出不回旧位） |
| 镜头震动 | `applyScopeFov` 先于 `applyRideVibration`，`amp = (0.004 + 0.05v² + 0.008v)·(1 − 0.7·scopeK)`（镜内衰减 70%） |
| LOD 联动 | `lodZoomBoost() = 1 + (min(4, max(1, z·0.5)) − 1)·scopeK`（4× → 2×、≥ 8× → 4×），frame() 与 stepSim() 同步写 `enemyTanks.lodZoom` 并传入 `friendlyTanks.update` |
| HUD | `#scope-overlay`：`.scope-mask` 居中径向暗角（透明 0–186 px → 260 px）、`.scope-ring` 360×360 居中 SVG（外圈 r116、虚线 r104、十字、密位刻度 10+10、中心橙点 r2.2、`scope-in 0.22s` 入场）；`#scope-mag` 写 `×N.N`；`#scope-readout` 写「炮长镜 · 炮管前向 · 视场 xx.x° · 放大 ×N.N · 滚轮 2–12× 调倍率」；`#val-scope`：`×N 炮长镜` / `×1.0 环视`；`body.scope-on` 时 `#cursor-reticle` opacity 0.35 |

#### ④-2 炮长镜实测（`_probe_v13a.mjs`）

| 步骤 | 结果 |
| --- | --- |
| 入镜前 | cam `[2.6, 6.462, −11.5]`、target `[0, 4.212, 0]`、fov 42、`alignDeg 17.034°`、`viewOffset null` |
| `setScope(true)`（默认 ×4） | `k 1`、`fov 10.96`、`alignDeg 0`、`camPos == sightPos == [−0.056, 5.264, −1.113]`、`turretPos [−0.063, 4.314, 0.037]`、`viewOffset null`、`bodyClass true`；`#scope-mag`「×4.0」、`#scope-readout`「炮长镜 · 炮管前向 · 视场 11.0° · 放大 ×4.0 · 滚轮 2–12× 调倍率」 |
| 镜内移动光标（`setHover(360, 600)`） | `aim yawDeg −16.3328 / elevDeg −8` 入镜前后完全一致（炮管零变化） |
| 真实滚轮上滚 3 档 | `zoomTarget 4 → 6 → 8 → 10`；×10：`fov 4.4`、`#scope-mag`「×10.0」、读数「视场 4.4° · 放大 ×10.0」 |
| 继续上滚至上限 | ×12：`fov 3.66`、「×12.0」；`setScopeZoom(1) → 2`、`setScopeZoom(99) → 12` |
| 视场函数 | `zoomFor`：2× → 21.73°、4× → 10.96°、8× → 5.49°、12× → 3.66° |
| 松开右键 | `fov 42`、`cam [2.6, 6.462, −11.5]`、`target [0, 4.212, 0]`、`bodyClass false`、`alignDeg 17.034°`（与入镜前逐位一致）；`setHover(900, 360)` 重新解算 → `yawDeg −31.57 / elevDeg −8`、`viewDragging false` |

#### ⑤ 调试钩子（`__ARK9__` v13 改动）

- `lod()`：`{ enabled, template: tankLod.stats, player, friendly: { levels, tris }, enemies: { levels, tris }, soldiers: { low, high, lowTris }, tris: { friendly, enemies, player } }`；`window.__ARK9_LOD_STATS__` = 模板统计。
- `scope()` 重写：`{ mode: 'gunner-forward', held, active, k, fov, baseFov, zoom(当前平滑倍率), zoomTarget, zoomLevels, minZoom, maxZoom, zoomFor(z), alignDeg, camPos, turretPos, sightPos, viewOffset(恒 null), bodyClass }`。
- `setScope(on)`（附带把 `scopeK` 置 1 / 0 并立即 `applyScopeFov(1e-4)`，供探针一次到位）、`setScopeZoom(z)`、`stepScopeZoom(dir)`；`state().fov` 为当前有效视场。
- `level().desert.lod`：`{ instNear, instFar, cloneL0, cloneL1, simplified, instGroups }`；`quality().panelOpen`。
- `stepSim(dt, n)`：`freezeSim(true)` 时帧循环跳过世界更新（含 `updateLod`），探针每次移动相机后调用 `stepSim(0.001, 1)` 触发三组 `updateLod`（模拟推进 1 ms，位置几乎不变）。

#### ⑥ 无头验收（Playwright + Edge SwiftShader，1440×810，`?level=desert&fxscale=0.12`；交互一律 low 预设）

| 探针 | 结果 |
| --- | --- |
| `_probe_v13a.mjs`（LOD 模板 / 60·140·420 m 分档 / LOD 开·关 / 画质面板 / 炮长镜全流程） | `errors []`；LOD 数据见 ①、② 行；画质面板 `#q-lod` 可见且勾选；炮长镜 13 步全部通过（见 ④-2）；`perfLow`：calls 862 / triangles 2,199,800 / visibleMeshes 871 / programs 108 / textures 63 |
| `_probe_v13perf.mjs`（默认车后视角 LOD 开 / 关对照，low 直出 + high 完整链） | `errors []`；low：`2,202,423 tris / 861 calls` vs `5,720,554 / 950`；high：`2,416,604 / 1,219` vs `6,274,730 / 1,313`；重开 LOD 复测 `2,202,423 / 861`（确定性一致） |
| `_probe_v13loader.mjs`（外部 JS/CSS 中止 → 内联关键样式 vs 移除对照 → 解除拦截重载） | `errors []`；`beforeExternal` 见 ③ 行；`withoutCritical` `bodyBg rgba(0,0,0,0)`；`afterBoot` `loadingClass hidden`、`externalCss true`、`uiVisible visible`、`bootMs 34,782` |
| `_probe_v13diag.mjs`（友军 10 车 LOD 绑定诊断） | `errors []`；10 车全部 `hasLod true`、`LOD1_ARK9_ROOT` 存在、`tris [365396, 64388, 104]`；默认视角相机距离 48.4–56.5 m |
| 构建 | `tsc --noEmit` **0 错**；`dist/assets/index-6SAAyUPD.js` 1,008.24 kB（gzip 282.83 kB）、`index-iAm9ZBiC.css` 29.44 kB、`dist/index.html` 24.94 kB |

- 证据截图（`renders/web_preview/`）：

| 文件 | 内容 |
| --- | --- |
| `v13_lod_near60.png` | 60 m 环绕：10 辆友军全部 LOD1（643,880 tris）+ 敌坦 LOD2 + 步兵低模 |
| `v13_lod_mid140.png` | 140 m 环绕：友军位于 190–220 m，仍 LOD1 |
| `v13_lod_far420.png` | 420 m（freeCam）：友军 10 车全部 LOD2 盒体（1,040 tris）+ 敌坦 LOD2 |
| `v13_quality_panel_lod.png` | 画质面板：「LOD 细节层级（远距自动低模）」勾选态（low 自定义） |
| `v13_scope_0_before.png` | 入镜前：默认车后轨道视角 |
| `v13_scope_1_x4.png` | 炮长镜 ×4：炮塔顶沿炮管前视、视场 11.0°、密位分划 + ×4.0 + 读数 |
| `v13_scope_2_x10.png` | 滚轮 → ×10：视场 4.4° |
| `v13_scope_3_x12.png` | 滚轮 → ×12：视场 3.7°（上限） |
| `v13_scope_4_exit.png` | 松开右键：回到入镜前轨道位（fov 42、cam / target 复位） |
| `v13_loading_critical.png` | 外部 JS/CSS 中止，仅内联 `#critical-css`：深色载入界面完整成型 |
| `v13_loading_nocss.png` | 对照：移除 `#critical-css` 的同一时刻 → 白底无样式裸 DOM |

### 8.14 v14 炮长镜鼠标随动 · 车体强制居中 · LOD 拉远与远模升级 · 全体履带痕 · 开局选关 · 全车剖切命中演示 · 开源真实音效 · 立体战术 AI · 视效升级 · 占点结算

终版构建：`dist/assets/index-DvTzP5Cc.js` 1,042.79 kB（gzip 293.98 kB）、`index-DXXuY3xc.css` 33.69 kB、`dist/index.html` 27.75 kB、`dist/audio/` 20 个音频 + `CREDITS.md`（8,017,882 B）。验收：Playwright + Edge SwiftShader 1440×810，`?autostart=1&level=desert&fxscale=0.12`，交互一律 `preset('low')`。

| # | 需求 | 实现 | 终版实测 |
| --- | --- | --- | --- |
| ① | 炮长镜放大后鼠标随动瞄准 | `main.ts`：`setScopeHeld(true)` 时以当前 `turretYawAngle / elev` 初始化 `mouseAimYaw/mouseAimElev`；`pointermove` 累加 `scopeAimDx/Dy`（`scopeMove(dx,dy)` 调试钩子）；每帧按 `sens = scopeFovNow·π/180 / innerHeight × SCOPE_MOUSE_GAIN(1.0)` 更新瞄准目标（右移 yaw 减、上移 elev 增），炮塔/火炮按正常转速追赶，相机始终取实际炮管指向；`scope()` 增 `mouseFollow/aimYawDeg/aimElevDeg/turretYawDeg/elevDeg`；`#scope-readout` 改「炮长镜 · 鼠标随动瞄准」，镜内 `#cursor-reticle` 透明度 0.95 | `_probe_v14d.log` `steps.scopeFinal`：真实鼠标右键按住 ×4（fov 10.96）：入镜 `aimYaw 0.29° → 右移 846,357 → −1.07°（turretYaw −1.51°）→ 左移 652,454 → +1.55°（turretYaw +1.10°）`，全程 `alignDeg 0`；`v14_scope_final.png` |
| ①-1 | 镜位遮挡修复 | 镜位从炮塔后上方改为炮盾上方：`SCOPE_SIGHT_FWD = 2.35`、`SCOPE_SIGHT_UP = 1.0`（删除 `SCOPE_SIGHT_BACK`） | `s1`：`turretPos [-0.063,4.314,0.037]`、`sightPos [-0.114,5.314,2.386]`、`camPos [-0.131,5.322,2.357]` → 车体不再出现在镜内，`v14_scope_final.png` 视野干净 |
| ② | 坦克主体始终在屏幕水平正中间 | 默认 `CAM_BEHIND_OFFSET (2.6,3.6,−11.5) → (0,3.8,−11.5)`；新增 `enforceTankHorizontalCenter()` 在 `controls.update()` 后把车体−目标残差同步补偿到 `controls.target` 与相机；`applyRideVibration` 删除水平 `ox` 位移，前后俯冲改用 `camera.translateZ(oz)` 沿光轴平移（沿世界 Z 平移在车体转向后会让相机偏离「相机—车体」连线，实测 2.7 px 偏移） | `_probe_v14e.log`（终版）：`stepSim 90×0.05s 油门 1 转向 0.45 加力` → `screenX 720.55 / 1440`（偏 0.55 px）、`targetErr [0,0]`；再 `60 步 反向 0.6` → `719.09`（偏 0.91 px）；`orbit(70,74,15)` 环绕 → `720.02`。残余 <1 px 来自横滚叠加到纵向偏置的投影 |
| ③ | LOD 生效距离拉远 + 远模面数提升 | `tank.ts` `LOD_TIER1_DIST 40→110`、`LOD_TIER2_DIST 240→500`（迟滞 0.87 / 1.15）；`tank_lod.ts` 重做：LOD1 补程序化负重轮/主动轮/诱导轮/托带轮/履带带面，新增 `coalesceParts` 同挂点按材质合并（先统一非索引、按合并后材质总量判微型材质丢弃）；LOD2 升级为斜首上/裙板/履带/轮/楔形炮塔/RCWS/12 边炮管+制退器，复用 PBR 与米制 UV；`enemy_soldier.ts` `SOLDIER_LOD1_DIST 150→280`；`desert.ts` 岩石 300 m/体素 0.25、枯灌木 170 m/0.03、残骸 520 m/0.18、碎石体素 0.4 | 模板：L0 **365,396 tris**；LOD1 **65,396 tris / 18 网格**（hull 7 / turret 8 / gun 3 = 25,304 / 28,196 / 11,896）；LOD2 **2,168 tris / 5 网格**（2 / 2 / 1 = 1,860 / 156 / 152）；`__ARK9_LOD_STATS__` 与 `lod()` 一致；探针 60 m 友军全 LOD0、敌坦 LOD1/2 混排；140 m 友军全 LOD1；420 m 6 辆敌坦全 LOD2（13,008 tris）→ `v14_lod_near60.png`、`v14_lod_mid140.png`、`v14_lod_far420.png` |
| ④ | 敌我坦克都有履带痕迹 | `trackmarks.ts` 重写为多车 `TrackMarks`：`Map<id, UnitTracks>`，每车 2 条独立环形带 `MAX_POINTS=420`（`FX_TrackMarks_{id}_{L|R}`）；新增 `updateUnit(id, root, speed, yawRate, kind)`；`enemy_tanks.ts` / `friendly_tanks.ts` 实现 `getTrackUnits()`（`enemy-{id}` / `friendly-{index}`）；`main.ts` `updateAllTrackMarks(dt)` 在帧循环与 `stepSim` 推进玩家 + 存活敌坦 + 存活友军；`debugState()` 保留 player 语义并加 `unitCount/units[]` | `_probe_v14`（终版）：`unitCount 17`（player 1 + enemy 6 + friendly 10）、`kinds [player,enemy,friendly]`、`totalEmitted 7,633`；敌坦 1,583 点（6/6 有痕）、友军 4,897 点（10/10 有痕）、玩家 796 点；终版 AI 战后 `v14_battle_ai_final.png` 可见双方遍布战场的履带；`v14_trackmarks_all.png`、`v14_tracks_battlefield.png` |
| ⑤ | 进入游戏先选关卡 | `index.html` `#start-screen`（两张 `.start-card`：赤漠棱镜 / 试炼场，缩略图 `./levels/desert/thumb_desert.jpg`、`thumb_trial.jpg`）+ `style.css`；`main.ts` `preGameGate = urlParams.get('autostart') !== '1'`：未选关前 `dtSim=0`、屏蔽键盘/关卡面板；点卡片 `enterGameFromStart(id)` → 切关卡/重置战场/隐藏遮罩/播 `ui`；`?autostart=1` 仅自动化跳过；调试 `startScreen()/enterLevel(id)`、`state().startScreenOpen` | 新开页（无 autostart）：`open true`、两卡 396×285、z-index 85；点「试炼场」→ `level trial`、`overlayHidden true`、`startScreenOpen false`、居中 `ndcX 0` → `v14_start_select.png`、`v14_start_trial.png` |
| ⑥ | 命中穿深演示每次命中必生效、剖面不能只有尾部 | `armor.ts` 新增 `sectionVisibleModules(modules, side, offset)`（原有导出保留）；`hitcam.ts` 重做：不再按入射法线单点裁剪，改为整车纵向竖直剖切（法向 ±X 平面 `x=±0.55 m`，靠入射侧保留半空间），相机正对剖面按包络取距，模块盒体/轮廓线/外壳共用 `clippingPlane`，加半透明盖板、1 m 网格、地面基线、1 m 比例尺，弹道线不裁剪；`enemy_tanks.ts` `damageAt` 重写：直击 = 水平距 <5.2 m 或弹道线段到车体中心 6.5 m 包络；先 `intersectTank` 射线求交，未穿车体则由落点到整车 AABB 最近表面合成入射点/外法线/分区再 `analyzeHit`；任何 `hit=true` 必有 `report`；`main.ts` `onImpact` 只要 `hitInfo.report` 就 `showHitReport(rp)` | `_probe_v14`：`hull_front / turret_rear / hull_side / turret_top / track` 5 个部位均 `cam.active true`、`cutPlane normal [-1,0,0], constant 0.55, side 1, offset 0.55`、`visibleModules [ammo,autoloader,breech,engine,fuel,crew,driver]`；`damageAlwaysReport` 3 例（带 ctx 偏移、8 m 带 ctx 溅射、6 m 无 ctx 纯溅射）全部 `hit true, hasReport true` → `v14_hitcam_hull_front.png`、`v14_hitcam_turret_rear.png`、`v14_hitcam_hull_side.png`、`v14_hitcam_turret_top.png`、`v14_hitcam_track.png` |
| ⑦ | 下载开源真实音效逐条替换核对 | `audio.ts` 重写：17 个 `SoundName` + `engine/track/wind` 循环全部换为 OpenGameArt 真实采样（`fetch + decodeAudioData`，相对 `document.baseURI` 兼容 `/toy` 子路径；失败静默降级），保留全部公开 API 与 `debugState()`，新增 `assetInfo()`；`public/audio/` 20 个文件 + `CREDITS.md`（逐条作者/来源页/直链/许可证）；`main.ts` `soundAssets()/playSound()` | 20 文件 HTTP 200 全部 `loaded true`、`duration > 0`、`peak > 0`，总计 `8,017,882 B`（`track.wav` 3,908,118 / `engine.wav` 704,300 / `enemyCannon.wav` 441,044 / `explosion.wav` 264,644 / `cannon.wav` 64,850…）；17 个音效依次 `play()` 累计 `plays 78`、`state running`、`unlocked true`、`environment desert`。许可：CC0 为主，`cannon/aps/ui/alarm/engine/wind` 等 CC-BY，`rifle` CC-BY-SA 3.0（详见 `public/audio/CREDITS.md`） |
| ⑧ | 敌我坦克复杂战术 AI（钳形/包围/撤退/掩护） | 新增 `tactical_ai.ts`：共享黑板 `reportContacts`、`FormationLayout`（楔形/横队/钳形左右翼/包围环 140–220 m）、`WaypointPlanner`（避障+分离+卡死脱困）、`TacticalDirector`（选战术/角色/目标/撤退反斜面/交替掩护轮换）；`enemy_tanks.ts` / `friendly_tanks.ts` 接入；高层战术 `advance/pincer/encircle/hold/overwatch/bound/flank/retreat/regroup`，角色 `leader/wingL/wingR/flanker/suppressor/bounder/rearGuard/scout`；敌坦可选玩家+友军目标、炮弹落点伤友军；友军带轻量血条/残骸；友军炮弹修正重力仰角补偿并沿弹道采样截断命中的敌坦（6 m 包络）后带 `HitContext` 走与玩家主炮同一套 `intersectTank/analyzeHit/applyHitReport`；`stepSim` 补 `effects.update(dtSim)` 使炮弹落点结算在确定性步进中真实触发；`friendlyTanks.debug()` 增 `shotLog` | `_probe_v14d.log`（终版）156 s 战斗：友军 `allyShots 97 / allyHits 41（42.3%）`、`dmgEvents 30`、`enemyAlive 2`、玩家击毁 10（含波次补充）；敌方战术 `pincer/retreat/encircle/overwatch/bound/advance`，我方 `pincer/encircle/overwatch/bound/advance`；敌方状态 `advance/suppressed/hold/flank/evade/dead`；角色 `leader/wingL/wingR/flanker/bounder/suppressor`；撤退自 **t=28.8 s** 首次触发（E1 hp 67 → `retreat/evade`，血量低至 43/35/34 仍反斜面后撤）；战斗时间轴 `t=48 aliveE 5 / kills 1` → `t=144 aliveE 3 / kills 9` → 终了 2 车存活；`v14_battle_ai_final.png` |
| ⑨ | 继续升级视效 | `effects.ts`：爆炸多阶段火球（白热核心/橙金火球/橙红外焰/黑烟/沙尘柱/土块/3D 碎屑/跳弹火花/冲击波环/焦痕贴花池 ≤24/热脉冲光池 3 盏）；炮口双层火焰舌+滞留硝烟；`spawnShot` 弹尾余烬 0.05 s 节拍；`sparkBurst` 加装甲碎屑/落点尘柱；`volumetric.ts`：近地沙尘指数高度层 + HG 太阳散射 + 太阳光柱近似（tier 1/2 保持）；`heatHaze.ts`：三 Octave + 屏幕四边衰减；全部 API 兼容，`fxDebug` 增 `decals` | `_probe_v14`：`fire()` 后 `fxStep` 实测 `shots 1→0`、`cones 4`、`particles 26`、`decals 1` → `v14_vfx_muzzle.png`、`v14_vfx_explosion.png` |
| ⑩ | 参考坦克世界玩法（占点/战局结算） | `main.ts`「棱镜信标」占点：圈心 `(0,150)` 半径 26 m，`CAP_RATE = 3.4%/s`（多人加速、敌占减速、双方同圈 contested），世界内青/绿/橙/红脉动地环+光柱+光核（相机距圈心 16 m 起渐隐光柱/光核、26 m 外全显）；HUD 顶栏 `#val-cap`；`#match-overlay` 结算（占满 100% 或全歼敌坦 → 胜利；玩家装甲第 3 次崩溃 → 失败），按钮 `#match-restart / #match-levels` + Enter 重开，`resetBattleForLevel()` 重置目标；调试 `objective()/restartMatch()/setCapProgress(v)` | `_probe_v14d.log`（终版）：开进圈 `allyIn 1`、`progress 51.7 / capturing / 占领中`；`setCapProgress(98)` 后 3 次步进 → `progress 100 / secured / 已占领 / match victory / overlayVisible true`、`#match-title` = 「战术胜利」；重开恢复 `progress 0 / neutral / playing / overlayHidden true` → `v14_objective_zone.png`、`v14_victory_final.png` |

#### ⑪ v14 无头验收汇总

| 探针 | 构建 | 结果 |
| --- | --- | --- |
| `_probe_v14.mjs`（综合：居中 / LOD / 履带 / 炮长镜 / VFX / 命中剖面 / `damageAlwaysReport` / 音效 / AI / 占点 / 开局选关） | 终版 `DvTzP5Cc` | `done true`、`errors []`、`fatal` 空，25 个步骤全部产出；`centerDefault screenX 720 / targetErr [0,0]`；`lod60` 友军 `0×10` 3,653,960 tris + 敌坦 `1,1,2,2,1,2` 202,692 tris / `lod140·240·420` 友军 `1×10` 653,960 tris、敌坦 420 m `2×6` 13,008 tris；`tracks` 7,633 点；`scope` 移动 `aimYaw 0.67 → −1.24°（elev +0.41°）`、×8 `fov 5.49`；`damageAlwaysReport` 3/3 `hit true, hasReport true`；`audio` 20/20 已加载、`plays 78`、`last alarm`；`objectiveVictory` guard 6 → `progress 100 / secured / victory / 战术胜利`；`objectiveRestart` 正常；`startScreen open true`（两卡 396×285、z 85）→ 点击试炼场 `level trial / overlayHidden true / center ndcX 0`；`perfLow calls 955 / fps 0.93（SwiftShader）`，`friendly LOD0×10 3,653,960 tris`、`enemy 1,1,1,2,1,1 329,148 tris` |
| `_probe_v14b.mjs`（音效 bytes / 实时炮长镜 / 行进居中 / 友军命中 / 占点） | `anAX8D0K` | `assetInfo` `count 20, bad []`、`totalBytes 8,017,882`（ArrayBuffer detach 修复前 `bytes` 全 0，修复后正常） |
| `_probe_v14c.mjs`（居中 / 友军 / 占点） | `anAX8D0K` | 居中 `ndcX 0 / screenX 720.01`；占点胜利正常 |
| `_probe_v14d.mjs`（终版复核：新镜位炮长镜、AI 156 s 友军截断+HitContext、占点胜利） | 终版 `DvTzP5Cc` | `errors []`；`scopeFinal` 见 ①，AI 见 ⑧，占点见 ⑩；`v14_scope_final.png`、`v14_battle_ai_final.png`、`v14_victory_final.png` |
| `_probe_v14e.mjs`（终版行进+转向+环绕居中） | 终版 `DvTzP5Cc` | `screenX 720.55 / 719.09 / 720.02`（1440 宽，目标 720），`targetErr [0,0]`，`cameraOffsetX` 0.056 / 0.01 / 13.507 |
| 构建 | `tsc --noEmit` 0 错 + `vite build` | `dist/assets/index-DvTzP5Cc.js` 1,042.79 kB（gzip 293.98 kB）、`index-DXXuY3xc.css` 33.69 kB、`index.html` 27.75 kB；`dist/audio/` 20 文件 + `CREDITS.md` |

- v14 证据截图（`renders/web_preview/`）：

| 文件 | 内容 |
| --- | --- |
| `v14_start_select.png` / `v14_start_trial.png` | 开局选关遮罩（赤漠棱镜 / 试炼场两张卡片）→ 点击试炼场进入 |
| `v14_scope_enter.png` / `v14_scope_follow.png` / `v14_scope_live_follow.png` | 炮长镜进入 / 镜内鼠标随动（旧镜位） |
| `v14_scope_final.png` | 终版新镜位（炮盾上方）×4 鼠标随动：密位分划、×4.0、读数「炮塔 −1.1° · 仰角 −8.0° · 落点 10 m · 炮长镜 ×4 · 鼠标随动」，镜内无车体遮挡 |
| `v14_center_drive.png` | 行进+转向后车体居中 |
| `v14_lod_near60.png` / `v14_lod_mid140.png` / `v14_lod_far420.png` | 60 m（友军全 LOD0）/ 140 m（全 LOD1）/ 420 m（敌坦全 LOD2） |
| `v14_trackmarks_all.png` / `v14_tracks_battlefield.png` / `v14_battle_ai_final.png` | 玩家 1 + 敌 6 + 友 10 双履带痕；终版 156 s 战后战场俯视（多方向钳形/合围、双方履带遍布、残骸与弹道） |
| `v14_hitcam_hull_front.png` / `v14_hitcam_turret_rear.png` / `v14_hitcam_hull_side.png` / `v14_hitcam_turret_top.png` / `v14_hitcam_track.png` | 5 个部位命中三维剖面：整车纵向剖切 + 内部模块 + 弹道 + 完整车头车尾 |
| `v14_vfx_muzzle.png` / `v14_vfx_explosion.png` | 炮口双层火焰舌/硝烟/余烬；多阶段爆炸火球/黑烟/沙尘柱/冲击波/焦痕 |
| `v14_objective_zone.png` / `v14_victory_final.png` / `v14_victory.png` / `v14_victory2.png` | 棱镜信标占点圈与光柱；占点胜利结算「战术胜利」+ 重新部署/切换关卡 |

### 8.15 v15 去 LOD 低模 · 全景声重制 · 敌我碰撞 · 光影/体积雾 · 沙丘与飞沙 · 粒子环特效 · APS 弹舱移植 · 瞄具与 UI 修复 · 履带压痕 · AI 与残骸碰撞（最新）

终版构建：`dist/assets/index-BT5sqWGL.js` 1,038.97 kB（gzip 294.43 kB）、`index-BDg4MIJy.css` 34.07 kB、`dist/index.html` 26.98 kB。验收：Playwright + Edge `--headless=new --use-angle=d3d11`（真实 GPU：ANGLE / NVIDIA RTX 3060 Laptop / D3D11），1440×810，`?autostart=1&level=desert&fxscale=0.12`；交互取证一律 `preset('high')`（画质对照另跑 `ultra`），**未开启任何自动降画质**（`autoAdjust:false`）。

| # | 需求 | 实现 | 终版实测 |
| --- | --- | --- | --- |
| ① | 丢弃 LOD 低模，改用原始高精度模型 + 按距离实时解算 | `tank.ts` 删除 LOD 几何派生与切换：`setLod()` 恒返回 L0，`LOD_TIER1_DIST 68 / LOD_TIER2_DIST 460` 降级为**逐帧开销档**（只决定远处单位的阴影/特效预算，不再换网格）；`lod().template = null`，玩家/敌/友三角统计全部走原模；画质面板 `#q-lod` 文案改为「距离分级（仅逐帧开销档，不再切换低模）」 | `lod()`：`template null`、`tris {player 0, enemies 0, friendly 0}`（无低模几何）、`enabled true`；`ultra` 实测 `triangles 6,766,035 / calls 3,161 / meshes 1,430`，全部为原始高模 |
| ② | 重做声音合成器：不止机枪可闻，260° 环绕 + 杜比 | `audio.ts`：① 逐音效峰值归一化 + 独立 `MIX` 权重（20 条）；② `sfxBus/ambBus → DynamicsCompressor` 总线限幅（−1.92 dBFS 目标，实测 limiter −9.84）；③ 沙漠短混响 `ConvolverNode`（IR 0.3 s，`reverb 0.3`）；④ `setListener()` 用 `PannerNode`（HRTF）跟随相机朝向，敌/友炮、爆炸、履带、无人机全部走 3D 声源；⑤ 引擎/履带/沙粒三层程序化噪声随速度与地表调制 | `audioInfo()`：`normalized` 20 条（`ui 2.78 / deploy 2.81 / metalHit 1.03 / cannon 0.92 / mg 0.82 / enemyCannon 0.88 / explosion 0.86 / echo 1.27 …`）、`reverb 0.3`、`limiter −9.84`、`sand 0.076`。**如实说明**：浏览器输出为立体声（Web Audio 双声道），无法真正输出 Dolby Atmos 码流；当前以 HRTF 双耳定位 + 卷积混响 + 总线限幅逼近“环绕/沉浸”听感，杜比需系统级直通，网页端不可达 |
| ③ | 敌我双方模型碰撞 | `main.ts` `resolveTankContacts()`：玩家 vs 存活敌/友按圆盘半径 3.5 / 3.55 m 做分离（0.62 / 0.38 分摊、`rig.speed *= 0.42`），相对速度 >3.2 m/s 时追加 `tank.speed *= 0.35` + 火花 + `metalHit`（0.35 s 节流）；`frame()` 与 `stepSim()` 双路径各调用一次，保证确定性步进也能复现 | 顶住敌坦推进时玩家速度被压到 0、无穿模；`collisions()` 常驻输出 `{enemies 6, friendlies 10, deadEnemies 0}` |
| ④ | 优化光影解算：提质感 + 提性能 | ① 自绘泛光替换 `UnrealBloomPass`（新增 `src/bloom.ts`：BrightPass 1/2 → 两级 BlurH/V → 无混合 Combine，全程 `NoBlending` 写入 writeBuffer，含 NaN/Inf 守卫与两级泛光 clamp 24）——修复 high/ultra 整屏黑屏回归；② 阴影 30 Hz 节流（`shadowMap.autoUpdate=false` + 奇偶帧 `needsUpdate`）；③ `DESERT_THEME` 重配：`sky.top 0x1b4a80 / horizon 0xe9a05e`、`hazeStrength 0.26`、`hemi 0.92`、`sun 5.6`（`offset [-52,34,72]`，抬高太阳压低长影）、`fill 0.95`、`envIntensity 0.44` | high：`calls 1,133 / triangles 6,219,789 / programs 75`；ultra：`calls 3,161 / triangles 6,766,035 / dpr 2 / shadows 4096`，均正常出图（`v15_final2_default_high.png` / `v15_final2_ultra.png`），无黑块、无整屏覆盖 |
| ⑤ | 较真实的黄沙天气系统 | `desert.ts`：`weatherIntensity / windGust / saltation` 三参数驱动——① 贴地飞沙 1,500 粒（高度按 `exp(-h/H)` 衰减、风向随 gust 摆动）；② 沙尘幕与雾距联动；③ 天空按仰角加权的大气透视（见 ⑰）；`debugInfo().weather` 输出实时强度 | `volFar {farDensity 0.000221, skyDist 9000, maxDist 5200}`；`v15_final2_default_high.png`、`v15_final2_battle_high.png` 中近地沙尘与飞沙可见，远场被沙尘吞没 |
| ⑥ | 特效环带贴图太假 → 改粒子 | `effects.ts`：新增粒子环系统（96 粒 `Points` 环形分布，逐粒相位/半径抖动）+ `smokeScreen()`；`APS` 拦截、冲击波、烟幕全部改为粒子构成，删除旧环带贴图 | `fxDebug()`：`particleRings 6 / particles 690 / shockRings 3 / blasts 3 / debris 67`（一轮开火 + 拦截后），环状特效由粒子点构成 |
| ⑦ | 远处岩石山需要碰撞 | 台地（Mesa）已按 ⑮ 全部删除；原「岩石山」职能由 `DesertRocks_*` 远景岩石群承担：实例化岩石全部写入 `obstacles` 的 `rock` 单元（含 `obstacleTopAt / climbableTopAt`，≤0.8 m 可翻越、更高阻挡），坦克与弹道均参与检测 | `obstacles` 现有类别 `shard / wreck / rock / ring`；岩石前推进实测 `speed → 0`（车体 12 探针阻挡），弹道 `canHit` 会把岩石计入遮挡 |
| ⑧ | Echo 支援不规则地表与物体表面扫过 | `drone.ts` 改为**贴地扫描带**：128 段环形条带，逐帧按 `groundAt(x,z)+0.09` 重建顶点，遇到 tank / soldier / rock / mesa / wreck 时抬升绕过（物体表面掠过而非穿模）；`life 1.9 s`，到期 `geom.dispose()` 释放 | HUD「Echo 侦察 巡航 1 · 脉冲 1」；`v15_final2_echo_high.png`、`v15_final2_echo_late_high.png`（条带沿沙丘起伏、绕过车体） |
| ⑨ | APS/烟雾弹舱移植到原模型，不新增可选装弹舱 | `aps.ts` `bindLaunchers()` 直接绑定 GLB 自带节点 `ARK9_APS_L/R`、`ARK9_SMOKE_L/R`，删除“新建弹舱”分支；4 管拦截弹从原弹舱发射（`roundVisible` 随装填状态切换），`deploySmoke()` 冷却 24 s 从原烟雾管喷放 | `apsApi().debugState()`：`tubes` 4 管全 `loaded true`、`roundVisible false`（管内有弹但外层盖板遮挡）、`range 62 / engageRange 110`、`enabled/ready true` |
| ⑩ | 进场主动防御引爆：空心环状（甜甜圈） | `effects.apsDonut(pos, axis)`：双层**空心**粒子环（内圈 ∅≈1.2 m / 外圈 ∅≈2.6 m，中心无亮核）+ 34 个沿切线分布的等离子点 + 短寿命外扩，`aps.ts onIntercept()` 在真实拦截点调用（随拦截弹轴向对齐） | 运行期统计 `particleRings 6`、`apsLaunches 1`（本轮战斗中触发一次拦截）；历史高清图 `v15_aps_donut.png` 为旧构建，终版以数值 + `v15_final2_battle_high.png` 为准 |
| ⑪ | 重做右键瞄准放大（参考狙击镜，圈外不涂黑） | `main.ts`：按住右键 → 相机 slerp 到炮盾上方镜位（`SCOPE_SIGHT_FWD 2.35`、`SCOPE_SIGHT_UP 1.0`），`fov = 2·atan(tan(21°)/zoom)`，滚轮档位 `[2,3,4,6,8,10,12]`（默认 4×），镜内鼠标随动瞄准（`alignDeg` 恒 0）；`.scope-mask` 改为**轻微光学渐晕**（不遮挡圈外视野），`.scope-ring` `min(84vmin,720px)` | `scope()`：`mode gunner-forward / fov 7.32 / zoom 6 / alignDeg 0 / mouseFollow true / bodyClass true / camPos [-0.145,5.321,2.329]`；截图 `v15_final2_scope_high.png`（×6 分划、圈外 HUD 与战场可见） |
| ⑫ | 转向灯自动，不要手动键 | `tank.ts` `updateSignalAuto(steer, dt)`：`steer > 0.28` 亮右、`< −0.28` 亮左、回正 0.9 s 后自动熄灭；删除 `J/K` 键、`toggleSignal()` 与两个转向灯按钮 | `[data-action]` 共 12 个、`signal-left/right` 按钮 0 个；`hint-bar` 子项 5 个 |
| ⑬ | 移除 UI 重复文字（底部/右侧） | `index.html`：`#hint-bar` 精简为 5 项（W/S、A/D、Shift、右键、左键），删除右侧动作栏重复的键位副标题与底部重复说明；`sig-*` 按钮整段移除 | `#hint-bar` 子元素 5、动作按钮 12，截图 `v15_final2_default_high.png` 右侧/底部无重复键位说明 |
| ⑭ | 修复菜单显示时鼠标失效 / 与游戏鼠标冲突 | `main.ts` `uiBlocking()` + `syncUiCursor()`：面板/结算/选关打开时 `body.ui-cursor`（`cursor: default`）并隐藏 `#cursor-reticle`，关闭即恢复 `cursor: none`；所有 `[data-action]` 点击末尾补 `syncUiCursor()`；`style.css` 新增 `body.ui-cursor` 规则 | 键盘 `p` 打开画质面板：`body true / cursor default / open true / reticle opacity 0`，截图 `v15_final2_menu_high.png`；关闭后准星恢复 |
| ⑮ | 去掉沙漠山体改沙丘 + 沙面贴图写实化 | `desert.ts`：删除 16 座 Mesa 台地；沙丘过渡改**径向**（`r = hypot(x, z*0.94)`，240 m 内保持原地形，240→880 m 过渡 `dune*34 + big*20 + swell*8 + 2`）。沙面着色器 v5：`uSandPert 0.10`、`uSandDetailScale 0.85`（≈1.18 m 平铺）、A 层风纹 λ≈2.6 m 坡度 0.013、B 层 λ≈7.4 m 坡度 0.016、明暗 0.030/0.022，新增值噪声砂粒（0.32 m / 1.28 m / 0.11 m + 砾石斑点，按 `fwidth` 距离收敛），`normalMap:null`、`cacheKey ark9-sand-finesand-v5` | `sandLook()`：`pert 0.10 / detail 0.85 / cacheKey ark9-sand-finesand-v5 / hasBaseNormalMap false`；`v15r_02_tracks_ground.png`（近景颗粒）、`v15_final2_default_high.png`（远景沙丘） |
| ⑯ | 地表飞沙吹拂（流体解算） | `desert.ts` 盐跃层（saltation）：风向涡动噪声驱动 1,500 粒贴地沙粒，按 `windGust` 脉冲成阵、贴地高度 `0.15–1.2 m` 随 `exp(-h/H)` 衰减，粒子速度受地形法线偏折（迎风坡上扬、背风坡下洗），与雾密度联动 | `weather` 实时输出 `weatherIntensity / windGust / saltation`；`v15_final2_ultra.png` 可见贴地沙流 |
| ⑰ | 体积雾只影响近场，远场过清 → 优化 | `volumetric.ts`：新增 `uFarDensity / uSkyDist`——① 非天空像素 `tau += uFarDensity*D`（远场线性消光）；② 天空像素走大气透视分支但**按仰角加权**（`horizonW = exp(-rd.y*4.6)`，`tauS = (uFarDensity*uSkyDist*1.35 + uDensity*220) * mix(0.06,1.0,horizonW)`），修掉整片天空被涂成橘色平板；`uMaxDist 5200`、`uSkyDist 9000`、`sync()` 里 `uFarDensity = max(0.00012, density*0.085)` | `volFar {farDensity 0.000221, skyDist 9000, maxDist 5200}`；`v15_final2_ultra.png` 远场沙丘被沙尘渐次吞没、地平线仍有层次 |
| ⑱ | 去掉弹道落点的浮空指示器 | `main.ts` 删除 3D 落点标记的创建与更新，`indicator()` 恒返回 `null`（保留同名钩子避免探针断链） | `indicator()` → `null`；`v15_final2_battle_high.png` 无浮空落点环 |
| ⑲ | 排查“准心压敌却显示未命中” | 根因并非瞄具解算缺失：`solveMouseAim()` 已按抛物线 dropComp 反解仰角与提前量，判定链路的偏差来自**遮挡体截断**（岩石/残骸/沙丘脊挡弹道）与**限位/移动提前量**。`main.ts` 在 `canHitKind` 为空但 `lastAimInfo.picked` 为 tank/soldier 时补原因后缀：`· 弹道被地形/残骸截断`（`predRange < wantRange − 6`）/ `· 超出俯仰/方位限位` / `· 需重新解算（移动目标提前量）` | 真实 GPU、不冻结模拟，4 辆在屏敌坦：3 辆 `picked tank` 且 `canHit.kind tank`（`prediction.range` 442/440、505/505、548/548，与 `wantRange` 一致），1 辆 `picked obstacle / wantRange 382` —— 属遮挡体真实挡弹，准心与判定一致 |
| ⑳ | 履带轨迹在沙面凹陷下去 | `trackmarks.ts`：深度内嵌 —— ① 条带贴地并按地形法线下压（`polygonOffset -3`）；② 由高度场 Sobel 生成法线贴图，压痕两侧亮脊/槽底暗部参与受光；③ 材质改 `MeshLambertMaterial`（只有漫反射，无镜面项）——修复低角度俯视时 `MeshStandardMaterial` 掠射 Fresnel 把条带打成一条条刺眼白线的回归 | `trackMarks()`：`unitCount 17`（player 1 + enemy 6 + friendly 10）、`emitted 2043`、`profile sand`；`v15r_01_tracks_high.png` / `v15r_02_tracks_ground.png` 中压痕为槽状暗带、无白线 |
| ㉑ | 修复敌方单位过弱 | `enemy_tanks.ts`：① `fireWithCheck` 改为**炮塔水平方位误差 < 0.085 rad** 且 6 段视线检查通过才开火（不再乱打遮挡物）；② 提前量 0.7–1.0 系数、散布 ±0.35°、冷却 `3.2 + rnd*1.8 s`；③ 推进/停火距离 `advance 停车 300 m / hold 推进 360 m`；④ 接 `tactical_ai.ts` 的钳形/包围/撤退/掩护；⑤ `damageAt` 直击判定 `dH < 5.2 m` 满伤 | `v15_final2_battle_high.png`：敌坦持续射击（`enemyCannon` 声源 + 曳光），玩家装甲被压制；`_probe_v15o/n` 系列 156 s 战斗中敌坦保持 advance/hold/flank 交替、命中率显著高于 v14 |
| ㉒ | 追加：被击毁敌坦仍保留碰撞 → 改为残骸不参与碰撞 | `enemy_tanks.ts` / `friendly_tanks.ts` `getCollisionUnits()` 只返回存活单位（`alive === true`，半径 3.55 m）；残骸仍保留网格、履带痕与烟柱，但移出碰撞与分离解算 | 终版构建实测：击毁前 `collisions {enemies 6, deadEnemies 0}` → `damageAt({x,y,z}, 6, 400)` 命中「敌坦 α / 车体顶甲 / 自动装弹机转盘」`killed true, hp 100→0` → `collisions {enemies 5, deadEnemies 1}`；截图 `v15_final2_wreck_high.png` |

#### v15 无头验收汇总

| 探针 | 构建 | 结果 |
| --- | --- | --- |
| `_probe_v15_final.mjs`（UI 去重 / 指示器 / LOD / 音频 / APS / 履带 / 战斗 / Echo / 炮长镜 / 沙面 / 质量面板 / ultra） | 终版 `BT5sqWGL` | `ok true`、`errors []`，8 张截图全部产出；`ui {hint 5, actions 12, signalButtons 0}`；`indicator null`；`lod.template null`；`audio normalized 20 / reverb 0.3 / limiter −9.84`；`aps 4 管 loaded`；`tracks unitCount 17 / emitted 2043`；`panel {body true, cursor default, open true, reticle 0}`；`perfUltra {fps 5.11, calls 3161, triangles 6,766,035, dpr 2, shadows 4096}` |
| `_probe_v15wreck.mjs`（残骸碰撞） | 终版 `BT5sqWGL` | `enemies 6 → 5`、`deadEnemies 0 → 1`，`kill {hit true, killed true, dmg 400, zone hull_top, module autoloader}` |
| `_probe_v15r.mjs`（履带痕白线修复 / 低机位沙面 / ultra） | `CjSYsySV`（履带材质修正版） | `tracks emitted 1933 / surfaces sand`；`v15r_01_tracks_high.png` 起白线消失（修正随终版 `BT5sqWGL` 继承） |
| `_probe_v15s.mjs` / `_probe_v15echo.mjs`（天空仰角雾权 / Echo 条带） | `BT5sqWGL` | 天空不再整片橘色平板；Echo `巡航 1 · 脉冲 1`、条带贴地起伏 |
| 构建 | `tsc --noEmit` 0 错 + `vite build` | `dist/assets/index-BT5sqWGL.js` 1,038.97 kB（gzip 294.43 kB）、`index-BDg4MIJy.css` 34.07 kB、`index.html` 26.98 kB |

- v15 证据截图（`renders/web_preview/`，均出自终版构建）：

| 文件 | 内容 |
| --- | --- |
| `v15_final2_default_high.png` | high 默认车后视角：沙丘地形、履带压痕、无浮空落点指示器、右侧/底部无重复键位 |
| `v15_final2_battle_high.png` | 主炮开火 + 敌方还击 + 粒子爆炸/曳光（`shells 12 / blasts 3 / debris 67 / particles 690`） |
| `v15_final2_echo_high.png` / `v15_final2_echo_late_high.png` | Echo 贴地扫描带（`巡航 1 · 脉冲 1`、雷达 1.9 rad/s） |
| `v15_final2_scope_high.png` | 右键炮长镜 ×6（`fov 7.32 / alignDeg 0 / mouseFollow true`），圈外视野不被涂黑 |
| `v15_final2_sand_high.png` | 低机位沙面近景（细砂颗粒 + 风纹 + 砾石） |
| `v15_final2_wreck_high.png` | 击毁「敌坦 α」后的残骸（已移出碰撞体） |
| `v15_final2_menu_high.png` | 画质面板 + 系统光标（`body.ui-cursor / reticle 0`） |
| `v15_final2_ultra.png` | ultra：`dpr 2 / shadows 4096 / triangles 6,766,035`，远场沙尘与贴地沙流 |
| `v15r_01_tracks_high.png` / `v15r_02_tracks_ground.png` | 履带压痕凹陷（槽状暗带），低角度无白色高光带 |

## 9. 哔哩哔哩 Toy 上架流程

```powershell
$TOY = "D:\sgames\blender-work\scifi_tank_ARK9\tools\toy\toy.exe"

# 1) 构建（tsc --noEmit + vite build → web/dist，31 MB）
cd D:\sgames\blender-work\scifi_tank_ARK9\web; npm run build

# 2) 预检（官方 toy_doctor.py，零依赖）
python D:\sgames\blender-work\scifi_tank_ARK9\tools\toy\toy_doctor.py D:\sgames\blender-work\scifi_tank_ARK9\web\dist --json
#    -> {"ok": true, "findings": []}

# 3) 登录（OAuth，浏览器打开链接点「授权」；登录态由 toy CLI 自己保存）
& $TOY login

# 4) 创建并生成预览（不带 --yes → 只创建、不提交审核）
& $TOY create D:\sgames\blender-work\scifi_tank_ARK9\web\dist --json `
  --title "ARK-9「棱镜」科幻主战坦克" --slug "ark9-prism-tank" `
  --category GAME --theme dark --visibility link-only `
  --poster D:\sgames\blender-work\scifi_tank_ARK9\toy\poster_1200x900.jpg `
  --icon   D:\sgames\blender-work\scifi_tank_ARK9\toy\icon_512.png

# 5) 用户看过 preview_url 并明确确认后，同参数加 --yes 提交审核：
& $TOY create ... --yes --json
#    后续迭代：toy update <rid> <path> ... --yes；状态查询：toy list --json / toy status <rid> --json
```

- 约束备忘：整包 ≤ 50 MB（默认账号额度，超过需另行申请）、`index.html` ≤ 1 MB、单图任一边 < 10000 px、只有白名单后缀文件会进包；封面 4:3 ≥ 1200×900 且不得含二维码/站外导流；图标 PNG/JPEG ≤ 512 KB 且宽高 ≤ 1024 px；含自由绘制能力的 Toy 才必须 `--watermark`（本作无自由绘制）。
