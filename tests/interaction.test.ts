import { describe, expect, it } from 'vitest';
import {
  createSession,
  handleKeyDown,
  handleKeyUp,
  handlePointerDown,
  handlePointerLeave,
  handlePointerMoveOrEnter,
  handlePointerRelease,
  KEY_TAIL_DURATION,
  shouldIgnoreButtonTarget,
  stepInteraction,
  TAIL_OPEN_DURATION,
  TAIL_REGRAB_HYSTERESIS,
  WITHDRAW_DURATION,
  type HitTester,
  type InteractionContext,
  type PointerEventInput,
} from '../src/core/interaction';
import {
  applyTouchLift,
  clientToStage,
  computeStageView,
  ROOM_ASPECT,
  ROOM_HEIGHT,
  ROOM_WIDTH,
} from '../src/core/math';
import { createProportionsState } from '../src/core/proportions';
import type { TailInteractionInfo, Vec2 } from '../src/core/types';
import { getPokemonSpec } from '../src/pokemon/registry';

function makeHitTester(bounds: { uMin: number; uMax: number; vMin: number; vMax: number }): HitTester {
  return {
    testBody(uv: Vec2, allowMargin: boolean) {
      const m = allowMargin ? 0.03 : 0;
      const inside =
        uv.u >= bounds.uMin - m &&
        uv.u <= bounds.uMax + m &&
        uv.v >= bounds.vMin - m &&
        uv.v <= bounds.vMax + m;
      return {
        inside,
        snappedUV: {
          u: Math.min(bounds.uMax, Math.max(bounds.uMin, uv.u)),
          v: Math.min(bounds.vMax, Math.max(bounds.vMin, uv.v)),
        },
        edgeDistance: inside ? 0.02 : -0.02,
      };
    },
  };
}

function makeTailInfo(overrides: Partial<TailInteractionInfo> = {}): TailInteractionInfo {
  const baseU = overrides.baseU ?? 0.675;
  const baseV = overrides.baseV ?? 0.5;
  const length = overrides.length ?? 0.245;
  const tipU = overrides.tipU ?? baseU + length;
  const tipV = overrides.tipV ?? baseV;
  return {
    hasRearTail: overrides.hasRearTail ?? true,
    baseU,
    baseV,
    tipU,
    tipV,
    length,
    radius: overrides.radius ?? 0.068,
    amount: overrides.amount ?? 0,
    stroke: overrides.stroke ?? false,
    releaseAge: overrides.releaseAge ?? 1,
    nearestPoint(uv: Vec2) {
      const t = (uv.u - baseU) / Math.max(1e-5, tipU - baseU);
      const clampedT = Math.min(1, Math.max(0, t));
      const point = {
        u: baseU + (tipU - baseU) * clampedT,
        v: baseV + (tipV - baseV) * clampedT,
      };
      return {
        dist: Math.hypot(uv.u - point.u, (uv.v - point.v) * ROOM_ASPECT),
        t: clampedT,
        point,
        passedTip: t > 1.02,
      };
    },
    ...overrides,
  };
}

function makePointer(overrides: Partial<PointerEventInput>): PointerEventInput {
  return {
    type: 'pointermove',
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    buttons: 1,
    pressure: 0.5,
    clientX: 400,
    clientY: 250,
    isInsideButton: false,
    roomUV: { u: 0.48, v: 0.5 },
    ...overrides,
  };
}

describe('Coordinate pipeline & monotonic touch lift', () => {
  it('computes framedHeight cover math accurately with topCrop and CSS rotation', () => {
    const rect = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 };
    const rotatedView = computeStageView(rect, true, 0.1, 2);

    expect(rotatedView.width).toBe(844);
    expect(rotatedView.height).toBe(390);
    expect(rotatedView.framedHeight).toBeCloseTo(390 / 0.9, 5);
    expect(rotatedView.scale).toBeCloseTo(
      Math.max(844 / ROOM_WIDTH, (390 / 0.9) / ROOM_HEIGHT),
      6
    );

    // Rotated pointer mapping: sx = clientY - rect.top, sy = rect.right - clientX
    const pt = clientToStage(100, 300, rect, rotatedView, false);
    expect(pt.sx).toBe(300);
    expect(pt.sy).toBe(290);
  });

  it('keeps touch lift strictly monotonic across the entire vertical span', () => {
    const height = 600;
    const lift = 87;
    let prev = -Infinity;
    for (let y = 0; y <= height; y += 5) {
      const lifted = applyTouchLift(y, height, lift);
      expect(lifted).toBeGreaterThan(prev);
      prev = lifted;
    }
    // Near the bottom edge, lift tapers smoothly rather than pushing pointer off-stage
    expect(applyTouchLift(height, height, lift)).toBeGreaterThan(height - lift * 0.25);
  });
});

describe('InteractionSession state machine & Carbon-verified guards', () => {
  it('filters button targets strictly on down/enter/move and NEVER on up/cancel/lostpointercapture', () => {
    expect(shouldIgnoreButtonTarget('pointerdown', true)).toBe(true);
    expect(shouldIgnoreButtonTarget('pointerenter', true)).toBe(true);
    expect(shouldIgnoreButtonTarget('pointermove', true)).toBe(true);
    expect(shouldIgnoreButtonTarget('pointerup', true)).toBe(false);
    expect(shouldIgnoreButtonTarget('pointercancel', true)).toBe(false);
    expect(shouldIgnoreButtonTarget('lostpointercapture', true)).toBe(false);
  });

  it('captures non-mouse pointerId on pointerdown and clears it unconditionally on release even over a button', () => {
    const spec = getPokemonSpec('pikachu');
    const session = createSession(spec);
    const ctx: InteractionContext = {
      spec,
      proportions: createProportionsState(),
      tail: makeTailInfo(),
      hitTester: makeHitTester(spec.bounds),
      currentAltitude: 0,
    };

    const downRes = handlePointerDown(
      session,
      makePointer({ type: 'pointerdown', pointerId: 42, pointerType: 'touch', roomUV: { u: 0.45, v: 0.5 } }),
      ctx
    );
    expect(downRes.capturePointerId).toBe(42);
    expect(session.activePointerId).toBe(42);
    expect(session.mode.kind).toBe('stroke-body');

    // A second finger pointerdown is ignored while activePointerId is locked
    const secondRes = handlePointerDown(
      session,
      makePointer({ type: 'pointerdown', pointerId: 43, pointerType: 'touch', roomUV: { u: 0.5, v: 0.5 } }),
      ctx
    );
    expect(secondRes.capturePointerId).toBeNull();
    expect(session.activePointerId).toBe(42);

    // pointerleave during touch capture does NOT kill the drag
    expect(handlePointerLeave(session, 'touch', 0)).toBe(false);
    expect(session.mode.kind).toBe('stroke-body');

    // pointerup clears activePointerId unconditionally
    expect(handlePointerRelease(session, 42, 'touch', 0)).toBe(true);
    expect(session.activePointerId).toBeNull();
    expect(session.mode.kind).toBe('withdraw');
  });

  it('enforces returningToBody +0.014 hysteresis and passedTip persistence across tail-open -> withdraw -> away', () => {
    const spec = getPokemonSpec('pikachu');
    const session = createSession(spec);
    const tail = makeTailInfo({ baseU: 0.675, amount: 0.4, stroke: true });
    const ctx: InteractionContext = {
      spec,
      proportions: createProportionsState(),
      tail,
      hitTester: makeHitTester(spec.bounds),
      currentAltitude: 0,
    };

    // Start stroking body, then slide onto tail
    handlePointerMoveOrEnter(session, makePointer({ roomUV: { u: 0.52, v: 0.5 } }), ctx);
    expect(session.mode.kind).toBe('stroke-body');

    handlePointerMoveOrEnter(session, makePointer({ roomUV: { u: 0.72, v: 0.5 } }), ctx);
    expect(session.mode.kind).toBe('stroke-tail');

    // Move left of tail base -> returns to body with returningToBody latch
    handlePointerMoveOrEnter(session, makePointer({ roomUV: { u: 0.65, v: 0.5 } }), ctx);
    expect(session.mode.kind).toBe('stroke-body');
    expect(session.returningToBody).toBe(true);

    // Slight jitter right of tailBaseU but below +0.014 hysteresis does NOT re-grab tail
    handlePointerMoveOrEnter(
      session,
      makePointer({ roomUV: { u: tail.baseU + TAIL_REGRAB_HYSTERESIS * 0.5, v: 0.5 } }),
      ctx
    );
    expect(session.mode.kind).toBe('stroke-body');

    // Crossing beyond +0.014 re-grabs tail cleanly
    handlePointerMoveOrEnter(
      session,
      makePointer({ roomUV: { u: tail.baseU + TAIL_REGRAB_HYSTERESIS + 0.01, v: 0.5 } }),
      ctx
    );
    expect(session.mode.kind).toBe('stroke-tail');
    expect(session.returningToBody).toBe(false);

    // Slipping off the tip sets passedTip and enters tail-open -> withdraw -> away while keeping passedTip
    handlePointerMoveOrEnter(session, makePointer({ roomUV: { u: 0.96, v: 0.5 } }), ctx);
    expect(session.mode.kind).toBe('tail-open');
    expect(session.passedTip).toBe(true);

    stepInteraction(session, TAIL_OPEN_DURATION + 0.01, ctx, false);
    expect(session.mode.kind).toBe('withdraw');
    expect(session.passedTip).toBe(true);

    stepInteraction(session, WITHDRAW_DURATION + 0.05, ctx, false);
    expect(session.mode.kind).toBe('away');
    expect(session.passedTip).toBe(true);
  });

  it('guards keyboard repeat/latch and routes T to open-hand sweep on dorsal-bulb/cranial-curl species', () => {
    const bulbasaur = getPokemonSpec('bulbasaur');
    const session = createSession(bulbasaur);
    const ctx: InteractionContext = {
      spec: bulbasaur,
      proportions: createProportionsState(),
      tail: makeTailInfo({ hasRearTail: false }),
      hitTester: makeHitTester(bulbasaur.bounds),
      currentAltitude: 0,
    };

    // Repeat keydown or wrong target ignored
    expect(handleKeyDown(session, 't', { repeat: true, isStageTarget: true }, ctx)).toBe(false);
    expect(handleKeyDown(session, 't', { repeat: false, isStageTarget: false }, ctx)).toBe(false);

    // Valid T press runs open-hand stroke-body (never stroke-tail) on Bulbasaur
    expect(handleKeyDown(session, 't', { repeat: false, isStageTarget: true }, ctx)).toBe(true);
    expect(session.heldKey).toBe('tail');
    expect(session.mode.kind).toBe('stroke-body');

    // Advancing past KEY_TAIL_DURATION withdraws while keeping heldKey latched until keyup
    stepInteraction(session, KEY_TAIL_DURATION + 0.05, ctx, false);
    expect(session.mode.kind).toBe('withdraw');
    expect(session.heldKey).toBe('tail');

    // Keyup clears the latch
    expect(handleKeyUp(session, 't', 0.5)).toBe(true);
    expect(session.heldKey).toBeNull();
  });
});
