import type { SurfaceZone } from './surfaceZone';

type Band = readonly [frequencyHz: number, q: number, level: number];

export const textures: Record<SurfaceZone, { warmth: Band; grain: Band }> = {
  'short-fur':    { warmth: [540, 0.8, 0.32], grain: [2850, 0.85, 0.105] },
  'fluffy-ruff':  { warmth: [330, 0.65, 0.35], grain: [1610, 0.68, 0.085] },
  'electric-tail': { warmth: [610, 0.9, 0.29], grain: [3250, 1.15, 0.095] },
  'bulb-leaf':    { warmth: [740, 1.05, 0.24], grain: [3700, 1.1, 0.16] },
  'shell':        { warmth: [845, 1.5, 0.24], grain: [2260, 1.4, 0.13] },
  'smooth-skin':  { warmth: [430, 0.88, 0.34], grain: [1280, 0.95, 0.062] },
  'flame-tail':   { warmth: [290, 0.72, 0.39], grain: [1930, 0.73, 0.093] },
  'bouncy-plush': { warmth: [365, 0.74, 0.33], grain: [1750, 0.62, 0.062] },
};

function textureBuffer(ctx: BaseAudioContext, layer: 'warmth' | 'grain'): AudioBuffer {
  const length = 5 * ctx.sampleRate;
  const overlap = Math.floor(ctx.sampleRate * 0.25);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  let low = 0, mid = 0, high = 0;
  let depth = 0.5, target = 0.5, nextGrain = 0;
  for (let i = 0; i < length + overlap; i++) {
    const white = Math.random() * 2 - 1;
    let sample: number;
    if (layer === 'warmth') {
      // Paul Kellet's three-pole pink noise approximation.
      low = 0.99765 * low + white * 0.099046;
      mid = 0.963 * mid + white * 0.2965164;
      high = 0.57 * high + white * 1.0526913;
      sample = (low + mid + high + white * 0.1848) * 0.085;
    } else {
      if (i >= nextGrain) {
        target = 0.16 + 0.84 * Math.random() ** 2;
        nextGrain = i + ctx.sampleRate * (0.006 + Math.random() * 0.027);
      }
      depth += (target - depth) * (450 / ctx.sampleRate);
      sample = white * depth * 0.63;
    }
    if (i < length) {
      samples[i] = sample;
    } else {
      const j = i - length;
      const angle = (j / overlap) * Math.PI / 2;
      samples[j] = samples[j]! * Math.sin(angle) + sample * Math.cos(angle);
    }
  }
  return buffer;
}

export class TextureLayer {
  private readonly source: AudioBufferSourceNode;
  private readonly filter: BiquadFilterNode;
  private readonly gain: GainNode;
  private readonly pan: StereoPannerNode;

  constructor(output: AudioNode, layer: 'warmth' | 'grain') {
    const ctx = output.context;
    this.source = ctx.createBufferSource();
    this.source.buffer = textureBuffer(ctx, layer);
    this.source.loop = true;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'bandpass';
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.source.connect(this.filter);
    this.filter.connect(this.gain);
    this.gain.connect(this.pan);
    this.pan.connect(output);
    this.source.start();
  }

  stroke(now: number, [hz, q, level]: Band, drive: number, brightness: number, pan: number): void {
    this.filter.frequency.setTargetAtTime(hz * brightness, now, 0.032);
    this.filter.Q.setTargetAtTime(q, now, 0.04);
    this.source.playbackRate.setTargetAtTime(0.65 + brightness * 0.36, now, 0.045);
    this.pan.pan.setTargetAtTime(pan, now, 0.04);
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(level * drive, now, 0.022);
  }

  release(now: number): void {
    this.gain.gain.setTargetAtTime(0, now, 0.012);
    this.gain.gain.setValueAtTime(0, now + 0.16);
  }

  dispose(): void {
    this.source.stop();
    this.source.disconnect();
    this.filter.disconnect();
    this.gain.disconnect();
    this.pan.disconnect();
  }
}
