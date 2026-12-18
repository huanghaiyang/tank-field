/** 程序化 WebAudio 音效系统：全部声音在本地合成（无外部音频文件），首次用户手势解锁。 */

export type SoundName =
  | 'cannon'
  | 'explosion'
  | 'mg'
  | 'aps'
  | 'enemyCannon'
  | 'rifle'
  | 'metalHit'
  | 'reload'
  | 'deploy'
  | 'droneLaunch'
  | 'droneFly'
  | 'apsLaunch'
  | 'echo'
  | 'blinker'
  | 'droneDown'
  | 'ui'
  | 'alarm';

interface PlayOpts {
  gain?: number;
  rate?: number;
  pan?: number;
  /** 与听者（相机）的距离（米），用于简单衰减 */
  distance?: number;
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeBuffer(ctx: AudioContext, seconds: number, fn: (t: number, sr: number, rnd: () => number) => number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.floor(seconds * sr));
  const buf = ctx.createBuffer(1, n, sr);
  const data = buf.getChannelData(0);
  const rnd = mulberry(0x51f15e + n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    data[i] = Math.max(-1, Math.min(1, fn(t, sr, rnd)));
  }
  return buf;
}

function buildBuffers(ctx: AudioContext): Record<SoundName, AudioBuffer> {
  const cannon = makeBuffer(ctx, 1.15, (t, _sr, rnd) => {
    const crack = (rnd() * 2 - 1) * Math.exp(-t * 42) * 0.95;
    const boom = Math.sin(2 * Math.PI * (58 * Math.exp(-t * 2.2) + 26) * t) * Math.exp(-t * 3.4) * 0.85;
    // 低频隆隆（一阶低通噪声）
    const rumbleNoise = (rnd() * 2 - 1) * Math.exp(-t * 3.1);
    return (crack + boom + rumbleNoise * 0.55) * 0.95;
  });

  const explosion = makeBuffer(ctx, 2.0, (t, _sr, rnd) => {
    const n = rnd() * 2 - 1;
    const sub = Math.sin(2 * Math.PI * (46 * Math.exp(-t * 1.4) + 22) * t) * Math.exp(-t * 1.9) * 0.8;
    const body = n * Math.exp(-t * 2.3) * 0.7;
    const crack = (rnd() * 2 - 1) * Math.exp(-t * 22) * 0.9;
    const debris = t > 0.18 ? (rnd() * 2 - 1) * 0.12 * Math.exp(-(t - 0.18) * 2.6) * (rnd() > 0.82 ? 1 : 0.15) : 0;
    return (sub + body + crack + debris) * 0.9;
  });

  const mg = makeBuffer(ctx, 0.13, (t, _sr, rnd) => {
    const click = (rnd() * 2 - 1) * Math.exp(-t * 70) * 0.9;
    const thump = Math.sin(2 * Math.PI * 150 * t) * Math.exp(-t * 38) * 0.75;
    return (click + thump) * 0.85;
  });

  const aps = makeBuffer(ctx, 0.55, (t, _sr, rnd) => {
    // 电磁脉冲 + 拦截弹破片爆闪
    const zap = Math.sin(2 * Math.PI * (1900 * Math.exp(-t * 7) + 240) * t) * Math.exp(-t * 10) * 0.55;
    const pop1 = (rnd() * 2 - 1) * Math.exp(-t * 55) * 0.95;
    const pop2 = t > 0.055 ? (rnd() * 2 - 1) * Math.exp(-(t - 0.055) * 46) * 0.75 : 0;
    const whoosh = (rnd() * 2 - 1) * Math.exp(-t * 6) * 0.35;
    return (zap + pop1 + pop2 + whoosh) * 0.9;
  });

  const enemyCannon = makeBuffer(ctx, 1.0, (t, _sr, rnd) => {
    const crack = (rnd() * 2 - 1) * Math.exp(-t * 36) * 0.7;
    const boom = Math.sin(2 * Math.PI * (50 * Math.exp(-t * 2) + 22) * t) * Math.exp(-t * 3.0) * 0.8;
    const body = (rnd() * 2 - 1) * Math.exp(-t * 2.6) * 0.45;
    return (crack + boom + body) * 0.85;
  });

  const rifle = makeBuffer(ctx, 0.18, (t, _sr, rnd) => {
    const click = (rnd() * 2 - 1) * Math.exp(-t * 90) * 0.85;
    const thump = Math.sin(2 * Math.PI * 210 * t) * Math.exp(-t * 48) * 0.6;
    return (click + thump) * 0.8;
  });

  const metalHit = makeBuffer(ctx, 0.32, (t, _sr, rnd) => {
    const ping =
      Math.sin(2 * Math.PI * 840 * t) * 0.5 +
      Math.sin(2 * Math.PI * 1370 * t) * 0.35 +
      Math.sin(2 * Math.PI * 2260 * t) * 0.22;
    const click = (rnd() * 2 - 1) * Math.exp(-t * 95) * 0.8;
    return (ping * Math.exp(-t * 16) + click) * 0.7;
  });

  const reload = makeBuffer(ctx, 0.7, (t, _sr, rnd) => {
    const c1 = t < 0.12 ? (rnd() * 2 - 1) * Math.exp(-t * 60) * 0.8 : 0;
    const c2 = t > 0.34 ? (rnd() * 2 - 1) * Math.exp(-(t - 0.34) * 50) * 0.85 : 0;
    const servo = Math.sin(2 * Math.PI * (140 + 120 * t) * t) * 0.18 * (t > 0.08 && t < 0.42 ? 1 : 0);
    return (c1 + c2 + servo) * 0.75;
  });

  const deploy = makeBuffer(ctx, 0.5, (t) => {
    const f = 190 + 260 * t;
    const env = Math.min(1, t / 0.04) * Math.exp(-t * 3.2);
    return Math.sin(2 * Math.PI * f * t) * env * 0.32 + Math.sin(2 * Math.PI * f * 2.01 * t) * env * 0.12;
  });

  // 无人机气动弹射：气爆闷响 + 高压气嘶鸣 + 电机升调启动
  const droneLaunch = makeBuffer(ctx, 0.95, (t, _sr, rnd) => {
    const pop = Math.sin(2 * Math.PI * (118 * Math.exp(-t * 6) + 52) * t) * Math.exp(-t * 13) * 0.85;
    const hiss = (rnd() * 2 - 1) * Math.exp(-t * 4.2) * (t < 0.5 ? 0.55 : 0.12);
    const f = 300 + 1450 * Math.min(1, t / 0.62);
    const spin = Math.sin(2 * Math.PI * f * t + 0.6 * Math.sin(2 * Math.PI * 30 * t)) * Math.min(1, t / 0.05) * Math.exp(-Math.max(0, t - 0.45) * 3.2) * 0.3;
    return (pop + hiss + spin) * 0.85;
  });

  // 无人机巡航：双转子电机啸叫 + 桨叶拍击
  const droneFly = makeBuffer(ctx, 2.2, (t, _sr, rnd) => {
    const rotor =
      Math.sin(2 * Math.PI * (168 + 10 * Math.sin(2 * Math.PI * 0.6 * t)) * t) * 0.26 +
      Math.sin(2 * Math.PI * (336 + 22 * Math.sin(2 * Math.PI * 0.6 * t + 0.4)) * t) * 0.12;
    const buzz = (rnd() * 2 - 1) * 0.22 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 13 * t));
    const env = Math.min(1, t / 0.25) * Math.min(1, (2.2 - t) / 0.4);
    return (rotor + buzz) * env * 0.8;
  });

  // v11 APS 电磁弹射发射：电磁线圈“咔嗒”+ 高压气嘶鸣 + 弹丸出管的呼啸
  const apsLaunch = makeBuffer(ctx, 0.42, (t, _sr, rnd) => {
    const clack = t < 0.03 ? Math.sin(2 * Math.PI * 1400 * t) * Math.exp(-t * 180) * 0.7 : 0;
    const pop = Math.sin(2 * Math.PI * (160 * Math.exp(-t * 9) + 70) * t) * Math.exp(-t * 26) * 0.85;
    const hiss = (rnd() * 2 - 1) * Math.exp(-t * 11) * 0.5;
    // 出管呼啸：频率快速下扫的带 噪声
    const wf = 1300 * Math.exp(-t * 6) + 300;
    const whoosh = Math.sin(2 * Math.PI * wf * t + (rnd() - 0.5) * 0.6) * Math.exp(-t * 9) * 0.28;
    return (clack + pop + hiss + whoosh) * 0.9;
  });

  // 无人机 Echo 声呐脉冲：可听化提示音（下扫正弦 + 长混响尾）
  const echo = makeBuffer(ctx, 1.1, (t) => {
    const f = 1180 * Math.exp(-t * 1.9) + 320;
    const ping = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 3.2) * 0.6;
    const ping2 = t > 0.22 ? Math.sin(2 * Math.PI * (f * 0.985) * (t - 0.22)) * Math.exp(-(t - 0.22) * 5.5) * 0.24 : 0;
    return (ping + ping2) * 0.85;
  });

  // 转向灯继电器：短促“嗒”声
  const blinker = makeBuffer(ctx, 0.05, (t, _sr, rnd) =>
    (Math.sin(2 * Math.PI * 920 * t) * 0.5 + (rnd() * 2 - 1) * Math.exp(-t * 260) * 0.5) * Math.exp(-t * 150) * 0.8
  );

  // 无人机被击落：断裂 + 下坠啸叫 + 撞击闷响
  const droneDown = makeBuffer(ctx, 0.85, (t, _sr, rnd) => {
    const hit = (rnd() * 2 - 1) * Math.exp(-t * 42) * 0.9;
    const zip = Math.sin(2 * Math.PI * (900 * Math.exp(-t * 3.2) + 90) * t) * Math.exp(-t * 5) * 0.35;
    const thud = t > 0.28 ? Math.sin(2 * Math.PI * 68 * (t - 0.28)) * Math.exp(-(t - 0.28) * 16) * 0.75 : 0;
    return (hit + zip + thud) * 0.85;
  });

  const ui = makeBuffer(ctx, 0.06, (t, _sr, rnd) => (rnd() * 2 - 1) * Math.exp(-t * 120) * 0.5);

  const alarm = makeBuffer(ctx, 0.6, (t) => {
    const f = t < 0.28 ? 720 : 540;
    const env = Math.min(1, t / 0.02) * Math.exp(-(t % 0.3) * 2.2);
    return Math.sign(Math.sin(2 * Math.PI * f * t)) * env * 0.16;
  });

  return { cannon, explosion, mg, aps, enemyCannon, rifle, metalHit, reload, deploy, droneLaunch, droneFly, apsLaunch, echo, blinker, droneDown, ui, alarm };
}

class SoundSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers: Record<SoundName, AudioBuffer> | null = null;
  private engineSrc: AudioBufferSourceNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private trackGain: GainNode | null = null;
  private trackSrc: AudioBufferSourceNode | null = null;
  private windSrc: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private environment: 'trial' | 'desert' = 'trial';
  muted = false;
  unlocked = false;
  plays = 0;
  lastSound = '';

  private ensure(): boolean {
    if (this.ctx) return true;
    try {
      const AC: typeof AudioContext | undefined = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return false;
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.85;
      this.master.connect(ctx.destination);
      this.buffers = buildBuffers(ctx);
      this.startLoops();
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  /** 首次指针/键盘手势时调用（浏览器自动播放策略） */
  unlock(): void {
    if (!this.ensure()) return;
    const ctx = this.ctx!;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    this.unlocked = true;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private startLoops(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    // 发动机低频循环
    const eng = makeBuffer(ctx, 2.4, (t) => {
      const f = 34 + 6 * Math.sin(2 * Math.PI * 0.42 * t);
      const hum = Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 2.02 * t) * 0.2 + Math.sin(2 * Math.PI * f * 3.1 * t) * 0.08;
      const turb = Math.sin(2 * Math.PI * 410 * t + Math.sin(2 * Math.PI * 0.7 * t) * 2) * 0.05;
      return (hum + turb) * 0.6;
    });
    const src = ctx.createBufferSource();
    src.buffer = eng;
    src.loop = true;
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 260;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    src.connect(flt).connect(g).connect(this.master);
    src.start();
    this.engineSrc = src;
    this.engineGain = g;
    this.engineFilter = flt;

    // 履带金属质感循环
    const trk = makeBuffer(ctx, 1.2, (t, _sr, rnd) => {
      const beat = Math.sin(2 * Math.PI * (16 / 1.2) * t) > 0.55 ? 1 : 0.12;
      const n = rnd() * 2 - 1;
      return n * beat * 0.45 + Math.sin(2 * Math.PI * 88 * t) * beat * 0.12;
    });
    const tsrc = ctx.createBufferSource();
    tsrc.buffer = trk;
    tsrc.loop = true;
    const tflt = ctx.createBiquadFilter();
    tflt.type = 'bandpass';
    tflt.frequency.value = 520;
    tflt.Q.value = 0.8;
    const tg = ctx.createGain();
    tg.gain.value = 0;
    tsrc.connect(tflt).connect(tg).connect(this.master);
    tsrc.start();
    this.trackSrc = tsrc;
    this.trackGain = tg;

    // 沙漠风沙循环：低频阵风包络 + 带通噪声（仅在沙漠关卡启用）
    const wind = makeBuffer(ctx, 4.0, (t, _sr, rnd) => {
      const n = rnd() * 2 - 1;
      const gust = 0.55 + 0.3 * Math.sin(2 * Math.PI * t / 4.0) + 0.15 * Math.sin(2 * Math.PI * t / 1.33 + 1.1);
      const body = Math.sin(2 * Math.PI * (72 + 18 * Math.sin(2 * Math.PI * t / 2.0)) * t) * 0.35;
      return (n * 0.62 + body) * gust;
    });
    const wsrc = ctx.createBufferSource();
    wsrc.buffer = wind;
    wsrc.loop = true;
    const wflt = ctx.createBiquadFilter();
    wflt.type = 'bandpass';
    wflt.frequency.value = 340;
    wflt.Q.value = 0.55;
    const wg = ctx.createGain();
    wg.gain.value = this.environment === 'desert' ? 0.085 : 0;
    wsrc.connect(wflt).connect(wg).connect(this.master);
    wsrc.start();
    this.windSrc = wsrc;
    this.windGain = wg;
    this.windFilter = wflt;
  }

  /** 切换环境风声（trial 静音 / desert 风沙声） */
  setEnvironment(env: 'trial' | 'desert'): void {
    this.environment = env;
    if (this.ctx && this.windGain) {
      this.windGain.gain.setTargetAtTime(env === 'desert' ? 0.085 : 0, this.ctx.currentTime, 0.4);
    }
  }

  /** 每帧更新环境风声（沙漠中随风沙阵风起伏；帧率无关，可每帧调用） */
  updateEnv(dt: number): void {
    if (!this.ctx || !this.windGain || !this.windFilter) return;
    if (this.environment !== 'desert') return;
    const t = this.ctx.currentTime;
    const gust = 0.07 + 0.035 * (0.5 + 0.5 * Math.sin(t * 0.55)) + 0.02 * Math.sin(t * 1.7 + 0.4);
    this.windGain.gain.setTargetAtTime(gust, t, 0.25);
    this.windFilter.frequency.setTargetAtTime(300 + 160 * (0.5 + 0.5 * Math.sin(t * 0.42 + 1.0)), t, 0.3);
    void dt;
  }

  /** 每帧更新发动机/履带音量（speed m/s，throttle -1..1，v12：boost = Shift 引擎加力 → 涡轮升频/升压至 50 km/h） */
  updateEngine(speed: number, steering: number, throttle: number, boost = false): void {
    if (!this.ctx || !this.engineGain || !this.master) return;
    const now = this.ctx.currentTime;
    const sn = Math.min(1, Math.abs(speed) / 6.2);
    // 加力段：6.2 → 13.89 m/s 归一为 0…1；刚按下 Shift 尚未提速时也给 0.3 的涡轮建压声
    const snBoost = Math.min(1, Math.max(0, (Math.abs(speed) - 6.2) / (50 / 3.6 - 6.2)));
    const b = Math.max(snBoost, boost ? 0.3 : 0);
    const load = Math.min(1, Math.abs(speed) / 3.2) + Math.abs(steering) * 0.12 + Math.abs(throttle) * 0.18;
    const engVol = 0.045 + sn * 0.09 + Math.abs(throttle) * 0.025 + b * 0.05;
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.12);
    if (this.engineFilter) this.engineFilter.frequency.setTargetAtTime(220 + sn * 480 + Math.abs(throttle) * 120 + b * 320, now, 0.15);
    if (this.engineSrc) this.engineSrc.playbackRate.setTargetAtTime(0.82 + sn * 0.55 + Math.abs(throttle) * 0.08 + b * 0.32, now, 0.15);
    if (this.trackGain) this.trackGain.gain.setTargetAtTime(Math.min(0.14, load * 0.085 + b * 0.022), now, 0.1);
    if (this.trackSrc) this.trackSrc.playbackRate.setTargetAtTime(0.76 + sn * 0.75 + b * 0.42, now, 0.12);
  }

  play(name: SoundName, opts: PlayOpts = {}): void {
    if (!this.ensure() || !this.ctx || !this.buffers || !this.master) return;
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    const dist = opts.distance ?? 0;
    let g = (opts.gain ?? 1) / (1 + dist / 55);
    if (g < 0.008) return;
    g = Math.min(1.5, g);
    try {
      const src = ctx.createBufferSource();
      src.buffer = this.buffers[name];
      src.playbackRate.value = Math.max(0.3, Math.min(2.5, opts.rate ?? 1));
      const gain = ctx.createGain();
      gain.gain.value = g;
      if (typeof ctx.createStereoPanner === 'function' && opts.pan) {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, opts.pan));
        src.connect(gain).connect(panner).connect(this.master);
      } else {
        src.connect(gain).connect(this.master);
      }
      src.start();
      this.plays++;
      this.lastSound = name;
    } catch {
      /* 音频节点失败不影响主循环 */
    }
  }

  debugState(): { state: string; muted: boolean; unlocked: boolean; plays: number; last: string; engine: number; track: number; wind: number; environment: string } {
    return {
      state: this.ctx?.state ?? 'none',
      muted: this.muted,
      unlocked: this.unlocked,
      plays: this.plays,
      last: this.lastSound,
      engine: this.engineGain ? Number(this.engineGain.gain.value.toFixed(3)) : 0,
      track: this.trackGain ? Number(this.trackGain.gain.value.toFixed(3)) : 0,
      wind: this.windGain ? Number(this.windGain.gain.value.toFixed(3)) : 0,
      environment: this.environment,
    };
  }
}

export const sound = new SoundSystem();