import { afterEach, describe, expect, it } from 'vitest';
import { SoundEngine } from '../src/audio/soundEngine';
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

describe('SoundEngine silence, iOS interrupted recovery, and node disconnect hygiene', () => {
  it('silences corona/crackles when stationary or withdrawn, disconnects one-shot GainNodes, and recovers from interrupted statechange', async () => {
    const docListeners = new Map<string, Array<() => void>>();
    const winListeners = new Map<string, Array<() => void>>();
    const ctxListeners = new Map<string, Array<() => void>>();

    let docHidden = false;
    globalThis.document = {
      get hidden() {
        return docHidden;
      },
      addEventListener: (type: string, cb: () => void) => {
        const list = docListeners.get(type) ?? [];
        list.push(cb);
        docListeners.set(type, list);
      },
      removeEventListener: (type: string, cb: () => void) => {
        const list = docListeners.get(type) ?? [];
        docListeners.set(type, list.filter((fn) => fn !== cb));
      },
    } as unknown as Document;

    interface MockParam {
      targets: number[];
      setValueAtTime: (v: number) => void;
      setTargetAtTime: (v: number) => void;
      linearRampToValueAtTime: (v: number) => void;
      exponentialRampToValueAtTime: (v: number) => void;
    }

    const makeParam = (): MockParam => {
      const targets: number[] = [];
      return {
        targets,
        setValueAtTime: (v: number) => targets.push(v),
        setTargetAtTime: (v: number) => targets.push(v),
        linearRampToValueAtTime: (v: number) => targets.push(v),
        exponentialRampToValueAtTime: (v: number) => targets.push(v),
      };
    };

    const createdGains: Array<{ gain: MockParam; disconnected: boolean }> = [];
    const createdOneShotSources: Array<{ onended: (() => void) | null; kind: 'buf' | 'osc' }> = [];
    let resumeCalls = 0;
    let resumeBehavior: () => Promise<void> = async function (this: MockAudioContext) {
      this.state = 'running';
    };

    class MockAudioContext {
      sampleRate = 48000;
      currentTime = 1.0;
      state = 'suspended';
      destination = {};

      addEventListener(type: string, cb: () => void) {
        const list = ctxListeners.get(type) ?? [];
        list.push(cb);
        ctxListeners.set(type, list);
      }

      removeEventListener(type: string, cb: () => void) {
        const list = ctxListeners.get(type) ?? [];
        ctxListeners.set(type, list.filter((fn) => fn !== cb));
      }

      createBuffer(_ch: number, len: number) {
        const data = new Float32Array(len);
        return { getChannelData: () => data };
      }

      createGain() {
        const node = {
          gain: makeParam(),
          disconnected: false,
          connect: () => {},
          disconnect: () => {
            node.disconnected = true;
          },
        };
        createdGains.push(node);
        return node;
      }

      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: makeParam(),
          Q: makeParam(),
          connect: () => {},
          disconnect: () => {},
        };
      }

      createBufferSource() {
        const src = {
          buffer: null,
          loop: false,
          playbackRate: makeParam(),
          onended: null as (() => void) | null,
          kind: 'buf' as const,
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
        createdOneShotSources.push(src);
        return src;
      }

      createOscillator() {
        const osc = {
          type: 'sine',
          frequency: makeParam(),
          onended: null as (() => void) | null,
          kind: 'osc' as const,
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
        createdOneShotSources.push(osc);
        return osc;
      }

      async resume() {
        resumeCalls++;
        await resumeBehavior.call(this);
      }

      async close() {
        this.state = 'closed';
      }
    }

    let activeCtx: MockAudioContext | null = null;
    class CapturingAudioContext extends MockAudioContext {
      constructor() {
        super();
        activeCtx = this;
      }
    }

    globalThis.window = {
      AudioContext: CapturingAudioContext,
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

    const pikachu = getPokemonSpec('pikachu');
    const sound = new SoundEngine();
    expect(await sound.toggle(pikachu)).toBe(true);
    expect(activeCtx).not.toBeNull();

    // Persistent graph allocates 8 GainNodes: masterGain(0), foleyGain(1), purrPulseGain(2),
    // purrLfoDepth(3), purrMasterGain(4), harmonicTrim(5), humGain(6), coronaGain(7)
    const masterGain = createdGains[0]!;
    const coronaGain = createdGains[7]!;
    const baseSourceCount = createdOneShotSources.length;

    // 1. Stationary tail hover (speed = 0): coronaTarget = 0, zero crackle nodes spawned
    sound.update(0.016, {
      spec: pikachu,
      activeStroke: true,
      strokingTail: true,
      pressure: 0.9,
      speed: 0,
      comfort: 0.5,
      airflow: 0.5,
      staticCharge: 0.95,
      trillTriggered: false,
      crackles: [{ intensity: 0.9, nearTail: true, pitchJitter: 0.4 }],
    });
    expect(coronaGain.gain.targets.at(-1)).toBe(0);
    expect(createdOneShotSources.length).toBe(baseSourceCount);

    // 2. Withdrawn (activeStroke = false): coronaTarget = 0, zero crackle nodes spawned
    sound.update(0.016, {
      spec: pikachu,
      activeStroke: false,
      strokingTail: false,
      pressure: 0,
      speed: 0.25,
      comfort: 0.5,
      airflow: 0.5,
      staticCharge: 0.95,
      trillTriggered: false,
      crackles: [{ intensity: 0.9, nearTail: true, pitchJitter: 0.4 }],
    });
    expect(coronaGain.gain.targets.at(-1)).toBe(0);
    expect(createdOneShotSources.length).toBe(baseSourceCount);

    // 3. Active brisk motion on tail + trill: coronaGain > 0, spawns trill + crackle nodes and disconnects onended
    const gainsBeforeBurst = createdGains.length;
    sound.update(0.016, {
      spec: pikachu,
      activeStroke: true,
      strokingTail: true,
      pressure: 0.9,
      speed: 0.35,
      comfort: 0.7,
      airflow: 0.5,
      staticCharge: 0.95,
      trillTriggered: true,
      crackles: [{ intensity: 0.9, nearTail: true, pitchJitter: 0.4 }],
    });
    expect(coronaGain.gain.targets.at(-1)).toBeGreaterThan(0.02);
    expect(createdOneShotSources.length).toBe(baseSourceCount + 3); // trill osc + crackle noise + crackle ping
    const oneShotGains = createdGains.slice(gainsBeforeBurst);
    expect(oneShotGains).toHaveLength(3);

    for (const src of createdOneShotSources.slice(baseSourceCount)) {
      src.onended?.();
    }
    for (const g of oneShotGains) {
      expect(g.disconnected).toBe(true);
    }

    // 4. Non-visibility iOS 'interrupted' statechange attaches gesture resume on pointerdown/pointerup/click/keydown.
    //    If resume() rejects on pointerdown, listeners re-attach so pointerup/click resumes and restores masterGain to 1.
    masterGain.gain.targets.length = 0;
    activeCtx!.state = 'interrupted';
    for (const cb of ctxListeners.get('statechange') ?? []) cb();
    expect(winListeners.get('pointerdown')?.length).toBe(1);
    expect(winListeners.get('pointerup')?.length).toBe(1);
    expect(winListeners.get('click')?.length).toBe(1);
    expect(winListeners.get('keydown')?.length).toBe(1);

    const flushAsync = () => new Promise<void>((r) => setTimeout(r, 0));

    // First gesture (pointerdown): resume() rejects and context remains interrupted
    resumeBehavior = async () => {
      throw new Error('NotAllowedError');
    };
    const resumeBeforeReject = resumeCalls;
    for (const cb of [...(winListeners.get('pointerdown') ?? [])]) cb();
    await flushAsync();
    expect(resumeCalls).toBe(resumeBeforeReject + 1);
    expect(masterGain.gain.targets).toEqual([]);
    // Listeners must have been re-attached after rejection
    expect(winListeners.get('pointerup')?.length).toBe(1);
    expect(winListeners.get('click')?.length).toBe(1);

    // Second gesture (pointerup): resume() resolves without error but context stays interrupted -> still re-attaches
    resumeBehavior = async () => {
      // OS audio session not yet released; stays 'interrupted'
    };
    for (const cb of [...(winListeners.get('pointerup') ?? [])]) cb();
    await flushAsync();
    expect(resumeCalls).toBe(resumeBeforeReject + 2);
    expect(masterGain.gain.targets).toEqual([]);
    expect(winListeners.get('click')?.length).toBe(1);

    // Third gesture (click): resume() succeeds -> restores masterGain to 1 and detaches listeners
    resumeBehavior = async function (this: MockAudioContext) {
      this.state = 'running';
    };
    for (const cb of [...(winListeners.get('click') ?? [])]) cb();
    await flushAsync();
    expect(resumeCalls).toBe(resumeBeforeReject + 3);
    expect(masterGain.gain.targets.at(-1)).toBe(1);
    expect(winListeners.get('pointerdown')?.length ?? 0).toBe(0);
    expect(winListeners.get('pointerup')?.length ?? 0).toBe(0);
    expect(winListeners.get('click')?.length ?? 0).toBe(0);
    expect(winListeners.get('keydown')?.length ?? 0).toBe(0);

    // 5. Tab hidden ramps masterGain to 0, returning visible restores to 1
    docHidden = true;
    for (const cb of docListeners.get('visibilitychange') ?? []) cb();
    expect(masterGain.gain.targets.at(-1)).toBe(0);

    docHidden = false;
    for (const cb of docListeners.get('visibilitychange') ?? []) cb();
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
