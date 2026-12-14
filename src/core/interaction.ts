import { clamp, expSmoothing, lerp } from './math';
import { applyProportions } from './proportions';
import type {
  InputSource,
  InteractionSession,
  PokemonSpec,
  ProportionsState,
  SilhouetteHit,
  TailInteractionInfo,
  Vec2,
} from './types';

export const TAIL_REGRAB_HYSTERESIS = 0.014;
export const TAIL_OPEN_DURATION = 0.155;
export const WITHDRAW_DURATION = 0.42;
export const WITHDRAW_DURATION_REDUCED = 0.18;
export const KEY_TAIL_DURATION = 2.68;
export const SETTLED_TAIL_RELEASE_AGE = 0.18;

export type PointerEventKind =
  | 'pointerdown'
  | 'pointerenter'
  | 'pointermove'
  | 'pointerup'
  | 'pointercancel'
  | 'lostpointercapture';

export interface PointerEventInput {
  type: PointerEventKind;
  pointerId: number;
  pointerType: string;
  button: number;
  buttons: number;
  pressure: number;
  clientX: number;
  clientY: number;
  isInsideButton: boolean;
  roomUV: Vec2;
}

export interface HitTester {
  testBody(roomUV: Vec2, allowMargin: boolean): SilhouetteHit;
}

export interface InteractionContext {
  spec: PokemonSpec;
  proportions: ProportionsState;
  tail: TailInteractionInfo;
  hitTester: HitTester;
  currentAltitude: number;
}

export function createSession(spec: PokemonSpec): InteractionSession {
  return {
    mode: { kind: 'rest', pad: { ...spec.homePad } },
    activePointerId: null,
    heldKey: null,
    keyElapsed: 0,
    returningToBody: false,
    passedTip: false,
    lastPointer: null,
  };
}

export function resetSession(session: InteractionSession, spec: PokemonSpec): void {
  session.mode = { kind: 'rest', pad: { ...spec.homePad } };
  session.activePointerId = null;
  session.heldKey = null;
  session.keyElapsed = 0;
  session.returningToBody = false;
  session.passedTip = false;
  session.lastPointer = null;
}

/**
 * Check e.target.closest('button') strictly on down/enter/move — never on
 * up/cancel/lostpointercapture so activePointerId cannot wedge.
 */
export function shouldIgnoreButtonTarget(
  type: PointerEventKind,
  isInsideButton: boolean
): boolean {
  if (!isInsideButton) return false;
  return type === 'pointerdown' || type === 'pointerenter' || type === 'pointermove';
}

function toInputSource(pointerType: string): InputSource {
  if (pointerType === 'touch') return 'touch';
  if (pointerType === 'pen') return 'pen';
  return 'mouse';
}

function extractSensedForce(evt: PointerEventInput): number | null {
  if (evt.pointerType === 'pen' && evt.pressure > 0 && evt.pressure !== 0.5) {
    return clamp(evt.pressure, 0.15, 1);
  }
  if (evt.pointerType === 'touch' && evt.pressure > 0 && evt.pressure !== 0.5 && evt.pressure !== 1) {
    return clamp(evt.pressure, 0.2, 1);
  }
  return null;
}

function currentPad(session: InteractionSession, spec: PokemonSpec): Vec2 {
  const m = session.mode;
  if (m.kind === 'away') return { ...spec.homePad };
  return { ...m.pad };
}

function beginWithdraw(
  session: InteractionSession,
  origin: Vec2,
  currentAltitude: number
): void {
  session.mode = {
    kind: 'withdraw',
    origin: { ...origin },
    pad: { ...origin },
    startAltitude: clamp(currentAltitude, 0, 1),
    retreatV: Math.min(1.18, Math.max(origin.v + 0.24, 0.92)),
    age: 0,
  };
}

function evaluatePointerTarget(
  session: InteractionSession,
  evt: PointerEventInput,
  ctx: InteractionContext
): void {
  const { spec, tail, hitTester, currentAltitude } = ctx;
  const uv = evt.roomUV;
  const source = toInputSource(evt.pointerType);
  const sensedForce = extractSensedForce(evt);
  const mode = session.mode;
  const alreadyPetting = mode.kind === 'stroke-body' || mode.kind === 'stroke-tail';

  // Already stroking a rear tail
  if (mode.kind === 'stroke-tail' && tail.hasRearTail) {
    const near = tail.nearestPoint(uv);
    // Moving left of tail base transitions smoothly back onto the body,
    // or withdraws if outside the body silhouette.
    if (uv.u < tail.baseU) {
      session.returningToBody = true;
      session.passedTip = false;
      const bodyHit = hitTester.testBody(uv, true);
      if (!bodyHit.inside) {
        beginWithdraw(session, mode.pad, currentAltitude);
        return;
      }
      session.mode = {
        kind: 'stroke-body',
        pad: { ...mode.pad },
        target: { ...bodyHit.snappedUV },
        rawPointer: { ...uv },
        source,
        sensedForce,
        edgeSnapped: bodyHit.edgeDistance < 0,
      };
      return;
    }

    // Slipping off the tip of the tail
    if (near.passedTip || near.t >= 0.985) {
      session.passedTip = true;
      session.mode = {
        kind: 'tail-open',
        pad: { ...mode.pad },
        age: 0,
      };
      return;
    }

    // Pulling too far away perpendicularly releases into withdraw
    if (near.dist > Math.max(0.145, tail.radius * 2.4)) {
      beginWithdraw(session, mode.pad, currentAltitude);
      return;
    }

    mode.target = { ...near.point };
    mode.tailT = clamp(near.t, 0, 1);
    mode.source = source;
    mode.sensedForce = sensedForce;
    return;
  }

  // Check rear-tail pickup
  if (tail.hasRearTail) {
    const near = tail.nearestPoint(uv);
    const regrabThreshold = tail.baseU + (session.returningToBody ? TAIL_REGRAB_HYSTERESIS : 0);
    const coreRadius = Math.max(0.036, tail.radius * 0.92);
    const pickupRadius = alreadyPetting
      ? Math.max(0.068, tail.radius * 1.45)
      : Math.max(0.052, tail.radius * 1.15);

    const allowedAfterTip =
      !session.passedTip ||
      (tail.releaseAge > SETTLED_TAIL_RELEASE_AGE && near.dist <= coreRadius && !near.passedTip);

    if (
      allowedAfterTip &&
      !near.passedTip &&
      uv.u >= regrabThreshold &&
      near.dist <= pickupRadius &&
      near.t < 0.96
    ) {
      session.returningToBody = false;
      session.passedTip = false;
      const startPad = mode.kind === 'away' ? { ...near.point } : currentPad(session, spec);
      session.mode = {
        kind: 'stroke-tail',
        pad: startPad,
        target: { ...near.point },
        tailT: clamp(near.t, 0, 1),
        source,
        sensedForce,
        fromBody: mode.kind === 'stroke-body',
      };
      return;
    }
  }

  // Body hit-testing with forgiving margin while already petting
  const bodyHit = hitTester.testBody(uv, alreadyPetting);
  if (bodyHit.inside) {
    session.passedTip = false;
    const startPad =
      mode.kind === 'away' || mode.kind === 'tail-open'
        ? { ...bodyHit.snappedUV }
        : currentPad(session, spec);
    session.mode = {
      kind: 'stroke-body',
      pad: startPad,
      target: { ...bodyHit.snappedUV },
      rawPointer: { ...uv },
      source,
      sensedForce,
      edgeSnapped: bodyHit.edgeDistance < 0,
    };
    return;
  }

  // Outside body & tail while previously petting -> withdraw smoothly
  if (mode.kind === 'stroke-body') {
    beginWithdraw(session, mode.pad, currentAltitude);
  }
}

export function handlePointerDown(
  session: InteractionSession,
  evt: PointerEventInput,
  ctx: InteractionContext
): { capturePointerId: number | null } {
  if (shouldIgnoreButtonTarget(evt.type, evt.isInsideButton)) {
    return { capturePointerId: null };
  }
  if (evt.button !== 0 || session.activePointerId !== null) {
    return { capturePointerId: null };
  }

  // User pointer overrides any keyboard hold cleanly
  if (session.heldKey !== null) {
    session.heldKey = null;
    session.keyElapsed = 0;
  }

  let capturePointerId: number | null = null;
  if (evt.pointerType !== 'mouse') {
    session.activePointerId = evt.pointerId;
    capturePointerId = evt.pointerId;
  }
  session.lastPointer = {
    clientX: evt.clientX,
    clientY: evt.clientY,
    pointerType: evt.pointerType,
  };

  evaluatePointerTarget(session, evt, ctx);
  return { capturePointerId };
}

export function handlePointerMoveOrEnter(
  session: InteractionSession,
  evt: PointerEventInput,
  ctx: InteractionContext
): void {
  if (shouldIgnoreButtonTarget(evt.type, evt.isInsideButton)) {
    return;
  }
  if (session.heldKey !== null) return;
  if (session.activePointerId !== null && evt.pointerId !== session.activePointerId) {
    return;
  }
  if (evt.pointerType === 'touch' && session.activePointerId !== evt.pointerId) {
    return;
  }

  session.lastPointer = {
    clientX: evt.clientX,
    clientY: evt.clientY,
    pointerType: evt.pointerType,
  };

  evaluatePointerTarget(session, evt, ctx);
}

/**
 * Unconditionally clears activePointerId on matching pointerup, pointercancel,
 * or lostpointercapture — never gated by button target checks.
 */
export function handlePointerRelease(
  session: InteractionSession,
  pointerId: number,
  pointerType: string,
  currentAltitude: number
): boolean {
  const matchedActive =
    session.activePointerId !== null && session.activePointerId === pointerId;
  if (session.activePointerId !== null) {
    if (!matchedActive) return false;
    session.activePointerId = null;
  } else if (session.heldKey !== null) {
    return false;
  }

  if (matchedActive || pointerType === 'touch' || pointerType === 'pen') {
    const m = session.mode;
    if (m.kind === 'stroke-body' || m.kind === 'stroke-tail') {
      beginWithdraw(session, m.pad, currentAltitude);
    }
  }
  return matchedActive;
}

/**
 * pointerleave terminates hover ONLY when no key is held, no pointer is
 * captured, and pointerType is not touch.
 */
export function handlePointerLeave(
  session: InteractionSession,
  pointerType: string,
  currentAltitude: number
): boolean {
  if (
    session.heldKey !== null ||
    session.activePointerId !== null ||
    pointerType === 'touch'
  ) {
    return false;
  }
  const m = session.mode;
  if (m.kind === 'stroke-body' || m.kind === 'stroke-tail') {
    beginWithdraw(session, m.pad, currentAltitude);
    return true;
  }
  return false;
}

export function handleKeyDown(
  session: InteractionSession,
  key: string,
  opts: { repeat: boolean; isStageTarget: boolean },
  ctx: InteractionContext
): boolean {
  if (opts.repeat || !opts.isStageTarget) return false;
  if (session.heldKey !== null || session.activePointerId !== null) return false;

  const lower = key.toLowerCase();
  if (key === ' ' || key === 'Spacebar' || key === 'Enter') {
    session.heldKey = 'back';
    session.keyElapsed = 0;
    const startPad =
      session.mode.kind === 'away'
        ? { ...ctx.spec.homePad }
        : currentPad(session, ctx.spec);
    session.mode = {
      kind: 'stroke-body',
      pad: startPad,
      target: { ...startPad },
      rawPointer: { ...startPad },
      source: 'keyboard',
      sensedForce: null,
      edgeSnapped: false,
    };
    return true;
  }

  if (lower === 't') {
    session.heldKey = 'tail';
    session.keyElapsed = 0;
    const { spec, tail } = ctx;
    if (tail.hasRearTail) {
      const startPad =
        session.mode.kind === 'away'
          ? { u: tail.baseU + 0.02, v: tail.baseV }
          : currentPad(session, spec);
      session.mode = {
        kind: 'stroke-tail',
        pad: startPad,
        target: { u: tail.baseU + 0.02, v: tail.baseV },
        tailT: 0.08,
        source: 'keyboard',
        sensedForce: null,
        fromBody: false,
      };
    } else {
      const anchor =
        spec.secondary.topology === 'dorsal-bulb'
          ? spec.secondary.bulbAnchorUV
          : spec.secondary.topology === 'cranial-curl'
            ? spec.secondary.curlAnchorUV
            : spec.homePad;
      const target = applyProportions(
        anchor,
        spec,
        ctx.proportions.sizeScale,
        ctx.proportions.widthScale
      );
      const startPad =
        session.mode.kind === 'away' ? { ...target } : currentPad(session, spec);
      session.mode = {
        kind: 'stroke-body',
        pad: startPad,
        target,
        rawPointer: target,
        source: 'keyboard',
        sensedForce: null,
        edgeSnapped: false,
      };
    }
    return true;
  }

  return false;
}

export function handleKeyUp(
  session: InteractionSession,
  key: string,
  currentAltitude: number
): boolean {
  if (session.heldKey === null) return false;
  const lower = key.toLowerCase();
  const matchesBack =
    session.heldKey === 'back' &&
    (key === ' ' || key === 'Spacebar' || key === 'Enter');
  const matchesTail = session.heldKey === 'tail' && lower === 't';

  if (!matchesBack && !matchesTail) return false;

  session.heldKey = null;
  session.keyElapsed = 0;
  const m = session.mode;
  if (m.kind === 'stroke-body' || m.kind === 'stroke-tail') {
    beginWithdraw(session, m.pad, currentAltitude);
  }
  return true;
}

export function handleBlur(
  session: InteractionSession,
  currentAltitude: number
): void {
  session.activePointerId = null;
  session.heldKey = null;
  session.keyElapsed = 0;
  const m = session.mode;
  if (m.kind === 'stroke-body' || m.kind === 'stroke-tail') {
    beginWithdraw(session, m.pad, currentAltitude);
  }
}

export function stepInteraction(
  session: InteractionSession,
  dt: number,
  ctx: InteractionContext,
  reducedMotion: boolean
): void {
  const { spec, proportions, tail } = ctx;

  // Clear returningToBody once tail settles
  if (session.returningToBody && tail.amount < 0.002 && !tail.stroke) {
    session.returningToBody = false;
  }

  // Advance keyboard automation
  if (session.heldKey === 'back' && session.mode.kind === 'stroke-body') {
    session.keyElapsed += dt;
    const phase = session.keyElapsed * 2.15;
    const uSpan = (spec.bounds.uMax - spec.bounds.uMin) * 0.25;
    const restTarget: Vec2 = {
      u: spec.bodyCenterUV.u - 0.03 + Math.sin(phase) * uSpan,
      v: spec.bodyCenterUV.v + Math.sin(phase * 0.5) * 0.032,
    };
    const scaled = applyProportions(
      restTarget,
      spec,
      proportions.sizeScale,
      proportions.widthScale
    );
    session.mode.target = scaled;
    session.mode.rawPointer = scaled;
  } else if (session.heldKey === 'tail') {
    session.keyElapsed += dt;
    const progress = session.keyElapsed / KEY_TAIL_DURATION;
    if (progress >= 1) {
      // Finish tail stroke while keeping heldKey latched until keyup
      if (session.mode.kind === 'stroke-tail') {
        session.passedTip = true;
        session.mode = { kind: 'tail-open', pad: { ...session.mode.pad }, age: 0 };
        return;
      } else if (session.mode.kind === 'stroke-body') {
        beginWithdraw(session, session.mode.pad, ctx.currentAltitude);
        return;
      }
    } else if (session.mode.kind === 'stroke-tail' && tail.hasRearTail) {
      const t = clamp(0.08 + progress * 0.9, 0.05, 0.98);
      session.mode.tailT = t;
      session.mode.target = {
        u: lerp(tail.baseU, tail.tipU, t),
        v: lerp(tail.baseV, tail.tipV, t),
      };
    } else if (session.mode.kind === 'stroke-body') {
      const anchor =
        spec.secondary.topology === 'dorsal-bulb'
          ? spec.secondary.bulbAnchorUV
          : spec.secondary.topology === 'cranial-curl'
            ? spec.secondary.curlAnchorUV
            : spec.homePad;
      const radius =
        spec.secondary.topology === 'dorsal-bulb'
          ? spec.secondary.bulbRadius * 0.42
          : spec.secondary.topology === 'cranial-curl'
            ? spec.secondary.curlRadius * 0.52
            : 0.04;
      const angle = progress * Math.PI * 4;
      const restTarget: Vec2 = {
        u: anchor.u + Math.cos(angle) * radius,
        v: anchor.v + Math.sin(angle) * (radius / 0.61635) * 0.65,
      };
      const scaled = applyProportions(
        restTarget,
        spec,
        proportions.sizeScale,
        proportions.widthScale
      );
      session.mode.target = scaled;
      session.mode.rawPointer = scaled;
    }
  }

  // Smooth pad tracking & timed transitions
  const m = session.mode;
  if (m.kind === 'stroke-body' || m.kind === 'stroke-tail') {
    const alpha = expSmoothing(dt, 0.042);
    m.pad.u = lerp(m.pad.u, m.target.u, alpha);
    m.pad.v = lerp(m.pad.v, m.target.v, alpha);
  } else if (m.kind === 'tail-open') {
    m.age += dt;
    if (m.age >= TAIL_OPEN_DURATION) {
      beginWithdraw(session, m.pad, 0.46);
    }
  } else if (m.kind === 'withdraw') {
    m.age += dt;
    const duration = reducedMotion ? WITHDRAW_DURATION_REDUCED : WITHDRAW_DURATION;
    const t = clamp(m.age / duration, 0, 1);
    const ease = t * t * (3 - 2 * t);
    m.pad.u = lerp(m.origin.u, m.origin.u + 0.04, ease);
    m.pad.v = lerp(m.origin.v, m.retreatV, ease);
    if (t >= 1) {
      session.mode = { kind: 'away' };
    }
  }
}
