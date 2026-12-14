import { clamp } from '../core/math';
import type { HandMode, PokemonAudioProfile, PokemonSpec } from '../core/types';
import type { ElectricCrackleEvent } from '../physics/electric';
import type { SurfaceZone } from './surfaceZone';
import { materials, TextureLayer, type Textures } from './texture';

export interface SoundFrameInput {
  spec: PokemonSpec;
  mode: HandMode['kind'];
  airflow: number;
  zone: SurfaceZone | null;
  scute: number | null;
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
  private readonly purr: TextureLayer;
  private readonly chest: BiquadFilterNode;
  private readonly brush: TextureLayer;
  private readonly highpass: BiquadFilterNode;
  private readonly presence: BiquadFilterNode;
  private readonly noise: AudioBuffer;
  private readonly cleanups = new Set<() => void>();
  private scute: number | null = null;
  private nextAccent = 0;

  constructor(output: AudioNode, textures: Textures) {
    const ctx = output.context;
    this.ctx = ctx;
    this.mix = ctx.createBiquadFilter();
    this.mix.type = 'lowpass';
    this.mix.frequency.value = Math.min(5600, ctx.sampleRate * 0.45);
    this.mix.Q.value = -3;
    this.ceiling = ctx.createWaveShaper();
    this.ceiling.curve = Float32Array.from({ length: 513 }, (_, i) => Math.tanh(i / 256 - 1));
    this.mix.connect(this.ceiling);
    this.ceiling.connect(output);
    this.chest = ctx.createBiquadFilter();
    this.chest.type = 'lowpass';
    this.chest.frequency.value = 520;
    this.chest.Q.value = -3;
    this.chest.connect(this.mix);
    this.purr = new TextureLayer(this.chest, textures, 'purr');
    this.highpass = ctx.createBiquadFilter();
    this.highpass.type = 'highpass';
    this.highpass.Q.value = -3;
    this.presence = ctx.createBiquadFilter();
    this.presence.type = 'peaking';
    this.presence.frequency.value = 1800;
    this.highpass.connect(this.presence);
    this.presence.connect(this.mix);
    this.brush = new TextureLayer(this.highpass, textures, 'fur');
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = between(-0.42, 0.42);
  }

  private play(
    source: OscillatorNode | AudioBufferSourceNode, filter: BiquadFilterNode | null,
    at: number, duration: number, attack: number | 'swell', level: number
  ): void {
    const env = this.ctx.createGain();
    if (attack === 'swell') {
      const window = Float32Array.from({ length: 65 }, (_, i) => level * Math.sin(Math.PI * i / 64) ** 2);
      env.gain.setValueCurveAtTime(window, at, duration);
    } else {
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(level, at + attack);
      env.gain.exponentialRampToValueAtTime(level * 0.012, at + duration * 0.94);
      env.gain.linearRampToValueAtTime(0, at + duration);
    }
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
    if ('buffer' in source) {
      source.start(at, Math.random() * (this.noise.duration - duration));
    } else {
      source.start(at);
    }
    source.stop(at + duration);
  }

  private burst(at: number, hz: number, duration: number, level: number, attack: number | 'swell'): void {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = Math.min(hz, this.ctx.sampleRate * 0.45);
    filter.Q.value = between(1.6, 2.3);
    this.play(source, filter, at, duration, attack, level);
  }

  private knock(now: number, hz: number, duration: number, level: number): void {
    const mode = this.ctx.createOscillator();
    mode.frequency.value = hz * between(0.97, 1.03);
    this.play(mode, null, now, duration, 0.005, level);
  }

  private voice(now: number, audio: PokemonAudioProfile): void {
    const pitch = between(0.96, 1.04);
    for (const [start, bend, end, duration] of audio.voice) {
      const voice = this.ctx.createOscillator();
      voice.type = 'triangle';
      voice.frequency.setValueAtTime(start * pitch, now);
      voice.frequency.exponentialRampToValueAtTime(bend * pitch, now + duration * 0.46);
      voice.frequency.exponentialRampToValueAtTime(end * pitch, now + duration);
      const throat = this.ctx.createBiquadFilter();
      throat.type = 'lowpass';
      throat.frequency.value = audio.formantHz;
      throat.Q.value = -3;
      this.play(voice, throat, now, duration, duration * 0.32, 0.016);
      this.burst(now, audio.formantHz, duration, 0.021, 'swell');
      now += duration + 0.018;
    }
  }

  private accent(now: number, input: SoundFrameInput, drive: number, seam: boolean): void {
    if (now < this.nextAccent) return;
    switch (input.zone) {
      case 'shell':
        if (!seam) return;
        this.knock(now, 260, 0.095, drive * 0.023);
        this.knock(now, 540, 0.062, drive * 0.012);
        this.nextAccent = now + 0.095;
        break;
      case 'bulb-leaf':
        this.burst(now, between(1900, 3400), between(0.09, 0.19), drive * 0.024, 'swell');
        this.nextAccent = now + between(0.18, 0.35);
        break;
      case 'short-fur':
      case 'electric-tail': {
        const spark = input.crackles[0];
        if (!input.spec.electric || !spark) return;
        const charged = input.zone === 'electric-tail' || unit(input.cheekProximity) > 0.25;
        const charge = unit(input.staticCharge);
        const level = drive * (0.018 + unit(spark.intensity) * 0.034) * (charged ? 1 : 0.35);
        const count = charged ? (Math.random() < charge * 0.45 ? 3 : 2) : 1;
        const baseHz = 2200 + unit(spark.pitchJitter) * 1800;
        let at = now;
        for (let i = 0; i < count; i++) {
          const hz = baseHz + between(0, spark.nearTail ? 800 : 500);
          this.burst(at, hz, between(0.014, 0.026), level * 0.8 ** i, between(0.002, 0.006));
          at += between(0.018, 0.04);
        }
        this.nextAccent = now + (charged ? between(0.12, 0.24) : between(0.3, 0.55));
        break;
      }
      case 'flame-tail':
        this.burst(now, between(900, 2400), between(0.022, 0.04), drive * 0.045, 0.005);
        this.burst(now, between(650, 950), 0.19, drive * 0.016, 'swell');
        this.nextAccent = now + between(0.21, 0.4);
        break;
    }
  }

  update(input: SoundFrameInput, now = this.ctx.currentTime): void {
    const { zone, spec, mode } = input;
    const active = mode === 'stroke-body' || mode === 'stroke-tail';
    if (!active && mode !== 'rest') {
      this.release(now);
      return;
    }

    const speed = unit(input.speed);
    const pressure = unit(input.pressure);
    const comfort = unit(input.comfort);
    const breath = 0.88 + 0.14 * unit(input.airflow);
    const level = active ? 0.11 + 0.28 * pressure * (0.55 + 0.45 * comfort) : 0.085;
    const [rate, lowpass] = spec.audio.purr;
    this.purr.play(now, rate, lowpass, level * breath, 0.14);

    if (!active || !zone || speed <= 0.012 || pressure <= 0.001) {
      this.stopBrush(now);
      return;
    }

    const seam = this.scute !== null && input.scute !== null && this.scute !== input.scute;
    this.scute = input.scute;
    const drive = pressure * Math.sqrt(unit((speed - 0.012) / 0.43));
    const material = materials[zone];
    const [brushRate, cutoff] = material.tone ?? spec.audio.body;
    this.highpass.frequency.setTargetAtTime(material.highpassHz, now, 0.032);
    this.presence.gain.setTargetAtTime(material.presenceDb, now, 0.032);
    this.brush.play(now, brushRate + 0.14 * speed, cutoff, material.level * drive, 0.025);
    if (speed <= 0.02) return;
    this.accent(now, input, drive, seam);
    if (input.trillTriggered && comfort > 0.55) this.voice(now, spec.audio);
  }

  private stopBrush(now: number): void {
    this.scute = null;
    this.brush.release(now, 0.012);
  }

  release(now = this.ctx.currentTime): void {
    this.stopBrush(now);
    this.purr.release(now, 0.45);
  }

  dispose(): void {
    for (const disconnect of this.cleanups) disconnect();
    this.purr.dispose();
    this.chest.disconnect();
    this.brush.dispose();
    this.highpass.disconnect();
    this.presence.disconnect();
    this.mix.disconnect();
    this.ceiling.disconnect();
  }
}
