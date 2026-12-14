import { afterEach, describe, expect, it } from 'vitest';
import { SoundEngine } from '../src/audio/soundEngine';
import type { SoundFrameInput } from '../src/audio/strokeSynth';
import { computeStageView } from '../src/core/math';
import { createProportionsState } from '../src/core/proportions';
import { BodyMesh, MESH_QUAD_COUNT } from '../src/physics/bodyMesh';
import { TailPhysics } from '../src/physics/tailPhysics';
import { getPokemonSpec } from '../src/pokemon/registry';
import {
  computeHandTransform,
  HAND_SRC_H,
  HAND_SRC_W,
  type HandPoseState,
} from '../src/render/handRenderer';
import {
  Canvas2DMeshRenderer,
  computeMaxMeshDeltaPx,
  WebGLMeshRenderer,
} from '../src/render/meshRenderer';
import { drawCharmanderFlame, drawRearTail } from '../src/render/tailRenderer';

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;

afterEach(() => {
  if (originalWindow === undefined) {
    // @ts-expect-error restoring undefined global in node test env
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  if (originalDocument === undefined) {
    // @ts-expect-error restoring undefined global in node test env
    delete globalThis.document;
  } else {
    globalThis.document = originalDocument;
  }
});

describe('HandRenderer rotated sleeveDrop invariant', () => {
  it('extends both lower rotated corners past view.height + 24px under extreme yaw, squashY, and high reach', () => {
    const views = [
      computeStageView({ left: 0, top: 0, right: 960, bottom: 600, width: 960, height: 600 }, false, 0, 2),
      computeStageView({ left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 }, true, 0.1, 2),
    ];

    const poses: HandPoseState[] = [
      { visible: true, pad: { u: 0.78, v: 0.12 }, altitude: 0, pressure: 0.9, gripBlend: 1, yaw: -0.45, opacity: 1 },
      { visible: true, pad: { u: 0.35, v: 0.10 }, altitude: 0.45, pressure: 0.85, gripBlend: 0, yaw: 0.34, opacity: 1 },
      { visible: true, pad: { u: 0.5, v: 0.08 }, altitude: 0, pressure: 1.0, gripBlend: 0, yaw: -0.34, opacity: 1 },
    ];

    for (const view of views) {
      for (const pose of poses) {
        const tf = computeHandTransform(pose, view);
        const totalH = Math.ceil(HAND_SRC_H + Math.max(0, tf.extraSleeveSrcPx));
        const bottomLocalY = totalH - tf.pivotY;

        const leftLocalX = -tf.pivotX;
        const rightLocalX = HAND_SRC_W - tf.pivotX;
        const sinY = Math.sin(pose.yaw);
        const cosY = Math.cos(pose.yaw);

        const leftCornerScreenY =
          tf.y + leftLocalX * tf.pxPerSrc * sinY + bottomLocalY * tf.pxPerSrc * tf.squashY * cosY;
        const rightCornerScreenY =
          tf.y + rightLocalX * tf.pxPerSrc * sinY + bottomLocalY * tf.pxPerSrc * tf.squashY * cosY;

        expect(leftCornerScreenY).toBeGreaterThanOrEqual(view.height + 24);
        expect(rightCornerScreenY).toBeGreaterThanOrEqual(view.height + 24);
      }
    }
  });
});

describe('Canvas2DMeshRenderer accumulated-delta & WebGLMeshRenderer context restore', () => {
  it('accumulates small per-frame deltas until >= 0.15px instead of freezing breathing in 2D fallback', () => {
    const aU = new Float32Array([0.5, 0.6]);
    const aV = new Float32Array([0.5, 0.6]);
    const bU = new Float32Array([0.5, 0.6]);
    const bV = new Float32Array([0.5, 0.6]);

    // 3 sub-threshold 0.05px frames accumulate to 0.15px against the saved raster snapshot
    bV[0] = 0.5 + 0.05 / 1000;
    expect(computeMaxMeshDeltaPx(bU, bV, aU, aV, 1000, 1000)).toBeCloseTo(0.05, 4);
    bV[0] = 0.5 + 0.10 / 1000;
    expect(computeMaxMeshDeltaPx(bU, bV, aU, aV, 1000, 1000)).toBeCloseTo(0.10, 4);
    bV[0] = 0.5 + 0.16 / 1000;
    expect(computeMaxMeshDeltaPx(bU, bV, aU, aV, 1000, 1000)).toBeGreaterThanOrEqual(0.15);

    // Exercise Canvas2DMeshRenderer directly across slow idle breathing frames
    let clearCount = 0;
    const makeFake2DCanvas = () => {
      const ctx = {
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        globalCompositeOperation: 'source-over',
        fillStyle: '',
        clearRect: () => {
          clearCount++;
        },
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        closePath: () => {},
        clip: () => {},
        transform: () => {},
        drawImage: () => {},
        fillRect: () => {},
        createRadialGradient: () => ({ addColorStop: () => {} }),
      };
      return {
        width: 0,
        height: 0,
        getContext: () => ctx,
      };
    };

    globalThis.document = {
      createElement: () => makeFake2DCanvas(),
    } as unknown as Document;

    const renderer = new Canvas2DMeshRenderer();
    const pikachu = getPokemonSpec('pikachu');
    const props = createProportionsState();
    const mesh = new BodyMesh();
    mesh.configureSpecies(pikachu);
    const quadMask = new Uint8Array(MESH_QUAD_COUNT); // 0 = culled for fast test execution
    const view = computeStageView(
      { left: 0, top: 0, right: 1000, bottom: 616, width: 1000, height: 616 },
      false,
      0,
      1
    );
    const img1 = { naturalWidth: 1000, naturalHeight: 616, width: 1000, height: 616 } as HTMLImageElement;
    const img2 = { naturalWidth: 1000, naturalHeight: 616, width: 1000, height: 616 } as HTMLImageElement;

    // Step 25 slow idle breathing frames (~0.04px per frame — every single frame < 0.15px!)
    for (let i = 0; i < 25; i++) {
      mesh.update(0.016, pikachu, props, {
        pad: null,
        activeBodyContact: false,
        pressure: 0,
        velU: 0,
        velV: 0,
        breathPhase: i * 0.016 * 1.55,
        breathDepth: 1,
        comfort: 0,
        earTwitchSide: 1,
        earTwitchPulse: 0,
        reducedMotion: false,
      });
      renderer.renderBody('pikachu', img1, mesh, quadMask, view, null, 0);
    }

    // Must have re-rasterized multiple times as breathing accumulated past 0.15px
    expect(clearCount).toBeGreaterThan(3);

    // Identical mesh frame skips rasterization
    const beforeStatic = clearCount;
    renderer.renderBody('pikachu', img1, mesh, quadMask, view, null, 0);
    expect(clearCount).toBe(beforeStatic);

    // Changing bodyImage reference invalidates hasRendered and forces immediate rasterization
    renderer.renderBody('pikachu', img2, mesh, quadMask, view, null, 0);
    expect(clearCount).toBe(beforeStatic + 1);

    renderer.dispose();
  });

  it('falls back to Canvas2D cleanly when WebGL context restoration fails to re-compile shaders', () => {
    const listeners = new Map<string, Array<(e: Event) => void>>();
    let allowShaderCompile = true;
    let useProgramCalls = 0;
    let fallbackClears = 0;

    const fakeGL = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      BLEND: 0x0be2,
      ONE: 1,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      COLOR_BUFFER_BIT: 0x4000,
      ARRAY_BUFFER: 0x8892,
      ELEMENT_ARRAY_BUFFER: 0x8893,
      STATIC_DRAW: 0x88e4,
      DYNAMIC_DRAW: 0x88e8,
      FLOAT: 0x1406,
      TEXTURE_2D: 0x0de1,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      CLAMP_TO_EDGE: 0x812f,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      LINEAR: 0x2601,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      TEXTURE0: 0x84c0,
      TRIANGLES: 0x0004,
      UNSIGNED_SHORT: 0x1403,
      isContextLost: () => false,
      createShader: () => (allowShaderCompile ? {} : null),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => allowShaderCompile,
      deleteShader: () => {},
      createProgram: () => ({ id: 'prog' }),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      deleteProgram: () => {},
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      createBuffer: () => ({}),
      enable: () => {},
      blendFunc: () => {},
      clearColor: () => {},
      viewport: () => {},
      clear: () => {},
      useProgram: () => {
        useProgramCalls++;
      },
      bindBuffer: () => {},
      bufferData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      createTexture: () => ({}),
      bindTexture: () => {},
      pixelStorei: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      activeTexture: () => {},
      uniform1i: () => {},
      drawElements: () => {},
    };

    const fake2DCtx = {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      clearRect: () => {
        fallbackClears++;
      },
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      clip: () => {},
      transform: () => {},
      drawImage: () => {},
      fillRect: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} }),
    };

    let created = 0;
    globalThis.document = {
      createElement: () => {
        const idx = created++;
        return {
          width: 0,
          height: 0,
          addEventListener: (type: string, cb: (e: Event) => void) => {
            const arr = listeners.get(type) ?? [];
            arr.push(cb);
            listeners.set(type, arr);
          },
          removeEventListener: () => {},
          getContext: (kind: string) => (idx === 0 && kind === 'webgl' ? fakeGL : fake2DCtx),
        };
      },
    } as unknown as Document;

    const glRenderer = new WebGLMeshRenderer();
    const pikachu = getPokemonSpec('pikachu');
    const mesh = new BodyMesh();
    mesh.configureSpecies(pikachu);
    const quadMask = new Uint8Array(MESH_QUAD_COUNT);
    const view = computeStageView(
      { left: 0, top: 0, right: 800, bottom: 500, width: 800, height: 500 },
      false,
      0,
      1
    );
    const img = { naturalWidth: 800, naturalHeight: 500, width: 800, height: 500 } as HTMLImageElement;

    // Simulate context lost, then context restored where shader compilation fails
    for (const cb of listeners.get('webglcontextlost') ?? []) {
      cb({ preventDefault: () => {} } as Event);
    }
    allowShaderCompile = false;
    for (const cb of listeners.get('webglcontextrestored') ?? []) {
      cb({} as Event);
    }

    glRenderer.renderBody('pikachu', img, mesh, quadMask, view, null, 0);
    expect(useProgramCalls).toBe(0);
    expect(fallbackClears).toBe(1);
    glRenderer.dispose();
  });
});

describe('SoundEngine', () => {
  class Param {
    targets: number[] = [];
    get value() { return this.targets.at(-1) ?? 0; }
    set value(v: number) { this.setValueAtTime(v); }
    setValueAtTime(v: number, startTime = 0) {
      if (!Number.isFinite(v) || !Number.isFinite(startTime) || startTime < 0) {
        throw new RangeError('Invalid setValueAtTime automation');
      }
      this.targets.push(v);
    }
    setTargetAtTime(v: number, startTime: number, timeConstant: number) {
      if (
        !Number.isFinite(v) ||
        !Number.isFinite(startTime) ||
        !Number.isFinite(timeConstant) ||
        startTime < 0 ||
        timeConstant <= 0
      ) {
        throw new RangeError('Invalid setTargetAtTime automation');
      }
      this.targets.push(v);
    }
    linearRampToValueAtTime(v: number, endTime: number) {
      if (!Number.isFinite(v) || !Number.isFinite(endTime) || endTime < 0) {
        throw new RangeError('Invalid linearRampToValueAtTime automation');
      }
      this.targets.push(v);
    }
    exponentialRampToValueAtTime(v: number, endTime: number) {
      if (!Number.isFinite(v) || !Number.isFinite(endTime) || v <= 0 || endTime < 0) {
        throw new RangeError('Invalid exponentialRampToValueAtTime automation');
      }
      this.targets.push(v);
    }
    setValueCurveAtTime(values: Float32Array, startTime: number, duration: number) {
      if (values.length < 2 || !Number.isFinite(duration) || duration <= 0) throw new RangeError();
      for (const value of values) this.setValueAtTime(value, startTime);
    }
    cancelScheduledValues() {}
  }

  class MockAudioContext extends EventTarget {
    sampleRate = 48000;
    currentTime = 1;
    state = 'suspended';
    destination = {};
    resumeCalls = 0;
    resumeBehavior = async () => { this.state = 'running'; };
    async resume() {
      this.resumeCalls++;
      await this.resumeBehavior();
    }
    async close() { this.state = 'closed'; }
    createBuffer(_channels: number, length: number) {
      const data = new Float32Array(length);
      return { duration: length / this.sampleRate, getChannelData: () => data };
    }
    gains: Array<{ gain: Param }> = [];
    filters: Array<{ type: string; frequency: Param }> = [];
    sources: Array<{
      kind: 'osc' | 'buf'; loop: boolean; frequency: Param; startTime: number; stopTime: number;
      onended: (() => void) | null; disconnected: boolean;
    }> = [];
    nodes: { disconnected: boolean }[] = [];
    node() {
      const node = {
        context: this,
        disconnected: false,
        connect: () => {},
        disconnect: () => { node.disconnected = true; },
      };
      this.nodes.push(node);
      return node;
    }
    createGain() {
      const node = Object.assign(this.node(), { gain: new Param() });
      this.gains.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = Object.assign(this.node(), { type: 'lowpass', frequency: new Param(), Q: new Param(), gain: new Param() });
      this.filters.push(node);
      return node;
    }
    createWaveShaper() { return this.node(); }
    source(kind: 'buf' | 'osc') {
      const src = Object.assign(this.node(), {
        kind, loop: false, frequency: new Param(), playbackRate: new Param(),
        onended: null as (() => void) | null, startTime: 0, stopTime: Infinity,
        start(at: number) { this.startTime = at; },
        stop(at: number) { this.stopTime = at; },
      });
      this.sources.push(src);
      return src;
    }
    createBufferSource() { return Object.assign(this.source('buf'), { buffer: null }); }
    createOscillator() { return this.source('osc'); }
  }

  const tail: SoundFrameInput = {
    spec: getPokemonSpec('pikachu'), zone: 'electric-tail', scute: null,
    mode: 'stroke-tail', pressure: 0.9, speed: 0.35, airflow: 0.5,
    comfort: 0.9, staticCharge: 0.95, cheekProximity: 0, trillTriggered: false,
    crackles: [{ intensity: 0.9, nearTail: true, pitchJitter: 0.4 }],
  };

  async function setup() {
    const doc = Object.assign(new EventTarget(), { hidden: false });
    const winListeners = new Map<string, Array<() => void>>();
    const contexts: MockAudioContext[] = [];
    globalThis.document = doc as unknown as Document;
    globalThis.window = {
      AudioContext: class extends MockAudioContext {
        constructor() { super(); contexts.push(this); }
      },
      addEventListener: (type: string, cb: () => void) => {
        const list = winListeners.get(type) ?? [];
        list.push(cb);
        winListeners.set(type, list);
      },
      removeEventListener: (type: string, cb: () => void) => {
        const list = winListeners.get(type) ?? [];
        winListeners.set(type, list.filter((fn) => fn !== cb));
      },
    } as unknown as Window & typeof globalThis;
    const sound = new SoundEngine();
    expect(contexts).toHaveLength(0);
    const enabling = sound.toggle();
    await sound.toggle();
    expect(await enabling).toBe(true);
    expect(contexts).toHaveLength(1);
    const ctx = contexts[0]!;
    expect(ctx.resumeCalls).toBe(1);
    const masterGain = ctx.gains[0]!;
    const layers = ctx.gains.slice(1);
    const bands = ctx.filters.filter((f) => f.type === 'lowpass' && f.frequency.targets.length === 0);
    const stroke = (input: Partial<SoundFrameInput>) => {
      const count = ctx.sources.length;
      sound.update({ ...tail, ...input });
      return ctx.sources.slice(count);
    };
    return { ctx, doc, sound, winListeners, masterGain, layers, bands, stroke };
  }

  it('purrs with each breath at rest and builds with pressure and comfort, even on a still hand', async () => {
    const { sound, stroke, layers, ctx } = await setup();
    expect(ctx.sources.every((src) => src.kind === 'buf' && src.loop)).toBe(true);
    const level = () => layers.reduce((sum, { gain }) => sum + gain.value, 0);
    const rest = { mode: 'rest', zone: null, trillTriggered: true } as const;
    expect(stroke({ ...rest, airflow: 0 })).toHaveLength(0);
    const exhale = level();
    expect(exhale).toBeGreaterThan(0);
    expect(stroke({ ...rest, airflow: 1 })).toHaveLength(0);
    const inhale = level();
    expect(inhale).toBeGreaterThan(exhale);
    expect(inhale).toBeLessThan(0.1);
    expect(stroke({ speed: 0, pressure: 0.2, comfort: 0 })).toHaveLength(0);
    const light = level();
    expect(light).toBeGreaterThan(inhale);
    stroke({ speed: 0, comfort: 0 });
    const firm = level();
    expect(firm).toBeGreaterThan(light);
    stroke({ speed: 0 });
    expect(level()).toBeGreaterThan(firm);
    sound.dispose();
  });

  it('stops the brush when still and silences both loops on release despite queued events', async () => {
    const { sound, stroke, layers } = await setup();
    const sounding = () => layers.filter(({ gain }) => gain.value > 0);
    for (const speed of [0, 0.012, Infinity]) {
      stroke({ crackles: [] });
      expect(sounding()).toHaveLength(2);
      expect(stroke({ speed, trillTriggered: true })).toHaveLength(0);
      expect(sounding()).toHaveLength(1);
    }
    for (const mode of ['withdraw', 'away', 'tail-open'] as const) {
      stroke({ crackles: [] });
      expect(stroke({ mode, trillTriggered: true })).toHaveLength(0);
      expect(sounding()).toHaveLength(0);
    }
    expect(stroke({ speed: 0.02, trillTriggered: true })).toHaveLength(0);
    expect(stroke({ pressure: NaN, airflow: NaN, comfort: Infinity })).toHaveLength(0);
    stroke({ staticCharge: NaN, crackles: [{ intensity: Infinity, pitchJitter: NaN, nearTail: false }] });
    await sound.toggle();
    expect(sounding()).toHaveLength(0);
    sound.dispose();
  });

  it('excites a rounded shell pat only on a scute crossing, never at touchdown', async () => {
    const { ctx, sound, stroke, bands } = await setup();
    const spec = getPokemonSpec('squirtle');
    const skin = { spec, zone: 'smooth-skin' } as const;
    expect(stroke(skin)).toHaveLength(0);
    const skinHz = bands.map((band) => band.frequency.value);
    const shell = { spec, zone: 'shell', scute: 0 } as const;
    expect(stroke(shell)).toHaveLength(0);
    expect(bands.map((band) => band.frequency.value)).not.toEqual(skinHz);
    expect(stroke(shell)).toHaveLength(0);
    const knock = stroke({ ...shell, scute: 1 });
    expect(knock.map((src) => src.kind)).toEqual(['osc', 'osc']);
    expect(Math.abs(knock[0]!.frequency.value - 260)).toBeLessThan(8);
    expect(Math.abs(knock[1]!.frequency.value - 540)).toBeLessThan(17);
    expect(knock.every((src) => src.stopTime - src.startTime < 0.1)).toBe(true);
    ctx.currentTime += 0.2;
    expect(stroke(skin)).toHaveLength(0);
    expect(stroke(shell)).toHaveLength(0);
    sound.dispose();
  });

  it('brightens the bulb with a gradual rustle, then settles back on skin', async () => {
    const { sound, stroke, bands } = await setup();
    const spec = getPokemonSpec('bulbasaur');
    const skin = { spec, zone: 'smooth-skin' } as const;
    expect(stroke(skin)).toHaveLength(0);
    const skinHz = Math.max(...bands.map((band) => band.frequency.value));
    const leaf = { spec, zone: 'bulb-leaf' } as const;
    const burst = stroke(leaf);
    expect(Math.max(...bands.map((band) => band.frequency.value))).toBeGreaterThan(skinHz * 2);
    expect(burst).toHaveLength(1);
    expect(burst[0]!.kind).toBe('buf');
    expect(burst[0]!.stopTime - burst[0]!.startTime).toBeGreaterThanOrEqual(0.09);
    expect(stroke(leaf)).toHaveLength(0);
    expect(stroke(skin)).toHaveLength(0);
    expect(Math.max(...bands.map((band) => band.frequency.value))).toBe(skinHz);
    sound.dispose();
  });

  it('softens the ruff and plush and adds ember pops and flutter to the flame', async () => {
    const { ctx, stroke, bands, sound } = await setup();
    const eevee = getPokemonSpec('eevee');
    const cutoff = () => Math.max(...bands.map((band) => band.frequency.value));
    expect(stroke({ spec: eevee, zone: 'short-fur' })).toHaveLength(0);
    const back = cutoff();
    stroke({ spec: eevee, zone: 'fluffy-ruff' });
    expect(cutoff()).toBeLessThan(back);
    stroke({ spec: getPokemonSpec('jigglypuff'), zone: 'bouncy-plush' });
    expect(cutoff()).toBeLessThan(back);
    const charmander = getPokemonSpec('charmander');
    expect(stroke({ spec: charmander, zone: 'smooth-skin' })).toHaveLength(0);
    const flame = stroke({ spec: charmander, zone: 'flame-tail' });
    expect(flame.some((s) => s.stopTime - s.startTime < 0.041)).toBe(true);
    expect(flame.some((s) => s.stopTime - s.startTime > 0.1)).toBe(true);
    sound.dispose();
    expect(ctx.nodes.every((node) => node.disconnected)).toBe(true);
  });

  it('discharges on tail and cheeks in short clusters without a pitched ping', async () => {
    const { ctx, sound, stroke } = await setup();
    for (const input of [{}, { zone: 'short-fur' as const, cheekProximity: 0.9 }]) {
      const sparks = stroke(input);
      expect(sparks.length).toBeGreaterThanOrEqual(2);
      expect(sparks.every((s) => s.kind === 'buf' && s.stopTime - s.startTime >= 0.014 && s.stopTime - s.startTime <= 0.026)).toBe(true);
      const spacing = sparks[1]!.startTime - sparks[0]!.startTime;
      expect(spacing).toBeGreaterThanOrEqual(0.018);
      expect(spacing).toBeLessThanOrEqual(0.04);
      expect(stroke(input)).toHaveLength(0);
      ctx.currentTime += 0.5;
    }
    expect(stroke({ zone: 'short-fur' })).toHaveLength(1);
    sound.dispose();
  });

  it('gates voices by comfort and disconnects every one-shot source, filter and gain', async () => {
    const { sound, ctx, stroke } = await setup();
    const nodeCount = ctx.nodes.length;
    expect(stroke({ comfort: 0.5, trillTriggered: true, crackles: [] })).toHaveLength(0);
    const shots = stroke({ trillTriggered: true });
    const notes = shots.filter((src) => src.kind === 'osc');
    expect(notes).toHaveLength(2);
    expect(notes[1]!.startTime).toBeGreaterThan(notes[0]!.stopTime);
    for (const shot of shots) {
      expect(shot.stopTime - shot.startTime).toBeLessThan(0.3);
      shot.onended?.();
    }
    expect(ctx.nodes.slice(nodeCount).every((node) => node.disconnected)).toBe(true);
    sound.dispose();
    expect(ctx.state).toBe('closed');
    expect(ctx.sources.every((src) => src.disconnected)).toBe(true);
  });

  it('retries iOS interrupted resume across gestures, mutes hidden tabs and restores on return', async () => {
    const { ctx, sound, doc, winListeners, masterGain } = await setup();
    masterGain.gain.targets.length = 0;
    ctx.state = 'interrupted';
    ctx.dispatchEvent(new Event('statechange'));
    expect(winListeners.get('pointerdown')?.length).toBe(1);
    expect(winListeners.get('pointerup')?.length).toBe(1);
    expect(winListeners.get('click')?.length).toBe(1);
    expect(winListeners.get('keydown')?.length).toBe(1);

    const flushAsync = () => new Promise<void>((r) => setTimeout(r, 0));

    // First gesture (pointerdown): resume() rejects and context remains interrupted
    ctx.resumeBehavior = async () => {
      throw new Error('NotAllowedError');
    };
    const resumeBeforeReject = ctx.resumeCalls;
    for (const cb of [...(winListeners.get('pointerdown') ?? [])]) cb();
    await flushAsync();
    expect(ctx.resumeCalls).toBe(resumeBeforeReject + 1);
    expect(masterGain.gain.targets).toEqual([]);
    // Listeners must have been re-attached after rejection
    expect(winListeners.get('pointerup')?.length).toBe(1);
    expect(winListeners.get('click')?.length).toBe(1);

    // Second gesture (pointerup): resume() resolves without error but context stays interrupted -> still re-attaches
    ctx.resumeBehavior = async () => {
      // OS audio session not yet released; stays 'interrupted'
    };
    for (const cb of [...(winListeners.get('pointerup') ?? [])]) cb();
    await flushAsync();
    expect(ctx.resumeCalls).toBe(resumeBeforeReject + 2);
    expect(masterGain.gain.targets).toEqual([]);
    expect(winListeners.get('click')?.length).toBe(1);

    // Third gesture (click): resume() succeeds -> restores masterGain to 1 and detaches listeners
    ctx.resumeBehavior = async function (this: MockAudioContext) {
      this.state = 'running';
    };
    for (const cb of [...(winListeners.get('click') ?? [])]) cb();
    await flushAsync();
    expect(ctx.resumeCalls).toBe(resumeBeforeReject + 3);
    expect(masterGain.gain.targets.at(-1)).toBe(1);
    expect(winListeners.get('pointerdown')?.length ?? 0).toBe(0);
    expect(winListeners.get('pointerup')?.length ?? 0).toBe(0);
    expect(winListeners.get('click')?.length ?? 0).toBe(0);
    expect(winListeners.get('keydown')?.length ?? 0).toBe(0);

    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(masterGain.gain.targets.at(-1)).toBe(0);

    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(masterGain.gain.targets.at(-1)).toBe(1);

    sound.dispose();
  });
});

describe('Charmander tail flame & bounce glow proportions scaling', () => {
  it('scales bounce glowR, flame haloR, and halo offset proportionally with proportions.sizeScale', () => {
    const charmander = getPokemonSpec('charmander');
    const view = computeStageView(
      { left: 0, top: 0, right: 900, bottom: 554, width: 900, height: 554 },
      false,
      0,
      1
    );

    const measureAtSizeStep = (sizeStep: number) => {
      const props = createProportionsState(sizeStep, 5);
      const tail = new TailPhysics();
      const socket =
        charmander.secondary.topology === 'rear-tail'
          ? charmander.secondary.socketUV
          : charmander.homePad;
      tail.configureSpecies(charmander, socket, props);

      const radii: number[] = [];
      const ctx = {
        save: () => {},
        restore: () => {},
        translate: () => {},
        rotate: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        bezierCurveTo: () => {},
        closePath: () => {},
        clip: () => {},
        transform: () => {},
        drawImage: () => {},
        fillRect: () => {},
        fill: () => {},
        createRadialGradient: (_x0: number, _y0: number, _r0: number, _x1: number, _y1: number, r1: number) => {
          radii.push(r1);
          return { addColorStop: () => {} };
        },
        fillStyle: '',
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      } as unknown as CanvasRenderingContext2D;

      const tailImg = { naturalWidth: 256, naturalHeight: 128, width: 256, height: 128 } as HTMLImageElement;
      drawRearTail(ctx, view, charmander, tail, tailImg, 0);
      drawCharmanderFlame(ctx, view, charmander, tail, 0.5, 0, true, false);
      return { glowR: radii[0]!, haloR: radii[1]!, sizeScale: props.sizeScale };
    };

    const small = measureAtSizeStep(0); // 65%
    const normal = measureAtSizeStep(5); // 100%

    expect(small.glowR / normal.glowR).toBeCloseTo(small.sizeScale / normal.sizeScale, 4);
    expect(small.haloR / normal.haloR).toBeCloseTo(small.sizeScale / normal.sizeScale, 4);
  });
});
