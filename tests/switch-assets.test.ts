import { afterEach, describe, expect, it } from 'vitest';
import {
  createSession,
  handleKeyDown,
  handlePointerDown,
  type InteractionContext,
} from '../src/core/interaction';
import { createProportionsState } from '../src/core/proportions';
import {
  handleStageBlur,
  SwitchController,
  syncExpandButtonState,
  type AssetLoaderLike,
  type ButtonLike,
} from '../src/core/switchController';
import type { HandStyle, PokemonId, SceneId } from '../src/core/types';
import { TailPhysics } from '../src/physics/tailPhysics';
import {
  AssetStore,
  MASK_H,
  MASK_W,
  SilhouetteMask,
  type ActiveHandImages,
  type SpeciesAssetBundle,
} from '../src/pokemon/assets';
import { getPokemonSpec, POKEMON_ORDER } from '../src/pokemon/registry';

const originalDocument = globalThis.document;
const originalImage = globalThis.Image;

afterEach(() => {
  if (originalDocument === undefined) {
    // @ts-expect-error restoring undefined global in node test env
    delete globalThis.document;
  } else {
    globalThis.document = originalDocument;
  }
  if (originalImage === undefined) {
    // @ts-expect-error restoring undefined global in node test env
    delete globalThis.Image;
  } else {
    globalThis.Image = originalImage;
  }
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function installSyntheticCanvas(
  alphaAt: (x: number, y: number, w: number, h: number) => number
) {
  type Draw = [src: string, operation: string, ...args: number[]];
  const draws = new Map<object, Draw[]>();
  globalThis.document = {
    createElement: () => {
      const calls: Draw[] = [];
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          clearRect: () => {},
          globalCompositeOperation: 'source-over',
          drawImage(image: HTMLImageElement, ...args: number[]) {
            calls.push([image.src, this.globalCompositeOperation, ...args]);
          },
          getImageData: (_sx: number, _sy: number, sw: number, sh: number) => {
            const data = new Uint8ClampedArray(sw * sh * 4);
            for (let y = 0; y < sh; y++) {
              for (let x = 0; x < sw; x++) {
                const idx = (y * sw + x) * 4;
                data[idx] = 220;
                data[idx + 1] = 190;
                data[idx + 2] = 160;
                data[idx + 3] = alphaAt(x, y, sw, sh);
              }
            }
            return { data };
          },
        }),
      };
      draws.set(canvas, calls);
      return canvas;
    },
  } as unknown as Document;
  return draws;
}

function makeFakeButton(dataset: Record<string, string>): ButtonLike & {
  attrs: Record<string, string>;
} {
  const attrs: Record<string, string> = {};
  return {
    dataset,
    attrs,
    setAttribute(name: string, value: string) {
      attrs[name] = value;
    },
  };
}

function makeFakeBundle(id: PokemonId): SpeciesAssetBundle {
  return {
    id,
    body: { src: `${id}-body` } as HTMLImageElement,
    tail: null,
    silhouette: {} as SilhouetteMask,
    quadMask: new Uint8Array(1),
  };
}

function makeFakeHand(tag: string): ActiveHandImages {
  return {
    open: { src: `${tag}-open` } as HTMLImageElement,
    grip: { src: `${tag}-grip` } as HTMLImageElement,
  };
}

function installImages(failOnceUrls = new Set<string>()) {
  const requestCounts = new Map<string, number>();
  class FakeImage {
    naturalWidth = 512;
    naturalHeight = 680;
    decoding = 'async';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private _src = '';

    get src(): string {
      return this._src;
    }

    set src(url: string) {
      this._src = url;
      requestCounts.set(url, (requestCounts.get(url) ?? 0) + 1);
      queueMicrotask(() => {
        if (failOnceUrls.has(url)) {
          failOnceUrls.delete(url);
          this.onerror?.();
        } else {
          this.onload?.();
        }
      });
    }
  }

  globalThis.Image = FakeImage as unknown as typeof Image;
  return requestCounts;
}

describe('Dainty manicures', () => {
  it('shares one sheet and caches a separate crop for each species and pose', async () => {
    const draws = installSyntheticCanvas(() => 255);
    const requests = installImages();
    const store = new AssetStore();
    const rows = ['pikachu', 'eevee', 'bulbasaur', 'charmander', 'squirtle', 'jigglypuff'] as const;
    const sheet = './assets/hand-feminine-manicures.webp';
    await Promise.all(rows.map(async (id, row) => {
      const spec = getPokemonSpec(id);
      const hands = await store.loadHandImages('feminine', spec);
      const cached = store.getCachedHandImages('feminine', spec);
      for (const pose of ['open', 'grip'] as const) {
        expect(cached?.[pose]).toBe(hands[pose]);
        expect(hands[pose]).toMatchObject({ width: 512, height: 680 });
        expect(draws.get(hands[pose])).toEqual([
          [`./assets/hand-feminine-${pose}.webp`, 'source-over', 0, 0],
          [sheet, 'source-atop', pose === 'open' ? 0 : 232, row * 168, 232, 168, 128, 36, 232, 168],
        ]);
      }
    }));
    expect(draws.size).toBe(12);
    expect(requests).toEqual(new Map([
      ['./assets/hand-feminine-open.webp', 1],
      ['./assets/hand-feminine-grip.webp', 1],
      [sheet, 1],
    ]));
  });
});

describe('AssetStore rejected-promise eviction and retry recovery', () => {
  it('evicts rejected promises and successfully re-fetches across loadScene, loadHandImages, and loadSpecies', async () => {
    installSyntheticCanvas(() => 255);

    const failOnceUrls = new Set<string>([
      './assets/grass.webp',
      './assets/hand-grip.webp',
      './assets/hand-feminine-manicures.webp',
      'assets/eevee-tail.webp',
    ]);

    const requestCounts = installImages(failOnceUrls);
    const store = new AssetStore();
    const pikachu = getPokemonSpec('pikachu');
    const eevee = getPokemonSpec('eevee');

    // 1. loadScene: first load rejects, retry re-fetches and caches
    await expect(store.loadScene('grass')).rejects.toThrow('Failed to load image');
    expect(store.getCachedScene('grass')).toBeUndefined();
    const grassImg = await store.loadScene('grass');
    expect(store.getCachedScene('grass')).toBe(grassImg);
    expect(requestCounts.get('./assets/grass.webp')).toBe(2);
    // Subsequent call returns cached image without another network request
    expect(await store.loadScene('grass')).toBe(grassImg);
    expect(requestCounts.get('./assets/grass.webp')).toBe(2);

    // 2. loadHandImages (classic): fails on grip asset, evicts promise, retry succeeds
    await expect(store.loadHandImages('classic', pikachu)).rejects.toThrow('Failed to load image');
    expect(store.getCachedHandImages('classic', pikachu)).toBeNull();
    const classicHands = await store.loadHandImages('classic', pikachu);
    expect(store.getCachedHandImages('classic', pikachu)).toBe(classicHands);
    expect(requestCounts.get('./assets/hand-grip.webp')).toBe(2);
    expect(requestCounts.has('./assets/hand-feminine-manicures.webp')).toBe(false);

    // 3. loadHandImages (feminine): fails on manicure sheet, evicts promise, retry succeeds
    await expect(store.loadHandImages('feminine', pikachu)).rejects.toThrow('Failed to load image');
    expect(store.getCachedHandImages('feminine', pikachu)).toBeNull();
    const feminineHands = await store.loadHandImages('feminine', pikachu);
    expect(feminineHands.open).toBeDefined();
    expect(feminineHands.grip).toBeDefined();
    expect(store.getCachedHandImages('feminine', pikachu)).toEqual(feminineHands);
    expect(requestCounts.get('./assets/hand-feminine-manicures.webp')).toBe(2);

    // 4. loadSpecies: fails on tail asset, evicts promise, retry succeeds and caches bundle
    await expect(store.loadSpecies(eevee)).rejects.toThrow('Failed to load image');
    expect(store.getCachedSpecies('eevee')).toBeUndefined();
    const eeveeBundle = await store.loadSpecies(eevee);
    expect(eeveeBundle.id).toBe('eevee');
    expect(eeveeBundle.tail).not.toBeNull();
    expect(store.getCachedSpecies('eevee')).toBe(eeveeBundle);
    expect(requestCounts.get('assets/eevee-tail.webp')).toBe(2);
  });
});

describe('SwitchController failed-load rollback, retry recovery, and stale-ticket cancellation', () => {
  function createHarness() {
    const urlUpdates: Array<{ key: string; value: string }> = [];
    const savedPrefs: Array<{ scene: SceneId; handStyle: HandStyle }> = [];
    const announcements: string[] = [];
    const committedSpecies: PokemonId[] = [];

    const stageAttrs: Record<string, string> = {};
    const stageDataset: Record<string, string | undefined> = {};
    const stage = {
      dataset: stageDataset,
      attrs: stageAttrs,
      setAttribute(name: string, value: string) {
        stageAttrs[name] = value;
      },
    };
    const retryBtn = { hidden: true };
    const choiceButtons = POKEMON_ORDER.map((id) => makeFakeButton({ pokemon: id }));
    const sceneButtons = (['cushion', 'couch', 'grass'] as const).map((scene) =>
      makeFakeButton({ scene })
    );
    const handButtons = (['classic', 'feminine'] as const).map((hand) =>
      makeFakeButton({ hand })
    );

    const sceneHandlers = new Map<SceneId, () => Promise<HTMLImageElement>>();
    const handHandlers = new Map<string, () => Promise<ActiveHandImages>>();
    const speciesHandlers = new Map<PokemonId, () => Promise<SpeciesAssetBundle>>();
    const cachedHands = new Map<string, ActiveHandImages>();

    const assets: AssetLoaderLike = {
      loadScene(id) {
        const fn = sceneHandlers.get(id);
        if (fn) return fn();
        return Promise.resolve({ src: `scene-${id}` } as HTMLImageElement);
      },
      async loadHandImages(style, spec) {
        const key = `${style}:${spec.id}`;
        const fn = handHandlers.get(key) ?? handHandlers.get(style);
        const loaded = fn ? await fn() : makeFakeHand(key);
        cachedHands.set(key, loaded);
        return loaded;
      },
      getCachedHandImages(style, spec) {
        return cachedHands.get(`${style}:${spec.id}`) ?? null;
      },
      loadSpecies(spec) {
        const fn = speciesHandlers.get(spec.id);
        if (fn) return fn();
        return Promise.resolve(makeFakeBundle(spec.id));
      },
    };

    const controller = new SwitchController({
      initialPokemon: 'pikachu',
      initialScene: 'cushion',
      initialHandStyle: 'classic',
      assets,
      stage,
      retryBtn,
      choiceButtons,
      sceneButtons,
      handButtons,
      syncUrlParam: (key, value) => urlUpdates.push({ key, value }),
      persistPreferences: (prefs) => savedPrefs.push(prefs),
      announce: (msg) => announcements.push(msg),
      onSpeciesCommitted: (spec) => committedSpecies.push(spec.id),
    });
    controller.syncInitialUI();

    const choicePressed = (id: PokemonId) =>
      choiceButtons.find((b) => b.dataset.pokemon === id)?.attrs['aria-pressed'];
    const scenePressed = (scene: SceneId) =>
      sceneButtons.find((b) => b.dataset.scene === scene)?.attrs['aria-pressed'];
    const handPressed = (style: HandStyle) =>
      handButtons.find((b) => b.dataset.hand === style)?.attrs['aria-pressed'];

    return {
      controller,
      stage,
      retryBtn,
      urlUpdates,
      savedPrefs,
      announcements,
      committedSpecies,
      sceneHandlers,
      handHandlers,
      speciesHandlers,
      choicePressed,
      scenePressed,
      handPressed,
    };
  }

  it('rolls back species aria-pressed, defers URL sync until commit, and supports direct click-to-retry and #retry', async () => {
    const h = createHarness();
    await h.controller.loadAndActivate('pikachu', false);
    expect(h.controller.ready).toBe(true);
    expect(h.choicePressed('pikachu')).toBe('true');
    expect(h.stage.attrs['aria-label']).toBe('Pet Pikachu');
    expect(h.urlUpdates).toEqual([]);

    // Fail switching to Eevee
    const eeveeDeferred = createDeferred<SpeciesAssetBundle>();
    h.speciesHandlers.set('eevee', () => eeveeDeferred.promise);

    const eeveeAttempt = h.controller.handleChoiceClick('eevee');
    // While loading: URL must NOT be mutated prematurely
    expect(h.urlUpdates).toEqual([]);
    expect(h.stage.attrs['aria-label']).toBe('Pet Pikachu');

    eeveeDeferred.reject(new Error('network error'));
    await eeveeAttempt;

    // Rolled back cleanly to Pikachu, URL untouched, #retry visible targeting eevee
    expect(h.controller.currentId).toBe('pikachu');
    expect(h.controller.selectedId).toBe('pikachu');
    expect(h.controller.retryPokemonId).toBe('eevee');
    expect(h.choicePressed('pikachu')).toBe('true');
    expect(h.choicePressed('eevee')).toBe('false');
    expect(h.stage.attrs['aria-label']).toBe('Pet Pikachu');
    expect(h.urlUpdates).toEqual([]);
    expect(h.retryBtn.hidden).toBe(false);

    // Direct click-to-retry on the failed Eevee swatch succeeds and commits URL + ARIA
    h.speciesHandlers.delete('eevee');
    await h.controller.handleChoiceClick('eevee');
    expect(h.controller.currentId).toBe('eevee');
    expect(h.controller.selectedId).toBe('eevee');
    expect(h.choicePressed('eevee')).toBe('true');
    expect(h.choicePressed('pikachu')).toBe('false');
    expect(h.stage.attrs['aria-label']).toBe('Pet Eevee');
    expect(h.urlUpdates).toEqual([{ key: 'pokemon', value: 'eevee' }]);
    expect(h.retryBtn.hidden).toBe(true);

    // Now fail switching to Charmander, then recover via #retry (retryPokemonId = 'charmander')
    h.speciesHandlers.set('charmander', () => Promise.reject(new Error('offline')));
    await h.controller.handleChoiceClick('charmander');
    expect(h.controller.currentId).toBe('eevee');
    expect(h.controller.selectedId).toBe('eevee');
    expect(h.controller.retryPokemonId).toBe('charmander');
    expect(h.choicePressed('eevee')).toBe('true');
    expect(h.choicePressed('charmander')).toBe('false');
    expect(h.retryBtn.hidden).toBe(false);
    expect(h.urlUpdates).toHaveLength(1);

    h.speciesHandlers.delete('charmander');
    await h.controller.handleRetryClick();
    expect(h.controller.currentId).toBe('charmander');
    expect(h.controller.selectedId).toBe('charmander');
    expect(h.choicePressed('charmander')).toBe('true');
    expect(h.choicePressed('eevee')).toBe('false');
    expect(h.stage.attrs['aria-label']).toBe('Pet Charmander');
    expect(h.urlUpdates.at(-1)).toEqual({ key: 'pokemon', value: 'charmander' });
    expect(h.retryBtn.hidden).toBe(true);
  });

  it('ignores out-of-order stale species resolves and rejections without clobbering newer commits', async () => {
    const h = createHarness();
    await h.controller.loadAndActivate('pikachu', false);

    // Stale resolve case
    const slowBulba = createDeferred<SpeciesAssetBundle>();
    h.speciesHandlers.set('bulbasaur', () => slowBulba.promise);
    const pBulba = h.controller.handleChoiceClick('bulbasaur');

    await h.controller.handleChoiceClick('squirtle');
    expect(h.controller.currentId).toBe('squirtle');
    expect(h.stage.attrs['aria-label']).toBe('Pet Squirtle');
    expect(h.urlUpdates).toEqual([{ key: 'pokemon', value: 'squirtle' }]);

    slowBulba.resolve(makeFakeBundle('bulbasaur'));
    await pBulba;

    expect(h.controller.currentId).toBe('squirtle');
    expect(h.controller.selectedId).toBe('squirtle');
    expect(h.choicePressed('squirtle')).toBe('true');
    expect(h.choicePressed('bulbasaur')).toBe('false');
    expect(h.stage.attrs['aria-label']).toBe('Pet Squirtle');
    expect(h.urlUpdates).toEqual([{ key: 'pokemon', value: 'squirtle' }]);

    // Stale reject case
    const slowJiggly = createDeferred<SpeciesAssetBundle>();
    h.speciesHandlers.set('jigglypuff', () => slowJiggly.promise);
    const pJiggly = h.controller.handleChoiceClick('jigglypuff');

    await h.controller.handleChoiceClick('eevee');
    expect(h.controller.currentId).toBe('eevee');
    expect(h.retryBtn.hidden).toBe(true);

    slowJiggly.reject(new Error('timeout'));
    await pJiggly;

    expect(h.controller.currentId).toBe('eevee');
    expect(h.controller.selectedId).toBe('eevee');
    expect(h.choicePressed('eevee')).toBe('true');
    expect(h.retryBtn.hidden).toBe(true);
    expect(h.urlUpdates.at(-1)).toEqual({ key: 'pokemon', value: 'eevee' });
  });

  it('rolls back failed scene and hand switches, allows direct click-to-retry, and drops stale tickets', async () => {
    const h = createHarness();
    await h.controller.loadAndActivate('pikachu', false);

    // Scene failure rollback + direct click-to-retry
    h.sceneHandlers.set('grass', () => Promise.reject(new Error('404')));
    await h.controller.handleSceneClick('grass');
    expect(h.controller.currentScene).toBe('cushion');
    expect(h.controller.selectedScene).toBe('cushion');
    expect(h.scenePressed('cushion')).toBe('true');
    expect(h.scenePressed('grass')).toBe('false');
    expect(h.urlUpdates).toEqual([]);
    expect(h.savedPrefs).toEqual([]);

    h.sceneHandlers.delete('grass');
    await h.controller.handleSceneClick('grass');
    expect(h.controller.currentScene).toBe('grass');
    expect(h.scenePressed('grass')).toBe('true');
    expect(h.scenePressed('cushion')).toBe('false');
    expect(h.urlUpdates.at(-1)).toEqual({ key: 'scene', value: 'grass' });
    expect(h.savedPrefs.at(-1)).toEqual({ scene: 'grass', handStyle: 'classic' });

    // Scene out-of-order stale ticket cancellation
    const slowCouch = createDeferred<HTMLImageElement>();
    h.sceneHandlers.set('couch', () => slowCouch.promise);
    const pCouch = h.controller.handleSceneClick('couch');
    await h.controller.handleSceneClick('cushion');
    slowCouch.resolve({ src: 'scene-couch' } as HTMLImageElement);
    await pCouch;
    expect(h.controller.currentScene).toBe('cushion');
    expect(h.scenePressed('cushion')).toBe('true');
    expect(h.urlUpdates.at(-1)).toEqual({ key: 'scene', value: 'cushion' });

    // Hand failure rollback + direct click-to-retry
    h.handHandlers.set('feminine', () => Promise.reject(new Error('500')));
    await h.controller.handleHandClick('feminine');
    expect(h.controller.currentHandStyle).toBe('classic');
    expect(h.controller.selectedHandStyle).toBe('classic');
    expect(h.handPressed('classic')).toBe('true');
    expect(h.handPressed('feminine')).toBe('false');
    expect(h.urlUpdates.at(-1)).toEqual({ key: 'scene', value: 'cushion' });

    h.handHandlers.delete('feminine');
    await h.controller.handleHandClick('feminine');
    expect(h.controller.currentHandStyle).toBe('feminine');
    expect(h.handPressed('feminine')).toBe('true');
    expect(h.handPressed('classic')).toBe('false');
    expect(h.urlUpdates.at(-1)).toEqual({ key: 'hand', value: 'feminine' });
    expect(h.savedPrefs.at(-1)).toEqual({ scene: 'cushion', handStyle: 'feminine' });

    // Hand out-of-order stale ticket cancellation (stale reject ignored)
    const slowClassic = createDeferred<ActiveHandImages>();
    h.handHandlers.set('classic', () => slowClassic.promise);
    const pClassic = h.controller.handleHandClick('classic');
    await h.controller.handleHandClick('feminine');
    slowClassic.reject(new Error('aborted'));
    await pClassic;
    expect(h.controller.currentHandStyle).toBe('feminine');
    expect(h.handPressed('feminine')).toBe('true');
  });
});

describe('#stage blur and #expand ARIA toggle helpers', () => {
  function makeBasicCtx(): InteractionContext {
    const spec = getPokemonSpec('pikachu');
    const proportions = createProportionsState();
    const tail = new TailPhysics();
    tail.configureSpecies(spec, spec.homePad, proportions);
    return {
      spec,
      proportions,
      tail: tail.getInteractionInfo(),
      hitTester: {
        testBody: (uv) => ({ inside: true, snappedUV: uv, edgeDistance: 0.05 }),
      },
      currentAltitude: 0,
    };
  }

  it('withdraws on #stage blur when heldKey !== null, but preserves active touch pointer when heldKey === null', () => {
    const spec = getPokemonSpec('pikachu');
    const ctx = makeBasicCtx();

    // Case 1: keyboard stroke held -> stage blur withdraws and clears heldKey
    const kbSession = createSession(spec);
    expect(handleKeyDown(kbSession, ' ', { repeat: false, isStageTarget: true }, ctx)).toBe(true);
    expect(kbSession.heldKey).toBe('back');
    expect(kbSession.mode.kind).toBe('stroke-body');

    expect(handleStageBlur(kbSession, 0)).toBe(true);
    expect(kbSession.heldKey).toBeNull();
    expect(kbSession.mode.kind).toBe('withdraw');

    // Case 2: touch pointer active with heldKey === null -> stage blur is ignored
    const touchSession = createSession(spec);
    handlePointerDown(
      touchSession,
      {
        type: 'pointerdown',
        pointerId: 42,
        pointerType: 'touch',
        button: 0,
        buttons: 1,
        pressure: 0.8,
        clientX: 400,
        clientY: 300,
        isInsideButton: false,
        roomUV: spec.bodyCenterUV,
      },
      ctx
    );
    expect(touchSession.activePointerId).toBe(42);
    expect(touchSession.heldKey).toBeNull();
    expect(touchSession.mode.kind).toBe('stroke-body');

    expect(handleStageBlur(touchSession, 0)).toBe(false);
    expect(touchSession.activePointerId).toBe(42);
    expect(touchSession.mode.kind).toBe('stroke-body');
  });

  it('keeps #expand aria-label stable ("Fullscreen" / "Landscape view") across aria-pressed toggles', () => {
    const viewerClasses = new Set<string>();
    const docClasses = new Set<string>();
    const useAttrs: Record<string, string> = {};
    const btnAttrs: Record<string, string> = {};

    const viewer = {
      classList: { contains: (token: string) => viewerClasses.has(token) },
    };
    const documentElement = {
      classList: {
        toggle: (token: string, force?: boolean) => {
          const next = force ?? !docClasses.has(token);
          if (next) docClasses.add(token);
          else docClasses.delete(token);
          return next;
        },
      },
    };
    const expandBtn = {
      querySelector: () => ({
        setAttribute: (name: string, value: string) => {
          useAttrs[name] = value;
        },
      }),
      setAttribute: (name: string, value: string) => {
        btnAttrs[name] = value;
      },
    };

    // Desktop non-fullscreen -> fullscreen -> non-fullscreen
    syncExpandButtonState({
      viewer,
      expandBtn,
      documentElement,
      fullscreenElement: null,
      isMobilePortrait: false,
    });
    expect(btnAttrs['aria-pressed']).toBe('false');
    expect(btnAttrs['aria-label']).toBe('Fullscreen');
    expect(useAttrs['href']).toBe('#full');
    expect(docClasses.has('is-full-page')).toBe(false);

    syncExpandButtonState({
      viewer,
      expandBtn,
      documentElement,
      fullscreenElement: viewer,
      isMobilePortrait: false,
    });
    expect(btnAttrs['aria-pressed']).toBe('true');
    expect(btnAttrs['aria-label']).toBe('Fullscreen');
    expect(useAttrs['href']).toBe('#exit');
    expect(docClasses.has('is-full-page')).toBe(true);

    // Mobile portrait normal -> landscape -> normal
    syncExpandButtonState({
      viewer,
      expandBtn,
      documentElement,
      fullscreenElement: null,
      isMobilePortrait: true,
    });
    expect(btnAttrs['aria-pressed']).toBe('false');
    expect(btnAttrs['aria-label']).toBe('Landscape view');
    expect(useAttrs['href']).toBe('#rotate');

    viewerClasses.add('landscape');
    syncExpandButtonState({
      viewer,
      expandBtn,
      documentElement,
      fullscreenElement: null,
      isMobilePortrait: true,
    });
    expect(btnAttrs['aria-pressed']).toBe('true');
    expect(btnAttrs['aria-label']).toBe('Landscape view');
    expect(useAttrs['href']).toBe('#exit');
    expect(docClasses.has('is-full-page')).toBe(true);
  });
});

describe('SilhouetteMask Chamfer distance, margin snap, and proportions scaling', () => {
  it('verifies interior hits, allowMargin snapping toward bodyCenterUV, exterior misses, and proportions scaling', () => {
    const pikachu = getPokemonSpec('pikachu');
    const cx = pikachu.bodyCenterUV.u;
    const cy = pikachu.bodyCenterUV.v;
    const rx = 0.16;
    const ry = 0.14;

    // Synthetic MASK_W x MASK_H ellipse centered on pikachu.bodyCenterUV
    installSyntheticCanvas((x, y, w, h) => {
      const u = x / (w - 1);
      const v = y / (h - 1);
      const norm = ((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2;
      return norm <= 1 ? 255 : 0;
    });

    const mask = new SilhouetteMask({} as HTMLImageElement);
    expect(mask.width).toBe(MASK_W);
    expect(mask.height).toBe(MASK_H);

    // Direct sampleDistance checks (interior positive, outside negative, out-of-bounds penalized)
    expect(mask.sampleDistance(cx, cy)).toBeGreaterThan(0.06);
    expect(mask.sampleDistance(cx + rx + 0.08, cy)).toBeLessThan(-0.05);
    expect(mask.sampleDistance(-0.1, cy)).toBeLessThan(-0.1);

    const normalProps = createProportionsState(5, 5); // 100% size, 100% width

    // 1. Interior hit: inside = true, edgeDistance >= 0, snappedUV unchanged
    const interior = mask.testBody({ u: cx, v: cy }, pikachu, normalProps, false);
    expect(interior.inside).toBe(true);
    expect(interior.edgeDistance).toBeGreaterThanOrEqual(0);
    expect(interior.snappedUV).toEqual({ u: cx, v: cy });

    // 2. Margin snap (~0.026 outside right boundary: between tight 0.012 and allowMargin 0.044)
    const marginPt = { u: cx + rx + 0.026, v: cy };
    const marginAllowed = mask.testBody(marginPt, pikachu, normalProps, true);
    expect(marginAllowed.inside).toBe(true);
    expect(marginAllowed.edgeDistance).toBeLessThan(0);
    expect(marginAllowed.edgeDistance).toBeGreaterThanOrEqual(-0.044);
    expect(marginAllowed.snappedUV.u).toBeLessThan(marginPt.u);
    expect(marginAllowed.snappedUV.u).toBeGreaterThan(cx);

    const marginStrict = mask.testBody(marginPt, pikachu, normalProps, false);
    expect(marginStrict.inside).toBe(false);

    // 3. Exterior miss: far outside fails even with allowMargin = true
    const exterior = mask.testBody({ u: 0.96, v: 0.1 }, pikachu, normalProps, true);
    expect(exterior.inside).toBe(false);
    expect(exterior.edgeDistance).toBeLessThan(-0.044);

    // 4. Proportions scaling via invertProportions:
    //    A point outside the 100% ellipse vertically becomes an interior hit at 114% size / 140% width,
    //    and a point inside near the 100% boundary misses when shrunk to 65% size / 80% width.
    const widePt = { u: cx, v: cy + ry * 1.25 };
    expect(mask.testBody(widePt, pikachu, normalProps, false).inside).toBe(false);
    const largeWideProps = createProportionsState(10, 10); // 114% size, 140% width
    const wideHit = mask.testBody(widePt, pikachu, largeWideProps, false);
    expect(wideHit.inside).toBe(true);
    expect(wideHit.edgeDistance).toBeGreaterThanOrEqual(0);

    const nearEdgePt = { u: cx + rx * 0.85, v: cy };
    expect(mask.testBody(nearEdgePt, pikachu, normalProps, false).inside).toBe(true);
    const smallNarrowProps = createProportionsState(0, 0); // 65% size, 80% width
    expect(mask.testBody(nearEdgePt, pikachu, smallNarrowProps, false).inside).toBe(false);
  });
});
