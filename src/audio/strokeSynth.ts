import { clamp, ROOM_ASPECT } from '../core/math';
import type { PokemonAudioProfile, PokemonSpec, Vec2 } from '../core/types';
import type { ElectricCrackleEvent } from '../physics/electric';
import type { SurfaceZone } from './surfaceZone';
import { TextureLayer, textures } from './texture';

export interface SoundFrameInput {
  spec: PokemonSpec;
  activeStroke: boolean;
  zone: SurfaceZone | null;
  scute: number | null;
  velocity: Vec2;
  pressure: number;
  speed: number;
  comfort: number;
  cheekProximity: number;
  staticCharge: number;
  trillTriggered: boolean;
  crackles: readonly ElectricCrackleEvent[];
}

function between(low: number, high: number): number {
  return low + Math.random() * (high - low);
}

function unit(value: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}

export class StrokeSynth {
  private readonly ctx: BaseAudioContext;
  private readonly mix: BiquadFilterNode;
  private readonly ceiling: WaveShaperNode;
  private readonly warmth: TextureLayer;
  private readonly grain: TextureLayer;
  private readonly noise: AudioBuffer;
  private readonly snap: AudioBuffer;
  private readonly cleanups = new Set<() => void>();
  private speed = 0;
  private direction: Vec2 | null = null;
  private scute: number | null = null;
  private nextAccent = 0;

  constructor(output: AudioNode) {
    const ctx = output.context;
    this.ctx = ctx;
    this.mix = ctx.createBiquadFilter();
    this.mix.type = 'lowpass';
    this.mix.frequency.value = Math.min(8400, ctx.sampleRate * 0.45);
    this.mix.Q.value = -3;
    this.ceiling = ctx.createWaveShaper();
    this.ceiling.curve = Float32Array.from({ length: 513 }, (_, i) => Math.tanh(i / 256 - 1));
    this.mix.connect(this.ceiling);
    this.ceiling.connect(output);
    this.warmth = new TextureLayer(this.mix, 'warmth');
    this.grain = new TextureLayer(this.mix, 'grain');
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = between(-1, 1);
    this.snap = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.01), ctx.sampleRate);
    const snap = this.snap.getChannelData(0);
    for (let i = 0; i < snap.length; i++) snap[i] = between(-0.55, 0.55);
    const peak = Math.round(ctx.sampleRate * 0.00014);
    snap[peak] = 1;
    snap[peak + 1] = -1;
  }

  private play(
    source: OscillatorNode | AudioBufferSourceNode, filter: BiquadFilterNode | null,
    at: number, duration: number, attack: number, level: number
  ): void {
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level, at + attack);
    env.gain.exponentialRampToValueAtTime(level * 0.012, at + duration * 0.94);
    env.gain.linearRampToValueAtTime(0, at + duration);
    source.connect(filter ?? env);
    filter?.connect(env);
    env.connect(this.mix);
    const disconnect = () => {
      source.onended = null;
      source.disconnect();
      filter?.disconnect();
      env.disconnect();
      this.cleanups.delete(disconnect);
    };
    this.cleanups.add(disconnect);
    source.onended = disconnect;
    if ('buffer' in source && source.buffer === this.noise) {
      source.start(at, Math.random() * (this.noise.duration - duration));
    } else {
      source.start(at);
    }
    source.stop(at + duration);
  }

  private burst(
    at: number, hz: number, duration: number, level: number,
    attack = duration * 0.14, type: 'bandpass' | 'highpass' = 'bandpass'
  ): void {
    const source = this.ctx.createBufferSource();
    const snap = type === 'highpass';
    source.buffer = snap ? this.snap : this.noise;
    if (snap) source.playbackRate.value = between(0.86, 1.18);
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = Math.min(hz, this.ctx.sampleRate * 0.45);
    filter.Q.value = snap ? -3 : between(0.85, 1.65);
    this.play(source, filter, at, duration, attack, level);
  }

  private knock(now: number, hz: number, duration: number, level: number): void {
    const mode = this.ctx.createOscillator();
    mode.frequency.value = hz * between(0.97, 1.03);
    this.play(mode, null, now, duration, 0.0014, level);
  }

  private voice(now: number, audio: PokemonAudioProfile): void {
    const pitch = between(0.96, 1.04);
    for (const note of audio.voice) {
      const [start, bend, end, duration] = note;
      const voice = this.ctx.createOscillator();
      voice.type = 'triangle';
      voice.frequency.setValueAtTime(start * pitch, now);
      voice.frequency.exponentialRampToValueAtTime(bend * pitch, now + duration * 0.46);
      voice.frequency.exponentialRampToValueAtTime(end * pitch, now + duration);
      const throat = this.ctx.createBiquadFilter();
      throat.type = 'lowpass';
      throat.frequency.value = audio.formantHz;
      throat.Q.value = 1.5;
      this.play(voice, throat, now, duration, duration * 0.28, 0.042);
      this.burst(now, audio.formantHz, duration, 0.065, duration * 0.34);
      now += duration + 0.018;
    }
  }

  private accent(now: number, input: SoundFrameInput, drive: number, turn: boolean, seam: boolean): void {
    if (now < this.nextAccent) return;
    switch (input.zone) {
      case 'shell': {
        if (!seam && !turn) return;
        const at = now + between(0, 0.008);
        this.knock(at, 340, 0.054, drive * between(0.048, 0.068));
        this.knock(at, 890, 0.028, drive * between(0.024, 0.038));
        this.nextAccent = now + 0.075;
        break;
      }
      case 'bulb-leaf': {
        this.knock(now + between(0, 0.008), 220, 0.042, drive * between(0.022, 0.038));
        const count = Math.floor(between(2, 5));
        let at = now;
        for (let i = 0; i < count; i++) {
          this.burst(at, between(1600, 4800), between(0.012, 0.038), drive * between(0.09, 0.2));
          at += between(0.007, 0.019);
        }
        this.nextAccent = now + between(0.085, 0.19) / (0.6 + drive);
        break;
      }
      case 'short-fur':
      case 'electric-tail': {
        const spark = input.crackles[0];
        if (!input.spec.electric || !spark) return;
        const charged = input.zone === 'electric-tail' || unit(input.cheekProximity) > 0.25;
        const charge = unit(input.staticCharge);
        const level = drive * (0.09 + unit(spark.intensity) * 0.16) * (charged ? 1 : 0.42);
        const count = charged ? (Math.random() < charge * 0.45 ? 3 : 2) : 1;
        const baseHz = (charged ? 4100 : 3200) + unit(spark.pitchJitter) * 2400;
        let at = now;
        for (let i = 0; i < count; i++) {
          const hz = baseHz + between(0, spark.nearTail ? 1200 : 800);
          this.burst(at, hz, between(0.0015, 0.007), level * 0.8 ** i, 0.00014, 'highpass');
          at += between(0.008, 0.028);
        }
        const interval = charged ? between(0.07, 0.14) : between(0.24, 0.48);
        this.nextAccent = now + interval / (0.65 + charge * 0.5);
        break;
      }
      case 'flame-tail':
        this.burst(now, between(800, 2400), between(0.012, 0.024), drive * 0.24, 0.0006);
        this.burst(now, between(340, 620), 0.17, drive * 0.1, 0.042);
        this.nextAccent = now + between(0.11, 0.35);
        break;
      case 'fluffy-ruff':
        this.burst(now, between(870, 1480), 0.19, drive * 0.092, 0.062);
        this.nextAccent = now + between(0.19, 0.36);
        break;
      case 'bouncy-plush':
        if (!turn) return;
        this.burst(now, 580, 0.16, drive * 0.18, 0.027);
        this.nextAccent = now + 0.14;
        break;
    }
  }

  update(dt: number, input: SoundFrameInput, now = this.ctx.currentTime): void {
    const { zone, spec, velocity } = input;
    const speed = unit(input.speed);
    const pressure = unit(input.pressure);
    if (!input.activeStroke || !zone || speed <= 0.012 || pressure <= 0.001) {
      this.release(now);
      return;
    }

    const u = Number.isFinite(velocity.u) ? clamp(velocity.u, -2, 2) : 0;
    const v = Number.isFinite(velocity.v) ? clamp(velocity.v, -2, 2) * ROOM_ASPECT : 0;
    const length = Math.hypot(u, v);
    const turn = this.direction !== null && (u * this.direction.u + v * this.direction.v) < -0.012;
    if (length > 0.012) this.direction = { u: u / length, v: v / length };
    const seam = this.scute !== input.scute;
    this.scute = input.scute;
    const acceleration = this.speed ? clamp((speed - this.speed) / clamp(dt * 5, 0.02, 0.5), -1, 1) : 0;
    this.speed = speed;

    const drive = pressure * Math.sqrt(unit((speed - 0.012) / 0.43));
    const brightness = spec.audio.tone * (0.78 + speed * 0.52 + acceleration * 0.08);
    const texture = textures[zone];
    this.warmth.stroke(now, texture.warmth, drive, brightness, u * 0.1 - 0.08);
    const detail = drive * (turn ? 1.35 : 1 + acceleration * 0.22);
    this.grain.stroke(now, texture.grain, detail, brightness, u * 0.15 + 0.08);
    if (speed <= 0.02) return;
    this.accent(now, input, drive, turn, seam);
    if (input.trillTriggered && unit(input.comfort) > 0.55) this.voice(now, spec.audio);
  }

  release(now = this.ctx.currentTime): void {
    if (!this.speed) return;
    this.speed = 0;
    this.direction = null;
    this.scute = null;
    this.warmth.release(now);
    this.grain.release(now);
  }

  dispose(): void {
    for (const disconnect of this.cleanups) disconnect();
    this.warmth.dispose();
    this.grain.dispose();
    this.mix.disconnect();
    this.ceiling.disconnect();
  }
}
