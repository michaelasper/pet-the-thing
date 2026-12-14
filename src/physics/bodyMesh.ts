import {
  clamp,
  expSmoothing,
  isoDist,
  lerp,
  ROOM_ASPECT,
  smooth01,
} from '../core/math';
import { applyProportions } from '../core/proportions';
import type {
  EarRegion,
  PokemonSpec,
  ProportionsState,
  Vec2,
} from '../core/types';

export const MESH_COLS = 60;
export const MESH_ROWS = 38;
export const MESH_VERTEX_COUNT = MESH_COLS * MESH_ROWS;
export const MESH_QUAD_COUNT = (MESH_COLS - 1) * (MESH_ROWS - 1);

export interface BodyMeshInput {
  pad: Vec2 | null;
  activeBodyContact: boolean;
  pressure: number;
  velU: number;
  velV: number;
  breathPhase: number;
  breathDepth: number;
  comfort: number;
  earTwitchSide: -1 | 1;
  earTwitchPulse: number;
  reducedMotion: boolean;
}

function computeEarWeight(u: number, v: number, ear: EarRegion): number {
  const dx = ear.tipUV.u - ear.pivotUV.u;
  const dy = (ear.tipUV.v - ear.pivotUV.v) * ROOM_ASPECT;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return 0;

  const px = u - ear.pivotUV.u;
  const py = (v - ear.pivotUV.v) * ROOM_ASPECT;
  const along = (px * dx + py * dy) / lenSq;
  if (along < -0.18 || along > 1.32) return 0;

  const t = clamp(along, 0, 1);
  const cx = px - t * dx;
  const cy = py - t * dy;
  const perpDist = Math.hypot(cx, cy);
  const radial = 1 - smooth01(perpDist / Math.max(0.015, ear.radius));
  const baseRamp = smooth01((along + 0.08) / 0.42);
  return radial * baseRamp;
}

export class BodyMesh {
  readonly cols = MESH_COLS;
  readonly rows = MESH_ROWS;
  readonly restU = new Float32Array(MESH_VERTEX_COUNT);
  readonly restV = new Float32Array(MESH_VERTEX_COUNT);
  readonly posU = new Float32Array(MESH_VERTEX_COUNT);
  readonly posV = new Float32Array(MESH_VERTEX_COUNT);
  readonly shade = new Float32Array(MESH_VERTEX_COUNT);
  readonly indices = new Uint16Array(MESH_QUAD_COUNT * 6);

  private readonly earWeightL = new Float32Array(MESH_VERTEX_COUNT);
  private readonly earWeightR = new Float32Array(MESH_VERTEX_COUNT);
  private readonly shellWeight = new Float32Array(MESH_VERTEX_COUNT);
  private readonly curlWeight = new Float32Array(MESH_VERTEX_COUNT);

  private dragU = 0;
  private dragV = 0;
  private dragCenterU = 0.5;
  private dragCenterV = 0.5;
  private earAngleL = 0;
  private earVelL = 0;
  private earAngleR = 0;
  private earVelR = 0;
  private shellTiltU = 0;
  private shellTiltV = 0;
  bulbRustle = 0;
  curlBounce = 0;
  private curlBounceVel = 0;
  maxDeltaUV = 1;
  private lastSpecId: string | null = null;

  constructor() {
    for (let r = 0; r < MESH_ROWS; r++) {
      const v = r / (MESH_ROWS - 1);
      for (let c = 0; c < MESH_COLS; c++) {
        const u = c / (MESH_COLS - 1);
        const i = r * MESH_COLS + c;
        this.restU[i] = u;
        this.restV[i] = v;
        this.posU[i] = u;
        this.posV[i] = v;
      }
    }

    let ptr = 0;
    for (let r = 0; r < MESH_ROWS - 1; r++) {
      for (let c = 0; c < MESH_COLS - 1; c++) {
        const tl = r * MESH_COLS + c;
        const tr = tl + 1;
        const bl = tl + MESH_COLS;
        const br = bl + 1;
        this.indices[ptr++] = tl;
        this.indices[ptr++] = tr;
        this.indices[ptr++] = bl;
        this.indices[ptr++] = tr;
        this.indices[ptr++] = br;
        this.indices[ptr++] = bl;
      }
    }
  }

  configureSpecies(spec: PokemonSpec): void {
    this.lastSpecId = spec.id;
    this.dragU = 0;
    this.dragV = 0;
    this.dragCenterU = spec.homePad.u;
    this.dragCenterV = spec.homePad.v;
    this.earAngleL = 0;
    this.earVelL = 0;
    this.earAngleR = 0;
    this.earVelR = 0;
    this.shellTiltU = 0;
    this.shellTiltV = 0;
    this.bulbRustle = 0;
    this.curlBounce = 0;
    this.curlBounceVel = 0;
    this.maxDeltaUV = 1;

    for (let i = 0; i < MESH_VERTEX_COUNT; i++) {
      const u = this.restU[i] ?? 0;
      const v = this.restV[i] ?? 0;

      this.earWeightL[i] = spec.ears ? computeEarWeight(u, v, spec.ears.left) : 0;
      this.earWeightR[i] = spec.ears ? computeEarWeight(u, v, spec.ears.right) : 0;

      if (spec.shellRegion) {
        const sr = spec.shellRegion;
        const du = (u - sr.centerUV.u) / Math.max(0.01, sr.rx);
        const dv = ((v - sr.centerUV.v) * ROOM_ASPECT) / Math.max(0.01, sr.ry);
        const d = Math.hypot(du, dv);
        this.shellWeight[i] = 1 - smooth01((d - 0.72) / 0.32);
      } else {
        this.shellWeight[i] = 0;
      }

      if (spec.secondary.topology === 'cranial-curl') {
        const d = isoDist({ u, v }, spec.secondary.curlAnchorUV);
        this.curlWeight[i] =
          1 - smooth01(d / Math.max(0.02, spec.secondary.curlRadius * 1.45));
      } else {
        this.curlWeight[i] = 0;
      }
    }
  }

  update(
    dt: number,
    spec: PokemonSpec,
    proportions: ProportionsState,
    input: BodyMeshInput
  ): void {
    if (this.lastSpecId !== spec.id) {
      this.configureSpecies(spec);
    }

    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, 0.08) : 0;
    const pressure = Number.isFinite(input.pressure) ? clamp(input.pressure, 0, 1) : 0;
    const velU = Number.isFinite(input.velU) ? input.velU : 0;
    const velV = Number.isFinite(input.velV) ? input.velV : 0;
    const breathPhase = Number.isFinite(input.breathPhase) ? input.breathPhase : 0;
    const breathDepth = Number.isFinite(input.breathDepth)
      ? clamp(input.breathDepth, 0, 3)
      : 1;
    const earTwitchPulse = Number.isFinite(input.earTwitchPulse)
      ? clamp(input.earTwitchPulse, 0, 2)
      : 0;
    const pad =
      input.pad && Number.isFinite(input.pad.u) && Number.isFinite(input.pad.v)
        ? input.pad
        : null;
    const contact = Boolean(pad && input.activeBodyContact && pressure > 0.02);

    // Smoothed lateral coat drag
    const dragTau = contact ? 0.11 : 0.14;
    const dragDecay = Math.exp(-safeDt / dragTau);
    this.dragU *= dragDecay;
    this.dragV *= dragDecay;

    if (contact && pad) {
      const gain = dragTau * (1 - dragDecay) * pressure * spec.squishiness;
      this.dragU = clamp(
        this.dragU + gain * clamp(velU, -0.75, 0.75) * 0.22,
        -0.026,
        0.026
      );
      this.dragV = clamp(
        this.dragV + gain * clamp(velV, -0.75, 0.75) * 0.22,
        -0.036,
        0.036
      );
      const cAlpha = expSmoothing(safeDt, 0.055);
      this.dragCenterU = lerp(this.dragCenterU, pad.u, cAlpha);
      this.dragCenterV = lerp(this.dragCenterV, pad.v, cAlpha);
    }

    // Damped springs for integrated ear regions
    let targetEarL = 0;
    let targetEarR = 0;
    if (spec.ears) {
      const pL = applyProportions(
        spec.ears.left.pivotUV,
        spec,
        proportions.sizeScale,
        proportions.widthScale
      );
      const pR = applyProportions(
        spec.ears.right.pivotUV,
        spec,
        proportions.sizeScale,
        proportions.widthScale
      );
      if (pad && pressure > 0.02) {
        const dL = isoDist(pad, pL);
        const dR = isoDist(pad, pR);
        const proxL = 1 - smooth01(dL / (0.19 * proportions.sizeScale));
        const proxR = 1 - smooth01(dR / (0.19 * proportions.sizeScale));
        targetEarL -= proxL * spec.ears.left.maxSwivelRad * (0.45 + 0.55 * pressure);
        targetEarR += proxR * spec.ears.right.maxSwivelRad * (0.45 + 0.55 * pressure);
      }
      if (earTwitchPulse > 0.01) {
        if (input.earTwitchSide < 0) {
          targetEarL -= earTwitchPulse * spec.ears.left.maxSwivelRad * 0.5;
        } else {
          targetEarR += earTwitchPulse * spec.ears.right.maxSwivelRad * 0.5;
        }
      }

      const stiffness = 92;
      const damping = 14;
      const accL = (targetEarL - this.earAngleL) * stiffness - this.earVelL * damping;
      this.earVelL += accL * safeDt;
      this.earAngleL = clamp(
        this.earAngleL + this.earVelL * safeDt,
        -spec.ears.left.maxSwivelRad * 1.15,
        spec.ears.left.maxSwivelRad * 1.15
      );

      const accR = (targetEarR - this.earAngleR) * stiffness - this.earVelR * damping;
      this.earVelR += accR * safeDt;
      this.earAngleR = clamp(
        this.earAngleR + this.earVelR * safeDt,
        -spec.ears.right.maxSwivelRad * 1.15,
        spec.ears.right.maxSwivelRad * 1.15
      );
    }

    // Squirtle cohesive shell tilt
    const shellDecay = Math.exp(-safeDt / 0.14);
    this.shellTiltU *= shellDecay;
    this.shellTiltV *= shellDecay;
    if (spec.shellRegion && contact && pad) {
      const sc = applyProportions(
        spec.shellRegion.centerUV,
        spec,
        proportions.sizeScale,
        proportions.widthScale
      );
      const dShell = isoDist(pad, sc);
      if (dShell < spec.shellRegion.rx * 1.25 * proportions.sizeScale) {
        this.shellTiltU = clamp(
          lerp(this.shellTiltU, this.dragU * 0.45, expSmoothing(safeDt, 0.08)),
          -0.008,
          0.008
        );
        this.shellTiltV = clamp(
          lerp(this.shellTiltV, this.dragV * 0.45, expSmoothing(safeDt, 0.08)),
          -0.01,
          0.01
        );
      }
    }

    // Bulbasaur dorsal bulb rustle & Jigglypuff cranial curl bounce
    this.bulbRustle *= Math.exp(-safeDt / 0.22);
    if (spec.secondary.topology === 'dorsal-bulb' && contact && pad) {
      const bulbPos = applyProportions(
        spec.secondary.bulbAnchorUV,
        spec,
        proportions.sizeScale,
        proportions.widthScale
      );
      const dBulb = isoDist(pad, bulbPos);
      if (dBulb < spec.secondary.bulbRadius * 1.35 * proportions.sizeScale) {
        const speed = Math.hypot(velU, velV * ROOM_ASPECT);
        this.bulbRustle = clamp(this.bulbRustle + safeDt * (1.8 + speed * 4.5), 0, 1);
      }
    }

    if (spec.secondary.topology === 'cranial-curl') {
      let drive = 0;
      if (contact && pad) {
        const curlPos = applyProportions(
          spec.secondary.curlAnchorUV,
          spec,
          proportions.sizeScale,
          proportions.widthScale
        );
        const dCurl = isoDist(pad, curlPos);
        if (dCurl < spec.secondary.curlRadius * 1.55 * proportions.sizeScale) {
          drive = pressure * 0.014;
        }
      }
      const acc = (drive - this.curlBounce) * 140 - this.curlBounceVel * 12;
      this.curlBounceVel += acc * safeDt;
      this.curlBounce = clamp(this.curlBounce + this.curlBounceVel * safeDt, -0.02, 0.025);
    }

    // Compute per-vertex deformed RoomUV + fur-nap shading
    const motionScale = input.reducedMotion ? 0.45 : 1;
    const breathWave = Math.sin(breathPhase) * 0.0052 * breathDepth * motionScale;
    const center = spec.bodyCenterUV;
    const radius = 0.095 * proportions.sizeScale;
    const invTwoSigmaSq = 1 / (2 * radius * radius);
    const dragMag = Math.hypot(this.dragU, this.dragV * ROOM_ASPECT);
    const dragDirU = dragMag > 1e-5 ? this.dragU / dragMag : 1;
    const dragDirV = dragMag > 1e-5 ? (this.dragV * ROOM_ASPECT) / dragMag : 0;

    const pEarL = spec.ears
      ? applyProportions(spec.ears.left.pivotUV, spec, proportions.sizeScale, proportions.widthScale)
      : null;
    const pEarR = spec.ears
      ? applyProportions(spec.ears.right.pivotUV, spec, proportions.sizeScale, proportions.widthScale)
      : null;

    const dentStrength = contact ? pressure * 0.0095 * spec.squishiness : 0;
    const localDentFactor = spec.shellRegion?.localDentFactor ?? 1;
    let maxDelta = 0;

    for (let i = 0; i < MESH_VERTEX_COUNT; i++) {
      const ru = this.restU[i] ?? 0;
      const rv = this.restV[i] ?? 0;

      // 1. Proportions scaling around bodyCenterUV
      const scaled = applyProportions(
        { u: ru, v: rv },
        spec,
        proportions.sizeScale,
        proportions.widthScale
      );
      let u = scaled.u;
      let v = scaled.v;

      // 2. Breathing radial expansion strongest around torso
      const bdu = u - center.u;
      const bdv = (v - center.v) * ROOM_ASPECT;
      const bDistSq = bdu * bdu + bdv * bdv;
      const bEnv = Math.exp(-bDistSq / (2 * 0.16 * 0.16));
      u += bdu * breathWave * 1.8 * bEnv;
      v += (v - center.v) * breathWave * 2.4 * bEnv;

      // 3. Integrated ear-region swivel & flatten
      const wL = this.earWeightL[i] ?? 0;
      if (wL > 0.001 && pEarL && Math.abs(this.earAngleL) > 1e-4) {
        const ang = this.earAngleL * wL;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const rx = u - pEarL.u;
        const ry = (v - pEarL.v) * ROOM_ASPECT;
        u = pEarL.u + rx * cosA - ry * sinA;
        v = pEarL.v + (rx * sinA + ry * cosA) / ROOM_ASPECT;
      }
      const wR = this.earWeightR[i] ?? 0;
      if (wR > 0.001 && pEarR && Math.abs(this.earAngleR) > 1e-4) {
        const ang = this.earAngleR * wR;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const rx = u - pEarR.u;
        const ry = (v - pEarR.v) * ROOM_ASPECT;
        u = pEarR.u + rx * cosA - ry * sinA;
        v = pEarR.v + (rx * sinA + ry * cosA) / ROOM_ASPECT;
      }

      // 4. Fingertip Gaussian depression & lateral coat drag (modulated by Squirtle shell rigidity)
      const sw = this.shellWeight[i] ?? 0;
      const localCompliance = lerp(1, localDentFactor, sw);

      let vertShade = 0;
      if (pad && (contact || dragMag > 1e-4)) {
        const ddu = u - this.dragCenterU;
        const ddv = (v - this.dragCenterV) * ROOM_ASPECT;
        const distSq = ddu * ddu + ddv * ddv;
        const gauss = Math.exp(-distSq * invTwoSigmaSq);

        if (gauss > 0.002) {
          // Lateral fur/skin slide along stroke direction
          u += this.dragU * gauss * localCompliance;
          v += this.dragV * gauss * localCompliance;

          // Subtle inward depression pinch under palm
          if (dentStrength > 0) {
            const pdu = u - pad.u;
            const pdv = (v - pad.v) * ROOM_ASPECT;
            const pDist = Math.hypot(pdu, pdv) + 1e-5;
            const pGauss = Math.exp(-(pDist * pDist) * invTwoSigmaSq * 1.45);
            const radialPush = -dentStrength * pGauss * localCompliance * (pDist / radius);
            u += (pdu / pDist) * radialPush;
            v += ((pdv / pDist) * radialPush) / ROOM_ASPECT;

            // Soft contact dimple shadow
            vertShade -= 0.095 * pGauss * pressure * localCompliance;
          }

          // Directional fur-nap sheen
          if (dragMag > 0.001 && spec.furNapStrength > 0.01) {
            const align =
              (ddu * dragDirU + ddv * dragDirV) / (Math.sqrt(distSq) + 0.03);
            const nap = clamp(dragMag / 0.022, 0, 1) * spec.furNapStrength;
            vertShade += align * gauss * nap * 0.095;
          }
        }
      }

      // Cohesive shell shift on Squirtle
      if (sw > 0.01) {
        u += this.shellTiltU * sw;
        v += this.shellTiltV * sw;
      }

      // Extra bouncy plush curl rebound on Jigglypuff
      const cw = this.curlWeight[i] ?? 0;
      if (cw > 0.01 && Math.abs(this.curlBounce) > 1e-5) {
        u += this.curlBounce * cw * 0.7;
        v -= this.curlBounce * cw * 0.9;
      }

      // NaN / Infinity safety guard
      const safeU = Number.isFinite(u) ? u : ru;
      const safeV = Number.isFinite(v) ? v : rv;
      const prevU = this.posU[i] ?? ru;
      const prevV = this.posV[i] ?? rv;
      const duPrev = Math.abs(safeU - prevU);
      const dvPrev = Math.abs(safeV - prevV);
      if (duPrev > maxDelta) maxDelta = duPrev;
      if (dvPrev > maxDelta) maxDelta = dvPrev;

      this.posU[i] = safeU;
      this.posV[i] = safeV;
      this.shade[i] = clamp(vertShade, -0.14, 0.14);
    }

    this.maxDeltaUV = maxDelta;
  }

  /**
   * Bilinearly samples the deformed RoomUV coordinates corresponding to a
   * rest texture UV coordinate. Keeps tails, cheek sparks, bulb, and curl
   * locked to the deformed body across all proportions stops.
   */
  sampleMesh(uv: Vec2): Vec2 {
    const fu = clamp(uv.u, 0, 1) * (MESH_COLS - 1);
    const fv = clamp(uv.v, 0, 1) * (MESH_ROWS - 1);
    const c0 = Math.min(MESH_COLS - 2, Math.floor(fu));
    const r0 = Math.min(MESH_ROWS - 2, Math.floor(fv));
    const tx = fu - c0;
    const ty = fv - r0;

    const i00 = r0 * MESH_COLS + c0;
    const i10 = i00 + 1;
    const i01 = i00 + MESH_COLS;
    const i11 = i01 + 1;

    const uTop = lerp(this.posU[i00] ?? uv.u, this.posU[i10] ?? uv.u, tx);
    const uBot = lerp(this.posU[i01] ?? uv.u, this.posU[i11] ?? uv.u, tx);
    const vTop = lerp(this.posV[i00] ?? uv.v, this.posV[i10] ?? uv.v, tx);
    const vBot = lerp(this.posV[i01] ?? uv.v, this.posV[i11] ?? uv.v, tx);

    return {
      u: lerp(uTop, uBot, ty),
      v: lerp(vTop, vBot, ty),
    };
  }
}
