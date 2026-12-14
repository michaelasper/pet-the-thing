import { clamp, ROOM_ASPECT } from '../core/math';
import { invertProportions } from '../core/proportions';
import { MESH_COLS, MESH_ROWS } from '../physics/bodyMesh';
import type {
  HandStyle,
  NailPolishSpec,
  PokemonId,
  PokemonSpec,
  ProportionsState,
  SceneId,
  SilhouetteHit,
  Vec2,
} from '../core/types';
import { HAND_STYLES, SCENE_SPECS } from './registry';

export const MASK_W = 192;
export const MASK_H = 118;

export type HandDrawable = HTMLImageElement | HTMLCanvasElement;

export interface ActiveHandImages {
  open: HandDrawable;
  grip: HandDrawable;
}

export interface SpeciesAssetBundle {
  id: PokemonId;
  body: HTMLImageElement;
  tail: HTMLImageElement | null;
  silhouette: SilhouetteMask;
  quadMask: Uint8Array;
}

interface ClassicHandBundle {
  open: HTMLImageElement;
  grip: HTMLImageElement;
}

interface FeminineRawPose {
  width: number;
  height: number;
  handPixels: Uint8ClampedArray;
  maskPixels: Uint8ClampedArray;
}

interface FeminineHandBundle {
  open: FeminineRawPose;
  grip: FeminineRawPose;
}

/**
 * 192x118 silhouette alpha & edge-distance mask derived directly from the
 * loaded <id>-body.webp alpha channel for accurate organic hit-testing.
 */
export class SilhouetteMask {
  readonly width = MASK_W;
  readonly height = MASK_H;
  readonly inside: Uint8Array;
  readonly dist: Float32Array; // Positive inside, negative outside (in isotropic u-units)

  constructor(bodyImage: HTMLImageElement) {
    this.inside = new Uint8Array(MASK_W * MASK_H);
    this.dist = new Float32Array(MASK_W * MASK_H);

    const canvas = document.createElement('canvas');
    canvas.width = MASK_W;
    canvas.height = MASK_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, MASK_W, MASK_H);
    ctx.drawImage(bodyImage, 0, 0, MASK_W, MASK_H);
    const data = ctx.getImageData(0, 0, MASK_W, MASK_H).data;

    for (let i = 0; i < MASK_W * MASK_H; i++) {
      this.inside[i] = (data[i * 4 + 3] ?? 0) > 24 ? 1 : 0;
    }

    // Two-pass Chamfer distance transform for both inside and outside
    const stepX = 1 / MASK_W;
    const stepY = ROOM_ASPECT / MASK_H;
    const stepD = Math.hypot(stepX, stepY);
    const INF = 10;

    const dIn = new Float32Array(MASK_W * MASK_H);
    const dOut = new Float32Array(MASK_W * MASK_H);

    for (let i = 0; i < MASK_W * MASK_H; i++) {
      if (this.inside[i] === 1) {
        dIn[i] = INF;
        dOut[i] = 0;
      } else {
        dIn[i] = 0;
        dOut[i] = INF;
      }
    }

    const sweep = (arr: Float32Array) => {
      for (let y = 0; y < MASK_H; y++) {
        const row = y * MASK_W;
        for (let x = 0; x < MASK_W; x++) {
          const i = row + x;
          let v = arr[i] ?? INF;
          if (x > 0) v = Math.min(v, (arr[i - 1] ?? INF) + stepX);
          if (y > 0) {
            v = Math.min(v, (arr[i - MASK_W] ?? INF) + stepY);
            if (x > 0) v = Math.min(v, (arr[i - MASK_W - 1] ?? INF) + stepD);
            if (x < MASK_W - 1) v = Math.min(v, (arr[i - MASK_W + 1] ?? INF) + stepD);
          }
          arr[i] = v;
        }
      }
      for (let y = MASK_H - 1; y >= 0; y--) {
        const row = y * MASK_W;
        for (let x = MASK_W - 1; x >= 0; x--) {
          const i = row + x;
          let v = arr[i] ?? INF;
          if (x < MASK_W - 1) v = Math.min(v, (arr[i + 1] ?? INF) + stepX);
          if (y < MASK_H - 1) {
            v = Math.min(v, (arr[i + MASK_W] ?? INF) + stepY);
            if (x < MASK_W - 1) v = Math.min(v, (arr[i + MASK_W + 1] ?? INF) + stepD);
            if (x > 0) v = Math.min(v, (arr[i + MASK_W - 1] ?? INF) + stepD);
          }
          arr[i] = v;
        }
      }
    };

    sweep(dIn);
    sweep(dOut);

    for (let i = 0; i < MASK_W * MASK_H; i++) {
      this.dist[i] = this.inside[i] === 1 ? (dIn[i] ?? 0) : -(dOut[i] ?? 0);
    }
  }

  sampleDistance(u: number, v: number): number {
    if (u < 0 || u > 1 || v < 0 || v > 1) {
      const cu = clamp(u, 0, 1);
      const cv = clamp(v, 0, 1);
      const outsideDist = Math.hypot(u - cu, (v - cv) * ROOM_ASPECT);
      const ix = clamp(Math.round(cu * (MASK_W - 1)), 0, MASK_W - 1);
      const iy = clamp(Math.round(cv * (MASK_H - 1)), 0, MASK_H - 1);
      const edge = this.dist[iy * MASK_W + ix] ?? 0;
      return Math.min(0, edge) - outsideDist;
    }
    const ix = clamp(Math.round(u * (MASK_W - 1)), 0, MASK_W - 1);
    const iy = clamp(Math.round(v * (MASK_H - 1)), 0, MASK_H - 1);
    return this.dist[iy * MASK_W + ix] ?? -1;
  }

  testBody(
    roomUV: Vec2,
    spec: PokemonSpec,
    proportions: ProportionsState,
    allowMargin: boolean
  ): SilhouetteHit {
    const restUV = invertProportions(
      roomUV,
      spec,
      proportions.sizeScale,
      proportions.widthScale
    );
    const edgeDistance = this.sampleDistance(restUV.u, restUV.v);
    const margin = allowMargin ? 0.044 : 0.012;

    if (edgeDistance >= 0) {
      return { inside: true, snappedUV: { ...roomUV }, edgeDistance };
    }

    if (edgeDistance >= -margin) {
      // Snap gently toward body center along gradient
      const pull = clamp((-edgeDistance) / (margin + 0.02), 0, 0.45);
      const snappedUV: Vec2 = {
        u: roomUV.u + (spec.bodyCenterUV.u - roomUV.u) * pull * 0.35,
        v: roomUV.v + (spec.bodyCenterUV.v - roomUV.v) * pull * 0.35,
      };
      return { inside: true, snappedUV, edgeDistance };
    }

    return { inside: false, snappedUV: { ...roomUV }, edgeDistance };
  }
}

/**
 * Classifies every quad in the (MESH_COLS - 1) x (MESH_ROWS - 1) grid:
 * 0 = completely transparent (cull), 1 = soft edge (no padding), 2 = fully opaque interior (0.5px padding).
 */
export function buildQuadAlphaMask(bodyImage: HTMLImageElement): Uint8Array {
  const qCols = MESH_COLS - 1;
  const qRows = MESH_ROWS - 1;
  const mask = new Uint8Array(qCols * qRows);
  mask.fill(1);

  const sampleW = qCols * 4;
  const sampleH = qRows * 4;
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return mask;

  ctx.clearRect(0, 0, sampleW, sampleH);
  ctx.drawImage(bodyImage, 0, 0, sampleW, sampleH);
  const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

  for (let qr = 0; qr < qRows; qr++) {
    for (let qc = 0; qc < qCols; qc++) {
      let maxA = 0;
      let minA = 255;
      for (let sy = 0; sy < 4; sy++) {
        const y = qr * 4 + sy;
        for (let sx = 0; sx < 4; sx++) {
          const x = qc * 4 + sx;
          const a = data[(y * sampleW + x) * 4 + 3] ?? 0;
          if (a > maxA) maxA = a;
          if (a < minA) minA = a;
        }
      }
      mask[qr * qCols + qc] = maxA < 4 ? 0 : minA > 246 ? 2 : 1;
    }
  }
  return mask;
}

/**
 * Applies glossy Pokémon-matched salon nail polish using the exact shading and
 * specular formula from scripts/matte_assets.py. Pure pixel transform; runs
 * once per (pose, pokemonId) and is cached as an offscreen canvas.
 */
export function applySalonNailPolish(
  handPixels: Uint8ClampedArray,
  maskPixels: Uint8ClampedArray,
  polish: NailPolishSpec
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(handPixels);
  const len = Math.min(handPixels.length, maskPixels.length);
  const [pR, pG, pB] = polish.primary;
  const [aR, aG, aB] = polish.accent;

  for (let i = 0; i < len; i += 4) {
    const pA = (maskPixels[i] ?? 0) / 255;
    const acA = (maskPixels[i + 1] ?? 0) / 255;
    const comb = Math.min(1, pA + acA);
    if (comb <= 0.001) continue;

    const spec = (maskPixels[i + 2] ?? 0) / 255;
    const r = handPixels[i] ?? 0;
    const g = handPixels[i + 1] ?? 0;
    const b = handPixels[i + 2] ?? 0;

    const baseLuma = (0.299 * r + 0.587 * g + 0.114 * b) / 235;
    const shade = clamp(baseLuma, 0.55, 1.12);

    const useAccent = acA > pA;
    const specBoost = spec * 115;
    const nr = clamp((useAccent ? aR : pR) * shade + specBoost, 0, 255);
    const ng = clamp((useAccent ? aG : pG) * shade + specBoost, 0, 255);
    const nb = clamp((useAccent ? aB : pB) * shade + specBoost, 0, 255);

    const blend = comb * 0.92;
    const inv = 1 - blend;
    out[i] = Math.round(r * inv + nr * blend);
    out[i + 1] = Math.round(g * inv + ng * blend);
    out[i + 2] = Math.round(b * inv + nb * blend);
  }

  return out;
}

function readImagePixels(img: HTMLImageElement): {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
} {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return {
    width,
    height,
    pixels: ctx.getImageData(0, 0, width, height).data,
  };
}

function buildTintedHandCanvas(
  raw: FeminineRawPose,
  polish: NailPolishSpec
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = raw.width;
  canvas.height = raw.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const tinted = applySalonNailPolish(raw.handPixels, raw.maskPixels, polish);
  const imgData = ctx.createImageData(raw.width, raw.height);
  imgData.data.set(tinted);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

export class AssetStore {
  private readonly sceneCache = new Map<SceneId, HTMLImageElement>();
  private readonly scenePromises = new Map<SceneId, Promise<HTMLImageElement>>();
  private classicHands: ClassicHandBundle | null = null;
  private classicHandsPromise: Promise<ClassicHandBundle> | null = null;
  private feminineHands: FeminineHandBundle | null = null;
  private feminineHandsPromise: Promise<FeminineHandBundle> | null = null;
  private readonly tintedFeminineCache = new Map<string, HTMLCanvasElement>();
  private readonly speciesCache = new Map<PokemonId, SpeciesAssetBundle>();
  private readonly speciesPromises = new Map<PokemonId, Promise<SpeciesAssetBundle>>();

  getCachedScene(id: SceneId): HTMLImageElement | undefined {
    return this.sceneCache.get(id);
  }

  loadScene(id: SceneId): Promise<HTMLImageElement> {
    const cached = this.sceneCache.get(id);
    if (cached) return Promise.resolve(cached);

    let pending = this.scenePromises.get(id);
    if (!pending) {
      pending = loadImage(SCENE_SPECS[id].asset)
        .then((img) => {
          this.sceneCache.set(id, img);
          this.scenePromises.delete(id);
          return img;
        })
        .catch((err) => {
          this.scenePromises.delete(id);
          throw err;
        });
      this.scenePromises.set(id, pending);
    }
    return pending;
  }

  private loadClassicHands(): Promise<ClassicHandBundle> {
    if (this.classicHands) return Promise.resolve(this.classicHands);
    if (!this.classicHandsPromise) {
      const cfg = HAND_STYLES.classic;
      this.classicHandsPromise = Promise.all([
        loadImage(cfg.openAsset),
        loadImage(cfg.gripAsset),
      ])
        .then(([open, grip]) => {
          this.classicHands = { open, grip };
          this.classicHandsPromise = null;
          return this.classicHands;
        })
        .catch((err) => {
          this.classicHandsPromise = null;
          throw err;
        });
    }
    return this.classicHandsPromise;
  }

  private loadFeminineHands(): Promise<FeminineHandBundle> {
    if (this.feminineHands) return Promise.resolve(this.feminineHands);
    if (!this.feminineHandsPromise) {
      const cfg = HAND_STYLES.feminine;
      const openNailsUrl = cfg.openNailsAsset ?? './assets/hand-feminine-open-nails.webp';
      const gripNailsUrl = cfg.gripNailsAsset ?? './assets/hand-feminine-grip-nails.webp';
      this.feminineHandsPromise = Promise.all([
        loadImage(cfg.openAsset),
        loadImage(cfg.gripAsset),
        loadImage(openNailsUrl),
        loadImage(gripNailsUrl),
      ])
        .then(([openImg, gripImg, openNailsImg, gripNailsImg]) => {
          const openHand = readImagePixels(openImg);
          const openMask = readImagePixels(openNailsImg);
          const gripHand = readImagePixels(gripImg);
          const gripMask = readImagePixels(gripNailsImg);
          this.feminineHands = {
            open: {
              width: openHand.width,
              height: openHand.height,
              handPixels: openHand.pixels,
              maskPixels: openMask.pixels,
            },
            grip: {
              width: gripHand.width,
              height: gripHand.height,
              handPixels: gripHand.pixels,
              maskPixels: gripMask.pixels,
            },
          };
          this.feminineHandsPromise = null;
          return this.feminineHands;
        })
        .catch((err) => {
          this.feminineHandsPromise = null;
          throw err;
        });
    }
    return this.feminineHandsPromise;
  }

  private getOrBuildFeminineHands(
    raw: FeminineHandBundle,
    spec: PokemonSpec
  ): ActiveHandImages {
    const openKey = `open:${spec.id}`;
    const gripKey = `grip:${spec.id}`;

    let openCanvas = this.tintedFeminineCache.get(openKey);
    if (!openCanvas) {
      openCanvas = buildTintedHandCanvas(raw.open, spec.nailPolish);
      this.tintedFeminineCache.set(openKey, openCanvas);
    }

    let gripCanvas = this.tintedFeminineCache.get(gripKey);
    if (!gripCanvas) {
      gripCanvas = buildTintedHandCanvas(raw.grip, spec.nailPolish);
      this.tintedFeminineCache.set(gripKey, gripCanvas);
    }

    return { open: openCanvas, grip: gripCanvas };
  }

  getCachedHandImages(
    style: HandStyle,
    spec: PokemonSpec
  ): ActiveHandImages | null {
    if (style === 'classic') {
      return this.classicHands;
    }
    if (!this.feminineHands) return null;
    return this.getOrBuildFeminineHands(this.feminineHands, spec);
  }

  async loadHandImages(
    style: HandStyle,
    spec: PokemonSpec
  ): Promise<ActiveHandImages> {
    if (style === 'classic') {
      return this.loadClassicHands();
    }
    const raw = await this.loadFeminineHands();
    return this.getOrBuildFeminineHands(raw, spec);
  }

  getCachedSpecies(id: PokemonId): SpeciesAssetBundle | undefined {
    return this.speciesCache.get(id);
  }

  loadSpecies(spec: PokemonSpec): Promise<SpeciesAssetBundle> {
    const cached = this.speciesCache.get(spec.id);
    if (cached) return Promise.resolve(cached);

    let pending = this.speciesPromises.get(spec.id);
    if (!pending) {
      const tailUrl =
        spec.secondary.topology === 'rear-tail' ? spec.secondary.tailAsset : null;
      pending = Promise.all([
        loadImage(spec.assets.body),
        tailUrl ? loadImage(tailUrl) : Promise.resolve(null),
      ])
        .then(([body, tail]) => {
          const bundle: SpeciesAssetBundle = {
            id: spec.id,
            body,
            tail,
            silhouette: new SilhouetteMask(body),
            quadMask: buildQuadAlphaMask(body),
          };
          this.speciesCache.set(spec.id, bundle);
          this.speciesPromises.delete(spec.id);
          return bundle;
        })
        .catch((err) => {
          this.speciesPromises.delete(spec.id);
          throw err;
        });
      this.speciesPromises.set(spec.id, pending);
    }
    return pending;
  }
}
