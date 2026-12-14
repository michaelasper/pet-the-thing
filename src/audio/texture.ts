import type { LoopTone } from '../core/types';
import type { SurfaceZone } from './surfaceZone';

export interface Textures {
  purr: AudioBuffer;
  fur: AudioBuffer;
}

const spans = { purr: 11.770291666666667, fur: 2.32 };

async function recording(ctx: BaseAudioContext, name: keyof Textures): Promise<AudioBuffer> {
  if (typeof fetch === 'function' && ctx.decodeAudioData) {
    try {
      const response = await fetch(`./assets/${name}-base.mp3`);
      if (response.ok) return await ctx.decodeAudioData(await response.arrayBuffer());
    } catch {}
  }

  const buffer = ctx.createBuffer(1, 2 * ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const amplitude = name === 'purr' ? 0.38 : 0.06;
  for (let i = 0; i < data.length; i++) {
    data[i] = (2 * Math.random() - 1) * amplitude;
  }
  return buffer;
}

export async function loadTextures(ctx: BaseAudioContext): Promise<Textures> {
  const [purr, fur] = await Promise.all([recording(ctx, 'purr'), recording(ctx, 'fur')]);
  return { purr, fur };
}

type Material = {
  tone?: LoopTone;
  highpassHz: number;
  presenceDb: number;
  level: number;
};

const shortFur = { highpassHz: 340, presenceDb: 0, level: 0.13 };

export const materials: Record<SurfaceZone, Material> = {
  'short-fur': shortFur,
  'electric-tail': shortFur,
  'smooth-skin': { highpassHz: 420, presenceDb: 0, level: 0.082 },
  'bouncy-plush': { highpassHz: 320, presenceDb: 0, level: 0.1 },
  'flame-tail': { highpassHz: 380, presenceDb: 0, level: 0.095 },
  'fluffy-ruff': { highpassHz: 310, presenceDb: 0, level: 0.115, tone: [0.78, 2600] },
  'bulb-leaf': { highpassHz: 620, presenceDb: 1.5, level: 0.115, tone: [1.16, 4400] },
  shell: { highpassHz: 750, presenceDb: 3, level: 0.115, tone: [1.18, 3600] },
};

export class TextureLayer {
  private readonly source: AudioBufferSourceNode;
  private readonly lowpass: BiquadFilterNode;
  private readonly gain: GainNode;
  private playing = false;

  constructor(output: AudioNode, textures: Textures, name: keyof Textures) {
    const ctx = output.context;
    const buffer = textures[name];
    const margin = Math.max(0, (buffer.duration - spans[name]) / 2);
    this.source = ctx.createBufferSource();
    this.source.buffer = buffer;
    this.source.loop = true;
    this.source.loopStart = margin;
    this.source.loopEnd = buffer.duration - margin;
    this.lowpass = ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.lowpass.Q.value = name === 'fur' ? 0 : -3;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.source.connect(this.lowpass);
    this.lowpass.connect(this.gain);
    this.gain.connect(output);
    this.source.start(0, margin);
  }

  play(now: number, rate: number, lowpassHz: number, level: number, attack: number): void {
    this.source.playbackRate.setTargetAtTime(rate, now, 0.045);
    this.lowpass.frequency.setTargetAtTime(lowpassHz, now, 0.032);
    if (!this.playing) this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(level, now, attack);
    this.playing = true;
  }

  release(now: number, tau: number): void {
    if (!this.playing) return;
    this.playing = false;
    this.gain.gain.setTargetAtTime(0, now, tau);
    this.gain.gain.setValueAtTime(0, now + 8 * tau);
  }

  dispose(): void {
    this.source.stop();
    this.source.disconnect();
    this.lowpass.disconnect();
    this.gain.disconnect();
  }
}
