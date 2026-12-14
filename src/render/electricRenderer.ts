import { clamp, roomUVToStage } from '../core/math';
import type { PokemonSpec, StageView, Vec2 } from '../core/types';
import {
  MAX_ELECTRIC_ARCS,
  MAX_SPARK_MOTES,
  type ElectricField,
} from '../physics/electric';

export function drawElectricEffects(
  ctx: CanvasRenderingContext2D,
  view: StageView,
  spec: PokemonSpec,
  electric: ElectricField,
  tailNodes: ReadonlyArray<Vec2>,
  cheekPositions: readonly [Vec2, Vec2] | null,
  isDark: boolean,
  reducedMotion: boolean
): void {
  const cfg = spec.electric;
  if (!cfg) return;
  if (
    electric.staticCharge <= 0.01 &&
    electric.flashGlow <= 0.01 &&
    electric.activeArcCount === 0
  ) {
    return;
  }

  ctx.save();

  // 1. Dynamic ambient electric glow along tail & cheeks (amplified in Moonlight dark mode!)
  const auraStrength = clamp(
    electric.auraPulse * (isDark ? 0.68 : 0.34) + electric.flashGlow * (isDark ? 0.55 : 0.28),
    0,
    1
  );

  if (auraStrength > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Tail electric glow pools
    for (let i = 1; i < tailNodes.length; i += 2) {
      const p = roomUVToStage(tailNodes[i]!, view);
      const r = (isDark ? 68 : 42) * view.scale * (0.75 + electric.staticCharge * 0.5);
      const grad = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, r);
      grad.addColorStop(0, `rgba(255, 240, 128, ${(auraStrength * 0.36).toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(110, 224, 255, ${(auraStrength * 0.16).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(110, 224, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(p.sx - r, p.sy - r, r * 2, r * 2);
    }

    // Cheek electric warmth glints
    if (cheekPositions) {
      for (const cheek of cheekPositions) {
        const p = roomUVToStage(cheek, view);
        const r = (isDark ? 42 : 28) * view.scale * (0.7 + electric.staticCharge * 0.45);
        const grad = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, r);
        grad.addColorStop(0, `rgba(255, 226, 98, ${(auraStrength * 0.42).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(255, 130, 80, ${(auraStrength * 0.14).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255, 130, 80, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(p.sx - r, p.sy - r, r * 2, r * 2);
      }
    }
    ctx.restore();
  }

  // Under reduced motion, stop after the calm slow-pulsing aura glints
  if (reducedMotion) {
    ctx.restore();
    return;
  }

  // 2. Multi-pass jagged electric lightning arcs (outer cyan-gold bloom -> inner gold -> crisp white core)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < MAX_ELECTRIC_ARCS; i++) {
    const arc = electric.arcs[i]!;
    if (!arc.active || arc.pointCount < 2) continue;

    const lifeFrac = clamp(arc.age / Math.max(1e-4, arc.life), 0, 1);
    const fade = (1 - lifeFrac) * (0.65 + 0.35 * Math.sin(lifeFrac * Math.PI));
    const alpha = clamp(fade * arc.intensity, 0, 1);
    if (alpha <= 0.02) continue;

    const tracePath = () => {
      ctx.beginPath();
      const p0 = roomUVToStage(arc.points[0]!, view);
      ctx.moveTo(p0.sx, p0.sy);
      for (let k = 1; k < arc.pointCount; k++) {
        const pk = roomUVToStage(arc.points[k]!, view);
        ctx.lineTo(pk.sx, pk.sy);
      }
    };

    const baseWidth = Math.max(1.2, 2.4 * view.scale * arc.widthScale);

    // Outer cyan-gold electric halo
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha * (isDark ? 0.65 : 0.42);
    ctx.strokeStyle = cfg.arcColors.outerGlow;
    ctx.lineWidth = baseWidth * 3.6;
    tracePath();
    ctx.stroke();

    // Mid golden-yellow electric filament
    ctx.globalAlpha = alpha * (isDark ? 0.92 : 0.85);
    ctx.strokeStyle = cfg.arcColors.innerGlow;
    ctx.lineWidth = baseWidth * 1.85;
    tracePath();
    ctx.stroke();

    // Hot white-gold lightning core
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = cfg.arcColors.core;
    ctx.lineWidth = Math.max(1, baseWidth * 0.72);
    tracePath();
    ctx.stroke();
    ctx.restore();
  }

  // 3. Fast glowing spark motes
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < MAX_SPARK_MOTES; i++) {
    const s = electric.sparks[i]!;
    if (!s.active) continue;
    const t = clamp(s.age / Math.max(1e-4, s.life), 0, 1);
    const alpha = (1 - t) * (isDark ? 0.95 : 0.82);
    const pos = roomUVToStage({ u: s.u, v: s.v }, view);
    const rad = s.size * view.scale * (1 - t * 0.45);

    ctx.globalAlpha = alpha;
    ctx.fillStyle = s.cyanTint > 0.5 ? cfg.arcColors.outerGlow : cfg.arcColors.innerGlow;
    ctx.beginPath();
    ctx.arc(pos.sx, pos.sy, rad * 1.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = cfg.arcColors.core;
    ctx.beginPath();
    ctx.arc(pos.sx, pos.sy, rad * 0.65, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.restore();
}
