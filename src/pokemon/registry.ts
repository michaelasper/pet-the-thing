import type {
  HandStyle,
  HandStyleSpec,
  PokemonId,
  PokemonSpec,
  SceneId,
  SceneSpec,
} from '../core/types';

export const POKEMON_ORDER: readonly PokemonId[] = [
  'pikachu',
  'eevee',
  'bulbasaur',
  'charmander',
  'squirtle',
  'jigglypuff',
] as const;

export const DEFAULT_POKEMON_ID: PokemonId = 'pikachu';

export const SCENE_ORDER: readonly SceneId[] = [
  'cushion',
  'couch',
  'grass',
] as const;

export const DEFAULT_SCENE_ID: SceneId = 'cushion';

export const SCENE_SPECS: Readonly<Record<SceneId, SceneSpec>> = {
  cushion: {
    id: 'cushion',
    label: 'Cushion',
    asset: './assets/room.webp',
  },
  couch: {
    id: 'couch',
    label: 'Couch',
    asset: './assets/couch.webp',
  },
  grass: {
    id: 'grass',
    label: 'Grass',
    asset: './assets/grass.webp',
  },
};

export const HAND_STYLE_ORDER: readonly HandStyle[] = [
  'classic',
  'feminine',
] as const;

export const DEFAULT_HAND_STYLE: HandStyle = 'classic';

export const HAND_STYLES: Readonly<Record<HandStyle, HandStyleSpec>> = {
  classic: {
    id: 'classic',
    label: 'Classic',
    openAsset: './assets/hand-open.webp',
    gripAsset: './assets/hand-grip.webp',
  },
  feminine: {
    id: 'feminine',
    label: 'Dainty',
    openAsset: './assets/hand-feminine-open.webp',
    gripAsset: './assets/hand-feminine-grip.webp',
    openNailsAsset: './assets/hand-feminine-open-nails.webp',
    gripNailsAsset: './assets/hand-feminine-grip-nails.webp',
  },
};

export const POKEMON_REGISTRY: Readonly<Record<PokemonId, PokemonSpec>> = {
  pikachu: {
    id: 'pikachu',
    name: 'Pikachu',
    material: 'short-fur',
    assets: {
      body: 'assets/pikachu-body.webp',
      swatch: 'assets/pikachu-swatch.webp',
    },
    bounds: { uMin: 0.1396, uMax: 0.7188, vMin: 0.281, vMax: 0.7175 },
    bodyCenterUV: { u: 0.4564, v: 0.4994 },
    homePad: { u: 0.48, v: 0.495 },
    ears: {
      left: {
        pivotUV: { u: 0.295, v: 0.415 },
        tipUV: { u: 0.145, v: 0.295 },
        radius: 0.085,
        maxSwivelRad: 0.24,
      },
      right: {
        pivotUV: { u: 0.295, v: 0.585 },
        tipUV: { u: 0.145, v: 0.705 },
        radius: 0.085,
        maxSwivelRad: 0.24,
      },
    },
    secondary: {
      topology: 'rear-tail',
      socketUV: { u: 0.675, v: 0.5 },
      length: 0.245,
      radius: 0.068,
      restCurve: [
        { u: 0.0, v: 0.0 },
        { u: 0.08, v: -0.008 },
        { u: 0.165, v: -0.015 },
        { u: 0.245, v: -0.004 },
      ],
      tailAsset: 'assets/pikachu-tail.webp',
      variant: {
        kind: 'lightning-bolt',
        electricAccent: '#ffe95c',
        coreColor: '#fffef2',
      },
    },
    electric: {
      cheekAnchorsUV: [
        { u: 0.355, v: 0.365 },
        { u: 0.355, v: 0.635 },
      ],
      tailChargeMultiplier: 1.8,
      arcColors: {
        core: '#fffef2',
        innerGlow: '#ffe552',
        outerGlow: '#6be5ff',
      },
    },
    squishiness: 1.05,
    furNapStrength: 0.78,
    particleKind: 'sparks',
    fringeColor: '#e4b342',
    nailPolish: {
      primary: [244, 198, 36],
      accent: [220, 58, 42],
    },
    audio: {
      purrPulseHz: 25,
      humFreq: 196,
      harmonicRatio: 1.25,
      chirpFreq: 740,
      foleyCutoff: 1180,
      foleyQ: 1.15,
      hasElectricStatic: true,
    },
  },
  eevee: {
    id: 'eevee',
    name: 'Eevee',
    material: 'fluffy-fur',
    assets: {
      body: 'assets/eevee-body.webp',
      swatch: 'assets/eevee-swatch.webp',
    },
    bounds: { uMin: 0.2021, uMax: 0.6475, vMin: 0.2254, vMax: 0.773 },
    bodyCenterUV: { u: 0.4187, v: 0.5077 },
    homePad: { u: 0.455, v: 0.505 },
    ears: {
      left: {
        pivotUV: { u: 0.305, v: 0.415 },
        tipUV: { u: 0.215, v: 0.235 },
        radius: 0.09,
        maxSwivelRad: 0.27,
      },
      right: {
        pivotUV: { u: 0.305, v: 0.595 },
        tipUV: { u: 0.21, v: 0.765 },
        radius: 0.09,
        maxSwivelRad: 0.27,
      },
    },
    secondary: {
      topology: 'rear-tail',
      socketUV: { u: 0.595, v: 0.505 },
      length: 0.275,
      radius: 0.078,
      restCurve: [
        { u: 0.0, v: 0.0 },
        { u: 0.09, v: 0.01 },
        { u: 0.185, v: 0.016 },
        { u: 0.275, v: 0.008 },
      ],
      tailAsset: 'assets/eevee-tail.webp',
      variant: { kind: 'fluffy-brush' },
    },
    squishiness: 1.2,
    furNapStrength: 1.0,
    particleKind: 'fluff',
    fringeColor: '#ba783b',
    nailPolish: {
      primary: [184, 118, 60],
      accent: [239, 224, 194],
    },
    audio: {
      purrPulseHz: 24,
      humFreq: 164,
      harmonicRatio: 1.5,
      chirpFreq: 620,
      foleyCutoff: 880,
      foleyQ: 0.95,
      hasElectricStatic: false,
    },
  },
  bulbasaur: {
    id: 'bulbasaur',
    name: 'Bulbasaur',
    material: 'leaf-skin',
    assets: {
      body: 'assets/bulbasaur-body.webp',
      swatch: 'assets/bulbasaur-swatch.webp',
    },
    bounds: { uMin: 0.2393, uMax: 0.7402, vMin: 0.2254, vMax: 0.773 },
    bodyCenterUV: { u: 0.5015, v: 0.4924 },
    homePad: { u: 0.525, v: 0.492 },
    ears: {
      left: {
        pivotUV: { u: 0.39, v: 0.385 },
        tipUV: { u: 0.37, v: 0.34 },
        radius: 0.055,
        maxSwivelRad: 0.12,
      },
      right: {
        pivotUV: { u: 0.39, v: 0.6 },
        tipUV: { u: 0.37, v: 0.64 },
        radius: 0.055,
        maxSwivelRad: 0.12,
      },
    },
    secondary: {
      topology: 'dorsal-bulb',
      bulbAnchorUV: { u: 0.565, v: 0.495 },
      bulbRadius: 0.125,
      rumpSocketUV: { u: 0.7, v: 0.495 },
      petalColors: ['#8bb54f', '#649238', '#467028'],
    },
    squishiness: 0.92,
    furNapStrength: 0.45,
    particleKind: 'pollen',
    fringeColor: '#6b9a43',
    nailPolish: {
      primary: [91, 181, 159],
      accent: [63, 140, 77],
    },
    audio: {
      purrPulseHz: 22,
      humFreq: 138,
      harmonicRatio: 1.33,
      chirpFreq: 420,
      foleyCutoff: 1460,
      foleyQ: 1.35,
      hasElectricStatic: false,
    },
  },
  charmander: {
    id: 'charmander',
    name: 'Charmander',
    material: 'smooth-warm',
    assets: {
      body: 'assets/charmander-body.webp',
      swatch: 'assets/charmander-swatch.webp',
    },
    bounds: { uMin: 0.1396, uMax: 0.709, vMin: 0.3016, vMax: 0.6984 },
    bodyCenterUV: { u: 0.4309, v: 0.5002 },
    homePad: { u: 0.47, v: 0.5 },
    ears: null,
    secondary: {
      topology: 'rear-tail',
      socketUV: { u: 0.665, v: 0.5 },
      length: 0.265,
      radius: 0.048,
      restCurve: [
        { u: 0.0, v: 0.0 },
        { u: 0.088, v: -0.01 },
        { u: 0.178, v: -0.02 },
        { u: 0.265, v: -0.012 },
      ],
      tailAsset: 'assets/charmander-tail.webp',
      variant: {
        kind: 'flame-tail',
        flameColors: ['#fff9cc', '#ffb638', '#ff5416'],
        glowColor: '#ff7d26',
      },
    },
    squishiness: 0.96,
    furNapStrength: 0.18,
    particleKind: 'embers',
    fringeColor: '#eb7d37',
    nailPolish: {
      primary: [236, 122, 50],
      accent: [246, 184, 59],
    },
    audio: {
      purrPulseHz: 26,
      humFreq: 174,
      harmonicRatio: 1.5,
      chirpFreq: 560,
      foleyCutoff: 960,
      foleyQ: 1.05,
      hasElectricStatic: false,
    },
  },
  squirtle: {
    id: 'squirtle',
    name: 'Squirtle',
    material: 'shell-smooth',
    assets: {
      body: 'assets/squirtle-body.webp',
      swatch: 'assets/squirtle-swatch.webp',
    },
    bounds: { uMin: 0.1777, uMax: 0.7021, vMin: 0.2349, vMax: 0.7635 },
    bodyCenterUV: { u: 0.4648, v: 0.4996 },
    homePad: { u: 0.515, v: 0.5 },
    ears: null,
    secondary: {
      topology: 'rear-tail',
      socketUV: { u: 0.665, v: 0.5 },
      length: 0.225,
      radius: 0.072,
      restCurve: [
        { u: 0.0, v: 0.0 },
        { u: 0.075, v: 0.008 },
        { u: 0.15, v: 0.012 },
        { u: 0.225, v: 0.004 },
      ],
      tailAsset: 'assets/squirtle-tail.webp',
      variant: { kind: 'wave-curl' },
    },
    squishiness: 0.85,
    shellRegion: {
      centerUV: { u: 0.525, v: 0.5 },
      rx: 0.155,
      ry: 0.135,
      localDentFactor: 0.12,
    },
    furNapStrength: 0.12,
    particleKind: 'bubbles',
    fringeColor: '#9c5a30',
    nailPolish: {
      primary: [110, 192, 222],
      accent: [156, 89, 46],
    },
    audio: {
      purrPulseHz: 23,
      humFreq: 185,
      harmonicRatio: 1.33,
      chirpFreq: 590,
      foleyCutoff: 760,
      foleyQ: 1.45,
      hasElectricStatic: false,
    },
  },
  jigglypuff: {
    id: 'jigglypuff',
    name: 'Jigglypuff',
    material: 'bouncy-plush',
    assets: {
      body: 'assets/jigglypuff-body.webp',
      swatch: 'assets/jigglypuff-swatch.webp',
    },
    bounds: { uMin: 0.3291, uMax: 0.6699, vMin: 0.2302, vMax: 0.7683 },
    bodyCenterUV: { u: 0.4997, v: 0.5139 },
    homePad: { u: 0.515, v: 0.514 },
    ears: {
      left: {
        pivotUV: { u: 0.46, v: 0.365 },
        tipUV: { u: 0.44, v: 0.255 },
        radius: 0.075,
        maxSwivelRad: 0.2,
      },
      right: {
        pivotUV: { u: 0.46, v: 0.635 },
        tipUV: { u: 0.44, v: 0.745 },
        radius: 0.075,
        maxSwivelRad: 0.2,
      },
    },
    secondary: {
      topology: 'cranial-curl',
      curlAnchorUV: { u: 0.405, v: 0.495 },
      curlRadius: 0.075,
      color: '#f5bdce',
      shadeColor: '#d38da3',
    },
    squishiness: 1.42,
    furNapStrength: 0.65,
    particleKind: 'notes',
    fringeColor: '#efb6c7',
    nailPolish: {
      primary: [242, 165, 188],
      accent: [103, 183, 173],
    },
    audio: {
      purrPulseHz: 27,
      humFreq: 232,
      harmonicRatio: 1.25,
      chirpFreq: 810,
      foleyCutoff: 980,
      foleyQ: 0.9,
      hasElectricStatic: false,
    },
  },
};

export function parsePokemonId(raw: string | null | undefined): PokemonId {
  if (!raw) return DEFAULT_POKEMON_ID;
  const normalized = raw.trim().toLowerCase();
  if ((POKEMON_ORDER as readonly string[]).includes(normalized)) {
    return normalized as PokemonId;
  }
  return DEFAULT_POKEMON_ID;
}

export function getPokemonSpec(id: PokemonId): PokemonSpec {
  return POKEMON_REGISTRY[id];
}
