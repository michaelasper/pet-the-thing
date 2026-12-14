import { clamp, roomUVToStage } from '../core/math';
import type { PokemonSpec, StageView, Vec2 } from '../core/types';

export const MAX_COMFORT_PARTICLES = 20;

interface ComfortParticle {
  active: boolean;
  u: number;
  v: number;
  vu: number;
  vv: number;
  age: number;
  life: number;
  size: number;
  phase: number;
}

export class ComfortParticles {
  private readonly pool: ComfortParticle[] = Array.from(
    { length: MAX_COMFORT_PARTICLES },
    () => ({
      active: false,
      u: 0,
      v: 0,
      vu: 0,
      vv: 0,
      age: 0,
      life: 1,
      size: 4,
      phase: 0,
    })
  );
  private spawnTimer = 0.2;
  private rng = 0x2468ace1;

  reset(): void {
    this.spawnTimer = 0.2;
    for (let i = 0; i < MAX_COMFORT_PARTICLES; i++) {
      this.pool[i]!.active = false;
    }
  }

  private rand(): number {
    let x = this.rng | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x;
    return ((x >>> 0) % 100000) / 100000;
  }

  update(
    dt: number,
    activeStroke: boolean,
    comfort: number,
    origin: Vec2 | null,
    reducedMotion: boolean
  ): void {
    const safeDt = clamp(dt, 0, 0.08);
    if (reducedMotion) {
      this.reset();
      return;
    }

    for (let i = 0; i < MAX_COMFORT_PARTICLES; i++) {
      const p = this.pool[i]!;
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      p.u += p.vu * safeDt;
      p.v += p.vv * safeDt;
    }

    if (!activeStroke || comfort <= 0.35 || !origin) return;

    this.spawnTimer -= safeDt;
    if (this.spawnTimer > 0) return;

    for (let i = 0; i < MAX_COMFORT_PARTICLES; i++) {
      const p = this.pool[i]!;
      if (!p.active) {
        p.active = true;
        p.u = origin.u + (this.rand() - 0.5) * 0.07;
        p.v = origin.v + (this.rand() - 0.5) * 0.09;
        p.vu = (this.rand() - 0.5) * 0.018;
        p.vv = -(0.028 + this.rand() * 0.032);
        p.age = 0;
        p.life = 0.9 + this.rand() * 0.85;
        p.size = 3.2 + this.rand() * 3.4;
        p.phase = this.rand() * Math.PI * 2;
        break;
      }
    }
    this.spawnTimer = 0.24 - comfort * 0.12 + this.rand() * 0.14;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    view: StageView,
    spec: PokemonSpec,
    isDark: boolean
  ): void {
    ctx.save();
    for (let i = 0; i < MAX_COMFORT_PARTICLES; i++) {
      const p = this.pool[i]!;
      if (!p.active) continue;
      const t = p.age / p.life;
      const alpha = Math.sin(t * Math.PI) * (isDark ? 0.72 : 0.55);
      if (alpha <= 0.01) continue;

      const sway = Math.sin(p.phase + p.age * 4.2) * 0.008;
      const pos = roomUVToStage({ u: p.u + sway, v: p.v }, view);
      const r = p.size * view.scale * 1.1;

      ctx.globalAlpha = alpha;
      switch (spec.particleKind) {
        case 'sparks': {
          ctx.strokeStyle = isDark ? '#fff8b0' : '#f2c12e';
          ctx.lineWidth = Math.max(1.1, r * 0.28);
          ctx.beginPath();
          ctx.moveTo(pos.sx - r, pos.sy);
          ctx.lineTo(pos.sx + r, pos.sy);
          ctx.moveTo(pos.sx, pos.sy - r);
          ctx.lineTo(pos.sx, pos.sy + r);
          ctx.stroke();
          break;
        }
        case 'fluff': {
          ctx.fillStyle = isDark ? '#f2e8d5' : '#fff7e8';
          ctx.beginPath();
          ctx.arc(pos.sx, pos.sy, r * 0.85, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'pollen': {
          ctx.fillStyle = isDark ? '#dce88a' : '#d5b93a';
          ctx.beginPath();
          ctx.ellipse(pos.sx, pos.sy, r * 0.9, r * 0.55, p.phase + t * 2, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'embers': {
          ctx.fillStyle = t < 0.4 ? '#ffe47a' : '#ff7b29';
          ctx.beginPath();
          ctx.arc(pos.sx, pos.sy, r * 0.65, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'bubbles': {
          ctx.strokeStyle = isDark ? '#a8e4ff' : '#78c5eb';
          ctx.lineWidth = Math.max(1, r * 0.22);
          ctx.beginPath();
          ctx.arc(pos.sx, pos.sy, r * 0.9, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case 'notes': {
          ctx.fillStyle = isDark ? '#ffd4e5' : '#cf7c9c';
          ctx.beginPath();
          ctx.ellipse(pos.sx, pos.sy, r * 0.72, r * 0.52, -0.35, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = ctx.fillStyle;
          ctx.lineWidth = Math.max(1, r * 0.22);
          ctx.beginPath();
          ctx.moveTo(pos.sx + r * 0.55, pos.sy);
          ctx.lineTo(pos.sx + r * 0.55, pos.sy - r * 2.1);
          ctx.lineTo(pos.sx + r * 1.4, pos.sy - r * 1.7);
          ctx.stroke();
          break;
        }
      }
    }
    ctx.restore();
  }
}
