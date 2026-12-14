import { clamp, smoothstep } from './math';
import type { PokemonSpec, ProportionsState, Vec2 } from './types';

export const SIZE_STOPS = [65, 72, 79, 86, 93, 100, 103, 106, 108, 111, 114] as const;
export const WIDTH_STOPS = [80, 84, 88, 92, 96, 100, 108, 116, 124, 132, 140] as const;
export const DEFAULT_PROPORTION_STEP = 5;
export const PROPORTIONS_STORAGE_KEY = 'pet-the-pokemon.proportions.v1';

export function closestStep(value: number, stops: readonly number[]): number {
  if (!Number.isFinite(value)) return DEFAULT_PROPORTION_STEP;
  let bestIndex = 0;
  let bestDelta = Math.abs((stops[0] ?? 100) - value);
  for (let i = 1; i < stops.length; i++) {
    const delta = Math.abs((stops[i] ?? 100) - value);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function createProportionsState(
  sizeStep = DEFAULT_PROPORTION_STEP,
  widthStep = DEFAULT_PROPORTION_STEP
): ProportionsState {
  const sStep = clamp(Math.round(sizeStep), 0, SIZE_STOPS.length - 1);
  const wStep = clamp(Math.round(widthStep), 0, WIDTH_STOPS.length - 1);
  const sizePercent = SIZE_STOPS[sStep] ?? 100;
  const widthPercent = WIDTH_STOPS[wStep] ?? 100;
  return {
    sizeStep: sStep,
    widthStep: wStep,
    sizePercent,
    widthPercent,
    sizeScale: sizePercent / 100,
    widthScale: widthPercent / 100,
  };
}

/**
 * Longitudinal girth envelope peaking at 1.0 across the torso and tapering
 * gently at the head (0.42) and rump (0.55) so widening makes a natural chubby
 * companion without distorting ears or snout.
 */
export function longitudinalGirthEnvelope(u: number, spec: PokemonSpec): number {
  const span = Math.max(0.18, spec.bounds.uMax - spec.bounds.uMin);
  const rel = (u - spec.bodyCenterUV.u) / span;
  const headRise = smoothstep(-0.52, -0.1, rel);
  const rumpFall = 1 - smoothstep(0.18, 0.56, rel);
  const torso = headRise * rumpFall;
  const sideBase = rel < 0 ? 0.42 : 0.55;
  return sideBase + (1 - sideBase) * torso;
}

export function applyProportions(
  uv: Vec2,
  spec: PokemonSpec,
  sizeScale: number,
  widthScale: number
): Vec2 {
  const c = spec.bodyCenterUV;
  const girth = 1 + (widthScale - 1) * longitudinalGirthEnvelope(uv.u, spec);
  return {
    u: c.u + (uv.u - c.u) * sizeScale,
    v: c.v + (uv.v - c.v) * sizeScale * girth,
  };
}

/**
 * Exact closed-form inverse of applyProportions().
 */
export function invertProportions(
  uv: Vec2,
  spec: PokemonSpec,
  sizeScale: number,
  widthScale: number
): Vec2 {
  const c = spec.bodyCenterUV;
  const safeSize = Math.max(0.25, sizeScale);
  const uRest = c.u + (uv.u - c.u) / safeSize;
  const girth = Math.max(
    0.25,
    1 + (widthScale - 1) * longitudinalGirthEnvelope(uRest, spec)
  );
  const vRest = c.v + (uv.v - c.v) / (safeSize * girth);
  return { u: uRest, v: vRest };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadProportions(storage: StorageLike | null | undefined): ProportionsState {
  if (!storage) return createProportionsState();
  try {
    const raw = storage.getItem(PROPORTIONS_STORAGE_KEY);
    if (!raw) return createProportionsState();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return createProportionsState();
    }
    const obj = parsed as { size?: unknown; width?: unknown };
    const sizeStep =
      typeof obj.size === 'number'
        ? closestStep(obj.size, SIZE_STOPS)
        : DEFAULT_PROPORTION_STEP;
    const widthStep =
      typeof obj.width === 'number'
        ? closestStep(obj.width, WIDTH_STOPS)
        : DEFAULT_PROPORTION_STEP;
    return createProportionsState(sizeStep, widthStep);
  } catch {
    return createProportionsState();
  }
}

export function saveProportions(
  storage: StorageLike | null | undefined,
  state: ProportionsState
): void {
  if (!storage) return;
  try {
    storage.setItem(
      PROPORTIONS_STORAGE_KEY,
      JSON.stringify({ size: state.sizePercent, width: state.widthPercent })
    );
  } catch {
    // Ignore storage quota / private mode failures.
  }
}
