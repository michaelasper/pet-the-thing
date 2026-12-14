import { clamp } from '../core/math';
import type { HandMode, PokemonId, PokemonSpec } from '../core/types';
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
  private readonly voice: TextureLayer;
  private readonly brush: TextureLayer;
  private species?: PokemonId;
  private zone: SurfaceZone | null = null;
  private readonly accents = new Set<GainNode>();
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
    this.voice = new TextureLayer(this.mix, textures, 'voice');
    this.brush = new TextureLayer(this.mix, textures, 'brush');
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = between(-0.42, 0.42);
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
    const gate = this.ctx.createGain();
    this.accents.add(gate);
    source.connect(filter ?? env);
    filter?.connect(env);
    env.connect(gate);
    gate.connect(this.mix);
    const disconnect = () => {
      source.onended = null;
      source.disconnect();
      filter?.disconnect();
      env.disconnect();
      gate.disconnect();
      this.accents.delete(gate);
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

  private burst(at: number, hz: number, duration: number, level: number, attack: number): void {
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

  private accent(now: number, input: SoundFrameInput, drive: number, seam: boolean): void {
    if (now < this.nextAccent) return;
    switch (input.zone) {
      case 'shell':
        if (!seam) return;
        this.knock(now, 260, 0.095, drive * 0.014);
        this.knock(now, 540, 0.062, drive * 0.008);
        this.nextAccent = now + 0.095;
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
    }
  }

  update(input: SoundFrameInput, now = this.ctx.currentTime): void {
    const { zone, spec, mode } = input;
    if (this.species !== spec.id) {
      this.voice.retire(now);
      this.stopBrush(now);
      this.species = spec.id;
    }
    const active = mode === 'stroke-body' || mode === 'stroke-tail';
    if (!active && mode !== 'rest') {
      this.release(now);
      return;
    }

    const speed = unit(input.speed);
    const pressure = unit(input.pressure);
    const comfort = unit(input.comfort);
    const breath = 0.88 + 0.14 * unit(input.airflow);
    const touch = pressure * (0.55 + 0.45 * comfort);
    const level = active ? 0.105 + touch * (0.045 + 0.18 * unit(speed / 0.18)) : 0.085;
    this.voice.play(now, spec.id, 1, level * breath, 0.14);

    if (!active || !zone || speed <= 0.012 || pressure <= 0.001) {
      this.stopBrush(now);
      return;
    }

    if (zone !== this.zone) {
      this.stopBrush(now);
      this.zone = zone;
    }
    const seam = this.scute !== null && input.scute !== null && this.scute !== input.scute;
    this.scute = input.scute;
    const drive = pressure * Math.sqrt(unit((speed - 0.012) / 0.43));
    const { clip, rate, speedScale, level: rubLevel } = materials[zone];
    this.brush.play(now, clip, rate + speedScale * speed, rubLevel * drive, 0.025);
    if (speed > 0.02) this.accent(now, input, drive, seam);
  }

  private stopBrush(now: number): void {
    if (!this.zone) return;
    this.zone = null;
    this.scute = null;
    this.nextAccent = 0;
    this.brush.release(now, 0.012);
    // Mute queued sparks too, even if a new contact begins before they start.
    for (const { gain } of this.accents) {
      gain.setValueAtTime(1, now);
      gain.linearRampToValueAtTime(0, now + 0.008);
    }
    this.accents.clear();
  }

  release(now = this.ctx.currentTime): void {
    this.stopBrush(now);
    this.voice.release(now, 0.45);
  }

  dispose(): void {
    for (const disconnect of this.cleanups) disconnect();
    this.voice.dispose();
    this.brush.dispose();
    this.mix.disconnect();
    this.ceiling.disconnect();
  }
}
