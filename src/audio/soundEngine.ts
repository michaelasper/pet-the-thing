import { clamp } from '../core/math';
import type { PokemonSpec } from '../core/types';
import type { ElectricCrackleEvent } from '../physics/electric';

export interface SoundFrameInput {
  spec: PokemonSpec;
  activeStroke: boolean;
  strokingTail: boolean;
  pressure: number;
  speed: number;
  comfort: number;
  airflow: number;
  staticCharge: number;
  trillTriggered: boolean;
  crackles: readonly ElectricCrackleEvent[];
}

function createCrossfadedPinkNoiseBuffer(ctx: AudioContext, seconds = 5): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * seconds);
  const fadeSamples = Math.floor(sampleRate * 0.25);
  const rawLen = length + fadeSamples;
  const raw = new Float32Array(rawLen);

  // Paul Kellet refined pink noise filter
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < rawLen; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
    b6 = white * 0.115926;
    raw[i] = clamp(pink, -0.95, 0.95);
  }

  // Equal-power crossfade tail into head for click-free seamless looping
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const out = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    if (i < fadeSamples) {
      const t = i / fadeSamples;
      const wHead = Math.sin(t * Math.PI * 0.5);
      const wTail = Math.cos(t * Math.PI * 0.5);
      out[i] = (raw[i] ?? 0) * wHead + (raw[length + i] ?? 0) * wTail;
    } else {
      out[i] = raw[i] ?? 0;
    }
  }
  return buffer;
}

function createShortWhiteNoiseBuffer(ctx: AudioContext, seconds = 0.08): AudioBuffer {
  const length = Math.max(256, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private foleySource: AudioBufferSourceNode | null = null;
  private foleyFilter: BiquadFilterNode | null = null;
  private foleyGain: GainNode | null = null;
  private purrLfo: OscillatorNode | null = null;
  private purrMasterGain: GainNode | null = null;
  private humOsc: OscillatorNode | null = null;
  private harmonicOsc: OscillatorNode | null = null;
  private humGain: GainNode | null = null;
  private coronaGain: GainNode | null = null;
  private snapNoiseBuffer: AudioBuffer | null = null;

  private enabled = false;
  private toggling = false;
  private resumeHookAttached = false;
  private driftPhase = 0;
  private lastCrackleTime = 0;

  private static readonly RESUME_EVENTS = [
    'pointerdown',
    'pointerup',
    'click',
    'keydown',
  ] as const;

  private readonly onVisibilityChange = () => {
    this.syncVisibility();
  };

  private reattachGestureResumeIfNeeded(): void {
    if (
      this.enabled &&
      !document.hidden &&
      this.ctx &&
      (this.ctx.state as string) !== 'running'
    ) {
      this.attachGestureResume();
    }
  }

  private readonly onGestureResume = () => {
    this.detachGestureResume();
    if (!this.enabled || document.hidden || !this.ctx) return;
    void this.ctx.resume().then(() => {
      this.restoreMasterGainIfRunning();
      this.reattachGestureResumeIfNeeded();
    }).catch(() => {
      this.reattachGestureResumeIfNeeded();
    });
  };

  private readonly onAudioStateChange = () => {
    if (!this.ctx || !this.masterGain) return;
    const state = this.ctx.state as string;
    if (state === 'running') {
      this.detachGestureResume();
      this.restoreMasterGainIfRunning();
    } else if (
      (state === 'suspended' || state === 'interrupted') &&
      this.enabled &&
      !document.hidden
    ) {
      this.attachGestureResume();
    }
  };

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  private attachGestureResume(): void {
    if (this.resumeHookAttached || typeof window === 'undefined') return;
    this.resumeHookAttached = true;
    for (const type of SoundEngine.RESUME_EVENTS) {
      window.addEventListener(type, this.onGestureResume, { once: true, capture: true });
    }
  }

  private detachGestureResume(): void {
    if (!this.resumeHookAttached || typeof window === 'undefined') return;
    this.resumeHookAttached = false;
    for (const type of SoundEngine.RESUME_EVENTS) {
      window.removeEventListener(type, this.onGestureResume, { capture: true });
    }
  }

  private restoreMasterGainIfRunning(): void {
    if (!this.ctx || !this.masterGain) return;
    if (this.enabled && !document.hidden && this.ctx.state === 'running') {
      this.masterGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.04);
    }
  }

  private syncVisibility(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (document.hidden) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.025);
      return;
    }

    if (!this.enabled) return;

    const state = this.ctx.state as string;
    if (state === 'running') {
      this.masterGain.gain.setTargetAtTime(1, now, 0.04);
    } else if (state === 'suspended' || state === 'interrupted') {
      this.attachGestureResume();
      void this.ctx.resume().then(() => {
        this.restoreMasterGainIfRunning();
      }).catch(() => {});
    }
  }

  private initGraph(spec: PokemonSpec): boolean {
    if (this.ctx) return true;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0, now);
    masterGain.connect(ctx.destination);

    const pinkBuf = createCrossfadedPinkNoiseBuffer(ctx, 5);
    this.snapNoiseBuffer = createShortWhiteNoiseBuffer(ctx, 0.06);

    // 1. Surface Petting Foley layer
    const foleySource = ctx.createBufferSource();
    foleySource.buffer = pinkBuf;
    foleySource.loop = true;

    const foleyFilter = ctx.createBiquadFilter();
    foleyFilter.type = 'bandpass';
    foleyFilter.frequency.setValueAtTime(spec.audio.foleyCutoff, now);
    foleyFilter.Q.setValueAtTime(spec.audio.foleyQ, now);

    const foleyGain = ctx.createGain();
    foleyGain.gain.setValueAtTime(0, now);

    foleySource.connect(foleyFilter);
    foleyFilter.connect(foleyGain);
    foleyGain.connect(masterGain);
    foleySource.start(now);

    // 2. Low-passed (~260 Hz) pulsed pink-noise sub-purr
    const purrSource = ctx.createBufferSource();
    purrSource.buffer = pinkBuf;
    purrSource.loop = true;

    const purrLowpass = ctx.createBiquadFilter();
    purrLowpass.type = 'lowpass';
    purrLowpass.frequency.setValueAtTime(260, now);
    purrLowpass.Q.setValueAtTime(0.8, now);

    const purrPulseGain = ctx.createGain();
    purrPulseGain.gain.setValueAtTime(0.55, now);

    const purrLfo = ctx.createOscillator();
    purrLfo.type = 'sine';
    purrLfo.frequency.setValueAtTime(spec.audio.purrPulseHz, now);

    const purrLfoDepth = ctx.createGain();
    purrLfoDepth.gain.setValueAtTime(0.42, now);

    const purrMasterGain = ctx.createGain();
    purrMasterGain.gain.setValueAtTime(0, now);

    purrSource.connect(purrLowpass);
    purrLowpass.connect(purrPulseGain);
    purrLfo.connect(purrLfoDepth);
    purrLfoDepth.connect(purrPulseGain.gain);
    purrPulseGain.connect(purrMasterGain);
    purrMasterGain.connect(masterGain);

    purrSource.start(now);
    purrLfo.start(now);

    // Subtle breathy harmonic hum (<= 0.14 peak)
    const humOsc = ctx.createOscillator();
    humOsc.type = 'sine';
    humOsc.frequency.setValueAtTime(spec.audio.humFreq, now);

    const harmonicOsc = ctx.createOscillator();
    harmonicOsc.type = 'triangle';
    harmonicOsc.frequency.setValueAtTime(spec.audio.humFreq * spec.audio.harmonicRatio, now);

    const harmonicTrim = ctx.createGain();
    harmonicTrim.gain.setValueAtTime(0.3, now);

    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.setValueAtTime(520, now);

    const humGain = ctx.createGain();
    humGain.gain.setValueAtTime(0, now);

    humOsc.connect(humFilter);
    harmonicOsc.connect(harmonicTrim);
    harmonicTrim.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(masterGain);

    humOsc.start(now);
    harmonicOsc.start(now);

    // 3. Pikachu Electric Corona Shimmer (warm filtered 120Hz + 240Hz bed <= 0.035 peak)
    const coronaOsc1 = ctx.createOscillator();
    coronaOsc1.type = 'triangle';
    coronaOsc1.frequency.setValueAtTime(120, now);

    const coronaOsc2 = ctx.createOscillator();
    coronaOsc2.type = 'sine';
    coronaOsc2.frequency.setValueAtTime(240, now);

    const coronaFilter = ctx.createBiquadFilter();
    coronaFilter.type = 'bandpass';
    coronaFilter.frequency.setValueAtTime(340, now);
    coronaFilter.Q.setValueAtTime(1.4, now);

    const coronaGain = ctx.createGain();
    coronaGain.gain.setValueAtTime(0, now);

    coronaOsc1.connect(coronaFilter);
    coronaOsc2.connect(coronaFilter);
    coronaFilter.connect(coronaGain);
    coronaGain.connect(masterGain);

    coronaOsc1.start(now);
    coronaOsc2.start(now);

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.foleySource = foleySource;
    this.foleyFilter = foleyFilter;
    this.foleyGain = foleyGain;
    this.purrLfo = purrLfo;
    this.purrMasterGain = purrMasterGain;
    this.humOsc = humOsc;
    this.harmonicOsc = harmonicOsc;
    this.humGain = humGain;
    this.coronaGain = coronaGain;
    ctx.addEventListener?.('statechange', this.onAudioStateChange);

    return true;
  }

  async toggle(spec: PokemonSpec): Promise<boolean> {
    if (this.toggling) return this.enabled;
    this.toggling = true;
    try {
      if (!this.enabled) {
        if (!this.initGraph(spec) || !this.ctx || !this.masterGain) {
          return false;
        }
        await this.ctx.resume();
        this.enabled = true;
        this.restoreMasterGainIfRunning();
      } else {
        this.enabled = false;
        this.detachGestureResume();
        if (this.ctx && this.masterGain) {
          this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
        }
      }
      return this.enabled;
    } catch {
      return this.enabled;
    } finally {
      this.toggling = false;
    }
  }

  private triggerHappyTrill(spec: PokemonSpec): void {
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const base = spec.audio.chirpFreq;
    osc.frequency.setValueAtTime(base * 0.94, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.18, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(base * 1.04, now + 0.18);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.048, now + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.21);
  }

  /**
   * Procedural dynamic electrostatic crackle & spark snap burst for Pikachu:
   * short (3-14ms) high-passed (2.4-6.5 kHz) noise snap + resonant spark pop (3.0-5.8 kHz).
   */
  private triggerElectricCrackle(ev: ElectricCrackleEvent): void {
    if (!this.ctx || !this.masterGain || !this.snapNoiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    if (now - this.lastCrackleTime < 0.028) return;
    this.lastCrackleTime = now;

    const jitter = ev.pitchJitter;
    const snapDur = 0.004 + jitter * 0.01; // 4..14ms
    const vol = clamp((0.032 + ev.intensity * 0.072) * (ev.nearTail ? 1.15 : 0.85), 0.025, 0.11);

    // 1. Crisp high-passed filtered noise snap
    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = this.snapNoiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2400 + jitter * 4100, now);
    hp.Q.setValueAtTime(1.8 + jitter * 2.2, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(vol, now + 0.0015);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + snapDur);

    noiseSrc.connect(hp);
    hp.connect(nGain);
    nGain.connect(this.masterGain);
    noiseSrc.onended = () => {
      noiseSrc.disconnect();
      hp.disconnect();
      nGain.disconnect();
    };
    noiseSrc.start(now);
    noiseSrc.stop(now + snapDur + 0.004);

    // 2. Tiny resonant spark pop ping
    const ping = this.ctx.createOscillator();
    ping.type = 'sine';
    const pingFreq = 3000 + jitter * 2800;
    ping.frequency.setValueAtTime(pingFreq, now);
    ping.frequency.exponentialRampToValueAtTime(pingFreq * 0.52, now + 0.016);

    const pGain = this.ctx.createGain();
    pGain.gain.setValueAtTime(0.0001, now);
    pGain.gain.linearRampToValueAtTime(vol * 0.42, now + 0.001);
    pGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

    ping.connect(pGain);
    pGain.connect(this.masterGain);
    ping.onended = () => {
      ping.disconnect();
      pGain.disconnect();
    };
    ping.start(now);
    ping.stop(now + 0.02);
  }

  update(dt: number, input: SoundFrameInput): void {
    if (!this.enabled || !this.ctx || !this.masterGain || document.hidden) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const { spec } = input;
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    const safeSpeed = Number.isFinite(input.speed) ? Math.max(0, input.speed) : 0;
    const safePressure = Number.isFinite(input.pressure) ? clamp(input.pressure, 0, 1) : 0;
    const safeComfort = Number.isFinite(input.comfort) ? clamp(input.comfort, 0, 1) : 0;
    const safeAirflow = Number.isFinite(input.airflow) ? clamp(input.airflow, 0, 1) : 0.5;
    const safeStaticCharge = Number.isFinite(input.staticCharge)
      ? clamp(input.staticCharge, 0, 1)
      : 0;

    this.driftPhase = (this.driftPhase + safeDt * 0.45) % (Math.PI * 2);
    const drift = 1 + Math.sin(this.driftPhase) * 0.012;

    // 1. Surface petting foley (silences smoothly when stationary)
    const speedNorm = input.activeStroke ? clamp(safeSpeed / 0.35, 0, 1) : 0;
    const foleyTarget = speedNorm * safePressure * 0.24;
    this.foleyGain?.gain.setTargetAtTime(foleyTarget, now, 0.045);
    this.foleyFilter?.frequency.setTargetAtTime(
      spec.audio.foleyCutoff * (0.85 + speedNorm * 0.4),
      now,
      0.06
    );
    this.foleyFilter?.Q.setTargetAtTime(spec.audio.foleyQ, now, 0.08);
    this.foleySource?.playbackRate.setTargetAtTime(0.88 + speedNorm * 0.28, now, 0.06);

    // 2. Warm sub-purr + soft drifted harmonic hum
    const purrTarget =
      safeComfort > 0.04
        ? clamp(safeComfort * 0.22 * (0.72 + 0.28 * safeAirflow), 0, 0.24)
        : 0;
    this.purrMasterGain?.gain.setTargetAtTime(purrTarget, now, 0.14);
    this.purrLfo?.frequency.setTargetAtTime(spec.audio.purrPulseHz, now, 0.12);

    const humTarget = clamp(safeComfort * 0.085, 0, 0.12);
    this.humGain?.gain.setTargetAtTime(humTarget, now, 0.16);
    this.humOsc?.frequency.setTargetAtTime(spec.audio.humFreq * drift, now, 0.12);
    this.harmonicOsc?.frequency.setTargetAtTime(
      spec.audio.humFreq * spec.audio.harmonicRatio * drift,
      now,
      0.12
    );

    if (input.trillTriggered) {
      this.triggerHappyTrill(spec);
    }

    // 3. Pikachu dynamic electric static crackles & corona shimmer
    if (spec.audio.hasElectricStatic) {
      const activeMotion = input.activeStroke && safeSpeed > 0.015;
      const coronaTarget =
        activeMotion && input.strokingTail && safeStaticCharge > 0.45
          ? clamp((safeStaticCharge - 0.45) / 0.55, 0, 1) * speedNorm * 0.032
          : 0;
      this.coronaGain?.gain.setTargetAtTime(coronaTarget, now, 0.08);

      if (activeMotion) {
        for (const crackle of input.crackles) {
          this.triggerElectricCrackle(crackle);
        }
      }
    } else {
      this.coronaGain?.gain.setTargetAtTime(0, now, 0.05);
    }
  }

  dispose(): void {
    this.enabled = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.detachGestureResume();
    if (this.ctx) {
      this.ctx.removeEventListener?.('statechange', this.onAudioStateChange);
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.foleySource = null;
    this.foleyFilter = null;
    this.foleyGain = null;
    this.purrLfo = null;
    this.purrMasterGain = null;
    this.humOsc = null;
    this.harmonicOsc = null;
    this.humGain = null;
    this.coronaGain = null;
  }
}
