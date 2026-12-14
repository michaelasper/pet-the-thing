import type { StageView, Vec2 } from './types';

export const ROOM_WIDTH = 1517;
export const ROOM_HEIGHT = 935;
export const ROOM_ASPECT = ROOM_HEIGHT / ROOM_WIDTH;

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  return smooth01((x - edge0) / (edge1 - edge0));
}

export function expSmoothing(dt: number, tau: number): number {
  if (dt <= 0) return 0;
  if (tau <= 1e-6) return 1;
  return 1 - Math.exp(-dt / tau);
}

export function isoDist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.u - b.u, (a.v - b.v) * ROOM_ASPECT);
}

export function isoLen(du: number, dv: number): number {
  return Math.hypot(du, dv * ROOM_ASPECT);
}

export interface StageRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function computeStageView(
  rect: StageRect,
  isCssRotated: boolean,
  topCropRaw: number,
  dpr: number
): StageView {
  const width = Math.max(1, isCssRotated ? rect.height : rect.width);
  const height = Math.max(1, isCssRotated ? rect.width : rect.height);
  const topCrop = clamp(Number.isFinite(topCropRaw) ? topCropRaw : 0, 0, 0.35);
  const framedHeight = height / (1 - topCrop);
  const scale = Math.max(width / ROOM_WIDTH, framedHeight / ROOM_HEIGHT);
  const roomW = ROOM_WIDTH * scale;
  const roomH = ROOM_HEIGHT * scale;
  const roomX = (width - roomW) * 0.5;
  const roomY = (framedHeight - roomH) * 0.5 - (framedHeight - height);
  const touchLift = clamp(height * 0.145, 44, 96);

  return {
    width,
    height,
    dpr: Math.max(1, dpr),
    isCssRotated,
    topCrop,
    framedHeight,
    scale,
    roomX,
    roomY,
    roomW,
    roomH,
    touchLift,
  };
}

/**
 * Monotonic bottom-only touch lift: tapers lift only near the bottom edge so
 * d(y - lift(y)) / dy > 0 across the entire stage height.
 */
export function applyTouchLift(
  sy: number,
  stageHeight: number,
  touchLift: number
): number {
  const safeLift = Math.max(1, touchLift);
  const remaining = clamp((stageHeight - sy) / (1.42 * safeLift), 0, 1);
  const lift = safeLift * (0.16 + 0.84 * smooth01(remaining));
  return sy - lift;
}

export function clientToStage(
  clientX: number,
  clientY: number,
  rect: StageRect,
  view: StageView,
  isTouch: boolean
): { sx: number; sy: number } {
  const sx = view.isCssRotated ? clientY - rect.top : clientX - rect.left;
  const rawSy = view.isCssRotated ? rect.right - clientX : clientY - rect.top;
  const sy = isTouch ? applyTouchLift(rawSy, view.height, view.touchLift) : rawSy;
  return { sx, sy };
}

export function stageToRoomUV(sx: number, sy: number, view: StageView): Vec2 {
  return {
    u: (sx - view.roomX) / view.roomW,
    v: (sy - view.roomY) / view.roomH,
  };
}

export function roomUVToStage(uv: Vec2, view: StageView): { sx: number; sy: number } {
  return {
    sx: view.roomX + uv.u * view.roomW,
    sy: view.roomY + uv.v * view.roomH,
  };
}
