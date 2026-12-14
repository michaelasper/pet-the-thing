import { describe, expect, it } from 'vitest';
import {
  createSession,
  handleBlur,
  handleKeyDown,
  handleKeyUp,
  handlePointerDown,
  handlePointerLeave,
  handlePointerMoveOrEnter,
  handlePointerRelease,
  KEY_TAIL_DURATION,
  SETTLED_TAIL_RELEASE_AGE,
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
import { BodyMesh } from '../src/physics/bodyMesh';
import { TailPhysics } from '../src/physics/tailPhysics';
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

    // Releasing the 2nd finger (pointerId: 43) preserves Finger 1's active stroke and capture
    expect(handlePointerRelease(session, 43, 'touch', 0)).toBe(false);
    expect(session.activePointerId).toBe(42);
    expect(session.mode.kind).toBe('stroke-body');

    // pointerleave during touch capture does NOT kill the drag
    expect(handlePointerLeave(session, 'touch', 0)).toBe(false);
    expect(session.mode.kind).toBe('stroke-body');

    // pointerup on Finger 1 clears activePointerId unconditionally and withdraws
    expect(handlePointerRelease(session, 42, 'touch', 0)).toBe(true);
    expect(session.activePointerId).toBeNull();
    expect(session.mode.kind).toBe('withdraw');
  });

  it('preserves keyboard heldKey stroke against uncaptured touch/pen release and withdraws cleanly on blur', () => {
    const spec = getPokemonSpec('pikachu');
    const session = createSession(spec);
    const ctx: InteractionContext = {
      spec,
      proportions: createProportionsState(),
      tail: makeTailInfo(),
      hitTester: makeHitTester(spec.bounds),
      currentAltitude: 0,
    };

    expect(handleKeyDown(session, ' ', { repeat: false, isStageTarget: true }, ctx)).toBe(true);
    expect(session.heldKey).toBe('back');
    expect(session.mode.kind).toBe('stroke-body');

    // Uncaptured touch/pen release must not kill active keyboard stroke
    expect(handlePointerRelease(session, 99, 'touch', 0)).toBe(false);
    expect(handlePointerRelease(session, 100, 'pen', 0)).toBe(false);
    expect(session.heldKey).toBe('back');
    expect(session.mode.kind).toBe('stroke-body');

    // Blur releases heldKey and withdraws smoothly
    handleBlur(session, 0.1);
    expect(session.heldKey).toBeNull();
    expect(session.mode.kind).toBe('withdraw');
  });

  it('withdraws when exiting stroke-tail left of tail.baseU outside body bounds instead of parking over background', () => {
    const spec = getPokemonSpec('pikachu');
    const session = createSession(spec);
    const tail = makeTailInfo({ baseU: 0.675, amount: 0.3, stroke: true });
    const strictInsideTester: HitTester = {
      testBody(uv, allowMargin) {
        const m = allowMargin ? 0.03 : 0;
        const strict =
          uv.u >= spec.bounds.uMin &&
          uv.u <= spec.bounds.uMax &&
          uv.v >= spec.bounds.vMin &&
          uv.v <= spec.bounds.vMax;
        const inside =
          uv.u >= spec.bounds.uMin - m &&
          uv.u <= spec.bounds.uMax + m &&
          uv.v >= spec.bounds.vMin - m &&
          uv.v <= spec.bounds.vMax + m;
        return {
          inside,
          snappedUV: {
            u: Math.min(spec.bounds.uMax, Math.max(spec.bounds.uMin, uv.u)),
            v: Math.min(spec.bounds.vMax, Math.max(spec.bounds.vMin, uv.v)),
          },
          edgeDistance: strict ? 0.02 : -0.015,
        };
      },
    };
    const ctx: InteractionContext = {
      spec,
      proportions: createProportionsState(),
      tail,
      hitTester: strictInsideTester,
      currentAltitude: 0.04,
    };

    // Enter stroke-tail
    handlePointerMoveOrEnter(session, makePointer({ roomUV: { u: 0.74, v: 0.5 } }), ctx);
    expect(session.mode.kind).toBe('stroke-tail');

    // Swipe diagonally up-left off tail to empty background (u < baseU, v far above body)
    handlePointerMoveOrEnter(session, makePointer({ roomUV: { u: 0.5, v: 0.08 } }), ctx);
    expect(session.mode.kind).toBe('withdraw');

    // Re-enter stroke-tail and slide left into margin zone (edgeDistance < 0) -> stroke-body with edgeSnapped: true
    const session2 = createSession(spec);
    handlePointerMoveOrEnter(session2, makePointer({ roomUV: { u: 0.74, v: 0.5 } }), ctx);
    expect(session2.mode.kind).toBe('stroke-tail');
    handlePointerMoveOrEnter(
      session2,
      makePointer({ roomUV: { u: 0.62, v: spec.bounds.vMin - 0.015 } }),
      ctx
    );
    expect(session2.mode.kind).toBe('stroke-body');
    if (session2.mode.kind === 'stroke-body') {
      expect(session2.mode.edgeSnapped).toBe(true);
      expect(session2.mode.target.v).toBeCloseTo(spec.bounds.vMin, 5);
    }
  });

  it('pairs real TailPhysics.getInteractionInfo() with InteractionSession for drag, tip slip-off, passedTip persistence, and settled core re-entry', () => {
    const spec = getPokemonSpec('pikachu');
    const proportions = createProportionsState();
    const mesh = new BodyMesh();
    mesh.configureSpecies(spec);
    mesh.update(0, spec, proportions, {
      pad: spec.homePad,
      activeBodyContact: false,
      pressure: 0,
      velU: 0,
      velV: 0,
      breathPhase: 0,
      breathDepth: 1,
      comfort: 0,
      earTwitchSide: 1,
      earTwitchPulse: 0,
      reducedMotion: false,
    });
    const socket =
      spec.secondary.topology === 'rear-tail'
        ? mesh.sampleMesh(spec.secondary.socketUV)
        : spec.homePad;
    const tail = new TailPhysics();
    tail.configureSpecies(spec, socket, proportions);

    const session = createSession(spec);
    const makeCtx = (): InteractionContext => ({
      spec,
      proportions,
      tail: tail.getInteractionInfo(),
      hitTester: makeHitTester(spec.bounds),
      currentAltitude: 0.04,
    });

    // 1. Grab tail near mid-segment using real TailPhysics geometry
    const midPt = tail.sampleAlong(0.45);
    handlePointerMoveOrEnter(session, makePointer({ roomUV: midPt }), makeCtx());
    expect(session.mode.kind).toBe('stroke-tail');

    // 2. Drag tail downward-right and step TailPhysics
    for (let i = 0; i < 15; i++) {
      const dragUV = { u: midPt.u + 0.04, v: midPt.v + 0.06 };
      handlePointerMoveOrEnter(session, makePointer({ roomUV: dragUV }), makeCtx());
      stepInteraction(session, 0.016, makeCtx(), false);
      tail.update(0.016, spec, {
        socketPos: socket,
        proportions,
        comfort: 0.3,
        activeStroke: session.mode.kind === 'stroke-tail',
        strokeTarget: session.mode.kind === 'stroke-tail' ? session.mode.target : null,
        strokeT: session.mode.kind === 'stroke-tail' ? session.mode.tailT : 0,
        reducedMotion: false,
      });
    }
    expect(session.mode.kind).toBe('stroke-tail');
    expect(tail.amount).toBeGreaterThan(0.05);
    expect(tail.releaseAge).toBe(0);

    // 3. Slip past the real tail tip along its tip tangent
    const tip = tail.nodes[tail.nodes.length - 1]!;
    const prevTip = tail.nodes[tail.nodes.length - 2]!;
    const pastTipUV = {
      u: tip.u + (tip.u - prevTip.u) * 2.5,
      v: tip.v + (tip.v - prevTip.v) * 2.5,
    };
    handlePointerMoveOrEnter(session, makePointer({ roomUV: pastTipUV }), makeCtx());
    expect(session.mode.kind).toBe('tail-open');
    expect(session.passedTip).toBe(true);

    // 4. Advance through tail-open -> withdraw -> away while keeping passedTip
    stepInteraction(session, TAIL_OPEN_DURATION + 0.01, makeCtx(), false);
    expect(session.mode.kind).toBe('withdraw');
    expect(session.passedTip).toBe(true);
    stepInteraction(session, WITHDRAW_DURATION + 0.05, makeCtx(), false);
    expect(session.mode.kind).toBe('away');
    expect(session.passedTip).toBe(true);

    // While releaseAge <= SETTLED_TAIL_RELEASE_AGE, touching the tail core must NOT re-grab
    tail.update(0.05, spec, {
      socketPos: socket,
      proportions,
      comfort: 0.2,
      activeStroke: false,
      strokeTarget: null,
      strokeT: 0,
      reducedMotion: false,
    });
    expect(tail.releaseAge).toBeLessThanOrEqual(SETTLED_TAIL_RELEASE_AGE);
    handlePointerMoveOrEnter(session, makePointer({ roomUV: tail.sampleAlong(0.5) }), makeCtx());
    expect(session.mode.kind).toBe('away');

    // 5. After tail settles past SETTLED_TAIL_RELEASE_AGE, touching the core re-grabs cleanly
    for (let i = 0; i < 6; i++) {
      tail.update(0.05, spec, {
        socketPos: socket,
        proportions,
        comfort: 0.2,
        activeStroke: false,
        strokeTarget: null,
        strokeT: 0,
        reducedMotion: false,
      });
    }
    expect(tail.releaseAge).toBeGreaterThan(SETTLED_TAIL_RELEASE_AGE);
    handlePointerMoveOrEnter(session, makePointer({ roomUV: tail.sampleAlong(0.5) }), makeCtx());
    expect(session.mode.kind).toBe('stroke-tail');
    expect(session.passedTip).toBe(false);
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
