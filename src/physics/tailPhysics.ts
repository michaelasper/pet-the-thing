import { clamp, expSmoothing, lerp, ROOM_ASPECT } from '../core/math';
import type {
  PokemonSpec,
  ProportionsState,
  TailInteractionInfo,
  Vec2,
} from '../core/types';

export const TAIL_NODES = 9;

export interface TailUpdateInput {
  socketPos: Vec2;
  proportions: ProportionsState;
  comfort: number;
  activeStroke: boolean;
  strokeTarget: Vec2 | null;
  strokeT: number;
  reducedMotion: boolean;
}

export class TailPhysics {
  readonly nodes: Vec2[] = Array.from({ length: TAIL_NODES }, () => ({ u: 0.7, v: 0.5 }));
  private readonly restNodes: Vec2[] = Array.from({ length: TAIL_NODES }, () => ({ u: 0.7, v: 0.5 }));
  private readonly velU = new Float32Array(TAIL_NODES);
  private readonly velV = new Float32Array(TAIL_NODES);

  hasRearTail = false;
  length = 0.24;
  radius = 0.068;
  amount = 0;
  stroke = false;
  releaseAge = 1;
  private swishPhase = 0;
  private currentSpecId: string | null = null;

  configureSpecies(spec: PokemonSpec, socketPos: Vec2, proportions: ProportionsState): void {
    this.currentSpecId = spec.id;
    this.amount = 0;
    this.stroke = false;
    this.releaseAge = 1;
    this.velU.fill(0);
    this.velV.fill(0);

    if (spec.secondary.topology !== 'rear-tail') {
      this.hasRearTail = false;
      this.length = 0;
      this.radius = 0;
      return;
    }

    this.hasRearTail = true;
    this.computeRestNodes(spec, socketPos, proportions, 0);
    for (let i = 0; i < TAIL_NODES; i++) {
      const r = this.restNodes[i]!;
      this.nodes[i]!.u = r.u;
      this.nodes[i]!.v = r.v;
    }
  }

  private computeRestNodes(
    spec: PokemonSpec,
    socketPos: Vec2,
    proportions: ProportionsState,
    swishOffset: number
  ): void {
    if (spec.secondary.topology !== 'rear-tail') return;
    const sec = spec.secondary;
    const scale = proportions.sizeScale;
    this.length = sec.length * scale;
    this.radius = sec.radius * scale;

    const ctrl = sec.restCurve;
    for (let i = 0; i < TAIL_NODES; i++) {
      const t = i / (TAIL_NODES - 1);
      const scaledIdx = t * (ctrl.length - 1);
      const lo = Math.min(ctrl.length - 1, Math.floor(scaledIdx));
      const hi = Math.min(ctrl.length - 1, lo + 1);
      const frac = scaledIdx - lo;
      const pLo = ctrl[lo] ?? { u: 0, v: 0 };
      const pHi = ctrl[hi] ?? pLo;

      const relU = lerp(pLo.u, pHi.u, frac) * scale;
      const relV = lerp(pLo.v, pHi.v, frac) * scale;
      const swish = swishOffset * t * t;

      this.restNodes[i]!.u = socketPos.u + relU;
      this.restNodes[i]!.v = socketPos.v + (relV + swish) / ROOM_ASPECT;
    }
  }

  update(dt: number, spec: PokemonSpec, input: TailUpdateInput): void {
    if (this.currentSpecId !== spec.id) {
      this.configureSpecies(spec, input.socketPos, input.proportions);
    }
    if (spec.secondary.topology !== 'rear-tail') {
      this.hasRearTail = false;
      this.amount = 0;
      this.stroke = false;
      return;
    }

    this.hasRearTail = true;
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, 0.08) : 0;
    const comfort = Number.isFinite(input.comfort) ? clamp(input.comfort, 0, 1) : 0;
    const strokeT = Number.isFinite(input.strokeT) ? clamp(input.strokeT, 0, 1) : 0;
    const socketPos =
      Number.isFinite(input.socketPos.u) && Number.isFinite(input.socketPos.v)
        ? input.socketPos
        : this.nodes[0]!;
    const strokeTarget =
      input.strokeTarget &&
      Number.isFinite(input.strokeTarget.u) &&
      Number.isFinite(input.strokeTarget.v)
        ? input.strokeTarget
        : null;
    const motionScale = input.reducedMotion ? 0.45 : 1;

    // Gentle contented swish when comfort > 0.25
    const swishAmp =
      comfort > 0.25
        ? ((comfort - 0.25) / 0.75) * 0.024 * input.proportions.sizeScale * motionScale
        : 0;
    this.swishPhase = (this.swishPhase + safeDt * (2.6 + comfort * 1.4)) % (Math.PI * 2);
    const swishOffset = Math.sin(this.swishPhase) * swishAmp;

    this.computeRestNodes(spec, socketPos, input.proportions, swishOffset);

    this.stroke = Boolean(input.activeStroke && strokeTarget);
    if (this.stroke) {
      this.releaseAge = 0;
    } else {
      this.releaseAge = Math.min(10, this.releaseAge + safeDt);
    }

    // Pin root node directly to deformed mesh socket
    this.nodes[0]!.u = socketPos.u;
    this.nodes[0]!.v = socketPos.v;
    this.velU[0] = 0;
    this.velV[0] = 0;

    const segRestLen = this.length / (TAIL_NODES - 1);
    const stiffness = this.stroke ? 38 : 68;
    const damping = this.stroke ? 10.5 : 11.5;

    for (let i = 1; i < TAIL_NODES; i++) {
      const node = this.nodes[i]!;
      const rest = this.restNodes[i]!;
      let targetU = rest.u;
      let targetV = rest.v;

      if (this.stroke && strokeTarget) {
        const t = i / (TAIL_NODES - 1);
        const influence = Math.exp(-Math.pow((t - strokeT) / 0.46, 2));
        // Gentle pull along pointer + slight stretch along tail axis
        const stretch = 1 + 0.1 * influence;
        const baseTargetU = lerp(socketPos.u, rest.u, stretch);
        targetU = lerp(
          baseTargetU,
          Math.max(socketPos.u + segRestLen * i * 0.85, strokeTarget.u),
          influence * 0.42
        );
        targetV = lerp(rest.v, strokeTarget.v, influence * 0.65);
      }

      const accU = (targetU - node.u) * stiffness - (this.velU[i] ?? 0) * damping;
      const accV = (targetV - node.v) * stiffness - (this.velV[i] ?? 0) * damping;
      this.velU[i] = clamp((this.velU[i] ?? 0) + accU * safeDt, -2.5, 2.5);
      this.velV[i] = clamp((this.velV[i] ?? 0) + accV * safeDt, -2.5, 2.5);

      node.u += (this.velU[i] ?? 0) * safeDt;
      node.v += (this.velV[i] ?? 0) * safeDt;
    }

    // Distance + low-curvature macro spine constraints (prevents bow-tie strip foldover)
    // Curvature bound: maxTurnAngle per segment keeps curvature * stripHalfHeight < 0.78
    const maxTurnAngle = clamp(
      (0.76 * segRestLen) / Math.max(0.02, this.radius * 1.15),
      0.16,
      0.32
    );
    let prevAngle = 0;

    for (let i = 1; i < TAIL_NODES; i++) {
      const prev = this.nodes[i - 1]!;
      const curr = this.nodes[i]!;
      const dx = curr.u - prev.u;
      const dy = (curr.v - prev.v) * ROOM_ASPECT;
      const dist = Math.hypot(dx, dy);
      let angle = dist > 1e-6 ? Math.atan2(dy, dx) : prevAngle;

      if (i === 1) {
        angle = clamp(angle, -0.42, 0.42);
      } else {
        let delta = angle - prevAngle;
        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        angle = prevAngle + clamp(delta, -maxTurnAngle, maxTurnAngle);
      }
      prevAngle = angle;

      const maxSegLen = this.stroke ? segRestLen * 1.14 : segRestLen * 1.04;
      const minSegLen = segRestLen * 0.94;
      const clampedDist = clamp(dist || segRestLen, minSegLen, maxSegLen);

      curr.u = prev.u + Math.cos(angle) * clampedDist;
      curr.v = prev.v + (Math.sin(angle) * clampedDist) / ROOM_ASPECT;
    }

    // Measure normalized deflection amount from rest pose
    let totalDeflection = 0;
    for (let i = 1; i < TAIL_NODES; i++) {
      const n = this.nodes[i]!;
      const r = this.restNodes[i]!;
      totalDeflection += Math.hypot(n.u - r.u, (n.v - r.v) * ROOM_ASPECT);
    }
    const rawAmount = clamp(totalDeflection / Math.max(0.08, this.length * 0.8), 0, 1);
    this.amount = lerp(this.amount, rawAmount, expSmoothing(safeDt, 0.06));
  }

  sampleAlong(tRaw: number): Vec2 {
    const t = clamp(tRaw, 0, 1) * (TAIL_NODES - 1);
    const lo = Math.min(TAIL_NODES - 2, Math.floor(t));
    const frac = t - lo;
    const a = this.nodes[lo]!;
    const b = this.nodes[lo + 1]!;
    return {
      u: lerp(a.u, b.u, frac),
      v: lerp(a.v, b.v, frac),
    };
  }

  getInteractionInfo(): TailInteractionInfo {
    const root = this.nodes[0]!;
    const tip = this.nodes[TAIL_NODES - 1]!;
    const nodes = this.nodes;
    const length = this.length;

    return {
      hasRearTail: this.hasRearTail,
      baseU: root.u,
      baseV: root.v,
      tipU: tip.u,
      tipV: tip.v,
      length: this.length,
      radius: this.radius,
      amount: this.amount,
      stroke: this.stroke,
      releaseAge: this.releaseAge,
      nearestPoint(uv: Vec2) {
        let bestDist = Infinity;
        let bestT = 0;
        let bestPt: Vec2 = { ...root };

        for (let i = 0; i < TAIL_NODES - 1; i++) {
          const a = nodes[i]!;
          const b = nodes[i + 1]!;
          const abx = b.u - a.u;
          const aby = (b.v - a.v) * ROOM_ASPECT;
          const lenSq = abx * abx + aby * aby;
          const apx = uv.u - a.u;
          const apy = (uv.v - a.v) * ROOM_ASPECT;
          const segT = lenSq > 1e-8 ? clamp((apx * abx + apy * aby) / lenSq, 0, 1) : 0;
          const px = a.u + abx * segT;
          const py = a.v + ((aby * segT) / ROOM_ASPECT);
          const dist = Math.hypot(uv.u - px, (uv.v - py) * ROOM_ASPECT);
          if (dist < bestDist) {
            bestDist = dist;
            bestT = (i + segT) / (TAIL_NODES - 1);
            bestPt = { u: px, v: py };
          }
        }

        // Detect slipping past the tail tip along tip tangent
        const prevTip = nodes[TAIL_NODES - 2]!;
        const tx = tip.u - prevTip.u;
        const ty = (tip.v - prevTip.v) * ROOM_ASPECT;
        const tLen = Math.hypot(tx, ty) + 1e-6;
        const pastDot =
          ((uv.u - tip.u) * tx + (uv.v - tip.v) * ROOM_ASPECT * ty) / tLen;
        const passedTip = bestT > 0.96 && pastDot > Math.max(0.012, length * 0.05);

        return {
          dist: bestDist,
          t: bestT,
          point: bestPt,
          passedTip,
        };
      },
    };
  }
}
