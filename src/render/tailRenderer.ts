import { roomUVToStage } from '../core/math';
import type { PokemonSpec, StageView, Vec2 } from '../core/types';
import { TAIL_NODES, type TailPhysics } from '../physics/tailPhysics';

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number
): void {
  const denom = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
  if (Math.abs(denom) < 1e-4) return;

  // Tiny 0.35px expansion avoids hairline cracks between consecutive tail quads
  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const exp = (x: number, y: number): [number, number] => {
    const vx = x - cx;
    const vy = y - cy;
    const l = Math.hypot(vx, vy) + 1e-5;
    return [x + (vx / l) * 0.35, y + (vy / l) * 0.35];
  };
  const [c0x, c0y] = exp(dx0, dy0);
  const [c1x, c1y] = exp(dx1, dy1);
  const [c2x, c2y] = exp(dx2, dy2);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(c0x, c0y);
  ctx.lineTo(c1x, c1y);
  ctx.lineTo(c2x, c2y);
  ctx.closePath();
  ctx.clip();

  const a = ((dx1 - dx0) * (sy2 - sy0) - (dx2 - dx0) * (sy1 - sy0)) / denom;
  const b = ((dy1 - dy0) * (sy2 - sy0) - (dy2 - dy0) * (sy1 - sy0)) / denom;
  const c = ((dx2 - dx0) * (sx1 - sx0) - (dx1 - dx0) * (sx2 - sx0)) / denom;
  const d = ((dy2 - dy0) * (sx1 - sx0) - (dy1 - dy0) * (sx2 - sx0)) / denom;
  const e = dx0 - a * sx0 - c * sy0;
  const f = dy0 - b * sx0 - d * sy0;

  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

export function drawRearTail(
  ctx: CanvasRenderingContext2D,
  view: StageView,
  spec: PokemonSpec,
  tail: TailPhysics,
  tailImage: HTMLImageElement | null,
  time: number
): void {
  if (!tail.hasRearTail || !tailImage || spec.secondary.topology !== 'rear-tail') {
    return;
  }

  // Charmander warm cushion bounce light beneath its tail tip
  if (spec.secondary.variant.kind === 'flame-tail') {
    const tip = tail.nodes[TAIL_NODES - 1]!;
    const tipStage = roomUVToStage(tip, view);
    const sizeScale = tail.radius / Math.max(1e-4, spec.secondary.radius);
    const flicker = 0.88 + 0.12 * Math.sin(time * 13.7);
    const glowR = 54 * view.scale * sizeScale * flicker;
    ctx.save();
    const grad = ctx.createRadialGradient(
      tipStage.sx,
      tipStage.sy,
      0,
      tipStage.sx,
      tipStage.sy,
      glowR
    );
    grad.addColorStop(0, 'rgba(255, 142, 48, 0.32)');
    grad.addColorStop(0.55, 'rgba(255, 108, 32, 0.14)');
    grad.addColorStop(1, 'rgba(255, 92, 20, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(tipStage.sx - glowR, tipStage.sy - glowR, glowR * 2, glowR * 2);
    ctx.restore();
  }

  const imgW = tailImage.naturalWidth || tailImage.width;
  const imgH = tailImage.naturalHeight || tailImage.height;
  const halfHeightPx = tail.radius * view.roomW * 1.15;

  // Build left/right ribbon edges along the 9-node spring chain
  const stagePts: { sx: number; sy: number }[] = [];
  for (let i = 0; i < TAIL_NODES; i++) {
    stagePts.push(roomUVToStage(tail.nodes[i]!, view));
  }

  const topPts: { x: number; y: number }[] = [];
  const botPts: { x: number; y: number }[] = [];

  for (let i = 0; i < TAIL_NODES; i++) {
    const prev = stagePts[Math.max(0, i - 1)]!;
    const next = stagePts[Math.min(TAIL_NODES - 1, i + 1)]!;
    const tx = next.sx - prev.sx;
    const ty = next.sy - prev.sy;
    const len = Math.hypot(tx, ty) + 1e-5;
    const nx = -ty / len;
    const ny = tx / len;
    const cur = stagePts[i]!;
    topPts.push({ x: cur.sx - nx * halfHeightPx, y: cur.sy - ny * halfHeightPx });
    botPts.push({ x: cur.sx + nx * halfHeightPx, y: cur.sy + ny * halfHeightPx });
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (let i = 0; i < TAIL_NODES - 1; i++) {
    const u0 = (i / (TAIL_NODES - 1)) * imgW;
    const u1 = ((i + 1) / (TAIL_NODES - 1)) * imgW;
    const t0 = topPts[i]!;
    const t1 = topPts[i + 1]!;
    const b0 = botPts[i]!;
    const b1 = botPts[i + 1]!;

    drawTexturedTriangle(
      ctx,
      tailImage,
      u0,
      0,
      u1,
      0,
      u0,
      imgH,
      t0.x,
      t0.y,
      t1.x,
      t1.y,
      b0.x,
      b0.y
    );
    drawTexturedTriangle(
      ctx,
      tailImage,
      u1,
      0,
      u1,
      imgH,
      u0,
      imgH,
      t1.x,
      t1.y,
      b1.x,
      b1.y,
      b0.x,
      b0.y
    );
  }
  ctx.restore();
}

export function drawBulbasaurRump(
  ctx: CanvasRenderingContext2D,
  view: StageView,
  rumpPos: Vec2,
  sizeScale: number,
  comfort: number,
  time: number,
  reducedMotion: boolean
): void {
  const wiggle =
    Math.sin(time * (4.5 + comfort * 2.5)) *
    (0.004 + comfort * 0.009) *
    (reducedMotion ? 0.45 : 1);
  const pos = roomUVToStage({ u: rumpPos.u, v: rumpPos.v + wiggle }, view);
  const rx = 20 * view.scale * sizeScale;
  const ry = 15 * view.scale * sizeScale;

  ctx.save();
  ctx.translate(pos.sx, pos.sy);
  ctx.rotate(wiggle * 12);
  const grad = ctx.createRadialGradient(-rx * 0.2, -ry * 0.2, 2, 0, 0, rx * 1.1);
  grad.addColorStop(0, '#85d1bf');
  grad.addColorStop(0.7, '#58a898');
  grad.addColorStop(1, '#3d7e73');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawCharmanderFlame(
  ctx: CanvasRenderingContext2D,
  view: StageView,
  spec: PokemonSpec,
  tail: TailPhysics,
  comfort: number,
  time: number,
  isDark: boolean,
  reducedMotion: boolean
): void {
  if (
    !tail.hasRearTail ||
    spec.secondary.topology !== 'rear-tail' ||
    spec.secondary.variant.kind !== 'flame-tail'
  ) {
    return;
  }

  const tip = tail.nodes[TAIL_NODES - 1]!;
  const prev = tail.nodes[TAIL_NODES - 2]!;
  const tipStage = roomUVToStage(tip, view);
  const prevStage = roomUVToStage(prev, view);
  const angle = Math.atan2(tipStage.sy - prevStage.sy, tipStage.sx - prevStage.sx);

  const sizeScale = tail.radius / Math.max(1e-4, spec.secondary.radius);
  const motionScale = reducedMotion ? 0.35 : 1;
  const flicker1 = Math.sin(time * 14.5) * 0.12 * motionScale;
  const flicker2 = Math.cos(time * 22.3) * 0.08 * motionScale;
  const flameScale = (1 + comfort * 0.24 + flicker1) * view.scale * sizeScale;

  ctx.save();
  // Post-moonlight additive night/day glow halo
  ctx.globalCompositeOperation = 'lighter';
  const haloR = (isDark ? 72 : 44) * flameScale;
  const haloOffset = 10 * view.scale * sizeScale;
  const halo = ctx.createRadialGradient(
    tipStage.sx + Math.cos(angle) * haloOffset,
    tipStage.sy + Math.sin(angle) * haloOffset,
    0,
    tipStage.sx + Math.cos(angle) * haloOffset,
    tipStage.sy + Math.sin(angle) * haloOffset,
    haloR
  );
  halo.addColorStop(0, isDark ? 'rgba(255, 196, 86, 0.52)' : 'rgba(255, 186, 72, 0.34)');
  halo.addColorStop(0.45, isDark ? 'rgba(255, 110, 32, 0.24)' : 'rgba(255, 110, 32, 0.12)');
  halo.addColorStop(1, 'rgba(255, 80, 16, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(tipStage.sx - haloR, tipStage.sy - haloR, haloR * 2, haloR * 2);

  // Flickering multi-layer teardrop flame pointing slightly upward + along tail tip
  ctx.globalCompositeOperation = 'source-over';
  ctx.translate(tipStage.sx, tipStage.sy);
  ctx.rotate(angle * 0.45 - 0.35 + flicker2 * 0.9);

  const drawTeardrop = (len: number, rad: number, color: string, alpha: number) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-rad * 0.35, 0);
    ctx.bezierCurveTo(rad * 0.1, -rad, len * 0.65, -rad * 0.65, len, flicker2 * 9 * view.scale * sizeScale);
    ctx.bezierCurveTo(len * 0.65, rad * 0.65, rad * 0.1, rad, -rad * 0.35, 0);
    ctx.closePath();
    ctx.fill();
  };

  const [core, mid, outer] = spec.secondary.variant.flameColors;
  drawTeardrop(42 * flameScale, 16 * flameScale, outer, 0.9);
  drawTeardrop(31 * flameScale, 11.5 * flameScale, mid, 0.95);
  drawTeardrop(19 * flameScale, 6.8 * flameScale, core, 0.98);
  ctx.restore();
}
