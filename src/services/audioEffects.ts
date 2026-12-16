export type SoundEffectId =
  | "off"
  | "vocal"
  | "surround"
  | "hall"
  | "hifi"
  | "live"
  | "car_bass"
  | "soft";

export interface SoundEffectPreset {
  id: SoundEffectId;
  name: string;
  shortName: string;
  desc: string;
  badge: string;
  /** 6-band EQ gains in dB: [60Hz, 230Hz, 910Hz, 3.2kHz, 8kHz, 14kHz] */
  eqDb: [number, number, number, number, number, number];
  /** Pre-amp gain in dB to prevent clipping when boosting */
  preGainDb: number;
  /** Reverb mix 0..1 */
  reverbWet: number;
  /** Reverb decay duration in seconds */
  reverbDecay: number;
  /** Stereo widen / 3D surround amount 0..1 */
  surroundAmount: number;
}

export const EQ_FREQUENCIES = [60, 230, 910, 3200, 8000, 14000] as const;

export const SOUND_EFFECTS: SoundEffectPreset[] = [
  {
    id: "off",
    name: "原声直出",
    shortName: "原声",
    desc: "关闭音效渲染，忠实还原音源原始音质",
    badge: "FLAT",
    eqDb: [0, 0, 0, 0, 0, 0],
    preGainDb: 0,
    reverbWet: 0,
    reverbDecay: 0,
    surroundAmount: 0,
  },
  {
    id: "vocal",
    name: "纯净人声",
    shortName: "人声",
    desc: "削弱低频轰鸣，中高频人声清澈贴耳",
    badge: "VOCAL",
    eqDb: [-3.5, -1.5, 3.2, 4.6, 1.8, -1.0],
    preGainDb: -1.5,
    reverbWet: 0.06,
    reverbDecay: 0.55,
    surroundAmount: 0.1,
  },
  {
    id: "surround",
    name: "3D 环绕声",
    shortName: "环绕",
    desc: "立体声场拓宽与环绕空间感，沉浸包裹",
    badge: "3D",
    eqDb: [2.5, 0.5, -0.5, 1.8, 3.2, 3.8],
    preGainDb: -2.0,
    reverbWet: 0.22,
    reverbDecay: 1.0,
    surroundAmount: 0.85,
  },
  {
    id: "hall",
    name: "音乐厅",
    shortName: "音乐厅",
    desc: "宏大交响大厅自然混响，声场深邃温暖",
    badge: "HALL",
    eqDb: [2.2, 1.8, 0.4, 0.6, 1.6, 1.0],
    preGainDb: -2.2,
    reverbWet: 0.42,
    reverbDecay: 2.15,
    surroundAmount: 0.45,
  },
  {
    id: "hifi",
    name: "高保真 Hi-Fi",
    shortName: "Hi-Fi",
    desc: "低频扎实有弹性，高频空气感细节更清晰",
    badge: "HI-FI",
    eqDb: [3.2, 1.2, -0.4, 1.6, 3.6, 4.4],
    preGainDb: -2.0,
    reverbWet: 0.04,
    reverbDecay: 0.45,
    surroundAmount: 0.2,
  },
  {
    id: "live",
    name: "LIVE 现场",
    shortName: "LIVE",
    desc: "还原演唱会热烈氛围，鼓点与人声临场感拉满",
    badge: "LIVE",
    eqDb: [3.6, 1.4, 1.6, 3.0, 2.8, 2.2],
    preGainDb: -2.2,
    reverbWet: 0.3,
    reverbDecay: 1.25,
    surroundAmount: 0.55,
  },
  {
    id: "car_bass",
    name: "车载超重低音",
    shortName: "重低音",
    desc: "针对行车胎噪与车门音响优化，低频澎湃带感",
    badge: "BASS",
    eqDb: [6.2, 3.6, 0.2, 1.6, 2.4, 2.6],
    preGainDb: -3.2,
    reverbWet: 0.05,
    reverbDecay: 0.5,
    surroundAmount: 0.35,
  },
  {
    id: "soft",
    name: "舒缓轻音乐",
    shortName: "舒缓",
    desc: "柔和耐听、抚平高频毛刺，适合深夜驾驶久听",
    badge: "SOFT",
    eqDb: [1.5, 2.0, 0.8, -1.2, -2.5, -3.5],
    preGainDb: -1.0,
    reverbWet: 0.16,
    reverbDecay: 1.1,
    surroundAmount: 0.2,
  },
];

export function isValidSoundEffectId(v: string | null | undefined): v is SoundEffectId {
  return SOUND_EFFECTS.some((s) => s.id === v);
}

export function getSoundEffectPreset(id: SoundEffectId): SoundEffectPreset {
  return SOUND_EFFECTS.find((s) => s.id === id) || SOUND_EFFECTS[0];
}

// ---- Web Audio API Real-Time DSP Engine (for macOS Desktop / WebView <audio>) ----

interface DspGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  preGain: GainNode;
  filters: BiquadFilterNode[];
  dryGain: GainNode;
  wetGain: GainNode;
  convolver: ConvolverNode;
  surroundGain: GainNode;
  surroundDelayL: DelayNode;
  surroundDelayR: DelayNode;
  surroundInvert: GainNode;
  limiter: DynamicsCompressorNode;
  analyser: AnalyserNode;
  lastIrKey: string;
}

let activeGraph: DspGraph | null = null;
let boundAudioElement: HTMLAudioElement | null = null;
let currentAppliedEffect: SoundEffectId = "off";

function buildProceduralImpulseResponse(
  ctx: AudioContext,
  durationSec: number,
  decayRate = 2.6
): AudioBuffer {
  const safeDur = Math.max(0.2, Math.min(3.0, durationSec));
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * safeDur);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lpState = 0;
    // Slight L/R decorrelation for natural stereo room width
    const preDelay = Math.floor(sampleRate * (ch === 0 ? 0.014 : 0.021));
    for (let i = 0; i < length; i++) {
      if (i < preDelay) {
        data[i] = 0;
        continue;
      }
      const t = (i - preDelay) / Math.max(1, length - preDelay);
      const env = Math.pow(1 - t, decayRate);
      // Warm one-pole low-pass filtered noise (prevents harsh metallic reverb tail)
      const white = Math.random() * 2 - 1;
      lpState = lpState * 0.62 + white * 0.38;
      data[i] = lpState * env * 0.55;
    }
  }
  return buffer;
}

function ensureWebAudioGraph(audioEl: HTMLAudioElement): DspGraph | null {
  if (activeGraph && boundAudioElement === audioEl) {
    return activeGraph;
  }
  if (activeGraph && boundAudioElement !== audioEl) {
    try {
      activeGraph.ctx.close().catch(() => {});
    } catch {
      // ignore
    }
    activeGraph = null;
    boundAudioElement = null;
  }
  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) return null;

  try {
    const ctx = new AudioCtxCtor();
    const source = ctx.createMediaElementSource(audioEl);
    const preGain = ctx.createGain();
    preGain.gain.value = 1.0;

    // 6-band EQ filter bank
    const filters: BiquadFilterNode[] = EQ_FREQUENCIES.map((freq, idx) => {
      const f = ctx.createBiquadFilter();
      f.frequency.value = freq;
      if (idx === 0) {
        f.type = "lowshelf";
      } else if (idx === EQ_FREQUENCIES.length - 1) {
        f.type = "highshelf";
      } else {
        f.type = "peaking";
        f.Q.value = 1.15;
      }
      f.gain.value = 0;
      return f;
    });

    // Wire source -> preGain -> EQ chain
    source.connect(preGain);
    let head: AudioNode = preGain;
    for (const f of filters) {
      head.connect(f);
      head = f;
    }

    // Dry path
    const dryGain = ctx.createGain();
    dryGain.gain.value = 1.0;

    // Wet reverb path
    const convolver = ctx.createConvolver();
    convolver.buffer = buildProceduralImpulseResponse(ctx, 1.0, 2.5);
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0;

    // Stereo surround widener path (subtle Haas cross-channel micro-delay)
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const surroundDelayL = ctx.createDelay(0.05);
    const surroundDelayR = ctx.createDelay(0.05);
    surroundDelayL.delayTime.value = 0.011;
    surroundDelayR.delayTime.value = 0.017;
    const surroundInvert = ctx.createGain();
    surroundInvert.gain.value = -0.65;
    const surroundGain = ctx.createGain();
    surroundGain.gain.value = 0;

    // Cross-feed delayed inverted side signal for wide 3D stage
    head.connect(splitter);
    splitter.connect(surroundDelayL, 1); // R -> delayed L
    splitter.connect(surroundDelayR, 0); // L -> delayed R
    surroundDelayL.connect(surroundInvert);
    surroundInvert.connect(merger, 0, 0);
    surroundDelayR.connect(merger, 0, 1);
    merger.connect(surroundGain);

    // Gentle output safety limiter to guarantee zero clipping
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.0;
    limiter.knee.value = 12;
    limiter.ratio.value = 4.0;
    limiter.attack.value = 0.006;
    limiter.release.value = 0.14;

    head.connect(dryGain);
    head.connect(convolver);
    convolver.connect(wetGain);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;

    dryGain.connect(limiter);
    wetGain.connect(limiter);
    surroundGain.connect(limiter);
    limiter.connect(analyser);
    analyser.connect(ctx.destination);

    activeGraph = {
      ctx,
      source,
      preGain,
      filters,
      dryGain,
      wetGain,
      convolver,
      surroundGain,
      surroundDelayL,
      surroundDelayR,
      surroundInvert,
      limiter,
      analyser,
      lastIrKey: "1.0",
    };
    boundAudioElement = audioEl;
    return activeGraph;
  } catch (err) {
    console.warn("Web Audio DSP 初始化失败，回退原生直出:", err);
    return null;
  }
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Applies a sound effect preset to the desktop HTMLAudioElement via Web Audio API.
 * Lazy-initializes AudioContext only when a non-"off" effect is first activated.
 */
export function applyWebAudioEffect(audioEl: HTMLAudioElement | null, effectId: SoundEffectId): void {
  currentAppliedEffect = effectId;
  if (!audioEl) return;
  if (audioEl.src && audioEl.src.includes("/hls/")) {
    return;
  }

  // Stay 100% bypassed with zero Web Audio overhead if user never turned on an effect
  if (effectId === "off" && !activeGraph) {
    return;
  }

  const graph = ensureWebAudioGraph(audioEl);
  if (!graph) return;

  if (graph.ctx.state === "suspended") {
    graph.ctx.resume().catch(() => {});
  }

  const preset = getSoundEffectPreset(effectId);
  const now = graph.ctx.currentTime;

  graph.preGain.gain.setTargetAtTime(dbToLinear(preset.preGainDb), now, 0.04);

  preset.eqDb.forEach((db, idx) => {
    const filter = graph.filters[idx];
    if (filter) {
      filter.gain.setTargetAtTime(db, now, 0.04);
    }
  });

  // Update impulse response buffer if reverb decay changed significantly
  if (preset.reverbWet > 0.01 && preset.reverbDecay > 0.1) {
    const irKey = preset.reverbDecay.toFixed(2);
    if (graph.lastIrKey !== irKey) {
      graph.convolver.buffer = buildProceduralImpulseResponse(
        graph.ctx,
        preset.reverbDecay,
        preset.id === "hall" ? 2.1 : 2.9
      );
      graph.lastIrKey = irKey;
    }
  }

  // Keep overall loudness balanced between dry, reverb wet, and surround width
  const dryLevel = 1.0 - preset.reverbWet * 0.25;
  graph.dryGain.gain.setTargetAtTime(dryLevel, now, 0.05);
  graph.wetGain.gain.setTargetAtTime(preset.reverbWet * 0.72, now, 0.05);
  graph.surroundGain.gain.setTargetAtTime(preset.surroundAmount * 0.36, now, 0.05);
}

export function teardownWebAudioGraph(): void {
  if (activeGraph) {
    try {
      activeGraph.ctx.close().catch(() => {});
    } catch {
      // ignore
    }
    activeGraph = null;
    boundAudioElement = null;
  }
}

export function unlockWebAudioOnGesture(): void {
  if (activeGraph && activeGraph.ctx.state === "suspended") {
    activeGraph.ctx.resume().catch(() => {});
  }
}

export function resumeWebAudioIfActive(audioEl: HTMLAudioElement | null): void {
  if (audioEl?.src && audioEl.src.includes("/hls/")) {
    return;
  }
  if (currentAppliedEffect !== "off" && audioEl && !activeGraph) {
    applyWebAudioEffect(audioEl, currentAppliedEffect);
    return;
  }
  if (activeGraph && activeGraph.ctx.state === "suspended") {
    activeGraph.ctx.resume().catch(() => {});
  }
}

export interface LiveAudioFrame {
  active: boolean;
  energy: number;
  bass: number;
  mid: number;
  high: number;
}

/**
 * Samples real-time FFT spectrum from the active Web Audio DSP graph when available.
 * Never attaches Web Audio nodes on its own (keeps macOS WKWebView HLS & native paths 100% safe).
 */
export function sampleLiveAudioVisualizer(outBins: Uint8Array): LiveAudioFrame {
  if (!activeGraph || activeGraph.ctx.state !== "running") {
    return { active: false, energy: 0, bass: 0, mid: 0, high: 0 };
  }
  const analyser = activeGraph.analyser;
  const count = Math.min(outBins.length, analyser.frequencyBinCount);
  if (count <= 0) {
    return { active: false, energy: 0, bass: 0, mid: 0, high: 0 };
  }
  const view =
    count === outBins.length ? outBins : outBins.subarray(0, count);
  analyser.getByteFrequencyData(view as Uint8Array<ArrayBuffer>);

  let bassSum = 0;
  let midSum = 0;
  let highSum = 0;
  const bassEnd = Math.min(6, count);
  const midEnd = Math.min(20, count);
  const highEnd = Math.min(48, count);

  for (let i = 0; i < bassEnd; i++) bassSum += view[i];
  for (let i = bassEnd; i < midEnd; i++) midSum += view[i];
  for (let i = midEnd; i < highEnd; i++) highSum += view[i];

  const bass = bassEnd > 0 ? bassSum / (bassEnd * 255) : 0;
  const mid = midEnd > bassEnd ? midSum / ((midEnd - bassEnd) * 255) : 0;
  const high = highEnd > midEnd ? highSum / ((highEnd - midEnd) * 255) : 0;
  const energy = Math.min(1, bass * 0.52 + mid * 0.34 + high * 0.14);

  return { active: true, energy, bass, mid, high };
}
