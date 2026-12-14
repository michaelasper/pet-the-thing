import { StrokeSynth, type SoundFrameInput } from './strokeSynth';
import { loadTextures } from './texture';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private synth: StrokeSynth | null = null;
  private enabled = false;
  private toggling = false;
  private resumeHookAttached = false;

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
      this.synth?.release();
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
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.04);
    }
  }

  private mute(): void {
    this.synth?.release();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(0, now, 0.025);
    this.masterGain.gain.setValueAtTime(0, now + 0.2);
  }

  private syncVisibility(): void {
    if (!this.ctx || !this.masterGain) return;
    if (document.hidden) {
      this.mute();
      return;
    }

    if (!this.enabled) return;

    const state = this.ctx.state as string;
    if (state === 'running') {
      this.restoreMasterGainIfRunning();
    } else if (state === 'suspended' || state === 'interrupted') {
      this.attachGestureResume();
      void this.ctx.resume().then(() => {
        this.restoreMasterGainIfRunning();
      }).catch(() => {});
    }
  }

  private initGraph(): boolean {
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

    void loadTextures(ctx).then((textures) => {
      if (this.ctx === ctx) this.synth = new StrokeSynth(masterGain, textures);
    });
    this.ctx = ctx;
    this.masterGain = masterGain;
    ctx.addEventListener('statechange', this.onAudioStateChange);
    return true;
  }

  async toggle(): Promise<boolean> {
    if (this.toggling) return this.enabled;
    this.toggling = true;
    try {
      if (!this.enabled) {
        if (!this.initGraph() || !this.ctx || !this.masterGain) {
          return false;
        }
        const ctx = this.ctx;
        await ctx.resume();
        if (ctx !== this.ctx) return false;
        this.enabled = true;
        this.restoreMasterGainIfRunning();
        this.reattachGestureResumeIfNeeded();
      } else {
        this.enabled = false;
        this.mute();
        this.detachGestureResume();
      }
      return this.enabled;
    } catch {
      return this.enabled;
    } finally {
      this.toggling = false;
    }
  }

  update(input: SoundFrameInput): void {
    if (this.enabled && this.ctx?.state === 'running' && !document.hidden) {
      this.synth?.update(input);
    }
  }

  dispose(): void {
    this.enabled = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.detachGestureResume();
    if (this.ctx) {
      this.synth?.dispose();
      this.masterGain?.disconnect();
      this.ctx.removeEventListener('statechange', this.onAudioStateChange);
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.synth = null;
    this.masterGain = null;
  }
}
