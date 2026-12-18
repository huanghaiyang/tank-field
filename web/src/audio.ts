/**
 * 音效系统：运行时通过 fetch + decodeAudioData 从本地 public/audio 加载真实开源录音素材。
 *
 * - 保留原有公开 API：play / unlock / setMuted / toggleMute / setEnvironment /
 *   updateEngine / updateEnv / debugState；字段名与返回结构保持不变。
 * - 引擎 / 履带 / 风沙为循环样本，音量、pitch、滤波随车速 / 加力 / 环境调节。
 * - 重复播放的一次性音效叠加随机 rate 抖动，避免机械感。
 * - 浏览器不支持、资源加载失败或解码失败时静默降级，不向主循环抛错。
 */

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

/** 循环类内部音效（不属于 SoundName） */
type LoopName = 'engine' | 'track' | 'wind';

interface AssetEntry {
  file: string;
  kind: 'oneshot' | 'loop';
  sourcePage: string;
  url: string;
  author: string;
  license: string;
  note: string;
}

interface AssetInfo {
  file: string;
  bytes: number;
  sourcePage: string;
  sourceUrl: string;
  author: string;
  license: string;
  kind: 'oneshot' | 'loop';
  loaded: boolean;
  duration: number;
  peak: number;
  note: string;
}

/** 本地素材清单：文件名相对 public/audio；来源页 / 直链 / 作者 / 许可证与 CREDITS.md 一致。 */
const ASSETS: Record<SoundName | LoopName, AssetEntry> = {
  cannon: {
    file: 'cannon.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/boom-pack-1',
    url: 'https://opengameart.org/sites/default/files/boom_pack.zip',
    author: 'dklon',
    license: 'CC-BY 3.0',
    note: 'Tank main cannon muzzle blast; extracted from Boom Pack 1 zip.',
  },
  explosion: {
    file: 'explosion.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/big-low-frequency-explosion-boom',
    url: 'https://opengameart.org/sites/default/files/hjm-big_explosion_3.wav',
    author: 'Hansjörg Malthaner (Varkalandar)',
    license: 'CC-BY 4.0 / CC-BY 3.0',
    note: 'Big low-frequency explosion boom.',
  },
  mg: {
    file: 'mg.mp3',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/light-machine-gun',
    url: 'https://opengameart.org/sites/default/files/lmg_fire01.mp3',
    author: 'KuraiWolf',
    license: 'CC-BY 4.0',
    note: 'Light machine gun fire.',
  },
  aps: {
    file: 'aps.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/quick-zap',
    url: 'https://opengameart.org/sites/default/files/quick_zap.wav',
    author: 'dklon',
    license: 'CC-BY 3.0',
    note: 'APS intercept zap / fragmentation flash.',
  },
  enemyCannon: {
    file: 'enemyCannon.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/muffled-distant-explosion',
    url: 'https://opengameart.org/sites/default/files/NenadSimic%20-%20Muffled%20Distant%20Explosion.wav',
    author: 'Nenad Simic',
    license: 'CC0 1.0',
    note: 'Distant muffled enemy cannon blast.',
  },
  rifle: {
    file: 'rifle.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/futuristic-sniper-rifle',
    url: 'https://opengameart.org/sites/default/files/Futuristic%20Sniper%20Rifle%20Single%20Shot.wav',
    author: 'Michael Klier',
    license: 'CC-BY-SA 3.0',
    note: 'Rifle single shot.',
  },
  metalHit: {
    file: 'metalHit.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/metal-impact-sounds',
    url: 'https://opengameart.org/sites/default/files/clink2.wav',
    author: 'Brian MacIntosh (BMacZero)',
    license: 'CC0 1.0',
    note: 'Metal clink / armor impact.',
  },
  reload: {
    file: 'reload.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/equipment-clicks-ii',
    url: 'https://opengameart.org/sites/default/files/equipmentclicks.wav',
    author: 'LFA (LFA Crux)',
    license: 'CC0 1.0',
    note: 'Reload / equipment clicks.',
  },
  deploy: {
    file: 'deploy.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/air-whoosh',
    url: 'https://opengameart.org/sites/default/files/whoosh2_0.wav',
    author: 'pyranostudios',
    license: 'CC0 1.0',
    note: 'Deployment air whoosh.',
  },
  droneLaunch: {
    file: 'droneLaunch.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/various-sound-effects-0',
    url: 'https://opengameart.org/sites/default/files/pop.wav',
    author: 'Julie Damsgaard (Spring Spring / Spring Enterprises)',
    license: 'CC0 1.0',
    note: 'Drone catapult gas pop.',
  },
  droneFly: {
    file: 'droneFly.mp3',
    kind: 'loop',
    sourcePage: 'https://opengameart.org/content/helicopter-sounds',
    url: 'https://opengameart.org/sites/default/files/helicopter_0.mp3',
    author: 'aquinn',
    license: 'CC0 1.0',
    note: 'Drone / rotorcraft cruise loop.',
  },
  apsLaunch: {
    file: 'apsLaunch.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/various-sound-effects-0',
    url: 'https://opengameart.org/sites/default/files/snd_throw1.wav',
    author: 'Julie Damsgaard (Spring Spring / Spring Enterprises)',
    license: 'CC0 1.0',
    note: 'APS launcher projectile throw whoosh.',
  },
  echo: {
    file: 'echo.mp3',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/sonar-ping',
    url: 'https://opengameart.org/sites/default/files/sonar_ping_0.mp3',
    author: 'Spiceman',
    license: 'CC0 1.0',
    note: 'Drone echo sonar ping.',
  },
  blinker: {
    file: 'blinker.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/metal-click',
    url: 'https://opengameart.org/sites/default/files/Metal%20Click.wav',
    author: 'Mobeyee Sounds',
    license: 'CC-BY 4.0',
    note: 'Turn-signal relay click.',
  },
  droneDown: {
    file: 'droneDown.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/metal-impact-sounds',
    url: 'https://opengameart.org/sites/default/files/thud2.wav',
    author: 'Brian MacIntosh (BMacZero)',
    license: 'CC0 1.0',
    note: 'Drone downed impact thud.',
  },
  ui: {
    file: 'ui.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/menu-selection-click',
    url: 'https://opengameart.org/sites/default/files/Menu%20Selection%20Click.wav',
    author: 'Nenad Simic',
    license: 'CC-BY 3.0',
    note: 'UI menu selection click.',
  },
  alarm: {
    file: 'alarm.wav',
    kind: 'oneshot',
    sourcePage: 'https://opengameart.org/content/alarm-0',
    url: 'https://opengameart.org/sites/default/files/Alarm.wav',
    author: 'Macro',
    license: 'CC-BY 3.0',
    note: 'Alarm siren.',
  },
  engine: {
    file: 'engine.wav',
    kind: 'loop',
    sourcePage: 'https://opengameart.org/content/engine-loop-heavy-vehicletank',
    url: 'https://opengameart.org/sites/default/files/engine_heavy_loop_0.wav',
    author: 'Nayckron',
    license: 'CC-BY 3.0 (also GPL 3.0)',
    note: 'Heavy vehicle / tank engine loop.',
  },
  track: {
    file: 'track.wav',
    kind: 'loop',
    sourcePage: 'https://opengameart.org/content/steam-boiler-sound-loop',
    url: 'https://opengameart.org/sites/default/files/generator_loop.wav',
    author: 'bart',
    license: 'CC0 1.0',
    note: 'Industrial generator loop used for tank tread clatter.',
  },
  wind: {
    file: 'wind.ogg',
    kind: 'loop',
    sourcePage: 'https://opengameart.org/content/wind-loop',
    url: 'https://opengameart.org/sites/default/files/wind-01_0.ogg',
    author: 'Jonathan Shaw (InspectorJ)',
    license: 'CC-BY 3.0',
    note: 'Desert wind / gust ambient loop.',
  },
};

type AssetName = SoundName | LoopName;

function bufferPeak(buf: AudioBuffer): number {
  let peak = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

class SoundSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers: Partial<Record<AssetName, AudioBuffer>> = {};
  private stats: Record<string, { bytes: number; duration: number; peak: number; loaded: boolean }> = {};
  private assetsStarted = false;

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
      const AC: typeof AudioContext | undefined =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return false;
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.85;
      this.master.connect(ctx.destination);
      this.buffers = {};
      this.startAssetLoad();
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  /** 首次指针/键盘手势时调用（浏览器自动播放策略） */
  unlock(): void {
    if (!this.ensure()) return;
    const ctx = this.ctx;
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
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

  private startAssetLoad(): void {
    if (this.assetsStarted) return;
    this.assetsStarted = true;
    void this.loadAssets();
  }

  private async loadAssets(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    const entries = Object.entries(ASSETS) as [AssetName, AssetEntry][];
    await Promise.all(
      entries.map(async ([name, entry]) => {
        try {
          // 相对文档 baseURI 解析，兼容 /toy 等子路径挂载
          const url = new URL('audio/' + entry.file, document.baseURI).href;
          const resp = await fetch(url, { credentials: 'omit' });
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          const arr = await resp.arrayBuffer();
          // decodeAudioData 会转移/分离 ArrayBuffer，先在解码前记录字节数供 assetInfo() 验收
          const bytes = arr.byteLength;
          const buf = await ctx.decodeAudioData(arr);
          this.buffers[name] = buf;
          this.stats[name] = { bytes, duration: buf.duration, peak: bufferPeak(buf), loaded: true };
        } catch {
          this.stats[name] = { bytes: 0, duration: 0, peak: 0, loaded: false };
        }
      }),
    );
    this.startLoops();
  }

  private startLoops(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    // 发动机低频循环
    const eng = this.buffers.engine;
    if (eng) {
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
    }

    // 履带金属质感循环
    const trk = this.buffers.track;
    if (trk) {
      const src = ctx.createBufferSource();
      src.buffer = trk;
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 520;
      flt.Q.value = 0.8;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(flt).connect(g).connect(this.master);
      src.start();
      this.trackSrc = src;
      this.trackGain = g;
    }

    // 沙漠风沙循环：低频阵风包络 + 带通噪声（仅在沙漠关卡启用）
    const wnd = this.buffers.wind;
    if (wnd) {
      const src = ctx.createBufferSource();
      src.buffer = wnd;
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 340;
      flt.Q.value = 0.55;
      const g = ctx.createGain();
      g.gain.value = this.environment === 'desert' ? 0.085 : 0;
      src.connect(flt).connect(g).connect(this.master);
      src.start();
      this.windSrc = src;
      this.windGain = g;
      this.windFilter = flt;
    }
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

  /** 每帧更新发动机/履带音量（speed m/s，steering，throttle -1..1，boost = Shift 引擎加力） */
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
    if (!this.ensure() || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    const buf = this.buffers[name];
    if (!buf) return;
    const dist = opts.distance ?? 0;
    let g = (opts.gain ?? 1) / (1 + dist / 55);
    if (g < 0.008) return;
    g = Math.min(1.5, g);
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      // 随机 rate 抖动（±3%），配合外部 rate 避免连续播放过于机械
      const jitter = 1 + (Math.random() * 0.06 - 0.03);
      src.playbackRate.value = Math.max(0.3, Math.min(2.5, (opts.rate ?? 1) * jitter));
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

  /** 验收用：返回每个素材的文件、字节数、来源 URL、作者、许可证、时长与峰值。 */
  assetInfo(): Record<string, AssetInfo> {
    const out: Record<string, AssetInfo> = {};
    for (const [name, entry] of Object.entries(ASSETS)) {
      const s = this.stats[name];
      out[name] = {
        file: entry.file,
        bytes: s?.bytes ?? 0,
        sourcePage: entry.sourcePage,
        sourceUrl: entry.url,
        author: entry.author,
        license: entry.license,
        kind: entry.kind,
        loaded: !!s?.loaded,
        duration: s?.duration ?? 0,
        peak: s?.peak ?? 0,
        note: entry.note,
      };
    }
    return out;
  }
}

export const sound = new SoundSystem();
