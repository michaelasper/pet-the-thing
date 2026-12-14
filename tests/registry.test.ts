import { describe, expect, it } from 'vitest';
import {
  loadPreferences,
  parseHandStyle,
  parseSceneId,
  PREFS_STORAGE_KEY,
  resolveInitialPreferences,
  savePreferences,
} from '../src/core/preferences';
import {
  applyProportions,
  closestStep,
  createProportionsState,
  invertProportions,
  loadProportions,
  PROPORTIONS_STORAGE_KEY,
  saveProportions,
  SIZE_STOPS,
  WIDTH_STOPS,
} from '../src/core/proportions';
import {
  DEFAULT_HAND_STYLE,
  DEFAULT_POKEMON_ID,
  DEFAULT_SCENE_ID,
  getPokemonSpec,
  HAND_STYLE_ORDER,
  HAND_STYLES,
  parsePokemonId,
  POKEMON_ORDER,
  POKEMON_REGISTRY,
  SCENE_ORDER,
  SCENE_SPECS,
} from '../src/pokemon/registry';

describe('Pokemon registry & proportions', () => {
  it('defaults to Pikachu as the first companion with dynamic electric config', () => {
    expect(DEFAULT_POKEMON_ID).toBe('pikachu');
    expect(POKEMON_ORDER[0]).toBe('pikachu');
    expect(POKEMON_ORDER).toHaveLength(6);

    const pikachu = getPokemonSpec('pikachu');
    expect(pikachu.electric).toBeDefined();
    expect(pikachu.electric?.cheekAnchorsUV).toHaveLength(2);
    expect(pikachu.secondary.topology).toBe('rear-tail');
    if (pikachu.secondary.topology === 'rear-tail') {
      expect(pikachu.secondary.variant.kind).toBe('lightning-bolt');
    }
  });

  it('normalizes query pokemon ids and falls back to pikachu', () => {
    expect(parsePokemonId('EEVEE')).toBe('eevee');
    expect(parsePokemonId('  bulbasaur ')).toBe('bulbasaur');
    expect(parsePokemonId('mewtwo')).toBe('pikachu');
    expect(parsePokemonId(null)).toBe('pikachu');
  });

  it('keeps all 6 species bounds, sockets, and assets valid', () => {
    for (const id of POKEMON_ORDER) {
      const spec = POKEMON_REGISTRY[id];
      expect(spec.id).toBe(id);
      expect(spec.assets.body).toMatch(/^assets\/.+\.webp$/);
      expect(spec.assets.swatch).toMatch(/^assets\/.+\.webp$/);
      expect(spec.bounds.uMin).toBeLessThan(spec.bounds.uMax);
      expect(spec.bounds.vMin).toBeLessThan(spec.bounds.vMax);
      expect(spec.bodyCenterUV.u).toBeGreaterThan(spec.bounds.uMin);
      expect(spec.bodyCenterUV.u).toBeLessThan(spec.bounds.uMax);
      expect(spec.squishiness).toBeGreaterThan(0.5);
      const { purr, body, formantHz } = spec.audio;
      expect(purr[0]).toBeGreaterThan(0);
      expect(purr[1]).toBeGreaterThan(0);
      expect(purr[1]).toBeLessThan(650);
      expect(body[0]).toBeGreaterThan(0);
      expect(body[1]).toBeGreaterThan(purr[1]);
      expect(formantHz).toBeGreaterThanOrEqual(950);
      expect(formantHz).toBeLessThanOrEqual(1500);
      for (const note of spec.audio.voice) {
        expect(note.every((value) => Number.isFinite(value) && value > 0)).toBe(true);
        expect(note[3]).toBeLessThan(0.3);
      }

      if (spec.secondary.topology === 'rear-tail') {
        expect(spec.secondary.tailAsset).toMatch(/^assets\/.+\.webp$/);
        expect(spec.secondary.length).toBeGreaterThan(0.15);
        expect(spec.secondary.socketUV.u).toBeLessThan(spec.bounds.uMax);
      }
    }

    expect(POKEMON_REGISTRY.bulbasaur.secondary.topology).toBe('dorsal-bulb');
    expect(POKEMON_REGISTRY.jigglypuff.secondary.topology).toBe('cranial-curl');
    expect(POKEMON_REGISTRY.charmander.ears).toBeNull();
    expect(POKEMON_REGISTRY.squirtle.ears).toBeNull();
    expect(POKEMON_REGISTRY.squirtle.shellRegion?.localDentFactor).toBeCloseTo(0.12, 2);
  });

  it('inverts applyProportions exactly across all size and width stops', () => {
    const pikachu = getPokemonSpec('pikachu');
    const samplePoints = [
      { u: 0.22, v: 0.35 },
      { u: 0.45, v: 0.5 },
      { u: 0.67, v: 0.62 },
    ];
    for (const sizePct of [SIZE_STOPS[0], SIZE_STOPS[5], SIZE_STOPS[10]]) {
      for (const widthPct of [WIDTH_STOPS[0], WIDTH_STOPS[5], WIDTH_STOPS[10]]) {
        const sizeScale = sizePct / 100;
        const widthScale = widthPct / 100;
        for (const pt of samplePoints) {
          const forward = applyProportions(pt, pikachu, sizeScale, widthScale);
          const back = invertProportions(forward, pikachu, sizeScale, widthScale);
          expect(back.u).toBeCloseTo(pt.u, 6);
          expect(back.v).toBeCloseTo(pt.v, 6);
        }
      }
    }
  });

  it('maps percentages to nearest stops and handles corrupted or throwing storage safely', () => {
    expect(closestStep(100, SIZE_STOPS)).toBe(5);
    expect(closestStep(139, WIDTH_STOPS)).toBe(10);
    expect(closestStep(Number.NaN, WIDTH_STOPS)).toBe(5);

    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    const custom = createProportionsState(8, 10);
    saveProportions(memoryStorage, custom);
    const loaded = loadProportions(memoryStorage);
    expect(loaded.sizePercent).toBe(108);
    expect(loaded.widthPercent).toBe(140);

    store.set(PROPORTIONS_STORAGE_KEY, '{invalid-json');
    expect(loadProportions(memoryStorage).sizeStep).toBe(5);

    const throwingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => saveProportions(throwingStorage, custom)).not.toThrow();
    expect(loadProportions(throwingStorage).widthStep).toBe(5);
  });

  it('normalizes scene and hand style preferences and persists safely', () => {
    expect(parseSceneId('COUCH')).toBe('couch');
    expect(parseSceneId('  grass ')).toBe('grass');
    expect(parseSceneId('cushion')).toBe('cushion');
    expect(parseSceneId('beach')).toBe('cushion');
    expect(parseSceneId(null)).toBe('cushion');
    expect(parseSceneId(undefined)).toBe('cushion');

    expect(parseHandStyle('FEMININE')).toBe('feminine');
    expect(parseHandStyle('  classic ')).toBe('classic');
    expect(parseHandStyle('robot')).toBe('classic');
    expect(parseHandStyle(null)).toBe('classic');
    expect(parseHandStyle(undefined)).toBe('classic');

    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    savePreferences(memoryStorage, { scene: 'grass', handStyle: 'feminine' });
    expect(loadPreferences(memoryStorage)).toEqual({
      scene: 'grass',
      handStyle: 'feminine',
    });

    // URL query overrides stored prefs when valid; invalid falls back to stored
    expect(resolveInitialPreferences('?scene=couch', memoryStorage)).toEqual({
      scene: 'couch',
      handStyle: 'feminine',
    });
    expect(
      resolveInitialPreferences('?scene=invalid&hand=classic', memoryStorage)
    ).toEqual({
      scene: 'grass',
      handStyle: 'classic',
    });

    // Corrupted JSON and throwing storage safely fall back to defaults
    store.set(PREFS_STORAGE_KEY, '{broken');
    expect(loadPreferences(memoryStorage)).toEqual({
      scene: 'cushion',
      handStyle: 'classic',
    });

    const throwingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() =>
      savePreferences(throwingStorage, { scene: 'couch', handStyle: 'feminine' })
    ).not.toThrow();
    expect(loadPreferences(throwingStorage)).toEqual({
      scene: 'cushion',
      handStyle: 'classic',
    });
  });

  it('defines valid SCENE_SPECS and HAND_STYLES', () => {
    expect(DEFAULT_SCENE_ID).toBe('cushion');
    expect(SCENE_ORDER).toEqual(['cushion', 'couch', 'grass']);
    for (const id of SCENE_ORDER) {
      const scene = SCENE_SPECS[id];
      expect(scene.id).toBe(id);
      expect(scene.label.length).toBeGreaterThan(0);
      expect(scene.asset).toMatch(/^\.\/assets\/.+\.webp$/);
    }

    expect(DEFAULT_HAND_STYLE).toBe('classic');
    expect(HAND_STYLE_ORDER).toEqual(['classic', 'feminine']);
    expect(HAND_STYLES.classic.openAsset).toBe('./assets/hand-open.webp');
    expect(HAND_STYLES.classic.gripAsset).toBe('./assets/hand-grip.webp');
    expect(HAND_STYLES.feminine.openAsset).toBe('./assets/hand-feminine-open.webp');
    expect(HAND_STYLES.feminine.gripAsset).toBe('./assets/hand-feminine-grip.webp');
  });
});
