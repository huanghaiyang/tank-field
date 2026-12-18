# ARK-9「棱镜」可动模型 · Blender 工程说明（v5 模型：空心炮管 + 写实 PBR v2；Web 预览站 v10：弹药/炮口激波/无人机/履带轨迹）

本说明对应 `blender/ARK9_MASTER.blend`（Blender 5.2.2 LTS 构建并验证）。模型按《ARK-9_棱镜_Blender建模设计说明书》的坐标、比例与可动定义从零程序化生成，**模型、8 套 PBR 贴图与所有几何细节均由项目脚本程序化生成，未使用任何外部模型或扫描贴图素材**。PBR 贴图已全部打包进 `.blend`，打开即用。

> **v10 弹药 / 炮口特效 / 无人机 / 履带轨迹（最新，仅 Web 预览站运行时代码，`.blend` / `ark9.glb` 未改动；全部为程序化几何/贴图，无新增外部素材）**
> 1. **主炮炮弹 3D 模型（`effects.ts`）**：`makeShellGroup` 程序化弹体——`LatheGeometry` 16 点母线旋转体（船尾 + 弹带 + 弹体 + 尖拱风帽）+ 4 片尾翼 + 铜弹带环 + 曳光示踪环 + 尾部示踪发光球 = 8 个子对象，总长 1.08 m、口径半径 0.078 m，+Z 为飞行方向；`shellPool{player,enemy}` 对象池复用，`ActiveShot.shell` 逐帧按弹道切线定向；飞行点光 35 cd / 距离 30 m、辉光头 0.62 m（不冲淡弹体金属质感）。
> 2. **炮口激波 + 硝烟 + 制退器喷流（`muzzleFlash(pos, dir, brake)`）**：垂直炮膛轴线的马赫盘激波环 ×2（0.28→1.9 m / 0.20 s；0.16→1.15 m / 0.30 s）+ 前推激波锥（sx 0.85 / sy 0.36 / grow 1.8）+ 高速径向烟团 12 + 滞留烟幕 5；`tank.getBrakeInfo()` 自 `gunRecoil` 矩阵给出制退器中心与左右后前三向，每侧发侧喷闪光 + 侧向激波环（→1.0 m）+ 侧向激波锥 + 6 团侧向烟柱（初速 12–25 m/s），后向泄流闪光 + 5 团后向烟；配套 `tank.triggerRecoil()` 后坐 0.32 m。
> 3. **雷达常转（`tank.ts`）**：`radarAngle` 每帧无条件积分 `radarSpinRate = 1.15 + deploy·0.95` rad/s（行军 1.15 / 战斗展开 2.10），写 `RIG_Mast_Spin.rotation.y`。
> 4. **无人机建模与放飞（新文件 `drone.ts` `DroneSquad` + `main.ts` 接入）**：程序化折叠翼倾转旋翼无人机（六棱隐身机身 + 光电球 + 双进气道 + V 型双垂尾 + 后掠主翼/翼尖小翼/挂架 + 双倾转短舱三叶桨与桨盘模糊，总长 0.64 m、展开翼展 ≈1.04 m）；`eject`(0.62 s 垂直弹射升高 1.85 m，转子 0→255 rad/s) → `unfold`(0.50 s 机翼后掠 1.22→0.06 rad，再升 0.42 m) → `transition`(0.72 s 短舱 −π/2→−0.10，加速 0→15 m/s、爬向 10.5 m) → `cruise`(绕车 R=17 m 盘旋 34 s，坡度 clamp(−yawRate·0.5, ±0.6)) → `retire`(3.2 s 离场并复位弹射管)；6 个弹射管 `RIG_Drone_D01..06` 单独保留并按放飞/回收隐藏与复位；`B` 键 / 「无人机」按钮，HUD `B · n/6`，音效 `droneLaunch / droneFly`。
> 5. **履带轨迹（新文件 `trackmarks.ts` `TrackMarks`）**：左右两条贴地压痕带（半宽 0.30 m、采样 0.32 m、环形缓冲 420 点/侧、保持 30 s + 淡出 15 s、瞬移 >6 m 断链），程序化 Canvas 人字纹 128² 贴图 + RGBA 顶点色逐点老化；单帧位移 ≥ 采样间距时沿位移线段等距补点，低帧率下密度与弯道连续性不变。
> 6. **机枪子弹 3D 模型（`effects.ts`）**：30 mm 弹长 0.17 m（黄铜弹壳 + 弹头锥 + 尾部曳光发光球），对象池上限 72，`MgTracer.mesh` 逐帧随速度移动。
> 7. **无头验收（`web/_probe_v10.mjs` / `.log` 与 `_probe_v10_shell.mjs` / `.log`，Edge + SwiftShader 1440×810，`?level=desert&fxscale=0.08`，boot 20.65 s，0 错误）**：雷达 3 帧 Δ1.38 rad（rateIdle 1.15 → rateCombat 2.10）；开火同步 `shotsSpawned 4→5 / shellsSpawned 4→5 / shocksSpawned 2→6 / brakeJets 0→2`，第 1 帧 `shots 3 / shells 3 / shockRings 4 / cones 4 / particles 364`；`lastShell {kind:"player", childCount 8}`；机枪 `mgTracers 36 / bullets 36`；无人机 `podsVisible` 放飞瞬间 `[false,true×5]`、状态段 eject→unfold→transition→cruise→retire→39.20 s 回收、结束 `podsFree 6 / pods 6×true`；履带 `trackMid` L/R 各 19 点 108 索引 → `trackEnd` emitted 99、L 46 点 / R 53 点（右转外侧行程更长）、复位后 points 0；整帧 calls 757 / tris 1.36 M。截图 `renders/web_preview/v10_00…v10_09b*.png`。详见 `web/README.md` 8.10。

> **v9 履带与机械悬挂重设计（上一版，仅 Web 预览站运行时代码，`.blend` / `ark9.glb` 未改动）**
> 1. **悬挂（`web/src/tank.ts` 重写行走系）**：每侧 7 个负重轮各自挂到新建摆臂枢轴 `Group`（枢轴在轮心后方 0.33 m；原 `RIG_Susp_Carrier_* → ARK9_SUSP_ARM_* / ARK9_AXLE_* / ARK9_WHEEL_*` 层级保留并整体随枢轴摆动）。上跳 0.16 m / 下垂 0.16 m，摆臂角 `a = −asin(c/0.33)`，轮心沿摆臂圆弧移动 `cy = 0.36 + c`、`cz = lz − 0.33 + 0.33·cos a`。每帧 14 个轮位做支撑采样（`max(groundAt, climbableTopAt)`）→ 最小二乘平面拟合目标位姿 `(y, pitch, roll)` → 硬限位（任一轮压缩超过上跳行程则整车上抬 `emax`）→ 弹簧-阻尼逼近（垂向 ω=11 ζ=0.52；俯仰/侧倾 ω=10 ζ=0.58），车体带滞后与回弹；敌方 LOD 坦（`simple` 模式）仍走原四点地形采样。
> 2. **自适应履带闭合环（74 节/侧，名义环长 74×0.1888 = 13.9712 m）**：诱导轮弧（0.345）→ 8 段下公切线 + 7 段负重轮底包弧（0.31）→ 主动轮弧（0.385）→ 上支直线，切线点/包角由当前轮心解析求得；下支按 0.085 m 采样叠加地形/矮岩支撑把履带垂坠顶起（单点上限 `DRAPE_MAX=0.14 m`）；诱导轮张紧器 `idlerDz ∈ [−0.16, +0.22]` 每帧迭代回正环长并同步移动诱导轮节点；链节按 `(dist + i·L/74) mod L` 等弧长重采样到环上，切线角定姿态 `q = Rx(π − θ)`；左右履带弧长用差速轮速积分（原地转向履带反向），负重轮/主动轮/诱导轮/托带轮按各自半径滚转；静止且压缩量不再变化时跳过重建。
> 3. **障碍物与地形支撑（`web/src/obstacles.ts`）**：新增 `rockCells` 单元索引、`obstacleTopAt(x,z,fromY,groundY)`、`climbableTopAt(x,z,fromY,groundY,maxRise)`；`ROCK_CLIMB_MAX = 0.8 m`——顶面高出地面 ≤0.8 m 的砂岩矮岩可翻越（负重轮上跳 → 车体抬起 → 履带沿岩面弯折 → 越过），更高岩石/残骸/晶柱/台地由 12 个车体轮廓探针 `blockedAt` 挡住并停车（`speed=0`，斜向撞挡时单轴滑动 ×0.86）。初版 1.2 m 阈值会让 1 m 巨石刮进车体前悬并把环长顶到 15.87 m，已收紧。
> 4. **无头验收（`web/_probe_susp.mjs` / `.log`，Edge + SwiftShader 1440×810，boot 18.0 s，0 错误）**：出生点 pitch −2.49° / roll +2.49°、14 轮接触、loopLen 13.9729/13.9732；试炼场平地 comp 全 0、pitch/roll 0；沙丘侧坡 roll −6.353°、comp −0.0021…+0.0120、idlerDz [−0.0892, −0.0992]；沙丘行驶 2.5 s heave 2.526→2.597、pitch −0.33°→−0.84°、roll −6.35°→−5.64°；矮岩（rise 0.52）翻越：compMax 0.16 打满、车体抬升 0.90→1.20→0.99、pitch −2.96°→+0.86°、越过后 relZ +11.98、14 轮复位、idlerDz −0.0732、loopLen 13.9715（越障中最大 14.0978，+0.9%）；晶柱前停在 z=81.10（晶柱 z=88）且 speed=0；`tank.update()` 平均 0.751 ms。截图 `renders/web_preview/susp_01…09*.png`。详见 `web/README.md` 8.9。

> **v8 哔哩哔哩 Toy 上架（上一版）**
> 1. **包体 82.2 MB → 31.1 MB**（Toy 默认整包上限 50 MB）：`web/public` 的 Normal / ORM PNG 全部转 JPEG q=92 / 4:4:4（分辨率不变，BaseColor q=90），`materials.ts` / `desert.ts` 改引用 `.jpg`；`blender/build_enemy_soldier.py` 新增 `DECIMATE_TO_TRIS = 68000`（Blender Decimate COLLAPSE，在 Armature 之前应用，保留 UV 与 24 骨骼权重、每顶点 ≤4 权重归一化）：敌军步兵 **278,969 → 67,999 三角面 / 171,277 → 58,663 顶点**，`enemy_soldier.glb` 13.83 → 5.05 MB（6 段 Mixamo 动作重定向不变）。
> 2. **Toy 容器触屏适配**：`controls.touches = { ONE: PAN(空操作), TWO: DOLLY_ROTATE }`；单指拖动 = 移动准星「指哪打哪」（不锁炮管、不转视角）、轻点 = 开火（550 ms）、双指 = 缩放 + 旋转视角；`style.css` 新增横屏手机（`max-height:560px`）、竖屏手机（`max-width:560px and portrait`，顶部「横屏游玩体验更佳」提示 + 精简 HUD）、`pointer:coarse` 隐藏键位提示三组规则。
> 3. **上架工具**：`tools/toy/toy.exe`（官方 CLI v0.9.0）、`tools/toy/toy_doctor.py` 预检 `ok:true, findings:[]`；封面 `toy/poster_1200x900.jpg`（4:3）、图标 `toy/icon_512.png`（512²，327 KB）；流程见 `web/README.md` 第 9 节、本文第 16 节。

> **v7 纯前端单机 + 遮挡体感知（最新，仅 Web 预览站改动，`.blend` 未改动）**
> 1. **去后端**：删除 `server/`（原 Rust 1.99 零依赖 HTTP 服务，8787 端口，`/api/health` `/api/spec` `/api/fire` `/api/shots`）与 `vite.config.ts` 的 `/api` 代理；`start_preview.bat/.ps1` 改为 `npm run preview -- --port 4173 --strictPort`；`api.ts` 重写为纯前端火控求解器 `solveFire() / quickImpact() / integrateShot() / blockerAt()`（240 Hz 半隐式欧拉 + 二次阻力 `g=9.81 / drag=1.8e-4 / v0=260`，零 `fetch`）；`fireMain()` 单次同步 `solveFire()` 出膛；`main.ts` 删除 backendOnline / initBackend / apiFire 回填；HUD 求解器显示「本地 · local-euler-240Hz」、新增「命中表面」读数；`?level=` 预览页运行期间 **0 条 `/api` 请求**。
> 2. **遮挡体碰撞（`obstacles.ts`）**：`desert.ts` 构建道具的同一循环里按 GLB 实测尺寸 × 实例缩放生成 159 个静态碰撞体（棱镜晶柱 12 球链随 `rx/rz/yaw` 倾斜、货运残骸 6 偏航 OBB、台地 10 竖直圆柱、岩石 130 偏航椭球、环轨 1 圆环面），每帧再注入 2 个敌坦动态包围球；40 m 单元空间哈希（1521 单元）；`rayObstacles`（2D DDA + 解析求交）供鼠标拾取，`segmentHit`（9 次二分）供弹道积分逐段求交，`isOccludedFrom` 供视线判定。`solveMouseAim` 拾取顺序改为「敌军包围球 → 遮挡体表面 → 地形」取最近，遮挡体命中时用真实表面高度反解仰角；弹道积分每步同时检测地形跨越与遮挡体并取更早命中，写入 `hit_kind`；准星读数显示「· 遮挡 棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨」；试炼场 `clearObstacles()`。
> 3. **落点指示器不再穿透遮挡物（`indicators.ts`）**：菱形图钉、竖直标线、落点环、脉冲环全部 `depthTest:true`（原图钉/标线为 `false`）；落点环由平面改为 20×20 细分平面逐顶点贴合沙面（`groundAt`），命中遮挡体时置于命中高度；脉冲环顶点同步贴地；命中遮挡体时由 GPU 深度测试逐像素裁掉被挡住的部分；新增 CPU 视线遮挡标记 `occluded` 与 `pinDepthTest / stemDepthTest` 调试字段。详见第 15 节与 `web/README.md`。

> **v4 更新摘要（响应用户最新三条要求）**
> 1. **炮管真实空心**：G3 身管、G4 抽烟装置、G5 加强箍、G6 炮口制退器、G2 炮盾护套、炮塔炮座 `socket_*` 全部改为中空环管/环套，内膛 Ø140 mm（内衬 Ø134.4 mm），炮口制退器内膛 Ø139 mm；炮盾 `mantlet_body` 布尔切出 Ø152 mm 通孔与内膛贯通，炮尾加 `g1_bore_plug` 底窝塞。射线验证 9 条路径全部穿过炮口直达炮尾底窝（`BAD_COUNT 0`，见 5.4 / 第 12 节）。
> 2. **写实 PBR 贴图 v2**：重写 `textures/generate_pbr_textures.py`，新增成片崩漆/崩瓷、方向性发丝划痕、金属磨亮划痕、双层雨痕污流、泥土团簇 + 飞溅泥点（仅在泥团附近聚集）、氧化锈斑等；提高 `.blend` 中法线与 AO 混合强度（Normal Strength 1.15–1.55）。重建后 40 张打包贴图、305 个模型网格 UV 零缺失。
> 3. **Vite + Three.js + Rust 可动预览站**：`web/`（Vite 8 + Three.js r187 + TypeScript）+ `server/`（Rust 1.99 弹道火控服务）+ `web/public/models/ark9.glb` / `pbr/`，浏览器中可前进/后退/转向、炮塔与俯仰、主炮发射（Rust 240 Hz 弹道求解 + 曳光 + 落点爆炸）、RCWS 点射、战斗姿态展开。说明见 `web/README.md` 与本文第 13 节。
>
> **v4.1 预览站交互更新**：左键/右键拖动均以坦克为中心轨道旋转（`enablePan=false`，不再平移舞台）；鼠标水平瞄准方向修正（右移 → 炮塔转向车体右侧，`rotation.y` 负方向；`Q/E` 同步）；新增青色 3D 瞄准准星 + 炮口指向线与橙色弹药落点指示器（贴地环 + 脉冲环 + 菱形图钉 + 竖直标线），按与 Rust 相同的 240 Hz 弹道模型实时预测，HUD 新增“预测落点”行。详见 13.3 / 13.5。
>
> **v5.4 禁止自动降低画质 + 手动画质分级菜单（最新）**：彻底移除 v5.3 的自动动态分辨率（DRS），帧率只用于显示，永不再自动改写任何画质参数（`__ARK9__.quality().autoAdjust` 恒为 `false`）。顶部状态条新增「画质 · 高/中/低/极致/自定义」chip、右下动作栏新增「画质 P」按钮（键盘 `P` 开关、`Esc` 关闭），弹出「画质设置」窗口：**4 档预设**（低 / 中 / 高（默认）/ 极致）＋ **6 项独立手动调节**（渲染分辨率倍率 0.6×–2.0× 固定像素比、阴影质量 关/1024/2048/4096、各向异性过滤 1×–16×、特效粒子密度 0.25×–1.50×、泛光 Bloom 开关、尾部空气热浪开关）；任一项改动预设变「自定义」，即时生效并持久化到 `localStorage['ark9_quality_v2']`，刷新自动恢复；模型与步兵贴图全部加载后强制刷新各向异性与阴影。无头验收（Edge 1280×720 SwiftShader）：默认「高」DPR 1.0 / 阴影 2048 / 各向异性 8×（PBR 贴图实测生效）/ Bloom 与热浪开 / 粒子 1.0×；约 1 fps 下连续运行 5.77 s（≥4 帧）全部项保持不变；切「低」后 960×540、阴影关、Bloom/热浪关、各向异性 2×、粒子 0.5×，整帧 draw call **695 → 367**；逐项自定义（DPR 1.25 → 1600×900、阴影 2048、各向异性 8×、粒子 1.40×）刷新后完整恢复；`Esc` 关闭、W 行驶、主炮同步出膛正常，控制台 0 错误。界面截图 `renders/web_preview/final_01_boot.png`（已按 v5.4 重拍，顶部「画质 · 高」chip 与动作栏「画质 P · 高」可见）、`final_06_quality_menu.png`、`final_07_quality_custom.png`。详见 14.6 与 `web/README.md` 8.4。
>
> **v5.3 零延迟开火 + 性能优化（上一版）**：主炮开火改为**同步出膛**——`fireMain()` 同一调用栈内用与 Rust 一致的 240 Hz 弹道本地解算并立即生成弹丸/曳光/炮口焰/后坐/HUD（同步耗时 5.1 ms，返回瞬间 `fx() = {kind:"player", elapsed:0, progress:0}`，下一帧正常推进），Rust `/api/fire` 仅后台回填权威解算（`lastShot.solver` 最终为 `rust-euler-240Hz`，射程与本地一致 313.37 m；后端离线自动回退本地且不延迟）。性能：场景 Mesh **3311 → 381**、整帧三角形 3.61M → 2.62M、常驻点光源 10 → 3、履带 592 primitive → 8 InstancedMesh、玩家静态件按材质合并、敌坦 simple 合并、特效 Sprite/Ring/Cone 全面池化、地面标线 75 → 1、关闭画布 MSAA、瞄准解算零分配并节流 30 Hz、步兵视锥剔除 + 远距隔帧动画；无头 SwiftShader 同条件 **0.4 → 1.67 fps（约 4.2×）**，boot 9053 → 8154 ms，控制台 0 错误（v5.3 曾加入 DRS 自动动态分辨率与 1024 阴影，v5.4 已移除 DRS、默认「高」阴影恢复 2048）。`final_01_boot.png` 与 `final_05_drive_fire.png` 已按 v5.3 重拍。详见 14.5 与 `web/README.md` 8.3。
>
> **v5.2 鼠标指哪打哪**：鼠标射线直接拾取地面点或敌军（敌坦/步兵包围球），炮塔方位（±135°）与火炮仰角（−8°…+22°）由 240 Hz 弹道模型自动反解（仰角 18 次二分、移动敌坦 2 次提前量迭代），超出限位时投影到边界并标注“限位”；落点指示器与实际弹着点一致（地面预测误差 0.16–0.28 m，Rust 实际弹着点与鼠标地面点误差 0.06 m，步兵目标 0.03 m）。场景仅保留跟随鼠标的 64 px 青色 SVG 准星 + 读数（炮塔 / 仰角 / 落点 xx m · 锁定 敌坦/步兵 · 限位）与橙色弹道落点指示器；隐藏系统光标，右键拖动视野期间炮管锁定。`final_01_boot.png` 与 `final_05_drive_fire.png` 已按新构建重拍，控制台 0 错误。详见 14.4。
>
> **v5 战场升级（本轮 10 项）**：默认进入场景镜头位于车后 3/4；主动防御系统 APS 自动拦截来袭炮弹；RCWS 30 mm 在 520 m 内自动索敌（仅步兵）并 4 发点射；随机三三制敌军步兵 ×9 改用 **Grab3D CC0 写实高模**（279k 三角面、头盔/战术背心、2K PBR 三通道贴图、24 骨骼）并重定向 6 段 Mixamo 步枪动画；敌军坦克 ×2 带状态机 AI（advance/hold/flank/evade/suppressed/dead）、240 Hz 弹道解法器与血条；自绘瞄准准星跟随鼠标并隐藏系统光标，右键拖动视野期间炮管锁定；开火卡顿修复（固定 10 点光源池 + `renderer.compileAsync` 预热 + 精灵泥土粒子，开火前后着色器程序数 45/45）；尾部散热空气热浪（自定义屏幕空间折射 ShaderPass + 热气流粒子）；软体天线（弹簧-阻尼弯曲，匹配行驶/转向/后坐）；程序化 WebAudio 音效。**Blender 主工程 `ARK9_MASTER.blend` 未改动**（仍为 v4 空心炮管 + 写实 PBR v2），本轮改动全部位于 Web 预览站与新增步兵资产管线。详见第 14 节与 `web/README.md` 第 8 节。

> **v3 更新摘要（响应用户“建模过于方正，丢失了倾斜面等细节”的反馈）**：车体、炮塔、侧裙、重型侧甲、尾舱、炮盾、RCWS、桅杆等全部由方盒/平板改为大倾角楔形、折面与多截面放样结构，新增翼子板斜肩眉板、V 形首下楔首、三块异形首上甲、箭簇炮塔壳体、斜面陶瓷附加甲、船尾式尾舱与八角炮管护套等；**全部 69 个驱动器 / 69 个 Action 与 55 个控件保持原枢轴、原行程不变**；整车包络仍为 **11.300 × 3.600 × 2.650 m**。几何明细见第 5 节。

## 1. 交付文件

| 文件 | 说明 |
|---|---|
| `blender/ARK9_MASTER.blend` | 主工程：v4 空心炮管 + 写实 PBR v2 的完整可动模型、控件、驱动、时间轴动画、PBR 材质（40 张打包贴图）、灯光、4 台相机，内置文本说明 `README_ARK9_RIG` |
| `renders/ARK9_RENDER_HERO_3Q_4K.png` | 4K 主效果图（3840×2160，帧 1，`CAM_ARK9_Hero`，Cycles PBR，v4 重渲：空心炮口 + 写实贴图） |
| `renders/ARK9_ACTION_ALL_SYSTEMS_4K.png` | 4K 全系统动作图（帧 90：炮塔回转 / 火炮仰起 / 后坐峰值 / 桅杆举升 / 尾舱盖与无人机巢开启 / 前后侧裙外翻） |
| `renders/ARK9_REAR_3Q_4K.png` | 4K 后 3/4 效果图（船尾式尾舱、尾舱散热格栅、斜切侧舱甲片、后部 AESA、动力舱百叶窗） |
| `renders/web_preview/web_01…06_*.png` | Web 预览站实拍截图 6 张（1600×900：全景 / 行驶转向 / 战斗姿态 / 弹道曳光 / 落点爆炸 / 烟尘） |
| `textures/` | 8 套 PBR 贴图 v2，每套 6 张 PNG（BaseColor / Normal / Roughness / Metallic / AO / ORM），共 48 张（约 98.7 MB）+ 生成脚本 + 总览图 |
| `textures/ARK9_PBR_Textures.zip` | 贴图合包（v2，约 99 MB：48 张 PNG + `PBR_TextureSheet.jpg` + `generate_pbr_textures.py`） |
| `textures/PBR_TextureSheet.jpg` | 8 套贴图 BaseColor / Normal / ORM 总览（v2 标题） |
| `textures/generate_pbr_textures.py` | 程序化 PBR 贴图生成器 v2（numpy FFT 无缝噪声 + Pillow，含崩漆/划痕/雨痕/泥团/泥点与接缝自检） |
| `blender/build_ark9.py` | 参数化建模 + v3 斜面/楔形几何 + 空心炮管/布尔通孔 + PBR v2 材质 + UV + 绑定 + 动画 + 灯光脚本，可一键重建主工程 |
| `blender/render_final.py` | 从主工程渲染 3 张 4K 交付图（不修改 `.blend`） |
| `blender/preview_pbr.py` | 1280×720 快速质量检查预览（主视 / 动作 / 后视 三视角） |
| `blender/export_web_glb.py` | 导出 Web 用可动 GLB（仅 `ARK9_ROOT` 子树 + 148 履带节，无贴图/无动画，约 7.3 MB） |
| `blender/build_enemy_soldier.py` | 敌军步兵 GLB 构建脚本：导入 `blender/assets/soldier-rigged.glb`（Grab3D CC0 写实高模）→ 清理多余物体/原生动作 → 以世界旋转增量把 `D:\sgames\animation-ai\mixamo` 的 6 个 Rifle 动画重定向到其 24 骨骼骨架 → 30 fps NLA 导出 `web/public/models/enemy_soldier.glb`（13.8 MB、6 段动画） |
| `blender/assets/soldier-rigged.glb` + `.LICENSE.txt` + `.manifest.json` | 步兵源模型（279,017 三角面 / 171,277 顶点 / 24 骨骼 / 2K PBR 贴图，CC0 1.0，grab3d.com，AI 辅助生成后经 Blender 清理），含许可与清单，不再依赖 `_dl/` |
| `web/public/models/enemy_soldier.glb` | 重定向后的敌军步兵可动 GLB：1 网格 / 1 皮肤 / 26 节点 / 24 骨骼 / 材质 `Material_1`（3 张嵌入 JPEG：BaseColor、Metallic-Roughness、Normal）/ 6 段动画 `Idle 6.0s / Walk 2.87s / Run 1.57s / Aim 4.0s / Fire 2.07s / Death 2.4s`（30 fps，各 72 通道） |
| `renders/web_preview/final_01…05_*.png` | v5 交付截图 5 张（1280×720：默认车后视角+HUD / 写实步兵近景 / 敌坦近景+血条 / 三三制步兵小队 / 行驶开火+指示器+热浪） |
| `web/` | Vite 8 + Three.js r187 + TypeScript 预览前端（`web/README.md` 为完整说明）；`web/public/pbr/` 24 张 Web 贴图约 27.2 MB。**v7 起为纯前端单机**——弹道/火控/遮挡体碰撞全部在浏览器本地计算，无任何后端服务 |
| `start_preview.bat` / `start_preview.ps1` | 一键启动：按需 `npm run build` → `npm run preview -- --port 4173 --strictPort` 托管 `web/dist` → 打开 `http://127.0.0.1:4173/`（v7 起不再有 Rust 后端与 8787 端口） |

## 2. 打开与快速体验

1. 用 Blender 5.2.2 LTS 打开 `blender/ARK9_MASTER.blend`。默认停在 **帧 1 / 中性姿态 / `CAM_ARK9_Hero`**，渲染预设 3840×2160、Cycles 128 samples。
2. 按空格播放时间轴（1–120 帧），即可看到各总成依次展开、主炮后坐以及轮系 360° 滚动演示。
3. 相机位于 `90_Cameras_Lights`：`CAM_ARK9_Hero`（主视）、`CAM_ARK9_Action`（动作）、`CAM_ARK9_RearCheck`（后视）、`CAM_ARK9_SideCheck`（正交顶视）。
4. 移动整车请操作 `00_CTRL` 下的 `ARK9_ROOT`；舞台、相机与灯光不属于整车层级，不会跟随移动。
5. 查看 PBR 节点：切到 Shading 工作区，选择任一模型对象 → 材质节点中可见 `UV → 5 张 Image Texture → BaseColor×AO / Roughness / Metallic / Normal Map → Principled BSDF` 的完整链路。

场景单位：Metric，1 BU = 1 m；**−Y 为车头方向，+X 为车体右侧，+Z 向上**，原点位于车体长度中心的地面投影。

## 3. 实测包络（脚本按世界坐标实际顶点求值，帧 1）

| 项目 | 数值 | 备注 |
|---|---|---|
| 全长 | **11.300 m** | Y ∈ [−7.800, +3.500]，含主炮前伸（炮口制退器端面 Y = −7.800） |
| 车体长度 | 7.000 m（底甲） | `10_Hull` 总成含 V 形楔首与尾部楔形箱后为 Y ∈ [−3.752, +3.500] |
| 全宽 | **3.600 m** | X ∈ [−1.800, +1.800]，由两侧外挂重型侧甲外层橙色条外表面决定 |
| 静止总高 | **2.650 m** | Z 最高点为收缩状态的桅杆传感头 `ARK9_MAST_Head`（Z 2.650） |
| 炮塔主装甲顶 | **2.068 m** | 斜边顶盖最高点；炮塔总成 `30_Turret` 包络 X ±1.210 / Y −1.817…+2.350 / Z 1.495…2.632 m |
| APS / 烟幕总成 | X ±1.365 m，Z ≤ 2.131 m | 绕 Y 轴倾斜后贴合炮塔侧壁（`34_APS_Smoke`） |
| 俯仰/回转包络 | 地面 Z = 0 起算 | 履带橡胶垫最低点 Z = 0.000 |
| 模型对象 | **377 个对象** | 305 个模型网格对象（另 5 个舞台 `ENV_*` 网格）+ 56 个空物体 + 2 字体 + 4 相机 + 5 灯光 + 5 舞台附件 |
| 模型几何量 | 188,150 顶点 / 170,771 面 / **365,576 三角面** | 不含舞台（v4 空心炮管重建后实测）；305 个模型网格共享 159 个唯一网格数据块 |
| UV | 305 / 305 个模型网格含 `UVMap` | 唯一网格共 **409,862 个 loop**；缺失 0（重建日志 `UV_DONE meshes 159 loops 409862 missing 0`） |
| 绑定规模 | **69 个驱动器、69 个 Action** | 55 个 `00_CTRL` 控件 + 14 个负重轮滚转控件 |
| 使用材质 | 11 个 | 8 个 PBR 图像贴图材质 + 3 个程序化材质（光学玻璃、青色/橙色发光） |
| PBR 贴图 | 8 套 × 6 张 = 48 张 | `.blend` 打包 40 张（每套 BaseColor/Normal/Roughness/Metallic/AO），ORM 为额外导出 |

## 4. 场景集合结构

| 集合 | 对象数 | 内容 |
|---|---:|---|
| `00_CTRL` | 56 | `ARK9_ROOT` 与全部空物体控制器（炮塔、主炮、RCWS、桅杆、舱盖、无人机、侧裙、悬挂、主动轮/诱导轮/托带轮） |
| `10_Hull` | 56 | 车体底甲、V 形楔首（`NoseWedge` + 前肩甲片）、三块异形首上甲 + 脊板、翼子板与斜肩眉板（8 框 + 8 陶瓷护片）、斜切翼子板顶板、楔形前后储物箱、后倾尾甲、楔形尾部储物箱、基础楔形侧裙（6 段/侧）、8 点斜切重型侧甲（4 块/侧）、内构、灯组、尾灯、AESA 基座等 |
| `20_RunningGear_L` / `21_RunningGear_R` | 101 / 101 | 每侧 7 个负重轮及其滚转控件、主动轮、诱导轮、4 个托带轮、7 组悬挂托架、74 节履带板、液压杆/轮臂/线缆 |
| `30_Turret` | 21 | 箭簇形 7 站放样炮塔壳体、斜边顶盖 + 六边形通风盖、6 块斜面陶瓷附加甲（含框/螺栓/暗槽/斜肋/橙条）、楔形舰尾式尾舱（侧舱三段折面 + 斜甲片 + 后格栅）、一体化楔形潜望镜条、激光告警、前后 AESA 面板、尾灯座与天线座等 |
| `31_MainGun` | 7 | 140 mm 炮管、两段八角折面热护套、抽烟装置、炮口制退器、8 点截面楔形炮盾 + 八角法兰 + 炮座/炮口环 + 顶部光电罩 |
| `32_RCWS` | 3 | 八角基座 + RCWS 偏航体（8 点放样摇架 + 楔形陶瓷顶罩 + 左右楔形颊板）、俯仰体（楔形机匣/顶盖/弹药箱/光电罩 + 八角热护套短炮管 + 3 道八角箍环） |
| `33_SensorMast` | 3 | 固定八角基座/外筒 + `RIG_Mast_Lift` 升降控制器（两级伸缩内筒）+ 8 点多面体传感头（8 边形护面、8 边形侧传感鼓、内嵌雷达板） |
| `34_APS_Smoke` | 4 | 2×2 主动防护发射单元（外倾 11°）、左右 6 管烟幕发射器（外倾 15°） |
| `35_DroneBay` | 2 | 尾舱无人机巢舱体与 6 个待发筒 |
| `40_Interior` | 3 | 乘员舱、装弹机与动力舱内构模块 |
| `50_Drones_Action` | 6 | 6 架可升起的展示无人机（`RIG_Drone_D01…D06` 驱动） |
| `90_Cameras_Lights` | 9 | 4 台相机 + 5 盏灯 |
| `95_Stage` | 5 | `ENV_Ground` 160 m 地面、两条导向发光条等 |
| `80_Reference` / `99_Export_Temp` | 0 / 0 | 预留空集合 |

## 5. v3 几何重塑明细：倾斜面、楔形与折面

所有改造均在 `blender/build_ark9.py` 中通过新增几何辅助函数完成：`add_polygon_plate`（2D 多边形挤出厚板）、`quad_basis` / `add_quad_tile`（四点斜面上贴有厚度甲片）、`loft_y_section`（XZ 截面沿 Y 放样，前后端可独立缩放斜切）、`loft_x_section`（YZ 截面沿 X 放样）、`rotate_object_about`（绕世界轴倾斜贴合）。原所有垂直方盒、平板推土块、贴片盒均已删除或替换。

### 5.1 车体（`10_Hull`）

- **翼子板斜肩眉板**：新增 `ARK9_HULL_FenderBrow_L/R`，5 点折面截面（XZ）沿 Y 放样（Y −3.16…+3.20，前端 0.82 / 后端 0.86 收分、0.14 削角），形成贯通车长的折面棱线；斜肩上每侧 4 段深色框 `brow_frame` + 陶瓷甲片 `brow_tile` + 螺栓；翼子板顶板改为斜切八边形底框 + 白色陶瓷甲片；前后储物箱改楔形放样舱（前 Y −2.46…−1.84，后 Y 1.98…2.74，端部 0.82–0.88 收分）并保留橙色识别带；侧排气格栅后倾并加唇板。
- **首上甲板**：三块异形多边形陶瓷甲（中央前尖六边形 + 左右斜切五边形）+ 中央钛灰脊板 + 斜暗槽 / 橙色识别条 / 螺栓；原矩形首上平板删除。
- **V 形首下楔首**：4 站截面（Y −3.710 / −3.580 / −3.400 / −3.140）由窄尖（底宽 0.10、顶宽 0.19）放样至宽尾（底宽 0.60、折点宽 0.80、顶宽 0.70），高 0.69→1.06 m，形成大倾角 V 形楔体 `ARK9_HULL_NoseWedge`；V 形斜面上配深框 + 陶瓷前肩甲片（`prow_frame/prow_tile`）+ 橙色短条 + 螺栓；中央橙色鼻锥 `prow_orange`（Y −3.722）与双侧拖曳环/拖钩。原平板推土块与矩形前环 `prow_loop` 删除。
- **尾部**：尾装甲板后倾 10° 并加檐板；尾部储物箱改 `loft_x_section` 楔形（Y 3.225…3.478，端部 0.88 收分），橙带 Y 3.472。

### 5.2 侧裙与重型侧甲

- **基础侧裙（6 段/侧）**：改为下缘外张 7.7° 的 6 点楔形截面（`[(1.288,.552),(1.392,.580),(1.365,.790),(1.318,1.128),(1.282,1.128),(1.282,.600)]`）沿 Y 放样，单段长 1.085 m，前后端 0.84 收分斜切（`loft_y_section`）；倾斜外斜面上加底框、陶瓷护板、斜肋、螺栓、橙条与外倾橡胶帘。
- **外挂重型侧甲（4 块/侧）**：改为 8 点斜切轮廓 `POD_SIL` 沿 X 四站放样（X = 1.398 / 1.560 / 1.712 / 1.764，缩放 0.93 / 1 / 1 / 0.875），外廓前/后/上/下均有切角；外侧依次叠加深色多边形外框（X = 1.776，厚 0.022）、斜切陶瓷面甲（X = 1.786，厚 0.024）、螺栓（X = 1.791）、±30° 交叉斜肋（j = 0 / 2）、橙色识别条（外表面恰 X = 1.800）与 `ARK-9` 字标；顶部加安装耳与束带。与基础侧裙第 02–05 段对位。

### 5.3 炮塔壳体（`30_Turret`）

- **箭簇平面 + 7 站放样**：平面轮廓改 12 点箭簇 `TURRET_PLAN`（前额收尖 Y = −1.64、最大半宽 1.12 @ Y −0.30…0.42、尾部 0.92 × 0.82）；壳体由 7 层截面站 `TURRET_STATIONS`（Z 1.505 → 2.045，逐层独立设置前后与左右缩放）放样：**前额 55° 后掠、侧壁 31° 内倾**。
- **斜边顶盖**：由两层收分截面（Z 2.034→2.068，半宽 0.845→0.795，前缘 0.625→0.555）放样，加六边形通风盖板（`roof_vent_frame/plate`）+ 4 条散热槽；炮塔顶装甲最高点降至 Z = 2.068 m。
- **斜面附加甲**：侧边 1 / 2 / 3（左镜像 11 / 10 / 9，共 6 块）每块含深色斜框（厚 0.050，外移 0.014）+ 大面陶瓷甲（厚 0.055，外移 0.060）+ 四角螺栓 + 暗槽 / 斜肋 / 橙色条；原分体侧甲盒全部删除。
- **设备贴面**：前 AESA 面板与后 AESA 后板均按所在斜面的 `quad_basis` 局部法线贴合安装（前 2 面在炮塔前上斜颊；后 2 面在尾舱后肩）；顶部潜望镜改一体化楔形条 `peri_bar`（`loft_x_section`，Y −0.882…−0.606，Z 2.058…2.110）+ 3 组斜面玻璃 + 青条；扶手移至 x = ∓0.80、避让 RCWS 基座。

### 5.4 炮盾与主炮（`31_MainGun`）

- **楔形炮盾**：4 站 8 点截面放样 `mantlet_body`（Y −1.70…−1.28，前窄后宽、上下折面）；前端八角法兰 `socket_hex`、Y −1.725 炮座环、Y −1.770 炮口环、8 颗 Y −1.800 螺栓；顶部加楔形光电罩 `mantlet_sensor` + 青色条。
- **主炮**：G3 段新增两段八角折面热护套（`g3_shroud_hex_a` R0.112 长 0.54 钛灰，`g3_shroud_hex_b` R0.110 长 0.62 枪钢），配八角箍环 `g3_shroud_collar_a/b`；炮管、抽烟装置与炮口制退器位置不变。
- **v4 空心化（真实内膛通孔）**：所有炮管相关件均为**中空环管 / 环套**，内膛沿 Y 轴自炮口 Y = −7.800 贯通至炮尾底窝：
  - **身管 G3**：`add_hollow_pipe_y` 4 环放样中空管，外径按 `r_barrel(y) = 0.0825 + ((y + 7.380) / 5.88) × 0.0125`，炮膛半径 `BORE_R = 0.070`（Ø140 mm），深色膛壁内衬 `add_crypt_liner_y` 内径 `LIN_IN = 0.0672`（Ø134.4 mm）；G3 段 9 道热护套环、两段八角护套全部改为中空环，内径 `max(BORE_R + 0.008, r_barrel(y) − 0.004)`，不遮挡内膛；四角加强箍保持环管。
  - **炮盾护套 G2**：护套与前后箍改为 `r_in = 0.086` 环管套在 G3 外；炮塔 `mantlet_body` 用 EXACT 布尔差集切出半径 0.076 m 的通孔（Y −1.76…−1.24，`BORE_HOLE mantlet_body ok=True`）；`socket_hex` / `socket_ring` 改 `r_in = 0.076`，`socket_collar` 内径 0.160 → 0.076。
  - **抽烟装置 G4 / 加强箍 G5**：G4 全部改为 `r_in = 0.086` 环套、G5 加强箍 `r_in = 0.083`，内膛由 G3 贯通。
  - **炮口制退器 G6**：`tube` / `baffle` / `face` 改为 `r_in = 0.074` 中空件，内衬 `MZ_IN = 0.074`、`MZ_BORE = 0.0695`（Ø139 mm）；删除旧实心 `g6_bore`，`g6_face` 改为环形端面 Y ∈ [−7.800, −7.780]，炮口端面仍严格 Y = −7.800（整车总长 11.300 m 不变）。
  - **炮尾底窝**：G1 前端新增 `g1_bore_plug`（半径 0.078 m，Y ≈ −0.554…−0.536，结构钢材质）作为炮膛底窝封底。
  - **射线验证**（`_verify_bore.py`）：从 Y = −7.900 向 +Y 发射 9 条射线（中心 + 8 个径向偏移：x/y ±0.04、±0.055，斜向 0.03/0.03、0.06），首个命中点全部为 `ARK9_TURRET_Core`（炮尾底窝，Y ≈ −1.38…−1.54，距炮口深约 6.25–6.42 m），−7.7…−1.6 区间无任何阻挡，`BAD_COUNT 0`；向 +X 测内衬壁半径：G6 = 0.0695、G3 = 0.0672，与设计一致。

### 5.5 尾舱（`30_Turret` / `35_DroneBay` / `50_Drones_Action`）

- 原大方盒拼装改为：**楔形侧舱** `loft_y_section`（Y 0.790…2.258，前 0.80 / 后 0.84 收分；外侧三段折面：下段 X 0.86→1.008、中折面 1.008→0.988 @ Z 1.92、上折面 0.988→0.835 @ Z 2.062；最大半宽 ≈ 1.05），前整流块楔形放样（Y 0.690…1.165，顶 2.07），**船尾式多截面后舱**（Y 1.735…2.258，缩放 1 → 0.865 → 0.785，尾平面宽约 1.15、高约 0.42）。
- 侧舱中折面与上折面各加深框 + 陶瓷斜甲片 + 橙条 + 暗槽；后格栅缩小为 1.04 × 0.30 m 装于 Y 2.262 平面（叶片 Y 2.296，最大 Y ≈ 2.32）；尾灯移至平尾面下缘 (±0.40, 2.266, 1.635)；天线座移至 (±0.74, 2.05, 2.082)，鞭状天线起点 Z 2.115、顶点 2.61 / 2.63；后护杠缩短为 1.15 m 长（Y 2.185，Z 1.565）。
- 后部 AESA 面板新位置 (±0.538, 2.200, 1.972)，法线 (±0.56, 0.38, 0.72)，尺寸 0.215 × 0.145 × 0.036，贴合尾舱后肩斜面。

### 5.6 RCWS 与桅杆（`32_RCWS` / `33_SensorMast`）

- **RCWS**：八角基座 `rcws_plinth`（r 0.275）+ 8 点放样摇架 + 楔形陶瓷顶罩 + 左右楔形颊板（8 点斜切轮廓，前 0.82 / 后 0.86 收分）+ 楔形机匣/顶盖 + 八角热护套（R0.060）+ 3 道八角箍环 + 楔形弹药箱 + 楔形光电罩；原方盒摇架、方盒弹药箱、方盒护套与光电盒全部替换。
- **桅杆**：八角基座 `mast_plinth`（r 0.158）+ 8 点多面体传感头（前额 0.80 / 后部 0.86 收分，60 mm 斜切削角，最大半宽 0.195、顶 Z 2.630）；前端面为 8 边形深色护面（`add_polygon_plate`）+ 主镜头 / 玻璃条 / LED；两侧 8 边形传感鼓（R0.050，贴合侧壁）；顶部内嵌雷达板 + 青色条，最高点 Z = 2.650 m。

### 5.7 APS / 烟幕与其余折面

- APS 单元绕 Y 轴倾斜 −11°（枢轴 (±1.085, 0.10, 1.69)）、烟幕发射器绕 Y 轴倾斜 −15°（枢轴 (±1.065, 0.66, 1.72)），贴合新内倾炮塔侧壁；八角折面主炮护套；RCWS/桅杆八角基座填补顶盖与基座间隙。

### 5.8 可动绑定保持情况

所有改造仅替换/新增刚性几何体，**未改动任何控制器、驱动器、枢轴或行程**：`RIG_Turret_Yaw` (0,−0.100,1.450)、`RIG_Gun_Pitch` (0,−0.850,1.880)、`RIG_Gun_Recoil` +Y 0.320 m、`RIG_RCWS_Yaw/Pitch` (0.620,0.150,2.280)、`RIG_Mast_Lift` Z=2.100+0.750v、`RIG_Bustle_Hatch` (0,1.75,2.06)、舱盖/无人机/侧裙/悬挂托架/轮系全部与 v2 一致（复核结果见第 12 节）。

## 6. 可动部件与控制方式

所有可动件均为 **空物体控制器 + 自定义属性 `prop_*` + 脚本驱动器（Scripted Expression）**。选中控制器 → 物体属性 → 自定义属性，拖动滑杆即可驱动对应部件；时间轴上已为同名属性写入关键帧。

| 部件 / 功能 | 控制器 | 自定义属性 | 范围 | 实际动作 |
|---|---|---|---|---|
| 整车 | `ARK9_ROOT` | — | 位移/旋转 | 整车子总成随动（不含舞台/相机/灯） |
| 炮塔回转 | `RIG_Turret_Yaw` | `prop_turret_yaw` | −180…+180° | 绕 Z 轴回转，转轴 (0, −0.100, 1.450) |
| 主炮俯仰 | `RIG_Gun_Pitch` | `prop_gun_pitch` | −10…+20° | 绕局部 X 轴，正值抬炮口；轴心 (0, −0.850, 1.880) |
| 主炮后坐 | `RIG_Gun_Recoil` | `prop_recoil` | 0…1 | 沿炮轴 +Y 平移 0…0.320 m（`Gun_Pitch` 子级，随俯仰转向） |
| 遥控武器站偏航 | `RIG_RCWS_Yaw` | `prop_rcws_yaw` | −170…+170° | 绕 Z 轴，轴心 (0.620, 0.150, 2.280) |
| 遥控武器站俯仰 | `RIG_RCWS_Pitch` | `prop_rcws_pitch` | −15…+70° | 绕局部 X 轴，正值抬枪口 |
| 桅杆升降 | `RIG_Mast_Lift` | `prop_mast_ext` | 0…1 | 两级伸缩内筒沿 Z 上升 0…0.750 m，外筒固定 |
| 桅杆旋转 | `RIG_Mast_Spin` | `prop_mast_spin` | −180…+180° | 绕 Z 轴 |
| 尾舱盖 | `RIG_Bustle_Hatch` | `prop_hatch_open` | 0…1 | 绕 X 轴 −95°，铰链 (0, 1.750, 2.060) |
| 驾驶舱盖 / 车长舱盖 / 炮长舱盖 | `RIG_Hatch_Driver` / `RIG_Hatch_Cmd` / `RIG_Hatch_Gunner` | `prop_hatch_open` | 0…1 | 各绕 X 轴 −75° |
| 无人机巢 6 筒 | `RIG_Drone_D01…D06` | `prop_drone_ext` | 0…1 | 每筒沿 Z 升起 0…0.180 m（x = −0.28/0/+0.28，y = 1.32/1.58） |
| 侧裙 6 段 / 侧 | `RIG_Skirt_L_01…06`、`RIG_Skirt_R_01…06` | `prop_skirt_open` | 0…1 | 绕局部 Y 轴外翻 70°，左侧 +70°、右侧 −70°；铰链 (±1.30, y, 1.150) |
| 悬挂托架 7 组 / 侧 | `RIG_Susp_Carrier_L_01…07`、`RIG_Susp_Carrier_R_01…07` | `prop_susp` | −1…+1 | 沿局部 Z 平移 ±0.150 m，负重轮随托架一起上下 |
| 负重轮滚转 7 个 / 侧 | `ARK9_WHEEL_L_01…07`、`ARK9_WHEEL_R_01…07`（位于 `20/21_RunningGear` 集合） | `prop_roll_deg` | 角度 | 绕局部 X 轴滚转，父级为对应悬挂托架 |
| 主动轮 / 诱导轮 | `RIG_Sprocket_L/R`、`RIG_Idler_L/R` | `prop_roll_deg` | 角度 | 绕局部 X 轴滚转 |
| 托带轮 4 个 / 侧 | `RIG_Roller_L_01…04`、`RIG_Roller_R_01…04` | `prop_roll_deg` | 角度 | 绕局部 X 轴滚转 |

> 修改姿态后若希望保留：请把鼠标悬停在自定义属性上按 `I` 插入关键帧，或右键属性选择 *Insert Keyframe*。直接改值而不打关键帧时，帧切换后会被已有动画曲线覆盖。

## 7. PBR 贴图与材质体系

### 7.1 八套 PBR 贴图 v2（2 m × 2 m 无缝平铺）

> v2 写实升级：重写生成器 `textures/generate_pbr_textures.py`，新增 `wrap_splatter`（周期回绕飞溅）、`make_chips`（大片崩漆/崩瓷 + 少量小崩点）、`make_scratches`（方向性发丝划痕与磨亮划痕）、`weathering`（双层雨痕污流 + 边缘积污 + 氧化锈斑），泥点只在泥土团簇附近聚集（`spl_gate`），并去除旧版亮蓝噪点。下表中数值为 v2 实测（BaseColor 8-bit 均值 / Roughness 均值与 2%–98% 分位 / Metallic 均值）。

| 材质名 | 贴图集 | 分辨率 | BaseColor 均值（sRGB） | Roughness 均值 [2%–98%] | Metallic 均值 | 表面特征（v2） |
|---|---|---|---:|---:|---:|---|
| `M_ARK9_Armor_CeramicWhite` | `ArmorCeramic` | 2048² | (185, 181, 167) | 0.51 [0.26–0.93] | 0.03 | 暖白陶瓷复合甲：大片崩瓷露深层、发丝划痕群、雨痕污流、边角积污与泥点团簇 |
| `M_ARK9_Armor_TitaniumGrey` | `ArmorTitanium` | 2048² | (94, 99, 106) | 0.43 [0.14–0.91] | 0.67 | 钛灰装甲：喷砂颗粒 + 磨亮划痕（粗糙度局部降到 0.14）、氧化暗斑、锈色污流与泥土 |
| `M_ARK9_Metal_Gunmetal` | `MetalGunmetal` | 2048² | (42, 47, 56) | 0.36 [0.12–0.88] | 0.78 | 深色枪钢：横向拉丝、油膜/磨亮亮带、细密划痕、麻点与泥垢 |
| `M_ARK9_Metal_Structure` | `MetalStructure` | 1024² | (48, 44, 42) | 0.64 [0.36–0.94] | 0.48 | 铸造结构钢：粗颗粒铸面、氧化锈红调、铸坑与油泥积垢 |
| `M_ARK9_Accent_Orange` | `AccentOrange` | 1024² | (189, 86, 35) | 0.48 [0.29–0.93] | 0.05 | 橙色识别漆：橘皮微纹、成片掉漆露底金属、褪色污流与细划痕 |
| `M_ARK9_Rubber_Track` | `RubberTrack` | 1024² | (47, 45, 42) | 0.85 [0.73–0.94] | 0.00 | 履带橡胶：细密橡胶颗粒、裂纹、干湿泥土附着与磨痕 |
| `M_ARK9_Polymer_Cable` | `PolymerCable` | 1024² | (27, 28, 29) | 0.64 [0.49–0.93] | 0.00 | 线缆护套：斜纹编织 + 环向细肋、灰尘与轻微磨亮 |
| `M_ARK9_RadarRadome` | `RadarRadome` | 1024² | (59, 68, 75) | 0.66 [0.53–0.91] | 0.00 | 雷达罩复合织物细纹、雨痕污渍与轻微擦拭痕 |

> 接缝自检（首尾列/行梯度与内部梯度之比）：8 套 BaseColor 全部位于 0.74–1.05（1.0 为完全无缝）。v2 贴图 48 张 PNG 合计约 98.7 MB。

每套贴图共 6 张 PNG（`textures/T_<Set>_*.png`）：

| 通道 | 文件名后缀 | 色彩空间 | 说明 |
|---|---|---|---|
| BaseColor | `_BaseColor.png` | sRGB | 基础色，已含磨损/污渍/掉漆颜色变化 |
| Normal | `_Normal.png` | Non-Color | 切线空间法线，**OpenGL +Y**（绿通道向上） |
| Roughness | `_Roughness.png` | Non-Color | 粗糙度灰度，与磨损/油膜/划痕联动 |
| Metallic | `_Metallic.png` | Non-Color | 金属度灰度，掉漆处金属度升高、氧化处降低 |
| AO | `_AO.png` | Non-Color | 由高度场微腔体导出的环境遮蔽（0.45–1.0） |
| ORM | `_ORM.png` | 线性数据（额外导出） | R=AO，G=Roughness，B=Metallic，供 glTF/游戏引擎打包使用 |

> `.blend` 内实际接入并打包的是前 5 张（共 **40 张**）；`_ORM.png` 为方便外部流程额外输出，未打包进工程。

### 7.2 Blender 节点连接

8 个主材质各含同一套 PBR 节点结构（共 40 个 `TEX_IMAGE`、8 个 `NORMAL_MAP`、8 个 `MIX`、8 个 `TEX_COORD`）：

- `Texture Coordinate.UV` → 5 张 `Image Texture` 的 `Vector`（图像扩展方式 Repeat，Linear 采样）。
- `BaseColor(Color, sRGB)` 与 `AO(Non-Color)` → `Mix`（数据类型 RGBA，混合方式 Multiply，Factor = AO 强度 0.40–0.60）→ `Principled BSDF.Base Color`。
- `Roughness` → `Principled BSDF.Roughness`；`Metallic` → `Principled BSDF.Metallic`。
- `Normal(Non-Color)` → `Normal Map`（Space = Tangent，UV Map = `UVMap`，Strength 1.15–1.55）→ `Principled BSDF.Normal`。v2 提强后各材质：陶瓷 1.45 / 钛甲 1.40 / 枪钢 1.35 / 结构钢 1.45 / 橙漆 1.25 / 橡胶 1.55 / 线缆 1.15 / 雷达罩 1.15；AO 强度：结构钢 0.60，陶瓷/钛甲/枪钢/橡胶 0.55，橙漆/线缆 0.45，雷达罩 0.40。
- 陶瓷甲 Coat Weight 0.08、橙漆 Coat Weight 0.25；光学玻璃与青色/橙色发光件保持原程序化节点，不使用贴图。
- 材质自定义属性记录 `pbr_set`（贴图集名）与 `pbr_tile_m = 2.0`，便于脚本检索与二次开发。

### 7.3 UV 与无缝性

- **UV 投影**：305 个模型网格全部含 `UVMap`（共享 159 个唯一网格数据块，唯一网格共 409,862 loops，缺失 0）。投影方式为米制盒式投影：每个多边形按局部法线主轴（|X|/|Y|/|Z| 最大者）投影到对应坐标平面，UV 坐标 = 局部坐标 / 2.0 m + 每网格唯一偏移（CRC32），因此 1 UV unit = 2 m，全车贴图密度一致，并避免相同零件（履带板、负重轮）纹理完全重复。v3 新增的斜面板件（`loft_*` 放样壳体、`add_quad_tile` 斜甲、`add_polygon_plate` 异形板）与 v4 中空环管/内衬在构建时统一进入 `_finish_bm`，自动获得同一套 UV 与 PBR 材质分配。
- **曲线转网格**：7 个 CURVE 附件（两根鞭状天线、3 根栏杆、2 根外露线缆）在绑定前转为 MESH 并参与同一 UV/材质流程；对象名、父级与驱动保持不变。
- **无缝自检**：贴图由 FFT 频域带通噪声（天然周期）、整数频率编织图案与 9 宫格平移划线生成，v2 BaseColor 首尾列/行梯度与内部梯度之比 **0.74–1.05**（1.0 为完全无缝），无可见拼缝。
- **生成器**：`textures/generate_pbr_textures.py`（v2），固定随机种子，重复运行结果一致；支持 `--only=Set1,Set2` 与 `--sheet-only`。

## 8. 时间轴动画

帧范围 1–120，24 fps。标记：`POSE_A_NEUTRAL`（帧 1）、`POSE_C_ALL_SYSTEMS`（帧 84）、`RECOIL_PEAK`（帧 90）。

| 帧 | 内容 |
|---|---|
| 1 | 中性基准姿态，所有 `prop_*` 为 0（或 0°） |
| 84 | 全系统展开：炮塔 −30°、主炮仰角 +14°、RCWS 偏航 58° / 俯仰 26°、桅杆伸出量 1 且自转 32°、尾舱盖全开、驾驶舱盖 0.45、侧裙 01/06 段 0.62、悬挂非对称压缩（见下）、6 个无人机筒 0.95 |
| 90 | 主炮后坐峰值：`prop_recoil = 1.0`，后坐 0.320 m |
| 98 | 复进中：`prop_recoil = 0.25` |
| 106 | 后坐归零 |
| 120 | 保持全系统姿态；全部轮系（负重轮 14 + 主动轮 2 + 诱导轮 2 + 托带轮 8，共 26 个滚转控制器）`prop_roll_deg` 由 0° 转至 360° |

帧 84 悬挂演示值：右 `R_02=0.34、R_03=−0.30、R_05=0.38、R_06=−0.24`；左 `L_02=−0.26、L_04=0.30、L_06=0.22`（控制器局部 Z 平移量 = 数值 × 0.150 m）。

脚本复算的帧 84/90 世界求值：`prop_turret_yaw=−30`、`prop_gun_pitch=14`、`prop_rcws_yaw=58`、`prop_rcws_pitch=26`、`prop_mast_ext=1`（`RIG_Mast_Lift` 世界 Z = 2.850，传感器头顶部 Z = 3.400）、`prop_hatch_open=1`（尾舱盖）、无人机筒局部 Z = 2.156；帧 90 `RIG_Gun_Recoil` 相对基准沿炮轴偏移 **+0.320 m**。v3 几何重塑后以上数值逐一复核一致（见第 12 节）。

## 9. 材质、灯光与渲染

- 材质（11）：8 个 PBR 贴图材质（见第 7 节）+ `M_ARK9_Glass_Optics`、`M_ARK9_Emission_Cyan`、`M_ARK9_Emission_Orange`（程序化）。
- 灯光：`LGT_Key_Cool` 3600 W、`LGT_Fill_Warm` 1250 W、`LGT_Rim_Blue` 3200 W、`LGT_Top_Soft` 1100 W、`LGT_Sun_Warm`（Sun 1.6，暖色）；世界背景 (0.028, 0.040, 0.062)、强度 0.45。
- 色彩管理：AgX，Look = `AgX - Medium High Contrast`；Cycles + OpenImageDenoise。
- 4K 交付图为 **v4（空心炮管 + PBR v2 贴图）重新渲染的 PBR 版**：`render_final.py` 使用 CUDA（RTX 3060 Laptop，6 GB）、96 samples + 自适应采样（阈值 0.015）+ OpenImageDenoise，最大反弹 6 / 漫反射 3 / 光泽 3 / 透射 2；三张 4K 实测渲染耗时：主视 **196.8 s**、动作 **200.9 s**、后视 **131.9 s**（合计约 8 分 50 秒，日志 `blender/_render_final_v4.log`）。主工程保存的默认值仍为 128 samples / 3840×2160。
- 720p 质检预览（`blender/preview_pbr.py`，1280×720 32 spp）输出 `blender/_preview/pbr_{hero,action,rear}_1280.png`，可见炮口空心黑洞、陶瓷甲崩瓷/雨痕/泥点与钛甲磨亮划痕。
- 渲染后端说明：本机当前驱动会话下 OptiX 会报 `OPTIX_ERROR_LIBRARY_NOT_FOUND`，CUDA 后端实测稳定，因此 `build_ark9.py`、`render_final.py`、`preview_pbr.py` 均统一使用 CUDA（无 CUDA 时自动回退 CPU）。

## 10. 重建与重渲染

```powershell
# 0) 生成 8 套 PBR 贴图（约 2 分钟；借用 Blender 自带 numpy，--sheet-only 仅重建总览）
$env:PYTHONPATH='D:\blender\5.2\python\lib\site-packages'
python 'D:\sgames\blender-work\scifi_tank_ARK9\textures\generate_pbr_textures.py'

# 1) 从零重建并保存 ARK9_MASTER.blend（约 16 秒；自动重建 v3 几何、UV、打包 40 张贴图）
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\blender\build_ark9.py'

# 2) 快速 PBR 预览（1280×720，32 samples；输出主视/动作/后视 3 张到 blender/_preview/）
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\blender\preview_pbr.py'

# 3) 渲染 3 张 4K 交付图到 renders/（CUDA，约 5.5 分钟）
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\blender\render_final.py'

# 4) 复核脚本（项目根目录）
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\_verify2.py'      # 包络/数量/驱动
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\_verify_pbr.py'   # 贴图打包/UV/节点/驱动
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\_verify_bore.py'  # 炮膛射线通孔验证（BAD_COUNT 0）
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\_stats.py'        # 统计

# 5) Web 预览站数据管线
& 'D:\blender\blender.exe' -b --factory-startup --python 'D:\sgames\blender-work\scifi_tank_ARK9\blender\export_web_glb.py'   # 导出 web/public/models/ark9.glb
python 'D:\sgames\blender-work\scifi_tank_ARK9\web\scripts\prepare_web_textures.py'                                           # 输出 web/public/pbr/ 24 张
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path
cd 'D:\sgames\blender-work\scifi_tank_ARK9\server'; cargo build --release                                                      # Rust 服务
cd 'D:\sgames\blender-work\scifi_tank_ARK9\web'; npm install; npm run build                                                    # 前端（tsc + vite）
cd 'D:\sgames\blender-work\scifi_tank_ARK9'; powershell -ExecutionPolicy Bypass -File .\start_preview.ps1                       # 启动 http://127.0.0.1:8787/
node .\web\scripts\verify_site.mjs                                                                                            # 无头浏览器交互回归（需服务在运行）
```

说明：`textures/` 目录必须位于 `blender/` 的上一级（当前结构）；重建时脚本从 `textures/` 读取 PNG 并打包进 `.blend`。如果只移动 `.blend`，贴图仍可渲染；但重新运行 `build_ark9.py` 需要同时保留 `textures/`。

## 11. 实现偏差与已知限制（如实披露）

1. **履带节距**：每侧 **74 节**，与说明书节数一致；为闭合 7.0 m 车体包络的履带环，节距按实际闭环周长自动均布，实测平均 **0.1888 m**（0.1868–0.1892 m），而非说明书早期名义值 0.152 m。若强制 0.152 m，74 节总长将比闭环短约 2.7 m，无法闭合。
2. **炮塔总成包络**：v3 重塑后炮塔总成（`30_Turret`，含斜面附加甲、AESA、尾舱）实测最外缘 **X = ±1.210 m**（原楔形颊甲版为 ±1.248 m），Y ∈ [−1.817, +2.350] m，Z ∈ [1.495, 2.632] m；APS/烟幕总成（`34_APS_Smoke`）外倾贴合后最外缘 **X = ±1.365 m**、最高 **Z = 2.131 m**；整车全宽仍由外挂重型侧甲外缘 ±1.800 m 决定，**3.600 m 总宽不变**，总长与总高也不受影响。
3. **顶部附件高度**：炮塔主装甲顶面为斜边顶盖 **Z = 2.068 m**；烟幕发射器外倾后最高 2.131 m，RCWS 部分 2.640 m，桅杆头为最高点 2.650 m（静止总高严格由 `ARK9_MAST_Head` 限定）。
4. **后部 AESA 位置**：2 面尾部有源相控阵按尾舱后肩斜面法线安装于 **(±0.538, 2.200, 1.972)**，法线 **(±0.56, 0.38, 0.72)**，尺寸 0.215 × 0.145 × 0.036 m；前 2 面 AESA 按炮塔前上颊面局部法线贴合于斜面陶瓷甲上方（尺寸 0.255 × 0.158 × 0.036 m）。二者均由 `TURRET_DEVICE_ANCHORS` 依据斜面基向量自动定位。
5. **外挂重型侧甲**：4 块/侧，与基础侧裙第 02–05 段一一对位（中心 Y = −1.750 / −0.600 / +0.550 / +1.700），未采用说明书 0.500 m 等距排布；v3 外形为 8 点斜切轮廓沿 X 四站放样（X 1.398→1.764，端部 0.93 / 0.875 收分），外层深框（X 1.776）、陶瓷斜甲（X 1.786）、螺栓（X 1.791）、橙色识别条（X 1.800）依次叠加，最大外缘严格 X = ±1.800 m。
6. **履带为静态实例阵列**：148 节履带板沿闭合路径排布，轮系可独立旋转演示；履带板本身**未**随 `prop_roll_deg` 做链节推进或样条变形解算。若需要履带随车轮真实滚动，应另加几何节点/曲线修改器沿履带路径取样并偏移节索引；当前绑定定位为“可动刚性体与铰接件展示模型”，不是物理/动力学仿真。
7. **悬挂为运动学行程**：`prop_susp` 使托架带动负重轮沿 Z 平移 ±0.150 m，履带不跟随变形，适合姿态展示与关键帧动画，不适合直接当作行驶仿真。
8. **桅杆搭接**：固定外筒 `ARK9_MAST_Base` 已从升降控制器层级中剥离并固定在炮塔上，`RIG_Mast_Lift` 只带动两级伸缩内筒：外筒 Z 2.10–2.44 m，第一级内筒 Z 1.60–2.46 m（深 0.86 m），第二级内筒 Z 1.89–2.61 m（深 0.72 m）。伸出 0.750 m 后，外筒与第一级内筒仍搭接 **0.09 m**，两级内筒之间搭接 **0.57 m**，8 点多面体传感头全程与第二级内筒刚性连接，无悬空。
9. **PBR 贴图来源与 AO**：8 套贴图均为本项目脚本程序化生成的纹理（非扫描/素材库），AO 为高度场导出的微腔体遮蔽（非 Cycles 几何 AO 烘焙）；BaseColor 的平均色相与原材质一致，但叠加了磨损/麻点/氧化等做旧变化。贴图分辨率为 2K（三套主装甲/枪钢）与 1K（其余五套），统一 2 m 平铺；如需更细特写可修改生成器分辨率重出。
10. **UV 接缝限制**：米制盒式投影让全部 305 个模型网格在无手工展开的前提下获得一致的贴图密度；在面法线主轴切换处（圆柱侧面与 45° 斜面交界）UV 不连续，切线空间法线贴图在该处会有接缝，已通过倒角与低强度法线设置弱化，整体渲染不明显。若后续需要影视级特写，建议对炮管、负重轮等曲面件单独做柱面/接缝展开。
11. **曲线转网格与对象数量变化**：7 个 CURVE 附件（天线、栏杆、线缆）于 v2 起转为 MESH 以使用 UV 与 PBR 贴图；v3 几何重塑新增 18 个模型网格对象（车体/炮塔/侧甲/首下/设备处的独立甲片、框与附件，原大方盒、平板与旧甲片已删除或并入原总成对象），模型网格对象由 287 增至 **305**（含 5 个舞台网格共 310 个 MESH），对象总数由 359 增至 **377**；绑定/驱动/动作数不变（69 / 69 / 55 控件）。
12. **几何差异**：v3 车体首下楔首向前探至 Y = −3.752 m（原车体前端约 −3.52 m），尾部仍收于 Y = +3.500 m；炮口制退器前端仍严格 Y = −7.800 m，**整车总长 11.300 m 不变**。左右翼子板眉板与斜肩甲片为严格镜像；首上异形陶瓷甲与尾舱甲片按各自折面手工取值，左右镜像对称但个别边长与折角并非参数化联动。
13. **空心炮管的边界（v4）**：内膛是真实几何通孔（射线验证 9/9 通过），但为**薄壁刚性环管**——G3 身管外半径 0.0825–0.095 m、内膛半径 0.070 m（壁厚约 12.5–28 mm）；炮尾以 `g1_bore_plug`（r = 0.078 m）封底，**并未贯穿至炮塔乘员舱/装弹机**；内衬（`*_bore_liner`、`g6_liner`）为与环管同级的刚性网格，随 `RIG_Gun_Recoil` 整体后坐，不是可拆换的独立可动件。未建膛线。
14. **PBR v2 仍为程序化贴图**：崩瓷、划痕、雨痕、泥点均为 2048²/1024² 的 BaseColor + 法线 + 粗糙度/金属度通道纹理，不含视差/置换（Displacement）与几何级崩口；在 Web 预览中按 1024²（线缆/雷达罩 512²）加载并叠加实时环境反射。若需影视级近景崩口，应增加细分置换或手工雕刻几何。
15. **Web 预览的取舍**：为演示可读性，预览用主炮初速 260 m/s（实装 1750 m/s）、无风偏/穿深/跳弹；悬挂仅做运动学微幅起伏，履带为相位循环而非物理链条；GLB 不内嵌贴图与动画（由 `materials.ts` / `tank.ts` 运行时装配）。自动化验收在无头 Edge + SwiftShader 软件渲染下完成（帧率低，仅验证功能与画面正确性）。

## 12. 复核记录（v3 最终构建）

| 检查项 | 结果 |
|---|---|
| 帧 1 实际顶点包络 | X[−1.800, 1.800] Y[−7.800, 3.500] Z[0.000, 2.650]，长 11.300 / 宽 3.600 / 高 2.650 |
| 分总成包络 | `10_Hull` X±1.800 / Y[−3.752, 3.500] / Z[0.440, 1.676]；`30_Turret` X±1.210 / Y[−1.817, 2.350] / Z[1.495, 2.632]；`34_APS_Smoke` X±1.365 / Z≤2.131；`33_SensorMast` Z[1.600, 2.650] |
| 轮系数量 | 负重轮 14、托带轮 8、主动轮 2、诱导轮 2、履带板 148（74/侧） |
| 对象 / 网格 / UV | 377 对象；305 模型网格（310 含 5 个舞台网格）；305/305 含 `UVMap`，缺失 0；159 个唯一网格数据块共 409,862 loops；188,150 顶点 / 170,771 面 / 365,576 三角面（v4 `_stats.py`） |
| 曲线转网格 | 7 个 CURVE 对象（`ARK9_ANTENNA_L/R`、`rear_cable`、`roof_rail`、`roof_rail.001`、`side_rail`、`side_rail.001`） |
| PBR 材质与节点 | 8/11 材质为 PBR；40 个 `TEX_IMAGE`、8 个 `NORMAL_MAP`、8 个 `MIX`、8 个 `TEX_COORD`；Base Color/Metallic/Roughness/Normal 四路全部连接 |
| 贴图打包 | 40 张全部 `packed_file` 非空；无未打包 PBR 图像；`.blend` 体积 74.1 MB（v4） |
| 采集材质槽为空的对象 | 0 |
| 驱动器 / Action / 使用材质 | 69 / 69 / 11 |
| 帧 84 关键驱动求值 | 炮塔 −30°、主炮 +14°、RCWS 58° / 26°、桅杆 ext 1（`RIG_Mast_Lift` 世界 Z = 2.850）、尾舱盖 1、无人机筒 0.95、侧裙 01/06 段 0.62（−43.4°）、悬挂托架 R_02 上移 0.051 m / R_03 下移 0.045 m |
| 帧 90 后坐 | `RIG_Gun_Recoil` 相对基准沿炮轴 +0.320 m（`rec_basis_y + 0.85 = 0.320`） |
| 炮口制退器端面 | Y = −7.800（不超出包络） |
| 贴图无缝性 | 8 套 BaseColor 接缝/内部梯度比 0.74–1.05（v2） |
| 4K 交付图 | 3 张均为 3840×2160 PNG、8 bit RGB，v4（空心炮管 + PBR v2）重新渲染（CUDA 96 spp + OIDN，196.8 / 200.9 / 131.9 s） |
| 炮膛通孔（v4） | `_verify_bore.py`：9 条从 Y = −7.900 向 +Y 的射线首个命中全部为 `ARK9_TURRET_Core`（Y ≈ −1.38…−1.54），−7.7…−1.6 区间阻挡 0，`BAD_COUNT 0`；内衬半径 G6 0.0695 / G3 0.0672 |
| 布尔切孔（v4） | 重建日志：`BORE_HOLE mantlet_body ok=True`、`G3_LINER ok`；G6 端面 `g6_face` 为环形 Y ∈ [−7.800, −7.780]，包络 Ymin 仍 −7.800 |
| PBR v2 重建 | 48 张 PNG 重生成（约 98.7 MB）；`_verify_pbr.py`：MODEL_MESH_OBJS 305、UV_MISSING 0、PACKED_PBR_IMAGES 40、8 个 PBRMAT wired True、DRIVERS 69 / ACTIONS 69、BBox 不变 |
| Web 数据导出 | `ark9.glb` 7,345,684 字节：GLB v2、358 节点、156 网格、11 材质、0 图片/贴图/动画/骨骼；`web/public/pbr/` 24 文件 27.2 MB |
| Rust 后端 | `cargo build --release` 成功（Rust 1.99.1，2 个 unused_assignments 警告）；`/api/health` 正常；`/api/fire` 返回 `solver:"rust-euler-240Hz"`（测试：初速 260 m/s、tof 7.49 s、range 1652 m 等） |
| Web 交互验收 | `web/scripts/verify_site.mjs`（无头 Edge + SwiftShader，1600×900）：meshes 1053 / pbr 1026 / special 27 / missing 0；前进/倒车/转向/炮塔/俯仰/展开/开火/装填/视角/按钮全部通过，控制台 0 错误；实测开火由 Rust 求解（如 320 m 瞄准 → 311.4 m、tof 1.23 s、apex 3.0 m） |

工程内文本数据块 `README_ARK9_RIG` 另有一份精简版操作提示（含 PBR 说明），可在 Blender 的 Scripting / Text Editor 中直接查看。

## 13. Web 可动预览站（Vite + Three.js；v7 起为纯前端单机，无后端）

> 本节 13.1–13.5 记录 v1→v4 的首版实现（其中 Rust 后端、8787 端口、`/api/*` 已于 **v7** 整体移除，现行架构见第 15 节与 `web/README.md`）。

完整说明见 `web/README.md`，此处给出概览。

### 13.1 架构与数据流

- **前端** `web/`：Vite 8.4.4 + TypeScript 5.9 + Three.js r187（`MeshStandardMaterial` + `RoomEnvironment` PMREM 环境反射 + ACES 色调映射 + UnrealBloom 后期 + PCF 软阴影）。`index.html` 全屏 canvas 叠加遥测/火控面板、方向键与动作按钮。
- **后端** `server/`：Rust 1.99 零依赖 HTTP 服务（`std::net::TcpListener` 多线程），同端口托管 `web/dist` 与 `/api/*`，默认 `127.0.0.1:8787`，CORS/SPA 回退/路径穿越防护齐备。
- **数据**：`blender/export_web_glb.py` 只选 `ARK9_ROOT` 子树 + 148 节履带导出 `web/public/models/ark9.glb`（7.0 MB，358 节点 / 156 网格 / 11 材质 / 0 贴图 / 0 动画）；`web/scripts/prepare_web_textures.py` 把 8 套源贴图缩放为 `web/public/pbr/{Set}_BaseColor.jpg / _Normal.png / _ORM.png`（24 文件 27.2 MB，ORM：R=AO、G=Roughness、B=Metallic）。GLB 坐标 Blender→Three：位置 (x, y, z) → (x, z, −y)，车头 +Z、+Y 向上、−X 为驾驶员右侧（+X 为左侧），`rotation.y` 正方向 = 向左/逆时针。

### 13.2 一键运行

```
双击 start_preview.bat（或 powershell -ExecutionPolicy Bypass -File .\start_preview.ps1）
→ 按需 npm run build / cargo build --release → 启动 ark9-server.exe → 打开 http://127.0.0.1:8787/
```

开发模式：先启动 Rust 服务（8787），再 `cd web; npm run dev`（Vite 5173，`/api` 代理到 8787）。

### 13.3 交互功能

| 输入 | 行为 | 实现要点（`web/src/tank.ts` / `main.ts` / `effects.ts`） |
|---|---|---|
| `W` / `S` | 前进 / 制动并倒车 | 前进 6.2 m/s（22.3 km/h）、倒车 3.4 m/s；加速、制动、转向随速度变化 |
| `A` / `D` | 左转 / 右转（原地差速） | **方向已修正**：Three.js 中 `rotation.y` 正方向会把车头 +Z 转向 +X（驾驶员左侧），因此 `targetYawRate = −steer·(0.68 + 0.10·|v|/6.2)`；`D` 使 yaw 减小（右转）、`A` 使 yaw 增大（左转）；`vL = v + ω·0.9`、`vR = v − ω·0.9`（右转时左侧履带快、右侧慢）；履带 74 节按相位循环 `lerp/slerp`；负重轮 14 / 主动轮 2 / 诱导轮 2 / 托带轮 8 按 `v/r` 滚转；托架微幅起伏；履带扬尘粒子 |
| 鼠标移动 | **鼠标指哪打哪，自动计算弹道** | `solveMouseAim(t)`：`THREE.Raycaster.setFromCamera(pointerNdc, camera)` 生成光标射线；先与敌坦包围球（`y=1.45, r=5.6`，含速度）和步兵包围球（`y=0.95, r=1.05`）解析求交（交点须不晚于地面交点），命中则锁定该敌军地面中心，否则取射线与 `y=0` 平面交点（指向地平线以上则沿水平投影取 3100 m 远点）。`solveFor(px, pz)` 以 `tank.getTurretWorldPos()` 为方位基准，相对车体炮塔方位钳制 ±135°（越界时落点投影到同距离边界方位并标记 `clamped`）；以 `tank.getMuzzle().origin` 为起点，用 `predictImpact`（与 Rust 相同的 240 Hz 半隐式欧拉 + 二次阻力）对仰角 `−8°…+22°` 做 18 次二分使射程等于目标水平距离，过近/过远钳制并标记 `clamped`；移动敌坦用 `tof` 迭代 2 次提前量。`viewDragging` 期间不更新瞄准目标（炮管锁定）；尚未移动鼠标时保持正前方 320 m 落点补偿自动瞄准 |
| `Q` / `E` | 手动炮塔左/右转 | 1.15 rad/s，`turretYawTarget −= manualTurret·1.15·dt`（E=+1 → yaw 减小 = 右旋；Q=左旋），`manualTimer` 0.9 s 后回到鼠标控炮（或自动瞄准） |
| `C` / `Z` | 手动压低 / 抬高炮口 | 范围 −8°…+22°（与鼠标仰角共用同一垂直限位），0.65 rad/s |
| `空格` / 点击场景 / 「开火」 | 主炮发射 | 炮口焰 + 烟 + 点光 + 镜头震动、`RIG_Gun_Recoil` 沿 −Z 后坐 0.32 m；`POST /api/fire`（初速 260 m/s）→ 按 `samples` 生成曳光与轨迹线，按 `time_of_flight` 飞行，落点触发爆炸（闪光/火球/黑烟/尘土/冲击波环/泥土粒子/点光/震动） |
| `V` / 「机枪」 | RCWS 30 mm 点射 | 0.95 s 连发，曳光弹 + 枪口闪光（0.075 s 间隔） |
| `X` / 「战斗姿态」 | 展开 / 收起 | 1.35/s 平滑：`RIG_Mast_Lift` +0.75 m 并自转、`RIG_Bustle_Hatch` 绕 X 翻开、12 段侧裙绕局部 Z 外展 70° |
| `G` / 「装填」 | 装填 | 1.6 s 后 24 发就绪 |
| `R` / 「视角复位」 | 相机复位 | OrbitControls 相机回到车体右前 3/4；车体移动时相机与目标同步平移跟随 |
| 左键 / 右键拖动 / 滚轮 / `H` | **绕坦克旋转视角** / 缩放 / 隐藏键位条 | `OrbitControls.enablePan = false`，`mouseButtons = { LEFT: ROTATE, MIDDLE: DOLLY, RIGHT: ROTATE }`；`controls.target` 始终锁定车体中心上方 (pos + 0, 1.25, 0) 并随车体平移，**右键拖动不会再平移舞台**；左键轻点（未移动且 < 380 ms）仍触发开火；**垂直视角限位**：`minPolarAngle = 0.10π`（18°）、`maxPolarAngle = 0.49π`（88.2°），防止翻顶与穿地；距离 4.5–170 m |
| 指示器（`indicators.ts`） | **瞄准指示器 + 弹药落点指示器（仅保留鼠标准星 + 橙色落点指示器）** | ① v4.1 原 3D 青色准星精灵 + 炮口指向线已移除；鼠标瞄准指示器为跟随指针的 64 px 青色 SVG 准星（`#cursor-reticle`，隐藏系统光标）与实时读数（`#aim-readout`：`炮塔 ±x° · 仰角 ±x° · 落点 xxx m`，锁定敌军显示 `锁定 敌坦/步兵`，限位追加 `· 限位`）；② 落点：`predictImpact(origin, dir)` 用 v0=260 m/s、g=9.81、drag=0.00018、240 Hz 半隐式欧拉、最长 40 s，与地面 y=0 线性插值求落点；贴地双层虚线环（半径 `4.2+0.011·range`，缓慢旋转）+ 扩散脉冲环 + 抬升 `0.06+0.0012·range` 防深度闪烁 + 橙色菱形悬浮图钉（`camDist·0.046` 恒定屏幕大小）+ 竖直标线；遥测面板“预测落点”显示 `range · tof` |

右上角状态胶囊显示 "Rust 火控在线 · v1.0.0 / 后端离线 · 本地弹道回退"；后端不可用时前端自动退回 `api.ts` 内同算法的 TS 弹道（`ts-fallback-euler-240Hz`），交互不中断。URL 加 `?fxscale=0.3` 可慢放特效（截图/演示）。

### 13.4 Rust 弹道 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | `{ok, service:"ark9-fire-control", version:"1.0.0", uptime_sec, shots_total}` |
| GET | `/api/spec` | 车辆规格与键位说明（尺寸 11.30×3.60×2.65 m、58 t、主炮 140 mm 真实空心通孔 Ø139 mm、实装初速 1750 m/s、预览初速 260 m/s、后坐 0.32 m、弹药 24 等） |
| POST | `/api/fire` | `{origin:[x,y,z], dir:[x,y,z], muzzle_velocity?=260, power?=1, gravity?=9.81, drag?=0.00018}` → `{ok, shot_id, solver:"rust-euler-240Hz", time_of_flight, range, apex, steps, impact, samples…}` |
| GET / DELETE | `/api/shots` | 最近 12 发记录 / 清空记录（内部保留最近 64 发） |

解算：240 Hz 半隐式欧拉，加速度 `g + (−drag·|v|·v)`，每 8 步记录采样点，与地面 y=0 相交线性插值落点。

### 13.5 运行实测与交付截图

- 前端 `npm run build`：`tsc --noEmit` 0 错误，`dist/assets/index-*.js` 709.7 KB（gzip 180.4 KB）。
- 无头交互验收（`web/scripts/verify_site.mjs`）：模型 1053 个网格全部装配材质（PBR 1026 + 玻璃/自发光 27，缺失 0）；前进/倒车/转向/炮塔/俯仰/展开/开火/装填/视角复位/按钮均生效；开火由 Rust 求解（`solver: "rust-euler-240Hz"`、`backend: true`）；例如瞄准 320 m 地面点，落点 311.4 m、飞行 1.23 s、弹道顶点 3.0 m；控制台 0 错误。
- 交付实拍截图（`renders/web_preview/`，1600×900）：`web_01_overview.png`（全景）、`web_02_drive_turn.png`（行驶右转：速度 22.3 km/h、航向 308°、炮塔 +29.3°）、`web_03_combat_stance.png`（战斗姿态展开 + 炮塔 −145.2°）、`web_04_fire_trajectory.png`（Rust 弹道曳光，射程 275.9 m、TOF 1.088 s）、`web_05_impact_explosion.png`、`web_06_impact_smoke.png`。
- 转向与鼠标操炮回归（无头 Edge 1280×720）：`W+D` → `yawRate = −0.632 rad/s`、`yaw = −10.5°`（右转）；`W+A` → `yawRate = +0.632 rad/s`、`yaw = +10.5°`（左转）；鼠标上下移动收敛后仰角 **+21.9° / −7.5°**（设计限位 +22°…−8°）；拖动视角相机极角被限制在 88.2° 以内；控制台 0 错误。
- 本轮（右键旋转 / 水平瞄准反向修复 / 指示器）无头验收：
  - 右键拖动 220 px：`targetDelta = 0.0000`、`camMove = 16.25 m`、相机-目标距离 `17.179 → 17.179 m`、目标 XZ 与车体偏差 0.0000、目标 Y = 1.25 → 纯轨道旋转、无平移；左键拖动同样 `targetDelta = 0.0000`、距离不变。
  - 鼠标水平瞄准：左 (x=360) 收敛 `turretYaw = +69.0°`（车体左侧），右 (x=920) 收敛 `−69.0°`（车体右侧），方向已修正。
  - 指示器：`aimVisible = true, impactVisible = true`；仰角 0° 预测 `157.5 m / 0.614 s`；仰角 18.3° 预测 `range 2824.15 m、tof 15.001 s、apex 279.73 m、impact [0.01, 0, 2831.6]`，与随后 Rust `/api/fire` 实算结果**误差 0.00% / 0.00 m**；最大仰角 20.3° 时预测 `2999 m / 16.44 s` 仍显示（上限 40 s）；HUD“预测落点”行同步更新。
  - 截图 `renders/web_preview/web_07_indicators.png`（1280×720）：右键拖至车后视角，青色准星 + 炮口指向线 + 橙色菱形落点图钉/竖直标线/贴地虚线环与 HUD “预测落点 51 m · 0.20 s、火炮仰角 −1.7°” 同框。

## 14. v5 战场升级（本轮 10 项）与步兵管线

> 本节对应本轮用户 10 条要求。Blender 主工程（`ARK9_MASTER.blend`、`build_ark9.py`、8 套 PBR 贴图、4K 渲染图、PDF 说明书）**保持 v4 不变**；改动集中在 Web 预览站 `web/` 与新增步兵构建管线（`blender/build_enemy_soldier.py` + `blender/assets/soldier-rigged.glb`）。

### 14.1 敌军步兵资产（写实高模，非卡通低模）

- **来源与许可**：Grab3D `Soldier`（<https://grab3d.com/models/characters/soldier/>，CC0 1.0，直链 `https://grab3d.com/dl/soldier-rigged/soldier-rigged.glb`，AI 辅助生成后经 Blender 清理），落地于 `blender/assets/soldier-rigged.glb`（13.57 MB），许可与清单同目录保存。
- **源模型实测**（Blender 5.2.2 headless）：279,017 三角面 / 171,277 顶点，单网格 `char1`，24 骨骼（Hips / Spine02 / Spine01 / Spine / neck / Head / 左右 Shoulder·Arm·ForeArm·Hand·UpLeg·Leg·Foot·ToeBase），2K PBR 贴图三张（`rig_basecolor`、`rig_metallic-rig_roughness`、`rig_normal`，已嵌入 GLB），附带头盔、数码迷彩作训服、战术背心、护膝与军靴；原始文件含 1 个需剔除的 `Icosphere`。
- **动作重定向**（`blender/build_enemy_soldier.py`）：从 `D:\sgames\animation-ai\mixamo` 导入 6 个 FBX（`Rifle Idle`、`Walk With Rifle`、`Rifle Run`、`Rifle Aiming Idle`、`Firing Rifle`、`Rifle Death`），删除源模型自带动作，按**世界空间旋转增量** `D(t) = R_src_pose_world(t) · R_src_rest_world⁻¹`、`R_dst_des_world = D(t) · R_dst_rest_world` 逐骨骼换算到目标骨架局部 basis 四元数；Hips 仅保留按身高比例缩放的垂直位移 `Δz = (hips_w.z − src_hips_rest_world.z) × z_ratio`，剥离水平根运动；目标骨架局部单位为 cm（scale 0.01），位移 ×100 后写回。每帧 `pose` + `keyframe_insert`，Blender 5.2 使用 `action.slots.new(id_type="OBJECT")` + `action_slot`；FBX 导入会改写场景 fps，每段导入后强制 `scene.render.fps = 30`。
- **导出 GLB 实测**（`web/public/models/enemy_soldier.glb`，13,830,964 B）：1 网格 `SoldierBodyMesh`、1 皮肤、26 节点、材质 `Material_1`（3 张嵌入 JPEG）、6 段动画 `Idle 6.0s / Walk 2.87s / Run 1.57s / Aim 4.0s / Fire 2.07s / Death 2.4s`（每段 72 通道，30 fps）。
- **运行时**（`web/src/enemy_soldier.ts`）：保留 GLB 自带 PBR 材质（不再覆盖程序化迷彩）；骨骼查找兼容 `Hips / RightHand` 并回退 `mixamorig*`；每帧在 `mixer.update` 后由 `poseRifle(s, tankPos)` 重建持枪世界姿态（engage 时枪 +Z 指向坦克胸部，行进时水平前下方 9°，origin 取右手位置 + 偏移后转回手骨局部系），避免穿模/扛枪异常。
- **三三制编组**：3 组 × 3 人楔形队形，方位/距离/交战距离每波随机；状态机 `advance → engage → dead`（`Walk/Run → Aim/Fire → Death`），可被 RCWS 自动点射、机枪与爆炸击杀，波次全灭后随机方位重生。

### 14.2 其余 9 项功能实现要点

| 要求 | 实现文件与要点 |
|---|---|
| 默认车后视角 | `main.ts`：`CAM_BEHIND_OFFSET = (2.6, 3.6, −11.5)`、目标高度 1.35 m，按车体航向旋转偏移；boot 时直接生效，`R` 键复位到同一车后视角 |
| 主动防御 APS | `aps.ts` + `main.ts`：来袭炮弹按剩余飞行时间排序，进入 42 m 或剩余 ≤0.17 s 时在弹前触发冷白脉冲空爆（`effects.apsBurst` + 点光池脉冲 + 音效），`cancelShot` 取消炮弹并让来源敌坦入 `suppressed` 倒车 3.6 s；1.7 s 冷却；默认开启，`F` 切换 |
| RCWS 自动索敌（仅步兵） | `enemy_soldier.ts`：`pickRcwsTarget(520 m)` 只返回存活步兵，写入 `tank.rcwsTarget`；`tank.ts` 驱动 RCWS 偏航/俯仰独立指向目标胸部，4 发点射（0.075 s 间隔、0.42–0.86 命中率），击杀后转火 |
| 敌军坦克 + AI | `enemy_tanks.ts`：`baseTankScene` 克隆玩家 GLB（必须在 `new TankRig` 前保存）并染赤红、叠加 200×48 Canvas 血条 Sprite（缩放 6.0×1.44）；2 辆（α 310 m / β 355 m）；状态机 `advance / hold / flank / evade / suppressed / dead`；`solveAimDir()` 用与弹丸模拟一致的 240 Hz 半隐式欧拉 + 二次阻力（`SHELL_V=260, G=9.81, DRAG=0.00018`）对仰角 20 次二分求低伸弹道，`fireAtPlayer()` 瞄准玩家脚下地面并迭代 3 次提前量、加散布；被重创倒车放烟反击、死亡爆炸成残骸 22 s 后随机重生 |
| 仅保留鼠标瞄准指示器 + 弹道落点指示器；鼠标指哪打哪；隐藏光标；右键拖动不改变炮管 | `indicators.ts`：删除 3D 瞄准准星 Sprite 与炮口指向线，仅保留橙色落点指示器（地面环/脉冲环/图钉/标线）；`main.ts`：光标射线拾取地面/敌坦/步兵包围球 → 炮塔 ±135° 与仰角 −8°…+22° 由 240 Hz 弹道二分反解（移动敌坦做提前量），越界钳制并标注“限位”；`tank.ts` 新增 `getTurretWorldPos()`，`enemy_tanks.ts` / `enemy_soldier.ts` 新增 `getAimTargets()`；`style.css`：`#scene { cursor: none !important }`；`index.html`/`main.ts`：64 px 青色 SVG 准星 `#cursor-reticle` + `#aim-readout` 读数（落点/锁定/限位）；`viewDragging` 期间冻结瞄准目标，只让 OrbitControls 绕车旋转，松开恢复；左键轻点仍触发开火 | 见 14.4：地面预测误差 0.16–0.28 m；Rust 实际弹着点与鼠标地面点误差 0.06 m；步兵目标 0.03 m 并击杀；敌坦锁定直击 100→28；近距 −8° / 方位 +135° 限位读数“限位”；拖动期间读数锁定、残余转动 ≤0.07° |
| 修复开火卡顿 | `effects.ts`：10 盏常驻 `PointLight` 池（仅改强度/位置）；`warmup()` 在远处预演所有特效并由 `renderer.compileAsync` 预编译；原 `THREE.Points` + `PointsMaterial` 泥土粒子（运行时首次编译 `points` 程序导致卡顿）改为 26 个已预热的尘土精灵粒子；实测开火前后着色器程序 45/45、灯光 10/10 |
| 尾部散热空气热浪 | `heatHaze.ts`：自定义 `ShaderPass` 在 Bloom 之后读取 `tDiffuse`，将尾排口世界坐标投影到屏幕 UV，椭圆羽流 + 上升湍流噪声对 UV 做色散折射扰动；主循环另从发动机甲板后部发射热气流精灵粒子；强度随车速/开火增强 |
| 软体天线 | `tank.ts`：`ARK9_ANTENNA_L/R` 克隆几何改可弯曲网格，按车体纵向/横向加速度、偏航角加速度、速度² 后掠与风扰建立弹簧-阻尼（K=105、C=7.2、子步 ≤8 ms）求解，顶点按 t² 弯曲；主炮后坐注入冲量 |
| 音效 | `audio.ts`：纯 WebAudio 程序化合成（无外部音频文件），含主炮、爆炸、30 mm 机枪、步兵步枪、敌坦炮、APS、金属命中、装填、姿态展开、UI、警报；距离衰减与左右声道；循环发动机低鸣与履带噪声随速度/转向调制；首次用户交互后解锁 AudioContext；`M` 切换静音 |

### 14.3 验收记录（v5）

- 前端 `npm run build`：`tsc --noEmit` 0 错误，`dist/assets/index-DQZhNOuI.js` 770.38 kB、`index-C_kwe-eU.css` 12.38 kB；Rust 服务（`ark9-server.exe --dist ..\web\dist --port 8787`）健康并托管新步兵 GLB（HTTP 200，13,830,964 B）。
- 无头 Edge + SwiftShader 完整验收（16 项）：**16 PASS / 0 FAIL**，无 console/pageerror。关键实测：
  - 默认镜头车后偏移 `[2.6, 3.6, −11.49]`；
  - 步兵 9 人（3×3）位置唯一、最小间距 232.5 m，RCWS 自动击杀 4 人且敌坦 HP 全程 100，死亡/行进动画切换正常；
  - `cursor = none`，准星 `translate3d` 跟随指针；右键拖动期间炮塔 yaw / 火炮 elev 读数不变（“视角旋转中 · 炮管锁定”）；
  - 开火前后 `programs = 45/45`、`lights = 10/10`、`lightsCreated = 10`，无新增着色器；
  - 音效 `unlocked = true`、累计播放 16 次（主炮/爆炸/机枪/APS/步枪等），行驶中 engine 0.154 / track 0.111；
  - 软体天线最大弯曲 0.215 m、后坐冲量使天线速度 −0.136 → +1.114；
  - 热浪 `strength = 0.83`，热点屏幕坐标 `[0.424, 0.573]`；
  - 敌坦 AI：α/β 正常开火与状态切换；APS 拦截 2 发（拦截点 `[14.5, 3.4, 36.3]` 贴近玩家弹道），发射方入 `suppressed`；
  - 玩家主炮在 75 m 处命中敌坦 α：HP 100 → 28，状态转 `evade`（炮塔方位收敛误差 0.0165）。
- 交付截图（`renders/web_preview/`，1280×720）：`final_01_boot.png`、`final_02_soldier_closeup.png`、`final_03_enemy_tank_closeup.png`、`final_04_infantry_squad.png`、`final_05_drive_fire.png`。
- 清理：临时验收/调试脚本、无头浏览器 profile、调试截图已删除；步兵源模型与许可归位至 `blender/assets/`，`build_enemy_soldier.py` 中 `GLB_SRC` 已更新为 `blender/assets/soldier-rigged.glb`。旧版 `web_01…07_*.png` 为上一轮（v4.1）截图，保留作历史记录。

### 14.4 v5.2 鼠标指哪打哪（最新，取代 v5.1 的归一化位置映射）

- **v5.1 历史（已废弃）**：曾用 `pointerNdc` 归一化映射（横向 ±85% → 炮塔 ±135°、纵向 ±80% → 仰角 +22°…−8°）由鼠标屏幕位置直接决定角度；该方案光标位置并不对应炮弹落点，现已被下述“射线拾取 + 弹道反解”取代。
- **指示器**：`web/src/indicators.ts` 仅保留橙色弹道落点指示器（`impactMesh` 双层虚线圈 + `impactPulse` 扩散环 + `pinSprite` 悬浮菱形图钉 + `stemLine` 竖直标线）及 `predictImpact()`；`debugState` 为 `{ impactVisible, predRange, predTof }`；原 3D 青色瞄准准星与炮口指向线保持移除。
- **光标射线拾取**（`main.ts` `solveMouseAim`）：`pointerInside && !viewDragging` 时用 `THREE.Raycaster.setFromCamera(pointerNdc, camera)` 生成射线：
  - 先与敌坦包围球（`enemyTanks.getAimTargets()`：中心高 1.45 m、半径 5.6 m，含 `vx/vz`）和步兵包围球（`enemySoldiers.getAimTargets()`：中心高 0.95 m、半径 1.05 m）做解析射线-球求交（`raySphere()`，要求交点不晚于地面交点 `groundT+0.05`）；命中即锁定该敌军地面中心；
  - 否则取射线与 `y=0` 平面交点；若射线指向地平线以上（`dir.y ≥ −1e-4`），沿水平投影取 3100 m 远点。
- **弹道反解**（`solveFor`）：以 `tank.getTurretWorldPos()` 为方位基准计算相对车体炮塔方位，钳制在 ±135°（越界时把落点投影到同距离的边界方位并标记 `clamped`）；再以实际炮口 `tank.getMuzzle().origin` 为起点，用 `predictImpact`（与 Rust `/api/fire` 相同的 240 Hz 半隐式欧拉 + 二次阻力：v0=260 m/s、g=9.81、drag=0.00018）对仰角在 `[−8°, +22°]` 内做 18 次二分，使射程等于目标水平距离；过近或过远时钳制到 −8°/+22° 并标记 `clamped`；移动敌坦用当前解的 `tof` 迭代 2 次提前量 `(vx·tof, vz·tof)`。`viewDragging` 期间不更新瞄准目标，松开恢复。
- **读数与调试**：`#aim-readout` 显示 `炮塔 ±x° · 仰角 ±x° · 落点 xxx m`，锁定敌军时改为 `· 锁定 敌坦/步兵`，限位追加 `· 限位`；`__ARK9__.aim()` 与 `state().aim` 返回 `{picked, targetX, targetZ, wantRange, clamped, yawDeg, elevDeg}`；`index.html` 键位提示改为“鼠标 指哪打哪（自动解算炮塔 / 仰角 / 弹道）”。
- **无头验收**（Edge 1280×720 + SwiftShader，`?fxscale=0.3`，真实 `pointermove`；结束时临时脚本/profile 已清理）：
  - 地面点：(480,240) 鼠标地面点 `[-0.63, 47.86]`，预测 `[-0.65, 0, 48.03]`，**误差 0.16 m**，炮塔 −0.8° / 仰角 −2.12°，读数“炮塔 -1° · 仰角 -2.1° · 落点 40 m”；(600,280) 鼠标地面点 `[-3.62, 22.67]`，预测 `[-3.39, 0, 22.5]`，**误差 0.28 m**，读数“炮塔 -9° · 仰角 -4.5° · 落点 15 m”；准星 `translate3d` 逐点跟随，`cursor = none`；
  - 开火实测：(600,280) 对应地面点开火，Rust `rust-euler-240Hz` 返回 `impact [-3.6, 0, 22.73]`、range 15.2 m，**与鼠标地面点误差 0.06 m**、与预测误差 0.31 m；
  - 地平线以上：(640,100) → `picked=sky`，仰角 +21.52°、预测射程 3092.7 m，读数“炮塔 -13° · 仰角 +21.5° · 落点 3093 m”；
  - 近距限位：(400,600) 压在车体下方 → `picked=ground`、`wantRange 4 m`、`clamped=true`，炮塔方位 +135°（边界）、仰角 −8°（下限），预测 6.7 m，读数“炮塔 +135° · 仰角 -8.0° · 落点 7 m · 限位”；
  - 锁定步兵：将目标置于屏幕中心 → `picked=soldier`，目标 `[-147.87, 199.32]`，预测 `[-147.48, 0, 199.72]`（误差 0.56 m），Rust 弹着 `[-147.85, 0, 199.34]`，**距目标 0.03 m**，存活 8→6；
  - 锁定敌坦：`picked=tank`，目标 `[143.13, 274.94]`，预测 `[142.6, 275.2]`（误差 0.6 m），Rust 弹着 `[143.05, 274.97]`；静止时直击 HP 100→28 并触发 `evade`，另一次开火前静止、飞行中 AI 转机动只造成溅射 HP 100→74；
  - 右键拖动视野：`viewDragging = true`、读数“视角旋转中 · 炮管锁定”、`locked = true`，瞄准目标角冻结，炮管残余转动 ≤0.002 rad（约 0.07°，收敛阈值内尾差）；控制台/pageerror 0。
- **界面与截图**：重拍 `renders/web_preview/final_01_boot.png`（默认车后视角，光标 (556,246) → 读数“炮塔 -6° · 仰角 -2.5° · 落点 34 m”，青色准星 + 橙色图钉/标线/虚线环同框）与 `final_05_drive_fire.png`（行驶 16.4 km/h，光标 (648,218) → “炮塔 -13° · 仰角 -1.0° · 落点 77 m”，开火 `shot_id 20`、Rust range 73.737 m / TOF 0.2856 s，命中橙光与火控记录 #20 同框）。构建产物 `dist/assets/index-D3xBmb8k.js` 772.17 kB（gzip 201.51 kB）、`index-C_kwe-eU.css` 12.38 kB。
### 14.5 v5.3 零延迟开火与性能优化（v5.3；其中 DRS 已在 v5.4 移除）

本轮仅改 Web 预览站源码（`web/src/`），**Blender 主工程与 GLB 资产未改动**；改动文件：`indicators.ts`、`tank_opt.ts`（新增）、`tank.ts`、`enemy_tanks.ts`、`enemy_soldier.ts`、`effects.ts`、`main.ts`。

**A. 炮弹延迟发射修复**

- **根因（v5.2）**：`main.ts` 的 `async fireMain()` 先做炮口焰/音效/后坐，再 `await apiFire()`（Rust `/api/fire` 往返 + 主线程阻塞期间实测约 45 ms，低帧率时更久），拿到响应后才 `effects.spawnShot(sol)`；阻塞期间玩家弹丸/曳光尚未生成，`A.fire()` 后立即 `A.fx()` 看到的是上一条敌方炮弹。
- **修复（v5.3）**：
  1. `fireMain()` 改为同步函数：同一调用栈内依次完成 `effects.muzzleFlash` → `sound.play('cannon')` → `tank.triggerRecoil` → `localFallbackFire(req)`（与 Rust `solve_projectile` 完全一致的 240 Hz 半隐式欧拉 + 二次阻力）→ `effects.spawnShot(solLocal, { kind:'player', autoExplode, onImpact })` → 写入 `lastShotView / localShots / renderShotList / updateHud`；可视弹丸从生成到飞行完全不再等待网络。
  2. 后台异步 `apiFire(req)` 仅作权威遥测回填：用递增 `fireSeq` 守卫，只采纳最新一次射击的响应来刷新 `lastShotView`（`solver: "rust-euler-240Hz"`, `backend: true`）与 HUD；将火控记录中的本地占位 `shot_id` 替换为服务端 `shot_id` 后 `refreshShotList()`；后端离线时 `.catch` 切 `backendOnline=false` 并更新顶部状态指示，保留本地解算结果。
- **实测（无头 Edge 1280×720 + SwiftShader）**：
  - `A.fire()` 同步调用耗时 **5.1 ms**；返回瞬间 `A.fx() = { id, kind: "player", progress: 0, elapsed: 0, exploded: false, finished: false, tof: 1.240 }`，`state().lastShot = { solver: "euler-240Hz", range: 313.37, backend: true }`；下一帧 `elapsed: 0.4, progress: 0.323`；Rust 回填后 `solver: "rust-euler-240Hz", range: 313.37, tof: 1.24, impact: [0, 0, 321.17]`（本地与 Rust 射程完全一致）。
  - 56.6 m 目标（TOF 0.219 s，`?fxscale=0.3`）：`fire()` 立即 `fx() = { kind:"player", elapsed:0, progress:0, exploded:false, tof:0.219 }`；1 帧后 `elapsed:0.12, progress:0.548, exploded:false`（飞行中途）；Rust 回填 `rust-euler-240Hz, range 56.634, tof 0.219`；`final_05_drive_fire.png` 即在该中途帧截取（炮口焰 + 冲击波环 + 火控记录 #88 同框）。
  - 近距（6.7 m）开火后 `exploded: true`，爆炸回调正常触发（步兵击杀 / RCWS 击杀计数继续增长）；全程控制台与 pageerror 为 0。

**B. 性能优化明细**

| 优化项 | 内容 | 文件 |
|---|---|---|
| 履带实例化 | 148 链节 × 4 材质 = 592 primitive/辆 → `InstancedMesh`（每侧 1 个，玩家共 8 个实例网格）；行驶/转向按实例矩阵滚动 | `tank.ts` |
| 静态件按材质合并 | 玩家车体/炮塔静态网格按材质合并（仅保留 position/normal/uv，处理 indexed/non-indexed）；保留全部空 Group/动态节点、炮口标记与可动子节点 | `tank_opt.ts`, `tank.ts` |
| 敌坦轻量化 | `new TankRig(nodes, { simple: true })`：吸收车体+轮系+履带+炮塔静态件按材质合并，跳过软体天线/裙板/轮系/悬挂；保留 `RIG_Turret_Yaw / RIG_Gun_Pitch / RIG_Gun_Recoil` 可动与炮口标记；关闭阴影 | `tank.ts`, `enemy_tanks.ts` |
| 矩阵同步 | `getMuzzle / getTurretWorldPos / getRcwsMuzzle` 不再各自 `updateMatrixWorld(true)`；主循环/开火前统一 `tank.syncWorld()`，敌坦 `fireWithCheck` 前 `rig.syncWorld()` | `tank.ts`, `main.ts`, `enemy_tanks.ts` |
| 灯光池缩减 | 常驻 `PointLight` 池 10 → 3（场景共 7 灯），PBR 片元点光循环显著减少 | `effects.ts` |
| 特效对象池 | `Sprite/SpriteMaterial` 按 `tex.uuid｜blending｜depthTest` 复用；`Ring`/`Cone` 共享单位几何的 Mesh 池；`clearAll()` 与过期回收只回池、不再运行时 new/dispose | `effects.ts` |
| 地面标线烘焙 | 75 个 `RingGeometry` Mesh + 75 材质 → 1 张 1024² CanvasTexture 的 30 m 平面（−74 draw call） | `main.ts` |
| 渲染设置 | `antialias:false`（离屏后期 RenderTarget 下画布 MSAA 无效）；阴影贴图 2048 → 1024；敌坦/步兵 `castShadow/receiveShadow=false`；`renderer.info.autoReset=false` 每帧手动 reset 统计整帧 | `main.ts`, `enemy_tanks.ts`, `enemy_soldier.ts` |
| 步兵渲染/动画 | 步枪 7 primitive 合并为 1 个顶点色 Mesh（9×7 → 9×1）；SkinnedMesh 关闭阴影；`update(dt, tank, camera)` 视锥整组显隐（球心 y=1.1、r=3.4；隐藏跳 mixer/poseRifle，AI 照常）；>170 m 隔帧动画；`poseRifle` 零分配 scratch；类字段复用临时向量 | `enemy_soldier.ts`, `main.ts` |
| 模拟步进 | 玩家单车仍 20 Hz×最多 8 子步；步兵/敌坦/APS 低帧率时最多拆 2 子步（不再随玩家 8 倍重复执行） | `main.ts` |
| 瞄准解算 | `predictImpact` 标量零分配；新增 `predictImpactRange()`；仰角二分 18 → 16；鼠标移动立即重解、静止限流 30 Hz；敌坦 `solveAimDir` 20 → 11 次二分 + sqrt，玩家静止跳过 3 轮提前量 | `indicators.ts`, `main.ts`, `enemy_tanks.ts` |
| 动态分辨率 DRS（v5.3 曾引入） | 连续 1.5 s < 40 fps 时 DPR −0.15（最低 0.55），> 57 fps 且冷却结束升档（上限 min(devicePixelRatio,1.75)）；`__ARK9__.perf()` 暴露实测帧率/DPR/calls/三角形/显存对象计数。**v5.4 已彻底删除该逻辑并改为手动画质分级菜单（见 14.6）** | `main.ts` |
| 其他 | 准星 DOM 写入缓存（仅变化时写 transform/textContent/class）；扬尘与热浪粒子复用 scratch 向量；天线法线每 3 次更新重算一次；履带/轮系仅运动时更新 | `main.ts`, `tank.ts` |

**C. 优化前后对比（v5.3 历史记录：同一无头 Edge 1280×720 + SwiftShader，DPR=1，固定分辨率；v5.4 已移除 DRS，默认「高」恢复 2048 阴影）**

| 指标 | v5.2 基线 | v5.3 | 变化 |
|---|---|---|---|
| `bootMs` | 9053 ms | 8154 ms | −10% |
| 场景 Mesh 总数 / 可见 | 3311 / 3311 | **381 / 375** | **−88.5%** |
| SkinnedMesh | 9（全不可剔除） | 9 总数 / 6 可见（视锥剔除） | 画外不渲染 |
| 整帧三角形 | 约 3.61M | **2.62M**（含阴影/后期） | −27% |
| 整帧 draw call | —（未手动累计） | **687**（开火帧 697） | — |
| 着色器程序 | 45 | 48 | +3（合并后变体） |
| 常驻点光源 | 10 | 3（总灯 7） | −70% |
| 软件渲染帧率 | **0.4 fps**（2576.6 ms/帧，p95 4833.2 ms） | **1.67 fps**（600.6 ms/帧） | **约 4.2×** |
| 开火出膛延迟 | `await apiFire` ≈ 45 ms 后才 spawnShot | **5.1 ms 同步调用内出膛** | 0 帧延迟 |
| DRS（v5.3 曾引入） | 无 | 3 帧 / 9.4 s 内 DPR 1 → 0.55 | **v5.4 已移除**，改为手动菜单，永不自动降档 |

**D. 功能回归（v5.3 无头实测）**

- 行驶/转向：`W+D` 5 s → `speed 3.84 m/s`、`yaw 0 → −0.4618 rad`、`pos [0,0,0] → [−0.46, 0, 1.55]`、里程 1.632 m；天线顶位移 1.3644（软体弯曲正常）。
- 鼠标瞄准/指示器：真实 `pointermove` (793.6, 504) → `picked=ground, clamped=true, yaw −135°, elev −8°`，`indicator.predRange 6.73 m` 与 `prediction.range 6.73 m` 一致，落点图钉可见。
- 敌军与 APS：步兵 9 人 3×3 存活推进；敌坦 α/β 状态机正常（hold → suppressed / flank）；敌坦被强制连射时 APS 拦截 **2 发**（α、β 各 1），发射方进入 `suppressed`，玩家装甲 74%；RCWS 仅击杀步兵。
- 截图（`renders/web_preview/`，1280×720，`?drs=0&fxscale=0.3` 采集）：`final_01_boot.png`（默认车后视角，光标 (556,244) → 读数“炮塔 -6° · 仰角 -2.4° · 落点 36 m”，HUD 预测 36 m · 0.14 s）；`final_05_drive_fire.png`（行驶 22.3 km/h，目标 56.6 m，读数“炮塔 -9° · 仰角 -1.5° · 落点 55 m”，HUD 预测 55 m · 0.21 s，Rust `rust-euler-240Hz` 射程 56.6 m / TOF 0.219 s / 落点 (−10.2, 79.6)，开火 1 帧后弹丸 progress 0.548 飞行中，炮口焰 + 冲击波环 + 火控记录 #88 同框）。
- 构建产物：`dist/assets/index-Uj_zqxZL.js` 784.97 kB（gzip 205.33 kB）、`index-C_kwe-eU.css` 12.38 kB；`tsc --noEmit` 0 错误。
- 限制说明：无头 SwiftShader 为纯 CPU 软件渲染，帧率数字仅用于同条件对比，真实 GPU 浏览器可流畅运行，画质/性能取舍由用户在画质菜单中手动选择（不再自动降档，见 14.6）；步兵 27.9 万三角写实高模为满足“禁止卡通低模”保留，仍是三角形负载主体（约 1.67M/6 名可见步兵），若需更激进降载可加显式 LOD 或减少同屏人数（本轮未做）。

### 14.6 v5.4 禁止自动降低画质 + 手动画质分级菜单（最新）

本轮仅改 Web 预览站（`web/index.html`、`web/src/style.css`、`web/src/main.ts`、`web/src/effects.ts`），**Blender 主工程、GLB 与贴图资产未改动**。

**A. 改动明细**

| 项 | 实现 |
|---|---|
| 彻底移除 DRS | 删除 `DRS_ENABLED / baseDpr / drsTimer / drsCooldown` 与主循环中全部按帧率自动降档/升档代码；`perfFrames / perfEmaMs / perfFps` 只用于显示与调试，不再改写任何画质参数；`?drs=0` 废弃；源码与页面无任何自动降画质路径 |
| 入口 | 顶部 chip `#quality-chip`（「画质 · 高/中/低/极致/自定义」）、动作栏按钮「画质 P」、键盘 `P` 开关、`Esc` / `×` / 「完成」关闭；弹窗居中覆盖战场，打开时场景鼠标操作被面板遮挡不误触 |
| 4 档预设 | 低：0.75× / 阴影关 / 各向异性 2× / 粒子 0.50× / Bloom 关 / 热浪关；中：1.0× / 1024 / 4× / 0.75× / 开 / 开；高（默认与「恢复默认（高）」）：`min(devicePixelRatio,1.5)` / 2048 / 8× / 1.0× / 开 / 开；极致：2.0× / 4096 / 16× / 1.5× / 开 / 开 |
| 6 项独立手调 | `#q-dpr` 0.6–2.0（步进 0.05，固定，不自动变化）、`#q-shadows` 关/1024/2048/4096、`#q-aniso` 1/2/4/8/16（超出 GPU 上限的 option 禁用）、`#q-fx` 0.25–1.50（步进 0.05）、`#q-bloom`、`#q-heat`；任一改动预设变 `custom`；`range` 输入时只更新读数，`change` 才真正应用并失焦 |
| 应用机制 | `applyPixelRatio()` 固定调用 `renderer.setPixelRatio` 并同步 `onResize`（后期 RenderTarget 跟随）；`applyShadowQuality()` 切换太阳 `castShadow` 时遍历材质 `needsUpdate=true` 一次、改变尺寸或开关时 `sun.shadow.dispose()` 下帧重建；`applyAnisotropy()` 遍历全部 Mesh 材质的 `map/normalMap/roughnessMap/metalnessMap/aoMap/emissiveMap` 写入 `anisotropy` + `needsUpdate=true`；`bloom.enabled / heatPass.enabled / effects.density` 即时切换；`boot()` 在全部模型与步兵贴图加载后 `appliedAniso=-1; setQuality(quality,false)` 强制刷新再预热着色器 |
| 持久化 | `localStorage['ark9_quality_v2']` 存 `{preset,dpr,shadows,bloom,heat,fxDensity,anisotropy}`，`sanitizeQuality()` 范围/白名单校验，失败或损坏回退默认「高」 |
| 热浪与粒子密度 | 仅当 `quality.heat` 为真时更新热浪羽流/热气流粒子，关闭时 `heatPass.enabled=false`、`heatAcc=0`、`heat()` 返回 `enabled:false, strength:0`；`Effects.density` + `dn(n)=max(1, round(n×clamp(density,0.25,1.5)))` 缩放炮口硝烟 7、空爆火花 20/硝烟 4、爆炸火球 5/黑烟 9/尘土 7/泥块 26，主循环扬尘与热气生成率同乘 `quality.fxDensity` |
| 输入隔离 | 全局 `keydown` 对 `INPUT/SELECT/TEXTAREA` 聚焦直接 return（`Escape` 先失焦），在画质控件上操作不误触发空格开火/W 行驶等航天键 |
| 调试接口 | 新增 `__ARK9__.quality()`（含 `resolution`、`effectiveAnisotropy`、`shadowEnabled/shadowMapSize`、`bloomEnabled/heatEnabled`、`fxDensityApplied`、`autoAdjust:false`、`panelOpen`）、`preset(name)`、`setQuality(patch)`、`openQuality(bool)`；`perf()/state()` 新增画质字段并移除 `baseDpr/drs` |

**B. 无头验收（Edge 1280×720 + SwiftShader，新 profile；临时脚本/截图已清理）**

| 检查项 | 实测 |
|---|---|
| 默认「高」 | `dpr=1.00`（1280×720）、阴影 2048、各向异性 8×（`M_ARK9_Armor_CeramicWhite.map.anisotropy=8`，模型/步兵入场后已刷新）、Bloom/热浪开、粒子 1.0×、`autoAdjust=false`；整帧 calls 690–695、2.62M tris |
| 禁止自动降画质 | 约 1 fps 下持续 **5.77 s / ≥4 帧**（frames 2→6），全部画质项保持默认不变，`autoAdjust=false`、calls 仍 695 |
| 面板与预设切换 | 真实点击 `#quality-chip` → 面板打开；真实点击「低」→ `dpr 0.75 / 960×540 / 阴影关 / Bloom 关 / 热浪关（strength 0）/ 各向异性 2×（贴图实测 2）/ 粒子 0.5×`，整帧 calls **695 → 367**、tris 2.42M→2.41M；`Esc` → 面板关闭 |
| 单项手调 | DOM `input/change`：DPR 1.25 → 1600×900、阴影 2048、各向异性 8×（贴图实测 8）、粒子 1.40×、Bloom/热浪开 → `preset=custom`、calls≈705（含 Bloom/热浪后期通道） |
| 「极致」参数 | `dpr 2.0 / 2560×1440 / 4096 / 16× / 1.5× / Bloom+热浪开`（读状态后立即切回「高」） |
| 持久化 | 自定义设置后 `page.reload()`：恢复 `preset=custom`、1600×900、2048 阴影、Bloom/热浪开、粒子 1.4×、各向异性 8× |
| 操作回归 | 关闭面板后 `W` 两帧：`speed 2.40 m/s, odo 0.66 m`；`A.fire()` 同步返回 `fx={kind:"player", elapsed:0, progress:0}`、`lastShot.solver="euler-240Hz"`；控制台 / pageerror **0** |
| 构建与截图 | `tsc --noEmit` 0 错误；`dist/assets/index-UhGBXsy_.js` 791.18 kB（gzip 207.39 kB）、`index-DdVhOd9_.css` 15.42 kB；Rust `127.0.0.1:8787` HTTP 200 托管新 bundle；`final_01_boot.png` 已按 v5.4 重拍；新增 `renders/web_preview/final_06_quality_menu.png`（默认「高」面板）与 `final_07_quality_custom.png`（自定义 1.25× 面板 + 顶部 chip 同步）；`P` 键开面板、「恢复默认（高）」重置、「完成 ESC」关闭均回归通过 |

### 14.7 v5.5 关卡选择 + 「赤漠棱镜」沙漠关卡

本轮 **Blender 主工程 `ARK9_MASTER.blend`、`ark9.glb` 与坦克 PBR 贴图未改动**；新增的是沙漠关卡素材管线与 Web 关卡系统。

**A. Blender / Python 生成资产**

| 资产 | 生成脚本 | 说明 |
|---|---|---|
| `web/public/levels/desert/prism_shards.glb`（75 KB） | `blender/build_desert_assets.py`（`D:\blender\blender.exe -b --factory-startup --python …`） | PrismShard_A/B/C：三棱黑曜外壳扇片 + 内部发光内核（PrismEmber），带断口、倾斜与裂纹透光 |
| `cargo_wreck.glb`（448 KB） | 同上 | CargoWreck_A/B：bmesh 手工搭建的锈蚀倾覆货运舱，4 材质 WreckPaint/WreckMetal/WreckStripe/WreckDark，smart_project UV ×1.35 |
| `desert_rocks.glb`（120 KB） | 同上 | Mesa_A/B/C 分层砂岩台地（UV ×1.15）+ Rock_A/B/C 岩块（UV ×1.5） |
| `desert_bushes.glb`（119 KB） | 同上 | Bush_A/B/C 枯灌木 |
| `prism_ring.glb`（56 KB） | 同上 | RiftRing：半径 150 m 断裂巨环（三材质 RiftRingMetal/Accent/Ember） |
| `tex_{sand,gravel,sandstone,rust}_{basecolor,normal,orm}.png`（12 张 1024²） | `textures/generate_desert_textures.py`（`D:\blender\5.2\python\bin\python.exe`，需 `PYTHONPATH=D:\blender\5.2\python\lib\site-packages`，可传参 `sand gravel sandstone rust` 单独重生成） | 纯 numpy + 自写 PNG 编码器；沙地风纹 / 砾石双车辙+3400 颗鹅卵石 / 弱层理风蚀砂岩（低对比、稀疏细纹）/ 大片漆面+剥落裸钢+底漆边圈+流锈滴痕钢板；ORM = R:AO G:Rough B:Metal |

**B. Web 改动**

- 新增 `web/src/desert.ts`：`DESERT_THEME`、`desertHeight/riverCenter/riverHalfWidth`、`DesertLevel`（地形 3600 m、砾石河床条带、12 处棱镜晶柱 + 46 黑曜碎屑 + 18 发光碎屑 + 4 光晕 Sprite、6 处残骸、10 座台地、130 岩石实例、240 近景碎石实例、150 枯灌木实例、RiftRing、双层 GLB 沙暴幕、三层风沙粒子、`update()` 与 `debugInfo()`）。
- `web/src/main.ts`：天空着色器新增 `hazeColor/hazeStrength/sunDisc`（沙漠模式下低空橙→高空钢蓝渐变、收紧太阳圆盘与光晕、贴地沙尘霾；试炼场 `sunDisc=0/hazeStrength=0` 原样）；`ThemeSnapshot` + `applyTheme()` 主题切换；关卡系统（`resolveInitialLevel/isLevelPanelOpen/toggleLevelPanel/applyLevelEnvironment/resetBattleForLevel/switchLevel`、`?level=` 与 `localStorage['ark9_level_v1']` 持久化）；主循环调用 `desertLevel.update()` 与 `sound.updateEnv()`；预热阶段临时显隐沙漠组以预编译着色器；`__ARK9__` 新增 `level()/setLevel(id,opts)/openLevel(bool)`。
- `web/src/tank.ts`：新增 `bounds` 活动边界并在 `update()` 内钳制（沙漠 x ∈ ±622、z ∈ −622…682）。
- `web/src/audio.ts`：新增 4 s 阵风循环风声音源 + bandpass，`setEnvironment('trial'|'desert')`、`updateEnv(dt)` 调制增益 0.07–0.125 与滤波频率；`debugState()` 增加 `wind/environment`。
- `web/index.html` / `web/src/style.css`：`#level-chip`、动作栏三分按钮（视角复位/画质/关卡）、`#level-panel` 双卡片弹窗与响应式样式、键位提示 `L 关卡`。
- 缩略图：`thumb_desert.jpg`（无 UI 英雄视角）、`thumb_trial.jpg`（无 UI 干净试炼场）各 640×360。

**C. 验收摘要（无头 Edge 1440×810 + SwiftShader，`?level=desert`）**

- 默认进入沙漠：boot 10.8 s；`level()` → `current=desert, desert{ready, children 50, textures 12, windLayers 3, stormLayers 2}`，主题 `fog [240,2600] / sunOffset [-46,20,68] / shadowExtent 108 / bloom {0.36,0.55,0.94}`；试炼场回切：`groundVisible=true, desertVisible=false, fog [130,2300], sunOffset [17,25,11], exposure 0.94, wind=0, environment=trial`；切回沙漠：URL `?level=desert`、`wind 0.08–0.10`、calls 773 / tris 3.10M / programs 70 / meshes 476；控制台 0 error。
- 构建：`npm run build` 通过，`dist/assets/index-C6kTBLD-.js`（820.62 kB）与 `index-CFjvMhQV.css`（18.50 kB），Rust 服务 `127.0.0.1:8787` 直接托管。
- 交付截图：`renders/web_preview/desert_v5_01_boot.png`、`desert_v5_02_level_panel.png`、`desert_v5_03_hero_wide.png`、`desert_v5_04_prism.png`、`desert_v5_05_prism_alt.png`、`desert_v5_06_wreck.png`、`desert_v5_07_aerial.png`、`desert_v5_08_storm_sky.png`、`desert_v5_09_trial.png`。

### 14.8 v6 地形重塑：多尺度沙丘 + 细沙着色器（最新）

**A. 本轮未改动 Blender 主工程与坦克资产**；改动集中在沙漠关卡地形与沙面材质、地形贯通的运动/火控/相机逻辑，以及 Rust 弹道地形一致化。

**B. 地形（`web/src/terrain.ts` 新建 + `web/src/desert.ts`）**
- `terrain.ts`：`setGroundProvider(fn|null)` / `groundAt(x,z)` / `hasRelief()` / `rayGroundT(...)`（自适应步长 + 14 次二分，平坦时解析求交）。
- `desertInnerHeight(x,z)`：d1 主沙丘 λ≈350 m ×8.2、d2 斜向沙丘 λ≈180 m ×3.4、d3 中尺度 ×0.85、d4 细起伏 ×0.22；`away=smoothstep(24,210,rx)`，`amp=0.50+0.50*away`；窄干河谷位于战斗走廊 +X 侧：`riverCenter(z)=24+6.5sin(0.0075z+0.25)+2.8sin(0.018z+0.1)`、`riverHalfWidth(z)=4.1+1.05sin(0.011z+1.1)+0.55sin(0.031z)`（宽 6–11 m）、下切 `0.80·(1−smoothstep(rhw−3.5, rhw+11, rx))`。区内坡度均值 ≈3.2°、p95 ≈6.5°、最大 ≈11°；`h(0,0)=2.87 m`。区外 6→520 m 过渡 30–60 m 大沙丘（公式不变）。
- 网格：非均匀坐标轴规则网格（X 6→60 m 步长、Z 6→55 m 步长，总跨度 3600 m）verts 48246 / tris 95604，minY −6.8 / maxY 60.8；`terrain.castShadow=false`（避免低太阳角 shadow acne）、`receiveShadow=true`；`farPlane.y=-7.6`。

**C. 细沙 PBR 贴图与着色器 v3**
- `textures/generate_desert_textures.py::gen_sand()`：2048²（6 m 平铺，≈2.93 mm/纹素）；主波痕 λ≈0.43 m（域扭曲 + `pow 1.22` 不对称）、次级 λ≈0.21 m（斑块）、极弱三级 λ≈0.10 m；法线 strength 0.0088（主波痕最大坡 ≈17°）；颗粒法线极轻（0.0016/0.0012）；颜色 shade ±6.5%、逐粒色差 ±3、石英/重矿物点约 0.7%/0.6%、300 处 2–5 px 柔边暗斑；粗糙度 0.84–1.0、metal 0。重生成命令：`$env:PYTHONPATH='D:\blender\5.2\python\lib\site-packages'; & 'D:\blender\5.2\python\bin\python.exe' 'textures\generate_desert_textures.py' sand`。
- `sandMat.onBeforeCompile` v3（cacheKey `ark9-sand-finesand-v3`）：`sandWave()` 解析风纹两层（A λ≈0.36 m、B λ≈1.32 m，`pow(s,1.35)` 波脊 + 三重正弦域扭曲），`fwidth` 逐像素抗锯齿衰减；驱动世界空间法线扰动（幅值 0.0150 / 0.0620，`uSandRipple` 倍率）、脊线/谷底明暗与粗糙度微调；叠加贴图细节法线（1.45 m 平铺、16°，`uSandPert=0.15`）与宏观色差 tint。`sandMat.userData.sandUniforms` 暴露 4 个 uniform。
- 根因记录：v6 前两轮近景“斑驳粗砂”源于旧版 36 m 宽砾石河床覆盖整个战斗走廊（掠射角 mip 糊化），并非沙面法线过强；收窄为 6–11 m 窄干河谷（`opacity 0.88`、`color 0xead2b4`）后解决。

**D. 地形贯通（Web + Rust）**
- `tank.ts`：四点地形采样求 `tiltPitch/tiltRoll`（平滑 dt·6）、`root.rotation.order='YXZ'`、`snapToTerrain()`；mouseAim 世界射向经 root 四元数逆变换求炮塔方位/仰角。
- `indicators.ts`：`predictImpact` 地形感知 + `trajectoryHeightAt`。`api.ts`：`FireRequest.terrain`、`localFallbackFire` 地形碰撞。`enemy_tanks.ts` / `enemy_soldier.ts` / `effects.ts`：出生、贴地、瞄准、枪口、弹壳落点、地面环全部用 `groundAt`。
- `main.ts`：`setGroundProvider` 注册；`clampCameraAboveTerrain()`；`solveMouseAim` 用 `rayGroundT` + `trajectoryHeightAt` 在 −8°…+22° 二分 16 次求仰角并夹取限位；`fireMain` 带 `terrain`；`__ARK9__.groundY(x,z)`。
- `server/src/main.rs`：`FireRequest.terrain`；`river_center/river_half_width/desert_inner_height` 与 TS 逐项一致；`ground_at` 碰撞 + `prev_g→ng` 插值落点高度；`cargo build --release` 通过，服务已重启（`127.0.0.1:8787`，health ok）。

**E. 验收摘要（无头 Edge 1440×810 + SwiftShader，`?level=desert`）**
- boot ≈14.2 s；`terrain` 统计 verts 48246 / tris 95604 / minY −6.8 / maxY 60.8 / stepX 6 / h00 2.87；`state0`：`pos.y 2.872`、`tilt [−2.45°, +2.51°]`、`predRange 262.9 m / tof 1.04 s`；`sandDetail = finesand-v3`。
- 鼠标瞄准：wantRange 与 predRange 一致（46.5/46.6、26.7/26.7、11.8/12.1、48.5/48.5、28.4/28.6），落点高度 2.6–3.3 m 与地形一致；限位夹取（−8°）时 `clamped=true`、`indicator.visible=true`。
- 试炼场：`pos [0,0,0] / tilt [0,0]`；Rust 弹道测试：desert `range 468.2 m`（直射+地形）与 flat 有区分（详见 `server` SPEC）。
- 构建：`npm run build` 通过，`dist/assets/index-BQU3Q2QV.js`（829.94 kB，gzip 222.32 kB）；控制台 0 error。
- 交付截图：`renders/web_preview/desert_v6_01_boot.png`、`02_level_panel`、`03_hero`、`04_dunes_low`、`05_sand_closeup`、`06_aerial`、`07_prism`、`08_wreck`、`09_backlit`、`10_front_tank`、`11_trial`、`12_vista`；缩略图 `web/public/levels/desert/thumb_desert.jpg` 已更新。

## 15. v7 纯前端单机 + 遮挡体感知 + 落点指示器深度遮挡（最新）

> 本轮 **未改动** `ARK9_MASTER.blend`、GLB、贴图与 Blender 脚本；全部改动位于 `web/` 预览前端与启动脚本。详细条目见 `web/README.md` 8.7。

**A. 去后端：单机游戏没有后端**
- 删除 `server/`（Rust 1.99 零依赖 HTTP 服务：8787 端口、`/api/health` `/api/spec` `/api/fire` `/api/shots`、静态托管），终止 `ark9-server` 进程；`vite.config.ts` 删 `/api` 代理、显式 `preview.port = 4173`；`start_preview.ps1/.bat` = `npm run build`（按需）+ `npm run preview -- --port 4173 --strictPort`；`web/scripts/*.mjs` 默认 URL 改 4173。
- `web/src/api.ts` 重写为纯前端火控：`integrateShot / quickImpact / solveFire / blockerAt`，`solver = "local-euler-240Hz"`，新增 `hit_kind`；积分 240 Hz 半隐式欧拉 + 二次阻力（`g 9.81 / drag 1.8e-4 / v0 260`），每步同时做地形跨越检测与遮挡体线段求交（`segmentHit`），取更早命中。
- `web/src/main.ts`：删除 `backendOnline / initBackend / apiFire / refreshShotList / fireSeq` 等全部后端回填逻辑；`fireMain()` 同一调用栈同步出膛（0 帧）；HUD `val-solver` =「本地 · local-euler-240Hz」，新增 `val-hit` 命中表面（地形 / 棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨 / 敌坦）；`state().solverMode = 'local-frontend'`。
- `web/index.html`：标题/副标题/状态胶囊/面板文案全部改为「单机离线 · 本地火控 / 纯前端单机：火控弹道由浏览器本地实时求解」。

**B. 遮挡体系统（`web/src/obstacles.ts` 新建）**
- 5 种解析碰撞形状：球链 `chain`（棱镜晶柱）、偏航 OBB `box`（货运残骸）、偏航椭球 `ellipsoid`（岩石）、竖直圆柱 `cylinder`（台地）、圆环面 `torus`（环轨）；`desert.ts` 在构建道具同一循环按 GLB 实测尺寸 × 实例缩放生成 **159 个静态碰撞体**（shard 12 / wreck 6 / mesa 10 / rock 130 / ring 1）；每帧 `setDynamicSpheres(enemyTanks.getAimTargets())` 注入 2 个敌坦动态球；试炼场 `clearObstacles()`。
- 40 m 单元空间哈希（沙漠 1521 个非空单元）+ 2D DDA；`rayObstacles`（鼠标拾取）、`segmentHit`（弹道线段，9 次二分）、`pointInAny`、`isOccludedFrom`（1.4 m 步长视线采样）。
- `solveMouseAim` 拾取顺序「敌军包围球 → 遮挡体表面 → 地形」取最近，遮挡体命中时以真实表面高度反解仰角；准星读数追加「· 遮挡 棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨」。

**C. 落点指示器不再穿透遮挡物（`web/src/indicators.ts`）**
- 图钉 `pinMat`、标线 `stemMat` 改为 `depthTest:true`；落点环改为 `PlaneGeometry(2,2,20,20)` 顶点逐帧重建（地形命中贴沙面；遮挡体命中时旋转成贴着表面、法线朝向射手的竖直面，半径 `2.4+range×0.007`，脉冲环在切平面扩散，图钉沿法线向射手一侧浮出、不再埋进晶柱/残骸）；`occluded` 为 CPU 视线遮挡标记，`impactVisible = visible && !occluded`。

**D. 验收摘要（无头 Edge 1440×810 + SwiftShader，`?level=desert`）**
- 网络：**0 条 `/api` 请求**（`API_REQUESTS_END []`），控制台 0 error；boot 12.7–15.2 s。
- 拾取/弹道：指晶柱 `aim{picked:"obstacle",hitKind:"shard",yaw 20.17°,elev 3.00°}` → `pred{kind:"shard",range 83.36,impact[30.61,8.98,85.74]}`；指残骸 `hitKind:"wreck"` → `pred{kind:"wreck",range 107.31}`；指岩石 `hitKind:"rock",yaw 88.45°` → `pred{kind:"rock",range 217.73}`；开阔沙地 `picked:"ground"` → `pred{kind:"terrain",range 234.29}`。
- 遮挡：相机移到晶柱背面 → `indicator{occluded:true,impactVisible:false}`；侧前方 → `occluded:false`；`pinDepthTest:true, stemDepthTest:true`。
- 开火（指晶柱）：`fx()` 返回即 `{kind:"player",progress:0,elapsed:0,tof:0.3231}`；`lastShot{solver:"local-euler-240Hz",hit_kind:"shard",range:83.251,tof:0.3231,impact:[31.19,8.99,85.42]}`（与预测偏差 0.09 m）；HUD「命中表面 = 棱镜晶柱」。
- 试炼场：`obstacles{staticCount:0,cells:0,dynamic:2}`、`blockerAt(33,8,88)=null`；切回沙漠恢复 159 / 1521。
- 构建：`tsc --noEmit && vite build` 通过，`dist/assets/index-Cim6aNIb.js`（838.52 kB，gzip 225.93 kB）、`index-CFjvMhQV.css`（18.50 kB）。
- 截图（`renders/web_preview/`）：`desert_v7_01_aim_shard.png`、`desert_v7_02_aim_wreck.png`、`desert_v7_03_aim_rock.png`、`desert_v7_03b_aim_ground.png`、`desert_v7_04_occluded_backside.png`、`desert_v7_05_occluded_side.png`、`desert_v7_05b_surface_marker_closeup.png`、`desert_v7_06_shard_live_mouse.png`、`desert_v7_07_fire_at_shard.png`。

## 16. v8 哔哩哔哩 Toy 上架（最新）

**A. 包体压缩（`web/dist` 82.2 MB → 31.09 MB / 49 文件）**
- 贴图：`web/scripts/optimize_textures_jpg.py` 把 `web/public/pbr` 的 16 张 Normal/ORM PNG 与 `web/public/levels/desert` 的 11 张 PNG 转 JPEG——Normal / ORM **q=92 `subsampling=0`（4:4:4）**、BaseColor q=90，分辨率不变。pbr 27.2 → 11.3 MB；沙漠贴图 34.05 → 7.74 MB（含原 gravel_basecolor 0.23 MB）。`prepare_web_textures.py` 同步改为输出 `.jpg`，`materials.ts` / `desert.ts` 引用同步更新。
- 步兵减面：`build_enemy_soldier.py` 增加 `DECIMATE_TO_TRIS = 68000`（`Decimate(COLLAPSE)` 移到 Armature 之前应用，`vertex_group_limit_total(4)` + `vertex_group_normalize_all`）：`DECIMATE_DONE tris 278969 -> 67999 (ratio 0.244) verts 171277 -> 58663 vgroups 24`；`enemy_soldier.glb` 13,830,620 → **5,046,960 B**。
- 其余：`ark9.glb` 7.35 MB（纯几何）、`index.html` 14,420 B、JS 839.34 kB（gzip 226 kB）、CSS 21.12 kB。

**B. Toy 容器适配（`web/src/main.ts` / `style.css` / `index.html`）**
- `controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE }`（`enablePan=false` → 单指为空操作）。
- 触屏 pointer 分支：单指按下即把准星移到手指处并实时解算（不进入 `viewDragging`）；拖动跟随；抬起保留准星（`pointerleave` 触屏忽略）；轻点（位移 ≤6 px、`dt < 550 ms`）开火；第二指落下取消轻点开火并忽略二指移动；首次触屏 toast 操作提示。
- CSS：`#rotate-tip`（仅 `orientation:portrait and pointer:coarse` 显示）；`@media (pointer: coarse)` 隐藏键位提示；`@media (max-height:560px)` 横屏手机布局；`@media (max-width:560px) and (orientation:portrait)` 竖屏精简 HUD。

**C. 工具 / 封面 / 预检**
- `tools/toy/toy.exe`（官方 CLI v0.9.0，sha256 校验一致）；`tools/toy/toy_doctor.py` 对 `web/dist` 预检：`{"ok": true, "findings": []}`。
- `tools/make_toy_assets.py` → `toy/poster_1200x900.jpg`（1200×900，367,447 B，立绘裁 4:3 + 字标「ARK-9「棱镜」 / 科幻主战坦克 · 赤漠棱镜战场」）、`toy/icon_512.png`（512×512，327,244 B）。

**D. 验收摘要（无头 Edge + SwiftShader，`http://127.0.0.1:4188/toy/ark9-prism/index.html` 子路径托管）**
- 桌面 1440×810：boot 23.4 s；`level=desert, desertReady=true, solverMode=local-frontend`；`obstacles {159, 1521, 2}`；`perf {calls 781, triangles 1,904,358, textures 69, skinned 6}`；0 个 404 / 0 个 pageerror。
- 触屏 844×390 @2x：单指拖动 `turretYaw −0.0064 → −0.6968 rad`、`predRange 261.6 → 15.3 m`、相机位移 0.055 m、`viewDragging=false`；拖动后松手不开火；轻点 `ammo 24 → 23, shots 0 → 1, lastShot{range 16.50, hit_kind:"terrain", solver:"local-euler-240Hz"}`；双指捏合相机距离 `12.02 → 4.49 m` 且不误开火；竖屏 `#rotate-tip display=block`，dpad / action-bar 并排不重叠。
- 截图（`renders/web_preview/`）：`toy_01_desktop_desert.png`、`toy_02_soldier_closeup.png`、`toy_03_mobile_landscape_before.png`、`toy_04_mobile_landscape_aim.png`、`toy_05_mobile_portrait.png`。
- 上架步骤与命令见 `web/README.md` 第 9 节。
