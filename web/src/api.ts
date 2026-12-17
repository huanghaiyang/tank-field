// Rust 后端火控 API 封装 + 本地回退弹道（后端不可用时仍可演示开火）
import { groundAt } from './terrain';

export type Vec3 = [number, number, number];

export interface FireRequest {
  origin: Vec3;
  dir: Vec3;
  muzzle_velocity?: number;
  power?: number;
  gravity?: number;
  drag?: number;
  /** 落点碰撞面：'desert' = 沙丘地形高度场（与前端 desertHeight 一致）；缺省 / 'flat' = 平面 y=0 */
  terrain?: 'desert' | 'flat';
}

export interface FireSolution {
  ok: boolean;
  shot_id: number;
  solver: string;
  muzzle_velocity: number;
  power: number;
  gravity: number;
  drag: number;
  dir: Vec3;
  time_of_flight: number;
  range: number;
  apex: number;
  steps: number;
  impact: Vec3;
  samples: Vec3[];
  fallback?: boolean;
}

export interface ShotSummary {
  id: number;
  at: number;
  range: number;
  tof: number;
  apex: number;
  speed: number;
  impact: Vec3;
}

export interface HealthInfo {
  ok: boolean;
  service: string;
  version: string;
  uptime_sec: number;
  shots_total: number;
}

export interface VehicleSpec {
  ok: boolean;
  vehicle: Record<string, any>;
  integrated_stack?: string[];
  materials?: string[];
  ballistics_note?: string;
  controls?: Record<string, string>;
}

const API_BASE = '';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${path}`);
  }
  return (await res.json()) as T;
}

export async function apiHealth(): Promise<HealthInfo> {
  return request<HealthInfo>('/api/health');
}

export async function apiSpec(): Promise<VehicleSpec> {
  return request<VehicleSpec>('/api/spec');
}

export async function apiFire(req: FireRequest): Promise<FireSolution> {
  return request<FireSolution>('/api/fire', { method: 'POST', body: JSON.stringify(req) });
}

export async function apiShots(): Promise<ShotSummary[]> {
  const r = await request<{ ok: boolean; shots: ShotSummary[] }>('/api/shots');
  return r.shots ?? [];
}

export async function apiClearShots(): Promise<void> {
  await request('/api/shots', { method: 'DELETE' });
}

/** 本地回退弹道（算法与 Rust 服务端一致：半隐式欧拉 240 Hz + 二次阻力），仅在服务端离线时使用。 */
export function localFallbackFire(req: FireRequest): FireSolution {
  const dl = Math.hypot(...req.dir) || 1;
  const dir: Vec3 = [req.dir[0] / dl, req.dir[1] / dl, req.dir[2] / dl];
  const speed = Math.min(5000, Math.max(10, (req.muzzle_velocity ?? 260) * (req.power ?? 1)));
  const g = req.gravity ?? 9.81;
  const drag = req.drag ?? 0.00018;
  const dt = 1 / 240;
  const p: Vec3 = [...req.origin];
  const v: Vec3 = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
  const samples: Vec3[] = [[...p]];
  let t = 0;
  let step = 0;
  let apex = p[1];
  let impact: Vec3 = [...p];
  let tof = 0;
  let hit = false;
  // 落点碰撞面 = 当前关卡地形高度场（试炼场恒 0；沙漠关卡即沙丘 + 河床浅谷）
  let pg = groundAt(p[0], p[2]);
  while (t < 30) {
    const vm = Math.hypot(v[0], v[1], v[2]);
    v[0] += -drag * vm * v[0] * dt;
    v[1] += (-g - drag * vm * v[1]) * dt;
    v[2] += -drag * vm * v[2] * dt;
    const prev = [...p] as Vec3;
    p[0] += v[0] * dt;
    p[1] += v[1] * dt;
    p[2] += v[2] * dt;
    t += dt;
    step += 1;
    if (p[1] > apex) apex = p[1];
    const ng = groundAt(p[0], p[2]);
    if (p[1] <= ng && prev[1] >= pg) {
      const denom = prev[1] - pg - (p[1] - ng);
      const f = denom > 1e-9 ? Math.min(1, Math.max(0, (prev[1] - pg) / denom)) : 0;
      impact = [prev[0] + (p[0] - prev[0]) * f, pg + (ng - pg) * f, prev[2] + (p[2] - prev[2]) * f];
      tof = t - dt + dt * f;
      samples.push(impact);
      hit = true;
      break;
    }
    pg = ng;
    if (step % 8 === 0) samples.push([...p]);
    if (samples.length > 1200) break;
  }
  if (!hit) {
    impact = [...p];
    tof = t;
    samples.push(impact);
  }
  const range = Math.hypot(impact[0] - req.origin[0], impact[2] - req.origin[2]);
  return {
    ok: true,
    shot_id: Date.now() % 100000,
    solver: 'ts-fallback-euler-240Hz',
    muzzle_velocity: speed,
    power: req.power ?? 1,
    gravity: g,
    drag,
    dir,
    time_of_flight: tof,
    range,
    apex,
    steps: step,
    impact,
    samples,
    fallback: true,
  };
}