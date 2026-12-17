# ARK-9「棱镜」可动预览站 · Vite + Three.js + Rust

在浏览器中实时预览 `blender/ARK9_MASTER.blend` 导出的可动模型：8 套写实 PBR 贴图（BaseColor / Normal / ORM）、
履带差速行驶与转向、炮塔/火炮瞄准、主炮后坐与弹道、Rust 弹道求解、落点爆炸、RCWS 点射、战斗姿态展开。

**v5 战场升级（本轮 10 项）**：默认车后视角进入战场；RCWS 30 mm 在 520 m 射程内自动索敌（仅步兵）；随机三三制敌军步兵 ×9（CC0 写实高模 27.9 万三角 + 2K PBR + Mixamo 6 段步枪动作）；敌军坦克 ×2 带状态机 AI 与火控提前量；主动防御系统（APS）自动拦截来袭炮弹；鼠标准星指示器（隐藏系统光标，右键拖动视角时炮管锁定）；开火零卡顿（固定灯光池 + 全特效预热）；尾部散热空气热浪（屏幕空间折射 + 热气流粒子）；软体天线（行驶/转向/后坐弯曲摆动）；程序化 WebAudio 音效（主炮/爆炸/机枪/步枪/APS/引擎/履带）。详见第 8 节。

## 1. 一键启动

项目根目录运行（UI 入口为 `启动预览站.bat`，或直接执行 PowerShell）：

```powershell
powershell -ExecutionPolicy Bypass -File .\start_preview.ps1
```

脚本会：若 `web/dist` 不存在则执行 `npm run build`；若 `server/target/release/ark9-server.exe` 不存在则执行 `cargo build --release`；
在 `http://127.0.0.1:8787/` 启动 Rust 服务（同时托管 `web/dist` 静态文件与 `/api/*`），并打开浏览器。

### 手动启动

```powershell
# 1) 前端构建（TypeScript 类型检查 + Vite 打包到 web/dist）
cd D:\sgames\blender-work\scifi_tank_ARK9\web
npm install          # 首次
npm run build

# 2) Rust 后端编译（cargo 位于 %USERPROFILE%\.cargo\bin）
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path
cd ..\server
cargo build --release

# 3) 启动（静态站点 + API 同端口 8787）
.\target\release\ark9-server.exe --dist ..\web\dist --host 127.0.0.1 --port 8787
```

打开 <http://127.0.0.1:8787/>。也支持开发模式：先启动 Rust 服务，再在 `web/` 下 `npm run dev`
（Vite 开发服务器 5173 端口，`/api` 代理到 8787）。

环境：Node v22 / npm 10、Rust 1.99（cargo）、现代桌面浏览器（WebGL2）。已在 Windows + Edge/Chrome 验证。

## 2. 操作

| 输入 | 功能 |
|---|---|
| `W` / `S`（或按钮 前进/后退） | 加速前进 / 制动并倒车（前进 6.2 m/s ≈ 22 km/h，倒车 3.4 m/s） |
| `A` / `D`（或按钮 左转/右转） | 左转 / 右转（`A` 增大航向角、`D` 减小航向角，已修正左右方向）；原地差速转向，两侧履带反向，履带链节与轮系同步滚动 |
| 鼠标移动（在场景上） | 直接调整炮管角度：光标**水平位置** → 炮塔方位（相对车体 ±135°，**已修正方向**：光标右移 → 炮塔转向车体右侧/驾驶员顺时针，`rotation.y` 减小；左移 → 左侧）；光标**垂直位置** → 火炮仰角（向上最高 **+22°**、向下最低 **−8°**，超出自动限位）；光标居中 ≈ 炮口朝车体正前、仰角 0°；尚未移动鼠标时默认按正前方 320 m 落点补偿瞄准 |
| `Q` / `E` | 手动向左 / 向右旋转炮塔（1.15 rad/s，0.9 s 后回到鼠标控炮；方向与鼠标一致，E 右旋 = yaw 减小） |
| `C` / `Z` | 手动压低 / 抬高炮口（范围 −8°…+22°，与鼠标仰角共用同一垂直限位） |
| `空格` 或点击场景 / 「开火」按钮 | 发射 140 mm 主炮：后坐 0.32 m、炮口焰与烟、向 Rust `/api/fire` 求弹道、曳光飞行、落点爆炸 |
| `V` 或「机枪」按钮 | 手动机枪：12 发 30 mm 点射（有 RCWS 自动目标时自动点射命中，无目标时直射 + 锥形命中判定） |
| `F` 或「主动防御」按钮 | 主动防御 APS（默认开启）：来袭炮弹进入 100 m 交战 / 42 m 拦截包线时自动发射冷白电磁脉冲脉冲弹拦截，拦截后 1.7 s 冷却，并使发射敌坦进入 `suppressed` 压制状态 |
| `T` 或「自动索敌」按钮 | RCWS 自动索敌（默认开启）：520 m 内自动锁定最近存活步兵并 4 发点射，**仅对步兵有效**（绝不攻击敌坦） |
| `M` 或「音效」按钮 | 静音 / 恢复程序化 WebAudio 音效 |
| `X` 或「战斗姿态」按钮 | 展开 / 收起：桅杆举升 +0.75 m 并旋转、尾舱盖开启、左右 6 段侧裙外展 70° |
| `G` 或「装填」按钮 | 主炮装填（1.6 s，24 发弹舱） |
| `R` 或「视角复位」按钮 | 相机回到**车后 3/4 偏移 (2.6, 3.6, −11.5)**（随车体航向旋转），默认进入场景即为车后视角 |
| 鼠标移动 | **自绘瞄准指示器跟随鼠标**（隐藏系统光标 `cursor:none`）：64 px 青色 SVG 准星 + 实时“炮塔方位 / 仰角”读数；拖动视角时显示“视角旋转中 · 炮管锁定” |
| 鼠标左键 / 右键拖动 | **绕坦克轨道旋转视角** | `OrbitControls.enablePan = false`，`mouseButtons` 左右键均为 `ROTATE`（中键缩放），`controls.target` 始终锁定车体中心上方 (pos + 0, 1.25, 0) 并随车体平移；**不再平移舞台**。垂直视角限位：极角 18°–88.2°（`minPolarAngle 0.10π`、`maxPolarAngle 0.49π`），不会翻顶或钻入地面；左/右键拖动期间冻结鼠标控炮，炮口指向保持不变；左键轻点（未拖动且 < 380 ms）仍触发开火 |
| 滚轮 | 缩放（4.5–170 m） | OrbitControls 中键/滚轮 |
| 指示器 | **瞄准指示器 + 弹药落点指示器** | ① 青色准星（带中心刻度与四角菱标）悬停在炮口轴线前方 480 m 处（下压时停在轴线与地面交点），并用青色细线从炮口连到准星，尺寸随相机距离保持恒定；② 橙色落点指示器：贴地双层虚线环 + 扩散脉冲环 + 悬浮菱形图钉 + 竖直标线。落点用与 Rust `/api/fire` 完全相同的 240 Hz 半隐式欧拉 + 二次阻力模型（v0=260 m/s、g=9.81、drag=0.00018）实时预测，随炮塔/仰角/车体移动每帧更新；遥测面板新增“预测落点”行显示水平射程与飞行时间；超出最大仰角弹道时间上限（40 s）时隐藏 |
| `H` | 显示 / 隐藏底部键位提示条 |

屏幕左下为方向键（按住），右下为动作按钮，适配触屏。URL 追加 `?fxscale=0.3` 可让特效慢动作（演示/截图用）。

## 3. 目录结构

```
web/
├─ index.html                 页面骨架（全屏 canvas + 遥测面板 + 火控弹道面板 + 按钮）
├─ src/
│  ├─ main.ts                 渲染器/灯光/天空/地面/后期(Bloom)、输入、主循环、HUD、调试钩子
│  ├─ tank.ts                 TankRig：可动部件装配与运动学（行驶/履带/轮系/炮塔/后坐/展开）
│  ├─ materials.ts            将 GLB 占位材质替换为 8 套 PBR 贴图材质 + 玻璃/自发光
│  ├─ effects.ts              炮口焰、弹道曳光、爆炸、烟尘、扬尘、APS 空爆、热气流（固定 10 点光源池 + 全特效预热）
│  ├─ indicators.ts           瞄准准星/指向线 + 弹道落点预测（`predictImpact` 240 Hz）+ 落点地面环/悬浮图钉/标线
│  ├─ tank.ts                 TankRig 可动装配 + 软体天线（弹簧-阻尼弯曲）+ RCWS 独立指向目标
│  ├─ audio.ts                程序化 WebAudio 音效（主炮/爆炸/机枪/步枪/APS/引擎/履带，无音频文件）
│  ├─ heatHaze.ts             尾部散热空气热浪 ShaderPass（屏幕空间椭圆羽流 + 上升湍流折射）
│  ├─ enemy_soldier.ts        三三制敌军步兵 ×9、写实高模 GLB、6 段动画状态机、RCWS 目标/伤害/波次重生
│  ├─ enemy_tanks.ts          敌军坦克 ×2、复杂状态机 AI、240Hz 弹道解法器（二分仰角）、炮弹/伤害/重生
│  ├─ aps.ts                  主动防御系统（威胁排序 / 拦截包线 / 冷却 / 压制敌坦）
│  ├─ api.ts                  后端 API 封装 + TS 弹道回退（后端离线时仍可交互）
│  └─ style.css               工业深色玻璃拟态 UI（响应式）+ 自定义准星
├─ public/
│  ├─ models/ark9.glb         从 .blend 导出的可动 GLB（358 节点 / 156 网格 / 11 材质 / 0 贴图）
│  ├─ models/enemy_soldier.glb 敌军步兵 GLB（279k 三角高模 / 24 骨骼 / 2K PBR 贴图 / 6 段动画，13.8 MB）
│  ├─ pbr/*.{jpg,png}         8 套 × 3 张（BaseColor / Normal / ORM，共 24 文件 ≈ 27.2 MB）
│  └─ favicon.svg
├─ scripts/
│  ├─ prepare_web_textures.py 从 textures/ 生成 Web 贴图（1024²，PolymerCable/RadarRadome 512²）
│  ├─ verify_site.mjs         playwright-core + 无头 Edge 交互回归（驱动/炮塔/展开/开火/装填）
│  └─ capture_showcase.mjs    交付级截图采集（输出到 renders/web_preview/）
└─ dist/                      npm run build 产物（由 Rust 服务托管）

server/
├─ Cargo.toml
└─ src/main.rs                零依赖 Rust HTTP 服务（std::net::TcpListener 多线程）
```

模型数据管线：

```
textures/generate_pbr_textures.py  →  textures/T_*.png（48 张源贴图，打包进 .blend）
blender/build_ark9.py              →  blender/ARK9_MASTER.blend（377 对象 / 69 驱动）
blender/export_web_glb.py          →  web/public/models/ark9.glb（仅 ARK9_ROOT 子树 + 148 履带节）
web/scripts/prepare_web_textures.py→  web/public/pbr/（ORM 打包：R=AO G=Roughness B=Metallic）
```

## 4. Rust 后端 API（server/src/main.rs，v1.0.0）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查：`{ok, service:"ark9-fire-control", version, uptime_sec, shots_total}` |
| GET | `/api/spec` | 车辆规格（尺寸 11.30×3.60×2.65 m、58 t、主炮 140 mm 真实空心内膛 Ø139 mm、预览初速 260 m/s、实装 1750 m/s、后坐 0.32 m、弹药 24、键位说明） |
| POST | `/api/fire` | 输入 `{origin:[x,y,z], dir:[x,y,z], muzzle_velocity?=260, power?=1, gravity?=9.81, drag?=0.00018}`；输出 `{ok, shot_id, at, solver:"rust-euler-240Hz", time_of_flight, range, apex, steps, impact, samples:[[x,y,z]…]}` |
| GET | `/api/shots` | 最近 12 发记录（不含 samples） |
| DELETE | `/api/shots` | 清空日志 |
| GET | `/*` | 托管 `--dist` 指定的 `web/dist` 静态文件（SPA 回退、正确 MIME、防路径穿越，支持 CORS） |

弹道解算：以 `dir` 归一化为初速方向，240 Hz 半隐式欧拉积分，加速度 `g + (-drag·|v|·v)`，
每 8 步记录采样点，与地面 y=0 相交时线性插值落点；日志保留最近 64 发。
启动参数：`--dist <dir>`、`--host <ip>`、`--port <port>`，也可用环境变量 `ARK9_DIST` / `ARK9_HOST` / `ARK9_PORT`。

前端请求失败时自动退回 `api.ts` 内同算法的 TS 弹道（`solver: "ts-fallback-euler-240Hz"`），右上角状态胶囊会变为"后端离线 · 本地弹道回退"。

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

- `npm run build`：`tsc --noEmit` 0 错误，Vite 8.4.4 产出 `dist/assets/index-*.js`（约 710 KB，gzip 180 KB）。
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
6. 敌军步兵为 27.9 万三角高模 ×9（约 250 万三角），与玩家/敌坦同时渲染时对显卡有一定压力；若需低配模式可在 `enemy_soldier.ts` 中改用低面数 LOD 或减少同屏人数。
7. 敌方炮弹的弹着伤害以弹着点水平距判定（直击 < 4.2 m：−26 装甲；< 10 m 溅射递减），不使用逐顶点穿透模型；主炮对敌坦投用 13.5 m 爆炸半径、衰减至 5.2 m 内满伤 72。

## 8. v5 战场升级（本轮 10 项）实现与验收

| # | 要求 | 实现 | 无头验收实测 |
|---|---|---|---|
| 1 | 默认进入场景，镜头在车后方 | `CAM_BEHIND_OFFSET = (2.6, 3.6, −11.5)`、目标高度 1.35 m；`resetCamera()` 按车体航向旋转偏移；boot 完成时直接落到车后 | 车体坐标偏移 `[2.6, 3.6, −11.49]`，`behindDot = −11.49` |
| 2 | 主动防御 | `aps.ts`：威胁按剩余飞行时间排序，进入 42 m 或剩余 ≤0.17 s 时在弹道前方触发冷白空爆 + `cancelShot` + `notifyIntercepted`，冷却 1.7 s，来源敌坦进入 `suppressed`；HUD 显示待命/冷却/拦截数 | 两次拦截成功（`intercepted = 2`，拦截点贴近玩家前方弹道），发射方敌坦进入 `suppressed`；开关切换正常 |
| 3 | RCWS 射程内自动索敌（仅步兵） | 每帧 `pickRcwsTarget(520 m)` 写入 `tank.rcwsTarget`，`TankRig` 的 RCWS 偏航/俯仰独立指向胸部；4 发点射（0.075 s 间隔），命中率随距离 0.42–0.86；目标集合仅步兵 | 自动击杀 3–4 名步兵、`Death` 动作播放，敌坦 HP 全程 100 |
| 4 | 随机 3-3 制步兵 + Mixamo 动画 + 写实高模（禁止卡通低模） | 3 组 × 3 人楔形队形，方位/距离/交火距离每波随机；角色改用 **Grab3D CC0 写实高模**（279k 三角、2K PBR 基色/金属粗糙度/法线贴图、头盔/战术背心/护膝/手套/军靴），以世界旋转增量重定向 Mixamo 6 段步枪动作（`Idle/Walk/Run/Aim/Fire/Death`）；右手持程序化步枪并随状态指向目标 | 9 人 3/3/3、位置唯一、最小距离 232 m；开枪/死亡动作切换正常；截图见 `renders/web_preview/final_02_soldier_closeup.png`、`final_04_infantry_squad.png` |
| 5 | 敌军坦克 + 复杂 AI | 敌坦 ×2（α 310 m / β 355 m）克隆玩家 GLB 并染赤红涂装 + 血条 Sprite；状态机 `advance / hold / flank / evade / suppressed / dead`；用与玩家一致的 240 Hz 弹道物理 + 二分仰角弹道解法器（含提前量与散布）发射 260 m/s 炮弹；被重创倒车放烟反击、死亡爆炸残骸 22 s 后随机重生；被拦截则 3.6 s 倒车压制 | 正常进入 hold/advance/flank/suppressed 并互相开火；弹道顶点 3.2 m、TOF 1.3 s；玩家主炮 75 m 命中 −72 HP 并触发 `evade` |
| 6 | 瞄准指示器跟随鼠标、隐藏系统光标、右键拖动视角不改变炮管 | `#cursor-reticle`（64 px 青色 SVG 准星）+ `#aim-readout` 跟随指针；`#scene { cursor: none !important }` 覆盖渲染器内联 `cursor:auto`；`pointerdown` 进入 `viewDragging`，松开前冻结 `mouseAimYaw / mouseAimElev`，只让 OrbitControls 绕车旋转 | `cursor = none`；拖动中 `yaw/elev` 完全不变、读数显示“视角旋转中 · 炮管锁定” |
| 7 | 修复开炮瞬间卡顿 | `effects.ts` 重写：固定 10 盏常驻 `PointLight` 池（仅改强度/位置，不再增删灯）；`warmup()` 在远处生成全部特效（炮口焰/弹道/机枪曳光/爆炸/空爆/火花/尘土/热气流），`renderer.compileAsync` 预编译；泥土颗粒改用已预热的精灵粒子，消除运行时首次 `PointsMaterial` 编译；开火时武器站/爆炸不再触发新着色器 | 开火前后 `programs = 45 / 45`、`PointLight = 10 / 10`、`lightsCreated = 10`，无新增程序 |
| 8 | 尾部散热空气热浪 | `heatHaze.ts` 自定义 `ShaderPass` 插入 Bloom 之后：把尾排口投影到屏幕 UV，椭圆羽流 + 上升湍流噪声做色散折射扰动；主循环同时从发动机甲板后部生成热气流粒子（`effects.heatPuff`） | 热浪强度 0.83，热点屏幕坐标 `[0.42, 0.57]`，随速度增强 |
| 9 | 天线软体弯曲并匹配运动 | `tank.ts` 对 `ARK9_ANTENNA_L/R` 克隆几何，按车体纵向/横向加速度、偏航角加速度、速度²后掠与风扰做弹簧-阻尼（K=105, C=7.2, 子步 8 ms）求解，顶点按 t² 弯曲、天线顶标记同步；主炮后坐给冲量 | 行驶+转向时最大弯曲 0.215 m、天线顶位移 0.219 m；后坐冲量使速度 −0.14 → +1.11 |
| 10 | 音效 | `audio.ts` 纯 WebAudio 程序化合成（无外部音频文件）：cannon / explosion / mg / rifle / enemyCannon / aps / metalHit / reload / deploy / ui / alarm，距离衰减 + 左右声道；循环发动机低频与履带噪声随速度/转向变化；首次点击/按键后解锁 AudioContext | `state = running, unlocked = true`；主炮/爆炸/机枪/APS 播放计数递增，行驶时 engine 0.154 / track 0.111 |

验收脚本（临时）在无头 Edge + SwiftShader 下 16 项检查全部 PASS（默认车后视角、三三制步兵、敌坦部署、光标隐藏与准星跟随、右键锁炮、开火无新程序/灯、音效、软体天线、引擎音、热浪、RCWS 自动击杀、敌坦 AI、APS 拦截与开关、玩家主炮命中敌坦、动作剪辑），结束时无 console/page error。交付截图（1280×720）：
`renders/web_preview/final_01_boot.png`（默认车后视角 + 完整 HUD）、`final_02_soldier_closeup.png`（写实高模步兵近景）、`final_03_enemy_tank_closeup.png`（敌坦赤红涂装 + 血条）、`final_04_infantry_squad.png`（三三制步兵小队）、`final_05_drive_fire.png`（行驶中开火 + 瞄准/落点指示器 + 尾部热浪）。