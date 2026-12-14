import { bank, bankSeconds } from './bank';
import type { RubZone, SurfaceZone } from './surfaceZone';

type Clip = { buffer: AudioBuffer; start: number; end: number };
export type Textures = Partial<Record<keyof typeof bank | 'fur', Clip>>;

async function recording(ctx: BaseAudioContext, file: string): Promise<AudioBuffer | undefined> {
  try {
    const response = await fetch(`./assets/${file}.mp3`);
    if (response.ok) return await ctx.decodeAudioData(await response.arrayBuffer());
  } catch {
    // A missing recording silences only its own layers.
  }
}

function splice(buffer: AudioBuffer, from: number, to: number): Clip {
  const rate = buffer.sampleRate;
  const first = Math.round(from * rate);
  const last = Math.round(to * rate);
  const data = buffer.getChannelData(0);
  // Meet the first sample via its own decoded pre-roll, not a second lossy copy.
  const fade = Math.round(0.04 * rate);
  for (let i = 0; i < fade; i++) {
    const angle = (Math.PI / 2) * i / (fade - 1);
    const tail = last - fade + i;
    data[tail] = data[tail]! * Math.cos(angle) + data[first - fade + i]! * Math.sin(angle);
  }
  return { buffer, start: first / rate, end: last / rate };
}

export async function loadTextures(ctx: BaseAudioContext): Promise<Textures> {
  const [audio, fur] = await Promise.all([recording(ctx, 'comfort'), recording(ctx, 'fur-base')]);
  const clips: Record<string, Clip> = {};
  if (audio && Math.abs(audio.duration - bankSeconds) < 0.12) {
    const margin = (audio.duration - bankSeconds) / 2;
    for (const [id, [start, end]] of Object.entries(bank)) {
      clips[id] = splice(audio, margin + start, margin + end);
    }
  }
  if (fur && fur.duration >= 2.4) {
    const margin = (fur.duration - 2.32) / 2;
    clips.fur = splice(fur, margin, fur.duration - margin);
  }
  return clips;
}

type Material = { clip: RubZone | 'fur'; rate: number; speedScale: number; level: number };
const shortFur: Material = { clip: 'fur', rate: 1.04, speedScale: 0.14, level: 0.13 };

export const materials: Record<SurfaceZone, Material> = {
  'short-fur': shortFur,
  'electric-tail': shortFur,
  'fluffy-ruff': { clip: 'fur', rate: 0.7, speedScale: 0.14, level: 0.105 },
  'damp-skin': { clip: 'damp-skin', rate: 0.84, speedScale: 0.38, level: 0.096 },
  'bulb-leaf': { clip: 'bulb-leaf', rate: 0.84, speedScale: 0.36, level: 0.102 },
  scales: { clip: 'scales', rate: 0.64, speedScale: 0.88, level: 0.1 },
  'flame-tail': { clip: 'flame-tail', rate: 0.64, speedScale: 0.88, level: 0.105 },
  'slick-skin': { clip: 'slick-skin', rate: 0.83, speedScale: 0.33, level: 0.092 },
  shell: { clip: 'shell', rate: 0.94, speedScale: 0.26, level: 0.104 },
  'bouncy-plush': { clip: 'bouncy-plush', rate: 0.75, speedScale: 0.28, level: 0.098 },
};

type Loop = {
  clip: Clip;
  source: AudioBufferSourceNode;
  gain: AudioParam;
  rate: number;
  playing: boolean;
};

export class TextureLayer {
  private current?: Loop;
  private readonly cleanups = new Set<() => void>();

  constructor(
    private readonly output: AudioNode,
    private readonly textures: Textures,
    private readonly kind: 'voice' | 'brush',
  ) {}

  private start(now: number, clip: Clip, rate: number, fur: boolean): Loop {
    const ctx = this.output.context;
    const source = ctx.createBufferSource();
    source.buffer = clip.buffer;
    source.loop = true;
    source.loopStart = clip.start;
    source.loopEnd = clip.end;
    source.playbackRate.value = rate;
    const volume = ctx.createGain();
    volume.gain.value = 0;
    const rumbleCut = fur ? ctx.createBiquadFilter() : null;
    if (rumbleCut) {
      rumbleCut.type = 'highpass';
      rumbleCut.frequency.value = 340;
      rumbleCut.Q.value = -3;
      rumbleCut.connect(volume);
    }
    source.connect(rumbleCut ?? volume);
    volume.connect(this.output);
    const disconnect = () => {
      source.onended = null;
      source.disconnect();
      rumbleCut?.disconnect();
      volume.disconnect();
      this.cleanups.delete(disconnect);
    };
    this.cleanups.add(disconnect);
    source.onended = disconnect;
    // Repeated passes across a boundary should not retrigger the same first tick.
    const offset = this.kind === 'brush' ? now % (clip.end - clip.start) : 0;
    source.start(now, clip.start + offset);
    return { clip, source, gain: volume.gain, rate, playing: false };
  }

  play(now: number, id: keyof Textures, rate: number, level: number, attack: number): void {
    const clip = this.textures[id];
    if (this.current && this.current.clip !== clip) this.retire(now);
    if (!clip) return;
    this.current ??= this.start(now, clip, rate, id === 'fur');
    const loop = this.current;
    if (rate !== loop.rate) {
      loop.source.playbackRate.setTargetAtTime(rate, now, 0.045);
      loop.rate = rate;
    }
    if (!loop.playing) loop.gain.cancelScheduledValues(now);
    loop.gain.setTargetAtTime(level, now, attack);
    loop.playing = true;
  }

  release(now: number, tau: number): void {
    if (!this.current?.playing) return;
    this.current.playing = false;
    this.current.gain.setTargetAtTime(0, now, tau);
    this.current.gain.setValueAtTime(0, now + 8 * tau);
  }

  retire(now: number): void {
    if (!this.current) return;
    this.current.gain.cancelScheduledValues(now);
    this.current.gain.setTargetAtTime(0, now, 0.02);
    this.current.source.stop(now + 0.16);
    this.current = undefined;
  }

  dispose(): void {
    this.current?.source.stop();
    for (const disconnect of this.cleanups) disconnect();
  }
}
