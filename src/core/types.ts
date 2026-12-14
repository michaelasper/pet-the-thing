export type PokemonId =
  | 'pikachu'
  | 'eevee'
  | 'bulbasaur'
  | 'charmander'
  | 'squirtle'
  | 'jigglypuff';

export type MaterialKind =
  | 'short-fur'
  | 'fluffy-fur'
  | 'leaf-skin'
  | 'smooth-warm'
  | 'shell-smooth'
  | 'bouncy-plush';

export type InputSource = 'mouse' | 'touch' | 'pen' | 'keyboard';

export type ThemeMode = 'light' | 'dark';

export type SceneId = 'cushion' | 'couch' | 'grass';

export type HandStyle = 'classic' | 'feminine';

export type RgbTuple = readonly [number, number, number];

export interface NailPolishSpec {
  primary: RgbTuple;
  accent: RgbTuple;
}

export interface SceneSpec {
  id: SceneId;
  label: string;
  asset: string;
}

export interface HandStyleSpec {
  id: HandStyle;
  label: string;
  openAsset: string;
  gripAsset: string;
  openNailsAsset?: string;
  gripNailsAsset?: string;
}

export interface UserPreferences {
  scene: SceneId;
  handStyle: HandStyle;
}

export interface Vec2 {
  u: number;
  v: number;
}

export interface BodyBounds {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export interface EarRegion {
  pivotUV: Vec2;
  tipUV: Vec2;
  radius: number;
  maxSwivelRad: number;
}

export interface EarRegions {
  left: EarRegion;
  right: EarRegion;
}

export type RearTailVariant =
  | { kind: 'lightning-bolt'; electricAccent: string; coreColor: string }
  | { kind: 'fluffy-brush' }
  | { kind: 'flame-tail'; flameColors: [string, string, string]; glowColor: string }
  | { kind: 'wave-curl' };

export type SecondaryFeatureSpec =
  | {
      topology: 'rear-tail';
      socketUV: Vec2;
      length: number;
      radius: number;
      restCurve: ReadonlyArray<Vec2>;
      tailAsset: string;
      variant: RearTailVariant;
    }
  | {
      topology: 'dorsal-bulb';
      bulbAnchorUV: Vec2;
      bulbRadius: number;
      rumpSocketUV: Vec2;
      petalColors: [string, string, string];
    }
  | {
      topology: 'cranial-curl';
      curlAnchorUV: Vec2;
      curlRadius: number;
      color: string;
      shadeColor: string;
    };

export interface ElectricEffectSpec {
  cheekAnchorsUV: [Vec2, Vec2];
  tailChargeMultiplier: number;
  arcColors: {
    core: string;
    innerGlow: string;
    outerGlow: string;
  };
}

export interface OvalRegion {
  centerUV: Vec2;
  rx: number;
  ry: number;
}

export interface ShellRegionSpec extends OvalRegion {
  localDentFactor: number;
}

export type VoiceNote = readonly [startHz: number, bendHz: number, endHz: number, seconds: number];

export type LoopTone = readonly [rate: number, lowpassHz: number];

export interface PokemonAudioProfile {
  purr: LoopTone;
  body: LoopTone;
  formantHz: number;
  voice: readonly [VoiceNote] | readonly [VoiceNote, VoiceNote];
}

export interface PokemonSpec {
  id: PokemonId;
  name: string;
  material: MaterialKind;
  assets: {
    body: string;
    swatch: string;
  };
  bounds: BodyBounds;
  bodyCenterUV: Vec2;
  homePad: Vec2;
  ears: EarRegions | null;
  secondary: SecondaryFeatureSpec;
  electric?: ElectricEffectSpec;
  squishiness: number;
  shellRegion?: ShellRegionSpec;
  ruffRegion?: OvalRegion;
  furNapStrength: number;
  particleKind: 'sparks' | 'fluff' | 'pollen' | 'embers' | 'bubbles' | 'notes';
  fringeColor: string;
  nailPolish: NailPolishSpec;
  audio: PokemonAudioProfile;
}

export interface StageView {
  width: number;
  height: number;
  dpr: number;
  isCssRotated: boolean;
  topCrop: number;
  framedHeight: number;
  scale: number;
  roomX: number;
  roomY: number;
  roomW: number;
  roomH: number;
  touchLift: number;
}

export interface ProportionsState {
  sizeStep: number;
  widthStep: number;
  sizeScale: number;
  widthScale: number;
  sizePercent: number;
  widthPercent: number;
}

export type HandMode =
  | { kind: 'rest'; pad: Vec2 }
  | {
      kind: 'stroke-body';
      pad: Vec2;
      target: Vec2;
      rawPointer: Vec2;
      source: InputSource;
      sensedForce: number | null;
      edgeSnapped: boolean;
    }
  | {
      kind: 'stroke-tail';
      pad: Vec2;
      target: Vec2;
      tailT: number;
      source: InputSource;
      sensedForce: number | null;
      fromBody: boolean;
    }
  | { kind: 'tail-open'; pad: Vec2; age: number }
  | {
      kind: 'withdraw';
      origin: Vec2;
      pad: Vec2;
      startAltitude: number;
      retreatV: number;
      age: number;
    }
  | { kind: 'away' };

export interface LastPointerState {
  clientX: number;
  clientY: number;
  pointerType: string;
}

export interface InteractionSession {
  mode: HandMode;
  activePointerId: number | null;
  heldKey: 'back' | 'tail' | null;
  keyElapsed: number;
  returningToBody: boolean;
  passedTip: boolean;
  lastPointer: LastPointerState | null;
}

export interface SilhouetteHit {
  inside: boolean;
  snappedUV: Vec2;
  edgeDistance: number;
}

export interface TailInteractionInfo {
  hasRearTail: boolean;
  baseU: number;
  baseV: number;
  tipU: number;
  tipV: number;
  length: number;
  radius: number;
  amount: number;
  stroke: boolean;
  releaseAge: number;
  nearestPoint: (uv: Vec2) => {
    dist: number;
    t: number;
    point: Vec2;
    passedTip: boolean;
  };
}

export interface AppDebugSnapshot {
  pokemon: PokemonId;
  scene: SceneId;
  handStyle: HandStyle;
  theme: ThemeMode;
  mode: HandMode['kind'];
  pad: Vec2 | null;
  pressure: number;
  altitude: number;
  comfort: number;
  staticCharge: number;
  activeElectricArcs: number;
  proportions: {
    sizeStep: number;
    widthStep: number;
    sizePercent: number;
    widthPercent: number;
  };
  soundEnabled: boolean;
  rendererKind: 'webgl' | '2d';
  ready: boolean;
}
