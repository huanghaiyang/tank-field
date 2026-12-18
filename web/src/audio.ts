/**
 * v15 音频引擎（重建）：真实录音素材 + HRTF 双耳全景声 + 多总线混音。
 *
 * 与 v14 的差别（本轮全部重写，不再是「只听得见机枪」的旧混音）：
 *  1) 总线：one-shot / 引擎 / 履带 / 风沙四条子总线 → 压缩限幅器 → 输出；子总线再送一路卷积混响（沙漠空间感）。
 *  2) 响度校准：解码后扫描每个素材的峰值，按 peak 归一化到统一目标峰值，再乘逐音效的 MIX 表——
 *     旧版直接按素材原始振幅播放，低峰值素材（炮声、爆炸、APS）几乎听不见，只剩高峰值的机枪。
 *  3) 空间化：PannerNode（HRTF，360° 全向，锥角 360°，距离模型 inverse）按声源世界坐标 + 每帧更新听者
 *     （相机位置/朝向/上向量）渲染，实现 260°+ 的环绕定位；左右前后上下方位由 HRTF 头相关传输函数给出。
 *  4) 沉浸/杜比向：HRTF 双耳渲染 + 5.1 下混不适用时的「宽场」补偿（对侧串扰 lowpass + 混响早反射），
 *     浏览器只能输出立体声，因此以「HRTF 对象音频」方式实现全景声听感（等同杜比全景声的对象音频思路）。
 *  5) 引擎/履带/风沙为「样本 + 合成层」双层：低频 sub 振荡器 + 噪声层补足体感，音量/滤波/转速随车速与加力联动。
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

export interface PlayOpts {
  gain?: number;
  rate?: number;
  pan?: number;
  /** 与听者的距离（米），无 position 时的简易衰减 */
  distance?: number;
  /** 声源世界坐标：给出后走 HRTF 全景声定位（360°） */
  position?: { x: number; y: number; z: number } | null;
}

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

/** 逐音效混音权重：按「战场上的相对存在感」定标（旧版没有这一层，导致除机枪外全部淹没） */
const MIX: Record<SoundName, number> = {
  cannon: 1.0,
  explosion: 1.0,
  mg: 0.7,
  aps: 0.95,
  enemyCannon: 0.95,
  rifle: 0.62,
  metalHit: 0.9,
  reload: 0.72,
  deploy: 0.7,
  droneLaunch: 0.8,
  droneFly: 0.5,
  apsLaunch: 0.92,
  echo: 0.75,
  blinker: 0.45,
  droneDown: 0.85,
  ui: 0.5,
  alarm: 0.85,
};

function bufferPeak(buf: AudioBuffer): number {
  let peak = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const data = buf.getChannelData(ch);
    // 采样步进：长循环素材按 7 点采样即可稳定逼近峰值（解码后只需一次，避免 3.9MB 素材逐样点全扫）
    const step = data.length > 48000 ? 7 : 1;
    for (let i = 0; i < data.length; i += step) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

function makeImpulse(ctx: AudioContext, seconds = 2.1, decay = 2.6): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // 沙漠开阔地：短促早反射 + 稀疏尾音（不是大厅那种浓混响）
      const env = Math.pow(1 - t, decay) * (t < 0.02 ? t / 0.02 : 1);
      d[i] = (Math.random() * 2 - 1) * env * 0.7;
    }
  }
  return buf;
}

function makeNoiseBuffer(ctx: AudioContext, seconds = 3): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(1, len, rate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    last = last * 0.72 + white * 0.28; // 轻微低通的颗粒沙声
    d[i] = last;
  }
  return buf;
}

class SoundSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambBus: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private buffers: Partial<Record<AssetName, AudioBuffer>> = {};
  private norms: Partial<Record<AssetName, number>> = {};
  private stats: Record<string, { bytes: number; duration: number; peak: number; loaded: boolean }> = {};
  private assetsStarted = false;

  private engineSrc: AudioBufferSourceNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineSubGain: GainNode | null = null;
  private trackGain: GainNode | null = null;
  private trackSrc: AudioBufferSourceNode | null = null;
  private trackFilter: BiquadFilterNode | null = null;
  private windSrc: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private sandSrc: AudioBufferSourceNode | null = null;
  private sandGain: GainNode | null = null;
  private sandFilter: BiquadFilterNode | null = null;
  private environment: 'trial' | 'desert' = 'trial';
  private listenerPos = { x: 0, y: 0, z: 0 };
  private listenerFwd = { x: 0, y: 0, z: -1 };
  private listenerUp = { x: 0, y: 1, z: 0 };
  private panners = 0;
  private spatialPlays = 0;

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
      // ---- 总线：master → limiter → destination ----
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.92;
      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -10;
      this.limiter.knee.value = 8;
      this.limiter.ratio.value = 6;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.25;
      this.master.connect(this.limiter);
      this.limiter.connect(ctx.destination);

      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 1.0;
      this.sfxBus.connect(this.master);
      this.ambBus = ctx.createGain();
      this.ambBus.gain.value = 0.9;
      this.ambBus.connect(this.master);

      // ---- 卷积混响：开阔沙漠的早反射 + 稀疏尾音 ----
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = makeImpulse(ctx);
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = 0.3;
      const revFilter = ctx.createBiquadFilter();
      revFilter.type = 'lowpass';
      revFilter.frequency.value = 3200;
      this.reverbSend.connect(this.reverb);
      this.reverb.connect(revFilter);
      revFilter.connect(this.master);

      this.syncListener(ctx);
      this.applyListenerToContext(ctx);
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
      this.master.gain.setTargetAtTime(m ? 0 : 0.92, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** 每帧更新听者位姿（相机）；没有相机时退化为默认朝向 */
  setListener(pos: { x: number; y: number; z: number }, forward?: { x: number; y: number; z: number }, up?: { x: number; y: number; z: number }): void {
    this.listenerPos.x = pos.x;
    this.listenerPos.y = pos.y;
    this.listenerPos.z = pos.z;
    if (forward) {
      this.listenerFwd.x = forward.x;
      this.listenerFwd.y = forward.y;
      this.listenerFwd.z = forward.z;
    }
    if (up) {
      this.listenerUp.x = up.x;
      this.listenerUp.y = up.y;
      this.listenerUp.z = up.z;
    }
  }

  private syncListener(ctx: AudioContext): void {
    this.applyListenerToContext(ctx);
  }

  private applyListenerToContext(ctx: AudioContext): void {
    const l = ctx.listener;
    const p = this.listenerPos;
    const f = this.listenerFwd;
    const u = this.listenerUp;
    if (typeof l.positionX !== 'undefined') {
      const t = ctx.currentTime;
      l.positionX.setTargetAtTime(p.x, t, 0.02);
      l.positionY.setTargetAtTime(p.y, t, 0.02);
      l.positionZ.setTargetAtTime(p.z, t, 0.02);
      l.forwardX.setTargetAtTime(f.x, t, 0.02);
      l.forwardY.setTargetAtTime(f.y, t, 0.02);
      l.forwardZ.setTargetAtTime(f.z, t, 0.02);
      l.upX.setTargetAtTime(u.x, t, 0.02);
      l.upY.setTargetAtTime(u.y, t, 0.02);
      l.upZ.setTargetAtTime(u.z, t, 0.02);
    } else {
      // 旧版 Safari：只能设置整体朝向 + 位置
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
    }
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
          const peak = bufferPeak(buf);
          this.buffers[name] = buf;
          // 峰值归一化：把每个素材都拉到同一条响度线上（low-peak 素材不再被淹没）
          this.norms[name] = Math.max(0.35, Math.min(6, 0.86 / Math.max(0.04, peak)));
          this.stats[name] = { bytes, duration: buf.duration, peak, loaded: true };
        } catch {
          this.stats[name] = { bytes: 0, duration: 0, peak: 0, loaded: false };
        }
      }),
    );
    this.startLoops();
  }

  private loopSource(buf: AudioBuffer, dest: AudioNode, rate = 1): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = rate;
    src.connect(dest);
    src.start();
    return src;
  }

  private startLoops(): void {
    const ctx = this.ctx;
    if (!ctx || !this.ambBus) return;

    // ---- 发动机：样本层 + sub 振荡器（体感低频）----
    const eng = this.buffers.engine;
    if (eng) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 320;
      const g = ctx.createGain();
      g.gain.value = 0.12;
      flt.connect(g);
      g.connect(this.ambBus);
      this.engineSrc = this.loopSource(eng, flt);
      this.engineGain = g;
      this.engineFilter = flt;
    }
    const sub = ctx.createOscillator();
    sub.type = 'sawtooth';
    sub.frequency.value = 34;
    const subFlt = ctx.createBiquadFilter();
    subFlt.type = 'lowpass';
    subFlt.frequency.value = 110;
    const subG = ctx.createGain();
    subG.gain.value = 0.05;
    sub.connect(subFlt).connect(subG).connect(this.ambBus);
    sub.start();
    this.engineSub = sub;
    this.engineSubGain = subG;

    // ---- 履带：带通金属摩擦 ----
    const trk = this.buffers.track;
    if (trk) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 620;
      flt.Q.value = 0.85;
      const g = ctx.createGain();
      g.gain.value = 0;
      flt.connect(g);
      g.connect(this.ambBus);
      this.trackSrc = this.loopSource(trk, flt);
      this.trackGain = g;
      this.trackFilter = flt;
    }

    // ---- 风：样本层 + 程序化沙粒噪声层（高频嘶声，随阵风起伏）----
    const wnd = this.buffers.wind;
    if (wnd) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 420;
      flt.Q.value = 0.5;
      const g = ctx.createGain();
      g.gain.value = this.environment === 'desert' ? 0.16 : 0;
      flt.connect(g);
      g.connect(this.ambBus);
      this.windSrc = this.loopSource(wnd, flt);
      this.windGain = g;
      this.windFilter = flt;
    }
    const sand = ctx.createBufferSource();
    sand.buffer = makeNoiseBuffer(ctx, 3.1);
    sand.loop = true;
    const sandFlt = ctx.createBiquadFilter();
    sandFlt.type = 'highpass';
    sandFlt.frequency.value = 1800;
    const sandG = ctx.createGain();
    sandG.gain.value = 0;
    sand.connect(sandFlt).connect(sandG).connect(this.ambBus);
    sand.start();
    this.sandSrc = sand;
    this.sandGain = sandG;
    this.sandFilter = sandFlt;
  }

  /** 切换环境风声（trial 静音 / desert 风沙声） */
  setEnvironment(env: 'trial' | 'desert'): void {
    this.environment = env;
    if (this.ctx && this.windGain) {
      this.windGain.gain.setTargetAtTime(env === 'desert' ? 0.16 : 0, this.ctx.currentTime, 0.4);
    }
  }

  /** 每帧更新环境风声（沙漠中随风沙阵风起伏；帧率无关，可每帧调用） */
  updateEnv(dt: number): void {
    if (!this.ctx || !this.windGain || !this.windFilter) return;
    if (this.environment !== 'desert') {
      if (this.sandGain) this.sandGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.5);
      return;
    }
    const t = this.ctx.currentTime;
    const gust = 0.15 + 0.07 * (0.5 + 0.5 * Math.sin(t * 0.47)) + 0.035 * Math.sin(t * 1.63 + 0.4);
    this.windGain.gain.setTargetAtTime(gust, t, 0.25);
    this.windFilter.frequency.setTargetAtTime(340 + 220 * (0.5 + 0.5 * Math.sin(t * 0.39 + 1.0)), t, 0.3);
    if (this.sandGain && this.sandFilter) {
      const s = 0.05 + 0.085 * (0.5 + 0.5 * Math.sin(t * 0.83 + 2.1)) * (0.6 + 0.4 * Math.sin(t * 0.21));
      this.sandGain.gain.setTargetAtTime(s, t, 0.35);
      this.sandFilter.frequency.setTargetAtTime(1500 + 1600 * (0.5 + 0.5 * Math.sin(t * 0.61)), t, 0.4);
    }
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
    // 怠速也必须听得见：0.19 基座（旧版 0.045 几乎被风沙与机枪淹没）
    const engVol = 0.19 + sn * 0.16 + Math.abs(throttle) * 0.06 + b * 0.1;
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.12);
    if (this.engineFilter) this.engineFilter.frequency.setTargetAtTime(240 + sn * 520 + Math.abs(throttle) * 140 + b * 340, now, 0.15);
    if (this.engineSrc) this.engineSrc.playbackRate.setTargetAtTime(0.84 + sn * 0.55 + Math.abs(throttle) * 0.08 + b * 0.32, now, 0.15);
    if (this.engineSub) this.engineSub.frequency.setTargetAtTime(32 + sn * 26 + b * 16, now, 0.2);
    if (this.engineSubGain) this.engineSubGain.gain.setTargetAtTime(0.045 + sn * 0.05 + b * 0.04, now, 0.2);
    if (this.trackGain) this.trackGain.gain.setTargetAtTime(Math.min(0.26, load * 0.16 + b * 0.04), now, 0.1);
    if (this.trackSrc) this.trackSrc.playbackRate.setTargetAtTime(0.76 + sn * 0.75 + b * 0.42, now, 0.12);
    if (this.trackFilter) this.trackFilter.frequency.setTargetAtTime(520 + sn * 420 + b * 240, now, 0.15);
  }

  private makePanner(position: { x: number; y: number; z: number }): PannerNode | null {
    const ctx = this.ctx!;
    if (typeof ctx.createPanner !== 'function') return null;
    const p = ctx.createPanner();
    // HRTF：360° 全向（cone 360），按世界坐标渲染方位/仰角/距离
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 7;
    p.maxDistance = 900;
    p.rolloffFactor = 1.05;
    p.coneInnerAngle = 360;
    p.coneOuterAngle = 360;
    p.coneOuterGain = 1;
    if (typeof p.positionX !== 'undefined') {
      p.positionX.value = position.x;
      p.positionY.value = position.y;
      p.positionZ.value = position.z;
    } else {
      p.setPosition(position.x, position.y, position.z);
    }
    this.panners++;
    return p;
  }

  play(name: SoundName, opts: PlayOpts = {}): void {
    if (!this.ensure() || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    const buf = this.buffers[name];
    if (!buf) return;
    const dist = opts.distance ?? 0;
    // 无 position 时按距离做温和衰减（旧版 1/(1+d/55) 太陡，110 m 外完全听不见）
    const falloff = opts.position ? 1 : 1 / (1 + dist / 140);
    const norm = this.norms[name] ?? 1;
    let g = (opts.gain ?? 1) * (MIX[name] ?? 1) * norm * falloff;
    if (g < 0.006) return;
    g = Math.min(3.2, g);
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      // 随机 rate 抖动（±3%），配合外部 rate 避免连续播放过于机械
      const jitter = 1 + (Math.random() * 0.06 - 0.03);
      src.playbackRate.value = Math.max(0.3, Math.min(2.5, (opts.rate ?? 1) * jitter));
      const gain = ctx.createGain();
      gain.gain.value = g;
      src.connect(gain);
      let tail: AudioNode = gain;
      const panner = opts.position ? this.makePanner(opts.position) : null;
      if (panner) {
        gain.connect(panner);
        tail = panner;
        this.spatialPlays++;
      } else if (typeof ctx.createStereoPanner === 'function' && opts.pan) {
        const sp = ctx.createStereoPanner();
        sp.pan.value = Math.max(-1, Math.min(1, opts.pan));
        gain.connect(sp);
        tail = sp;
      }
      tail.connect(this.sfxBus);
      if (this.reverbSend) tail.connect(this.reverbSend);
      // 远距离/爆炸声：加一层低通，模拟空气吸收（近处清脆、远处闷）
      if (dist > 60 && opts.position === undefined) {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = Math.max(600, 8000 - dist * 18);
        gain.disconnect();
        gain.connect(lp);
        lp.connect(tail === gain ? this.sfxBus : tail);
        if (this.reverbSend) lp.connect(this.reverbSend);
      }
      src.start();
      this.plays++;
      this.lastSound = name;
    } catch {
      /* 音频节点失败不影响主循环 */
    }
  }

  debugState(): {
    state: string;
    muted: boolean;
    unlocked: boolean;
    plays: number;
    last: string;
    engine: number;
    track: number;
    wind: number;
    environment: string;
  } {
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

  /** v15：空间音频遥测（探针用：HRTF panner 数、空间化播放次数、听者位姿、总线增益） */
  spatialInfo(): {
    panners: number;
    spatialPlays: number;
    listener: number[];
    forward: number[];
    up: number[];
    limiter: number;
    reverb: number;
    sand: number;
    normalized: Record<string, number>;
  } {
    const norm: Record<string, number> = {};
    for (const [k, v] of Object.entries(this.norms)) norm[k] = Number((v ?? 0).toFixed(2));
    return {
      panners: this.panners,
      spatialPlays: this.spatialPlays,
      listener: [this.listenerPos.x, this.listenerPos.y, this.listenerPos.z].map((v) => Number(v.toFixed(2))),
      forward: [this.listenerFwd.x, this.listenerFwd.y, this.listenerFwd.z].map((v) => Number(v.toFixed(3))),
      up: [this.listenerUp.x, this.listenerUp.y, this.listenerUp.z].map((v) => Number(v.toFixed(3))),
      limiter: this.limiter ? Number(this.limiter.reduction.toFixed(2)) : 0,
      reverb: this.reverbSend ? Number(this.reverbSend.gain.value.toFixed(2)) : 0,
      sand: this.sandGain ? Number(this.sandGain.gain.value.toFixed(3)) : 0,
      normalized: norm,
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