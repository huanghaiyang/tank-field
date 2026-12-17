//! ARK-9「棱镜」预览站后端：静态托管 web/dist + 火控弹道解算 API（零外部依赖）。
//!
//! 端点：
//!   GET  /api/health   健康检查
//!   GET  /api/spec     车辆/武器参数与操控说明
//!   POST /api/fire     弹道解算：{origin:[x,y,z], dir:[x,y,z], muzzle_velocity?, power?, gravity?, drag?}
//!   GET  /api/shots    最近射击记录
//!   DELETE /api/shots  清空射击记录
//!   其余 GET 请求 → 静态文件（dist 目录）

use std::collections::HashMap;
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DEFAULT_MUZZLE_VELOCITY: f64 = 260.0; // 预览用降速演示弹道（真实主炮 1750 m/s，见 /api/spec）
const DEFAULT_GRAVITY: f64 = 9.81;
const DEFAULT_DRAG: f64 = 0.00018;
const MAX_BODY: usize = 64 * 1024;
const MAX_SHOTS_KEPT: usize = 64;

#[derive(Clone)]
struct Shot {
    id: u64,
    at: f64,
    range: f64,
    tof: f64,
    impact: [f64; 3],
    apex: f64,
    speed: f64,
}

struct AppState {
    dist: PathBuf,
    shots: Mutex<Vec<Shot>>,
    next_id: AtomicU64,
    started: f64,
}

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn main() {
    let mut dist = PathBuf::from("web/dist");
    let mut port: u16 = 8787;
    let mut host = String::from("127.0.0.1");
    let args: Vec<String> = env::args().collect();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--dist" if i + 1 < args.len() => {
                dist = PathBuf::from(&args[i + 1]);
                i += 2;
            }
            "--port" if i + 1 < args.len() => {
                port = args[i + 1].parse().unwrap_or(8787);
                i += 2;
            }
            "--host" if i + 1 < args.len() => {
                host = args[i + 1].clone();
                i += 2;
            }
            "-h" | "--help" => {
                println!("ark9-server [--dist <web/dist>] [--host 127.0.0.1] [--port 8787]");
                return;
            }
            _ => {
                i += 1;
            }
        }
    }
    if let Ok(p) = env::var("ARK9_PORT") {
        if let Ok(v) = p.parse() {
            port = v;
        }
    }
    if let Ok(d) = env::var("ARK9_DIST") {
        dist = PathBuf::from(d);
    }
    let dist = fs::canonicalize(&dist).unwrap_or(dist);
    let index = dist.join("index.html");
    if !index.exists() {
        eprintln!(
            "[ark9-server] WARN: {} 不存在，请先构建前端 (npm run build) 或通过 --dist 指定目录",
            index.display()
        );
    }
    let addr = format!("{}:{}", host, port);
    let listener = match TcpListener::bind(&addr) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[ark9-server] 无法监听 {}: {}", addr, e);
            std::process::exit(1);
        }
    };
    let state = Arc::new(AppState {
        dist: dist.clone(),
        shots: Mutex::new(Vec::new()),
        next_id: AtomicU64::new(1),
        started: now_secs(),
    });
    println!("[ark9-server] ARK-9 preview server listening on http://{}", addr);
    println!("[ark9-server] static dist: {}", dist.display());
    println!("[ark9-server] API: /api/health /api/spec /api/fire /api/shots");

    for stream in listener.incoming() {
        match stream {
            Ok(s) => {
                let st = Arc::clone(&state);
                thread::spawn(move || {
                    let _ = handle_conn(s, st);
                });
            }
            Err(e) => eprintln!("[ark9-server] accept error: {}", e),
        }
    }
}

fn handle_conn(mut stream: TcpStream, state: Arc<AppState>) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(20)));

    // ---- 读取请求头（直到 \r\n\r\n）----
    let mut buf: Vec<u8> = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut tmp)?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_subslice(&buf, b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > 64 * 1024 {
            return write_response(&mut stream, 431, "text/plain; charset=utf-8", b"header too large", None);
        }
    }

    let head = String::from_utf8_lossy(&buf[..header_end - 4]).to_string();
    let mut lines = head.split("\r\n");
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_string();
    let raw_target = parts.next().unwrap_or("/").to_string();
    let path_only = raw_target.split('?').next().unwrap_or("/").to_string();

    let mut headers: HashMap<String, String> = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let content_length: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    // ---- 读取请求体（如有）----
    let mut body: Vec<u8> = buf[header_end..].to_vec();
    if method == "POST" || method == "PUT" || method == "DELETE" {
        if content_length > MAX_BODY {
            return write_json(&mut stream, 413, "{\"ok\":false,\"error\":\"body too large\"}", &method);
        }
        while body.len() < content_length {
            let n = stream.read(&mut tmp)?;
            if n == 0 {
                break;
            }
            body.extend_from_slice(&tmp[..n]);
        }
        body.truncate(content_length);
    }

    // ---- 路由 ----
    if method == "OPTIONS" {
        return write_response(&mut stream, 204, "text/plain", b"", Some(&method));
    }
    if path_only.starts_with("/api/") {
        return route_api(&mut stream, &method, &path_only, &body, &state);
    }
    if method != "GET" && method != "HEAD" {
        return write_json(&mut stream, 405, "{\"ok\":false,\"error\":\"method not allowed\"}", &method);
    }
    serve_static(&mut stream, &path_only, method == "HEAD", &state)
}

fn route_api(
    stream: &mut TcpStream,
    method: &str,
    path: &str,
    body: &[u8],
    state: &Arc<AppState>,
) -> std::io::Result<()> {
    match (method, path) {
        ("GET", "/api/health") => {
            let json = format!(
                "{{\"ok\":true,\"service\":\"ark9-fire-control\",\"version\":\"1.0.0\",\"uptime_sec\":{:.1},\"shots_total\":{}}}",
                (now_secs() - state.started).max(0.0),
                state.next_id.load(Ordering::Relaxed).saturating_sub(1)
            );
            write_json(stream, 200, &json, method)
        }
        ("GET", "/api/spec") => write_json(stream, 200, SPEC_JSON, method),
        ("POST", "/api/fire") => {
            let text = String::from_utf8_lossy(body);
            match parse_fire_request(&text) {
                Ok(req) => {
                    let sol = solve_ballistics(&req);
                    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
                    let at = now_secs();
                    let shot = Shot {
                        id,
                        at,
                        range: sol.range,
                        tof: sol.tof,
                        impact: sol.impact,
                        apex: sol.apex,
                        speed: sol.speed,
                    };
                    {
                        let mut log = state.shots.lock().unwrap();
                        log.push(shot);
                        if log.len() > MAX_SHOTS_KEPT {
                            let drop = log.len() - MAX_SHOTS_KEPT;
                            log.drain(0..drop);
                        }
                    }
                    let json = sol.to_json(id, at, &req);
                    write_json(stream, 200, &json, method)
                }
                Err(e) => {
                    let json = format!("{{\"ok\":false,\"error\":\"{}\"}}", escape_json(&e));
                    write_json(stream, 400, &json, method)
                }
            }
        }
        ("GET", "/api/shots") => {
            let log = state.shots.lock().unwrap();
            let mut out = String::from("{\"ok\":true,\"shots\":[");
            for (i, s) in log.iter().rev().take(12).enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&format!(
                    "{{\"id\":{},\"at\":{:.3},\"range\":{:.2},\"tof\":{:.3},\"apex\":{:.2},\"speed\":{:.1},\"impact\":[{},{},{}]}}",
                    s.id, s.at, s.range, s.tof, s.apex, s.speed,
                    fmt(s.impact[0]), fmt(s.impact[1]), fmt(s.impact[2])
                ));
            }
            out.push_str("]}");
            write_json(stream, 200, &out, method)
        }
        ("DELETE", "/api/shots") => {
            state.shots.lock().unwrap().clear();
            write_json(stream, 200, "{\"ok\":true,\"cleared\":true}", method)
        }
        _ => write_json(stream, 404, "{\"ok\":false,\"error\":\"unknown api endpoint\"}", method),
    }
}

const SPEC_JSON: &str = r#"{
  "ok": true,
  "vehicle": {
    "name": "ARK-9 棱镜",
    "class": "科幻主战坦克验证平台",
    "length_m": 11.30,
    "width_m": 3.60,
    "height_m": 2.65,
    "combat_mass_t": 58.0,
    "origin": "Blender -Y 为车头，原点位于车体长度中心地面",
    "hull": { "yaw_rate_max_deg_s": 38, "forward_speed_max_mps": 6.2, "reverse_speed_max_mps": 3.4 },
    "turret": { "yaw_limit_deg": 180, "gun_elev_min_deg": -8, "gun_elev_max_deg": 20, "traverse_rate_deg_s": 32 },
    "main_gun": {
      "designation": "G-140 电磁/化学复合滑膛炮",
      "caliber_mm": 140,
      "barrel_length_m": 6.30,
      "bore": "真实空心通孔：身管/抽烟装置/炮口制退器全部中空，内衬深色膛壁 Ø139 mm；炮口至炮塔前装甲内壁通视深度约 6.3 m",
      "muzzle_velocity_mps_real": 1750,
      "muzzle_velocity_mps_preview": 260,
      "recoil_stroke_m": 0.32,
      "ammo_capacity": 24
    },
    "loadout": ["140mm 主炮", "30mm 遥控武器站 RCWS", "主动防护 APS ×2 组 8 管", "烟幕弹发射器 ×2 组", "侦察无人机 ×6 蜂巢"]
  },
  "integrated_stack": ["Vite", "TypeScript", "Three.js", "Rust (std HTTP + 弹道解算)", "Blender 5.2 导出 GLB"],
  "materials": ["ArmorCeramic", "ArmorTitanium", "MetalGunmetal", "MetalStructure", "AccentOrange", "RubberTrack", "PolymerCable", "RadarRadome"],
  "ballistics_note": "预览站点使用降速演示弹道（默认初速 260 m/s，重力 9.81 m/s²，二次阻力 1.8e-4），由 Rust 服务端以 240 Hz 步长积分求解并返回轨迹采样点；请求字段 terrain='desert' 时落点碰撞面为沙丘地形高度场（desert_height，与前端 desert.ts 逐项一致），缺省或 'flat' 为平面 y=0。真实主炮初速 1750 m/s。",
  "controls": {
    "W/S": "前进 / 后退", "A/D": "左转 / 右转", "Q/E": "炮塔左 / 右旋转",
    "Z/C": "炮管俯仰 上 / 下", "鼠标": "在场景地面移动鼠标自动瞄准（拖动旋转视角）",
    "Space": "主炮开火", "V": "遥控武器站机枪点射", "X": "战斗姿态展开 / 收起",
    "R": "复位视角", "G": "装填", "H": "显示 / 隐藏操作说明"
  }
}"#;

// ----------------------------------------------------------------------------
// 弹道解算
// ----------------------------------------------------------------------------
struct FireRequest {
    origin: [f64; 3],
    dir: [f64; 3],
    muzzle_velocity: f64,
    power: f64,
    gravity: f64,
    drag: f64,
    /// 落点碰撞面："desert" = 沙丘地形高度场 desert_height(x,z)（与前端 desert.ts 逐项一致）；其余 = 平面 y=0
    terrain: String,
}

/// 战斗区范围（xMax, zMin, zMax）
const DESERT_FLAT: (f64, f64, f64) = (620.0, -600.0, 680.0);

fn smoothstep(e0: f64, e1: f64, x: f64) -> f64 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
fn river_center(z: f64) -> f64 {
    // 窄干河谷位于战斗走廊左侧（+X 侧，车后视角屏幕左），主战场（x≈0）全部为纯细沙面
    24.0 + 6.5 * (z * 0.0075 + 0.25).sin() + 2.8 * (z * 0.018 + 0.1).sin()
}
fn river_half_width(z: f64) -> f64 {
    4.1 + 1.05 * (z * 0.011 + 1.1).sin() + 0.55 * (z * 0.031).sin()
}
/// 战斗区内风成沙丘高度场 + 干河床浅谷下切（与 web/src/desert.ts 的 desertInnerHeight 逐项一致）
fn desert_inner_height(x: f64, z: f64) -> f64 {
    let rc = river_center(z);
    let rhw = river_half_width(z);
    let rx = (x - rc).abs();
    let w1 = (x * 0.0052 + z * 0.0041 + 0.7).sin() * 1.45 + (z * 0.0093 - x * 0.0021 + 2.0).sin() * 0.55;
    let a1 = x * 0.0168 + z * 0.0058 + w1;
    let d1 = (0.5 + 0.5 * a1.sin()).powf(1.55) - 0.5;
    let w2 = (z * 0.0105 - x * 0.0047 + 0.4).sin() * 0.9;
    let a2 = x * 0.03 - z * 0.02 + w2 + 1.85;
    let d2 = (0.5 + 0.5 * a2.sin()).powf(1.42) - 0.5;
    let a3 = x * 0.066 + z * 0.052 + (x * 0.019 - z * 0.027 + 0.6).sin() * 1.0;
    let d3 = a3.sin();
    let a4 = x * 0.155 + z * 0.115 + (z * 0.045 + x * 0.032).sin() * 2.0;
    let d4 = a4.sin();
    let away = smoothstep(24.0, 210.0, rx);
    let amp = 0.50 + 0.50 * away;
    let mut h = (d1 * 8.2 + d2 * 3.4 + d3 * 0.85 + d4 * 0.22) * amp;
    h -= 0.80 * (1.0 - smoothstep(rhw - 3.5, rhw + 11.0, rx));
    h
}
/// 全域沙丘地形高度（与 web/src/desert.ts 的 desertHeight 逐项一致）
fn desert_height(x: f64, z: f64) -> f64 {
    let h = desert_inner_height(x, z);
    let dx = (x.abs() - DESERT_FLAT.0).max(0.0);
    let dz = (DESERT_FLAT.1 - z).max(z - DESERT_FLAT.2).max(0.0);
    let d = (dx * dx + dz * dz).sqrt();
    if d <= 6.0 {
        return h;
    }
    let t = smoothstep(6.0, 520.0, d);
    let warp = (x * 0.004 + z * 0.003).sin() * 46.0 + (x * 0.011 - z * 0.006).sin() * 19.0;
    let ridge = ((x * 0.9 + z * 0.42 + warp) * 0.0125).sin();
    let dune = (0.5 + 0.5 * ridge).powf(1.7);
    let big = 0.5 + 0.5 * (x * 0.0035 - z * 0.0028 + 0.7).sin();
    let swell = 0.5 + 0.5 * (x * 0.0072 + z * 0.0081 + 2.1).sin();
    h * (1.0 - t) + t * (dune * 30.0 + big * 20.0 + swell * 8.0 + 3.0)
}

struct Solution {
    dir_unit: [f64; 3],
    speed: f64,
    tof: f64,
    impact: [f64; 3],
    range: f64,
    apex: f64,
    samples: Vec<[f64; 3]>,
    steps: u32,
}

impl Solution {
    fn to_json(&self, id: u64, at: f64, req: &FireRequest) -> String {
        let mut s = String::with_capacity(4096);
        s.push_str(&format!(
            "{{\"ok\":true,\"shot_id\":{},\"at\":{:.3},\"solver\":\"rust-euler-240Hz\",\"muzzle_velocity\":{:.2},\"power\":{:.2},\"gravity\":{:.2},\"drag\":{:.6},",
            id, at, self.speed, req.power, req.gravity, req.drag
        ));
        s.push_str(&format!(
            "\"dir\":[{},{},{}],\"time_of_flight\":{:.4},\"range\":{:.3},\"apex\":{:.3},\"steps\":{},",
            fmt(self.dir_unit[0]), fmt(self.dir_unit[1]), fmt(self.dir_unit[2]),
            self.tof, self.range, self.apex, self.steps
        ));
        s.push_str(&format!(
            "\"impact\":[{},{},{}],\"samples\":[",
            fmt(self.impact[0]), fmt(self.impact[1]), fmt(self.impact[2])
        ));
        for (i, p) in self.samples.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            s.push_str(&format!("[{},{},{}]", fmt(p[0]), fmt(p[1]), fmt(p[2])));
        }
        s.push_str("]}");
        s
    }
}

fn solve_ballistics(req: &FireRequest) -> Solution {
    let mut d = req.dir;
    let dl = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
    if dl < 1e-9 {
        d = [0.0, 0.0, 1.0];
    } else {
        d = [d[0] / dl, d[1] / dl, d[2] / dl];
    }
    let speed = (req.muzzle_velocity * req.power).clamp(10.0, 5000.0);
    let g = req.gravity.clamp(0.0, 50.0);
    let drag = req.drag.clamp(0.0, 2.0);
    let mut p = req.origin;
    let mut v = [d[0] * speed, d[1] * speed, d[2] * speed];
    let dt = 1.0 / 240.0;
    let record_every: u32 = 8; // 每 1/30 s 记录一个采样点
    let max_time = 30.0;
    let mut t = 0.0;
    let mut step: u32 = 0;
    let mut apex = p[1];
    let mut samples: Vec<[f64; 3]> = vec![p];
    let mut prev_p = p;
    let mut prev_t = 0.0;
    let mut impact = p;
    let mut tof = 0.0;
    let mut hit_ground = false;

    // 落点碰撞面：沙漠关卡 = 沙丘地形高度场；试炼场 = 平面（沿用旧规则：起点过低时以起点下方 0.2 m 为地面）
    let desert = req.terrain == "desert";
    let start_y = req.origin[1];
    let flat_ground = if start_y > 0.5 { 0.0 } else { start_y - 0.2 };
    let ground_at = |x: f64, z: f64| -> f64 {
        if desert {
            desert_height(x, z)
        } else {
            flat_ground
        }
    };
    let mut prev_g = ground_at(prev_p[0], prev_p[2]);

    while t < max_time {
        let vmag = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
        // 二次空气阻力 + 重力（半隐式欧拉，240Hz）
        let ax = -drag * vmag * v[0];
        let ay = -g - drag * vmag * v[1];
        let az = -drag * vmag * v[2];
        v[0] += ax * dt;
        v[1] += ay * dt;
        v[2] += az * dt;
        prev_p = p;
        prev_t = t;
        p[0] += v[0] * dt;
        p[1] += v[1] * dt;
        p[2] += v[2] * dt;
        t += dt;
        step += 1;
        if p[1] > apex {
            apex = p[1];
        }
        let ng = ground_at(p[0], p[2]);
        if p[1] <= ng && prev_p[1] >= prev_g {
            // 线性插值到撞击地形表面时刻，得到精确落点（落点高度 = 插值地形高度）
            let denom = (prev_p[1] - prev_g) - (p[1] - ng);
            let f = if denom > 1e-9 {
                ((prev_p[1] - prev_g) / denom).clamp(0.0, 1.0)
            } else {
                0.0
            };
            impact = [
                prev_p[0] + (p[0] - prev_p[0]) * f,
                prev_g + (ng - prev_g) * f,
                prev_p[2] + (p[2] - prev_p[2]) * f,
            ];
            tof = prev_t + dt * f;
            samples.push(impact);
            hit_ground = true;
            break;
        }
        prev_g = ng;
        if step % record_every == 0 {
            samples.push(p);
        }
        if samples.len() > 1200 {
            break;
        }
    }
    if !hit_ground {
        impact = p;
        tof = t;
        samples.push(p);
    }
    let range = ((impact[0] - req.origin[0]).powi(2) + (impact[2] - req.origin[2]).powi(2)).sqrt();
    Solution { dir_unit: d, speed, tof, impact, range, apex, samples, steps: step }
}

fn parse_fire_request(text: &str) -> Result<FireRequest, String> {
    let origin = extract_vec3(text, "origin").ok_or_else(|| "missing or invalid 'origin' [x,y,z]".to_string())?;
    let dir = extract_vec3(text, "dir").ok_or_else(|| "missing or invalid 'dir' [x,y,z]".to_string())?;
    let muzzle_velocity = extract_number(text, "muzzle_velocity").unwrap_or(DEFAULT_MUZZLE_VELOCITY);
    let power = extract_number(text, "power").unwrap_or(1.0);
    let gravity = extract_number(text, "gravity").unwrap_or(DEFAULT_GRAVITY);
    let drag = extract_number(text, "drag").unwrap_or(DEFAULT_DRAG);
    let terrain = extract_string(text, "terrain").unwrap_or_else(|| "flat".to_string());
    if !origin.iter().all(|v| v.is_finite()) || !dir.iter().all(|v| v.is_finite()) {
        return Err("origin/dir contains non-finite values".to_string());
    }
    if muzzle_velocity <= 0.0 || power <= 0.0 {
        return Err("muzzle_velocity and power must be positive".to_string());
    }
    Ok(FireRequest { origin, dir, muzzle_velocity, power, gravity, drag, terrain })
}

fn extract_string(text: &str, key: &str) -> Option<String> {
    let pat = format!("\"{}\"", key);
    let idx = text.find(&pat)?;
    let rest = text[idx + pat.len()..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let rest = rest.strip_prefix('"')?;
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn extract_vec3(text: &str, key: &str) -> Option<[f64; 3]> {
    let pat = format!("\"{}\"", key);
    let idx = text.find(&pat)?;
    let rest = &text[idx + pat.len()..];
    let lb = rest.find('[')?;
    let rb = rest[lb + 1..].find(']')?;
    let inner = &rest[lb + 1..lb + 1 + rb];
    let nums: Vec<f64> = inner
        .split(',')
        .filter_map(|s| s.trim().parse::<f64>().ok())
        .collect();
    if nums.len() == 3 && nums.iter().all(|v| v.is_finite()) {
        Some([nums[0], nums[1], nums[2]])
    } else {
        None
    }
}

fn extract_number(text: &str, key: &str) -> Option<f64> {
    let pat = format!("\"{}\"", key);
    let idx = text.find(&pat)?;
    let rest = text[idx + pat.len()..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let end = rest
        .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-' || c == '+' || c == 'e' || c == 'E'))
        .unwrap_or(rest.len());
    rest[..end].parse::<f64>().ok().filter(|v| v.is_finite())
}

// ----------------------------------------------------------------------------
// 静态文件与 HTTP 工具
// ----------------------------------------------------------------------------
fn serve_static(stream: &mut TcpStream, path: &str, head_only: bool, state: &Arc<AppState>) -> std::io::Result<()> {
    let decoded = percent_decode(path);
    let rel = decoded.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    if rel.contains("..") || rel.contains('\\') || rel.contains('\0') {
        return write_json(stream, 400, "{\"ok\":false,\"error\":\"bad path\"}", "GET");
    }
    let mut file_path = state.dist.join(rel);
    if file_path.is_dir() || !file_path.exists() {
        // SPA 回退：无扩展名的路径回退到 index.html；缺失的静态资源返回 404
        let has_ext = Path::new(rel).extension().is_some();
        if has_ext {
            return write_json(stream, 404, "{\"ok\":false,\"error\":\"not found\"}", "GET");
        }
        file_path = state.dist.join("index.html");
    }
    let data = match fs::read(&file_path) {
        Ok(d) => d,
        Err(_) => return write_json(stream, 404, "{\"ok\":false,\"error\":\"not found\"}", "GET"),
    };
    let ext = file_path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let mime = match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "txt" | "md" => "text/plain; charset=utf-8",
        "map" => "application/json",
        _ => "application/octet-stream",
    };
    let cache = if rel.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        mime, data.len(), cache
    );
    stream.write_all(header.as_bytes())?;
    if !head_only {
        stream.write_all(&data)?;
    }
    let _ = stream.flush();
    Ok(())
}

fn write_json(stream: &mut TcpStream, status: u16, body: &str, method: &str) -> std::io::Result<()> {
    let extra = if method == "OPTIONS" { Some(method) } else { None };
    write_response(stream, status, "application/json; charset=utf-8", body.as_bytes(), extra)
}

fn write_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
    _method: Option<&str>,
) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        _ => "OK",
    };
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nCache-Control: no-store\r\nConnection: close\r\n",
        status, reason, content_type, body.len()
    );
    if status == 204 {
        head.push_str("\r\n");
        stream.write_all(head.as_bytes())?;
    } else {
        head.push_str("\r\n");
        stream.write_all(head.as_bytes())?;
        stream.write_all(body)?;
    }
    let _ = stream.flush();
    Ok(())
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// 紧凑数字格式化：最多 4 位小数并去掉多余 0。
fn fmt(v: f64) -> String {
    if !v.is_finite() {
        return "0".to_string();
    }
    let s = format!("{:.4}", v);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" || s.is_empty() {
        "0".to_string()
    } else {
        s.to_string()
    }
}

fn escape_json(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}