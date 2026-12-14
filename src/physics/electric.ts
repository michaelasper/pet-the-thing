import { clamp, expSmoothing, isoDist, lerp, ROOM_ASPECT } from '../core/math';
import type { PokemonSpec, Vec2 } from '../core/types';

export const MAX_ELECTRIC_ARCS = 10;
export const MAX_ARC_POINTS = 9;
export const MAX_SPARK_MOTES = 20;

export type ElectricArcKind = 'tail' | 'jump' | 'cheek';

export interface ElectricArc {
  active: boolean;
  kind: ElectricArcKind;
  points: Vec2[];
  pointCount: number;
  age: number;
  life: number;
  intensity: number;
  widthScale: number;
}

export interface ElectricSparkMote {
  active: boolean;
  u: number;
  v: number;
  vu: number;
  vv: number;
  age: number;
  life: number;
  size: number;
  cyanTint: number;
}

export interface ElectricCrackleEvent {
  intensity: number;
  nearTail: boolean;
  pitchJitter: number;
}

export interface ElectricUpdateInput {
  spec: PokemonSpec;
  activeStroke: boolean;
  strokingTail: boolean;
  pressure: number;
  speed: number;
  pad: Vec2 | null;
  tailNodes: ReadonlyArray<Vec2>;
  cheekPositions: readonly [Vec2, Vec2] | null;
  reducedMotion: boolean;
}

export class ElectricField {
  staticCharge = 0;
  flashGlow = 0;
  auraPulse = 0;
  tailProximity = 0;
  cheekProximity = 0;

  readonly arcs: ElectricArc[] = Array.from({ length: MAX_ELECTRIC_ARCS }, () => ({
    active: false,
    kind: 'tail' as ElectricArcKind,
    points: Array.from({ length: MAX_ARC_POINTS }, () => ({ u: 0, v: 0 })),
    pointCount: 0,
    age: 0,
    life: 0.1,
    intensity: 0,
    widthScale: 1,
  }));

  readonly sparks: ElectricSparkMote[] = Array.from({ length: MAX_SPARK_MOTES }, () => ({
    active: false,
    u: 0,
    v: 0,
    vu: 0,
    vv: 0,
    age: 0,
    life: 0.25,
    size: 2,
    cyanTint: 0,
  }));

  private readonly crackleQueue: ElectricCrackleEvent[] = [];
  private arcCooldown = 0.08;
  private cheekCooldown = 0.24;
  private rngState = 0x51a7c3d1;
  private time = 0;

  reset(): void {
    this.staticCharge = 0;
    this.flashGlow = 0;
    this.auraPulse = 0;
    this.tailProximity = 0;
    this.cheekProximity = 0;
    this.arcCooldown = 0.08;
    this.cheekCooldown = 0.24;
    this.crackleQueue.length = 0;
    for (let i = 0; i < MAX_ELECTRIC_ARCS; i++) {
      this.arcs[i]!.active = false;
    }
    for (let i = 0; i < MAX_SPARK_MOTES; i++) {
      this.sparks[i]!.active = false;
    }
  }

  private rand(): number {
    // Deterministic fast xorshift32 (zero GC)
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) % 100000) / 100000;
  }

  get activeArcCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_ELECTRIC_ARCS; i++) {
      if (this.arcs[i]!.active) count++;
    }
    return count;
  }

  drainCrackles(): ElectricCrackleEvent[] {
    if (this.crackleQueue.length === 0) return [];
    const out = this.crackleQueue.slice();
    this.crackleQueue.length = 0;
    return out;
  }

  private spawnArc(
    kind: ElectricArcKind,
    start: Vec2,
    end: Vec2,
    intensity: number,
    jagScale: number,
    life: number
  ): void {
    let slot: ElectricArc | null = null;
    for (let i = 0; i < MAX_ELECTRIC_ARCS; i++) {
      if (!this.arcs[i]!.active) {
        slot = this.arcs[i]!;
        break;
      }
    }
    if (!slot) return;

    const count = 6 + Math.floor(this.rand() * 4); // 6..9 vertices
    const dx = end.u - start.u;
    const dy = (end.v - start.v) * ROOM_ASPECT;
    const segLen = Math.hypot(dx, dy) + 1e-5;
    const nx = -dy / segLen;
    const ny = dx / segLen;

    slot.active = true;
    slot.kind = kind;
    slot.pointCount = count;
    slot.age = 0;
    slot.life = life;
    slot.intensity = clamp(intensity, 0.2, 1);
    slot.widthScale = kind === 'jump' ? 1.15 : kind === 'cheek' ? 0.85 : 1.0;

    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const env = Math.sin(t * Math.PI);
      const jitter = (this.rand() * 2 - 1) * jagScale * env;
      const pt = slot.points[i]!;
      pt.u = start.u + dx * t + nx * jitter;
      pt.v = start.v + (dy * t + ny * jitter) / ROOM_ASPECT;
    }

    this.flashGlow = Math.max(this.flashGlow, slot.intensity * (kind === 'jump' ? 0.9 : 0.7));
    if (this.crackleQueue.length < 8) {
      this.crackleQueue.push({
        intensity: slot.intensity,
        nearTail: kind !== 'cheek',
        pitchJitter: this.rand(),
      });
    }
  }

  private spawnSpark(origin: Vec2, energy: number): void {
    for (let i = 0; i < MAX_SPARK_MOTES; i++) {
      const s = this.sparks[i]!;
      if (!s.active) {
        const angle = this.rand() * Math.PI * 2;
        const speed = (0.04 + this.rand() * 0.14) * (0.6 + energy * 0.7);
        s.active = true;
        s.u = origin.u + (this.rand() - 0.5) * 0.015;
        s.v = origin.v + (this.rand() - 0.5) * 0.022;
        s.vu = Math.cos(angle) * speed;
        s.vv = (Math.sin(angle) * speed) / ROOM_ASPECT;
        s.age = 0;
        s.life = 0.12 + this.rand() * 0.18;
        s.size = 1.6 + this.rand() * 2.1;
        s.cyanTint = this.rand() > 0.65 ? 1 : 0;
        return;
      }
    }
  }

  update(dt: number, input: ElectricUpdateInput): void {
    if (!input.spec.electric) {
      if (this.staticCharge > 0 || this.activeArcCount > 0) {
        this.reset();
      }
      return;
    }

    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, 0.08) : 0;
    const speed = Number.isFinite(input.speed) ? Math.max(0, input.speed) : 0;
    const pressure = Number.isFinite(input.pressure) ? clamp(input.pressure, 0, 1) : 0;
    const pad =
      input.pad && Number.isFinite(input.pad.u) && Number.isFinite(input.pad.v)
        ? input.pad
        : null;
    this.time += safeDt;

    // Measure proximity to tail and rosy cheeks
    let nearTailDist = Infinity;
    let nearestTailNode: Vec2 | null = null;
    if (pad && input.tailNodes.length > 0) {
      for (let i = 0; i < input.tailNodes.length; i++) {
        const node = input.tailNodes[i]!;
        if (!Number.isFinite(node.u) || !Number.isFinite(node.v)) continue;
        const d = isoDist(pad, node);
        if (d < nearTailDist) {
          nearTailDist = d;
          nearestTailNode = node;
        }
      }
    }

    let nearCheekDist = Infinity;
    let nearestCheek: Vec2 | null = null;
    if (pad && input.cheekPositions) {
      for (const cheek of input.cheekPositions) {
        if (!Number.isFinite(cheek.u) || !Number.isFinite(cheek.v)) continue;
        const d = isoDist(pad, cheek);
        if (d < nearCheekDist) {
          nearCheekDist = d;
          nearestCheek = cheek;
        }
      }
    }

    const tailProx = input.strokingTail
      ? 1
      : clamp(1 - nearTailDist / 0.16, 0, 1);
    const cheekProx = clamp(1 - nearCheekDist / 0.11, 0, 1);
    this.tailProximity = tailProx;
    this.cheekProximity = cheekProx;

    // Triboelectric charge buildup proportional to active motion (1.8x boost on tail or cheek proximity)
    let targetCharge = 0;
    if (input.activeStroke) {
      const speedNorm = clamp(speed / 0.22, 0, 1);
      const baseDrive = pressure * speedNorm;
      const boost =
        1 +
        (input.spec.electric.tailChargeMultiplier - 1) *
          Math.max(tailProx, cheekProx * 0.9);
      targetCharge = clamp(baseDrive * boost, 0, 1);
    }

    const tau = targetCharge > this.staticCharge ? 0.9 : 2.6;
    const alpha = expSmoothing(safeDt, tau);
    this.staticCharge = clamp(
      this.staticCharge + (targetCharge - this.staticCharge) * alpha,
      0,
      1
    );

    // Decay existing arcs, sparks, and moonlight flash glow
    this.flashGlow *= Math.exp(-safeDt / 0.11);
    this.auraPulse =
      this.staticCharge * (0.55 + 0.45 * Math.sin(this.time * (input.reducedMotion ? 2.4 : 9.0)));

    for (let i = 0; i < MAX_ELECTRIC_ARCS; i++) {
      const a = this.arcs[i]!;
      if (!a.active) continue;
      a.age += safeDt;
      if (a.age >= a.life) {
        a.active = false;
      }
    }

    for (let i = 0; i < MAX_SPARK_MOTES; i++) {
      const s = this.sparks[i]!;
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.u += s.vu * safeDt;
      s.v += s.vv * safeDt;
      s.vu *= Math.exp(-safeDt * 6);
      s.vv *= Math.exp(-safeDt * 6);
    }

    // Under reduced motion, keep gentle pulsing aura without rapid flashing arcs
    if (input.reducedMotion) {
      return;
    }

    // Advance cooldowns even while paused so resuming brisk motion feels responsive
    this.arcCooldown = Math.max(0, this.arcCooldown - safeDt);
    this.cheekCooldown = Math.max(0, this.cheekCooldown - safeDt);

    // Gate new electric arc spawning and crackle bursts strictly on active motion
    const activeMotion = input.activeStroke && speed > 0.015;
    if (!activeMotion) {
      return;
    }

    // Spawn dynamic tail & fingertip-jump lightning arcs
    const tailActive =
      input.tailNodes.length >= 2 &&
      (input.strokingTail || this.staticCharge > 0.16);

    if (tailActive && this.arcCooldown <= 0) {
      const nCount = input.tailNodes.length;
      const idxA = Math.floor(this.rand() * (nCount - 2));
      const span = 2 + Math.floor(this.rand() * Math.min(4, nCount - 1 - idxA));
      const idxB = Math.min(nCount - 1, idxA + span);
      const aNode = input.tailNodes[idxA]!;
      const bNode = input.tailNodes[idxB]!;

      // Offset slightly toward the zig-zag silhouette edges
      const edgeJitterA = (this.rand() - 0.5) * 0.045;
      const edgeJitterB = (this.rand() - 0.5) * 0.055;
      const start: Vec2 = { u: aNode.u, v: aNode.v + edgeJitterA };
      const end: Vec2 = { u: bNode.u, v: bNode.v + edgeJitterB };

      const intensity = clamp(
        0.38 + this.staticCharge * 0.62 + (input.strokingTail ? 0.2 : 0),
        0.35,
        1
      );
      this.spawnArc(
        'tail',
        start,
        end,
        intensity,
        0.022 + this.staticCharge * 0.018,
        0.065 + this.rand() * 0.085
      );
      this.spawnSpark(end, intensity);

      // Jump arc from tail to nearby fingertips!
      if (
        pad &&
        nearestTailNode &&
        (input.strokingTail || nearTailDist < 0.15) &&
        this.rand() < 0.45 + this.staticCharge * 0.4
      ) {
        const tipOffset: Vec2 = {
          u: pad.u + (this.rand() - 0.5) * 0.025,
          v: pad.v - 0.015 + (this.rand() - 0.5) * 0.03,
        };
        this.spawnArc(
          'jump',
          nearestTailNode,
          tipOffset,
          clamp(intensity + 0.12, 0.5, 1),
          0.02,
          0.06 + this.rand() * 0.065
        );
        this.spawnSpark(tipOffset, intensity);
      }

      const rateBoost = input.strokingTail ? 0.55 : 1;
      this.arcCooldown =
        lerp(0.24, 0.045, clamp(this.staticCharge, 0, 1)) *
        rateBoost *
        (0.65 + this.rand() * 0.7);
    }

    // Spawn rosy cheek static crackles when charged or petting near head/cheeks
    if (
      input.cheekPositions &&
      (this.staticCharge > 0.28 || cheekProx > 0.25) &&
      this.cheekCooldown <= 0
    ) {
      const origin =
        nearestCheek && cheekProx > 0.25
          ? nearestCheek
          : input.cheekPositions[this.rand() > 0.5 ? 0 : 1];
      const angle = this.rand() * Math.PI * 2;
      const reach = 0.022 + this.rand() * 0.026;
      const target: Vec2 = {
        u: origin.u + Math.cos(angle) * reach,
        v: origin.v + (Math.sin(angle) * reach) / ROOM_ASPECT,
      };
      const intensity = clamp(0.35 + this.staticCharge * 0.65, 0.35, 1);
      this.spawnArc('cheek', origin, target, intensity, 0.014, 0.06 + this.rand() * 0.07);
      this.spawnSpark(origin, intensity);
      this.cheekCooldown = lerp(0.42, 0.11, this.staticCharge) * (0.7 + this.rand() * 0.6);
    }
  }
}
