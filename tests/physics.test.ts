import { describe, expect, it } from 'vitest';
import { createProportionsState } from '../src/core/proportions';
import { BodyMesh } from '../src/physics/bodyMesh';
import { ComfortModel } from '../src/physics/comfort';
import {
  ElectricField,
  MAX_ELECTRIC_ARCS,
  MAX_SPARK_MOTES,
} from '../src/physics/electric';
import { TailPhysics } from '../src/physics/tailPhysics';
import { getPokemonSpec } from '../src/pokemon/registry';

describe('BodyMesh deformation, ear swivel, and Squirtle shell rigidity', () => {
  it('stays NaN-safe and tracks sampleMesh across proportions and petting', () => {
    const pikachu = getPokemonSpec('pikachu');
    const mesh = new BodyMesh();
    const wide = createProportionsState(8, 10);

    for (let i = 0; i < 20; i++) {
      mesh.update(0.016, pikachu, wide, {
        pad: { u: 0.45 + i * 0.005, v: 0.49 },
        activeBodyContact: true,
        pressure: 0.9,
        velU: 0.35,
        velV: 0.05,
        breathPhase: i * 0.1,
        breathDepth: 1.1,
        comfort: 0.6,
        earTwitchSide: 1,
        earTwitchPulse: 0.4,
        reducedMotion: false,
      });
    }

    for (let i = 0; i < mesh.posU.length; i++) {
      expect(Number.isFinite(mesh.posU[i])).toBe(true);
      expect(Number.isFinite(mesh.posV[i])).toBe(true);
      expect(Number.isFinite(mesh.shade[i])).toBe(true);
    }

    const cheekSample = mesh.sampleMesh(pikachu.electric!.cheekAnchorsUV[0]);
    expect(Number.isFinite(cheekSample.u)).toBe(true);
    expect(Number.isFinite(cheekSample.v)).toBe(true);
    // Widened Pikachu pushes upper cheek away from body center vertically
    expect(cheekSample.v).toBeLessThan(pikachu.electric!.cheekAnchorsUV[0].v);
  });

  it('survives adversarial dt=0, negative dt, NaN, and Infinity inputs without poisoning state', () => {
    const pikachu = getPokemonSpec('pikachu');
    const props = createProportionsState();
    const mesh = new BodyMesh();

    const badSteps = [
      { dt: 0, pressure: 0.5, velU: 0, velV: 0, pad: { u: 0.5, v: 0.5 }, breathPhase: 0, breathDepth: 1, earTwitchPulse: 0 },
      { dt: -0.25, pressure: 0.9, velU: 1, velV: -1, pad: { u: 0.5, v: 0.5 }, breathPhase: 1, breathDepth: 1.2, earTwitchPulse: 0.5 },
      { dt: Number.NaN, pressure: Number.NaN, velU: Number.NaN, velV: Number.POSITIVE_INFINITY, pad: { u: Number.NaN, v: Number.POSITIVE_INFINITY }, breathPhase: Number.NaN, breathDepth: Number.POSITIVE_INFINITY, earTwitchPulse: Number.NaN },
      { dt: Number.POSITIVE_INFINITY, pressure: Number.NEGATIVE_INFINITY, velU: Number.NEGATIVE_INFINITY, velV: Number.NaN, pad: { u: Number.NEGATIVE_INFINITY, v: Number.NaN }, breathPhase: Number.POSITIVE_INFINITY, breathDepth: Number.NaN, earTwitchPulse: Number.POSITIVE_INFINITY },
      { dt: 0.016, pressure: 0.8, velU: 0.2, velV: 0.1, pad: { u: 0.5, v: 0.5 }, breathPhase: 0.4, breathDepth: 1.05, earTwitchPulse: 0.2 },
    ];

    for (const s of badSteps) {
      mesh.update(s.dt, pikachu, props, {
        pad: s.pad,
        activeBodyContact: true,
        pressure: s.pressure,
        velU: s.velU,
        velV: s.velV,
        breathPhase: s.breathPhase,
        breathDepth: s.breathDepth,
        comfort: Number.NaN,
        earTwitchSide: 1,
        earTwitchPulse: s.earTwitchPulse,
        reducedMotion: false,
      });
    }

    for (let i = 0; i < mesh.posU.length; i++) {
      expect(Number.isFinite(mesh.posU[i])).toBe(true);
      expect(Number.isFinite(mesh.posV[i])).toBe(true);
      expect(Number.isFinite(mesh.shade[i])).toBe(true);
    }
    const sampled = mesh.sampleMesh({ u: 0.5, v: 0.5 });
    expect(Number.isFinite(sampled.u)).toBe(true);
    expect(Number.isFinite(sampled.v)).toBe(true);
  });

  it('swivels Pikachu ear vertices when hand approaches an ear', () => {
    const pikachu = getPokemonSpec('pikachu');
    const mesh = new BodyMesh();
    const neutral = createProportionsState();

    mesh.update(0.016, pikachu, neutral, {
      pad: null,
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
    const restTip = mesh.sampleMesh(pikachu.ears!.left.tipUV);

    for (let i = 0; i < 15; i++) {
      mesh.update(0.016, pikachu, neutral, {
        pad: { u: 0.25, v: 0.38 },
        activeBodyContact: true,
        pressure: 0.9,
        velU: 0.1,
        velV: 0,
        breathPhase: 0,
        breathDepth: 1,
        comfort: 0,
        earTwitchSide: 1,
        earTwitchPulse: 0,
        reducedMotion: false,
      });
    }
    const swiveledTip = mesh.sampleMesh(pikachu.ears!.left.tipUV);
    const displacement = Math.hypot(
      swiveledTip.u - restTip.u,
      swiveledTip.v - restTip.v
    );
    expect(displacement).toBeGreaterThan(0.005);
  });

  it('attenuates local fingertip denting on Squirtle shell compared to Pikachu fur', () => {
    const pikachu = getPokemonSpec('pikachu');
    const squirtle = getPokemonSpec('squirtle');
    const props = createProportionsState();

    const pikaMesh = new BodyMesh();
    const squirtleMesh = new BodyMesh();

    // Baseline frame
    const restInput = {
      pad: null,
      activeBodyContact: false,
      pressure: 0,
      velU: 0,
      velV: 0,
      breathPhase: 0,
      breathDepth: 1,
      comfort: 0,
      earTwitchSide: 1 as const,
      earTwitchPulse: 0,
      reducedMotion: false,
    };
    pikaMesh.update(0.016, pikachu, props, restInput);
    squirtleMesh.update(0.016, squirtle, props, restInput);

    const pikaBefore = pikaMesh.sampleMesh({ u: 0.525, v: 0.5 });
    const squirtleBefore = squirtleMesh.sampleMesh({ u: 0.525, v: 0.5 });

    for (let i = 0; i < 12; i++) {
      const stroke = {
        pad: { u: 0.525, v: 0.5 },
        activeBodyContact: true,
        pressure: 1,
        velU: 0.5,
        velV: 0,
        breathPhase: 0,
        breathDepth: 1,
        comfort: 0,
        earTwitchSide: 1 as const,
        earTwitchPulse: 0,
        reducedMotion: false,
      };
      pikaMesh.update(0.016, pikachu, props, stroke);
      squirtleMesh.update(0.016, squirtle, props, stroke);
    }

    const pikaDelta = Math.abs(pikaMesh.sampleMesh({ u: 0.525, v: 0.5 }).u - pikaBefore.u);
    const squirtleDelta = Math.abs(
      squirtleMesh.sampleMesh({ u: 0.525, v: 0.5 }).u - squirtleBefore.u
    );
    expect(squirtleDelta).toBeLessThan(pikaDelta * 0.45);
  });
});

describe('TailPhysics spring chain', () => {
  it('drags smoothly during stroke-tail, keeps bounded curvature, and tracks releaseAge', () => {
    const pikachu = getPokemonSpec('pikachu');
    const props = createProportionsState();
    const tail = new TailPhysics();
    const socket = { u: 0.675, v: 0.5 };
    tail.configureSpecies(pikachu, socket, props);

    for (let i = 0; i < 20; i++) {
      tail.update(0.016, pikachu, {
        socketPos: socket,
        proportions: props,
        comfort: 0.5,
        activeStroke: true,
        strokeTarget: { u: 0.86, v: 0.64 },
        strokeT: 0.7,
        reducedMotion: false,
      });
    }

    expect(tail.amount).toBeGreaterThan(0.1);
    expect(tail.releaseAge).toBe(0);
    // Root stays locked to socket
    expect(tail.nodes[0]!.u).toBeCloseTo(socket.u, 6);
    expect(tail.nodes[0]!.v).toBeCloseTo(socket.v, 6);

    // Release tail and verify releaseAge advances
    tail.update(0.2, pikachu, {
      socketPos: socket,
      proportions: props,
      comfort: 0.5,
      activeStroke: false,
      strokeTarget: null,
      strokeT: 0,
      reducedMotion: false,
    });
    expect(tail.stroke).toBe(false);
    expect(tail.releaseAge).toBeGreaterThan(0.05);
  });

  it('stays finite under dt=0, negative dt, NaN, and Infinity inputs', () => {
    const pikachu = getPokemonSpec('pikachu');
    const props = createProportionsState();
    const tail = new TailPhysics();
    const socket = { u: 0.675, v: 0.5 };
    tail.configureSpecies(pikachu, socket, props);

    const dts = [0, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0.016];
    for (const dt of dts) {
      tail.update(dt, pikachu, {
        socketPos: Number.isFinite(dt) && dt > 0 ? socket : { u: Number.NaN, v: Number.POSITIVE_INFINITY },
        proportions: props,
        comfort: Number.NaN,
        activeStroke: true,
        strokeTarget: { u: Number.POSITIVE_INFINITY, v: Number.NaN },
        strokeT: Number.NaN,
        reducedMotion: false,
      });
    }

    for (const node of tail.nodes) {
      expect(Number.isFinite(node.u)).toBe(true);
      expect(Number.isFinite(node.v)).toBe(true);
    }
    expect(Number.isFinite(tail.amount)).toBe(true);
    expect(Number.isFinite(tail.releaseAge)).toBe(true);
  });
});

describe('ComfortModel & Pikachu ElectricField', () => {
  it('builds comfort during active moderate petting, gives 0 drive at rest, and stays NaN/Infinity-safe', () => {
    const model = new ComfortModel();
    for (let i = 0; i < 30; i++) {
      model.update(0.05, {
        activeStroke: false,
        pressure: 0.9,
        speed: 0.3,
        reducedMotion: false,
      });
    }
    expect(model.comfort).toBe(0);

    for (const dt of [0, -0.2, Number.NaN, Number.POSITIVE_INFINITY]) {
      model.update(dt, {
        activeStroke: true,
        pressure: Number.NaN,
        speed: Number.POSITIVE_INFINITY,
        reducedMotion: false,
      });
      expect(Number.isFinite(model.comfort)).toBe(true);
      expect(Number.isFinite(model.breathPhase)).toBe(true);
      expect(Number.isFinite(model.airflow)).toBe(true);
    }

    for (let i = 0; i < 60; i++) {
      model.update(0.05, {
        activeStroke: true,
        pressure: 0.9,
        speed: 0.3,
        reducedMotion: false,
      });
    }
    expect(model.comfort).toBeGreaterThan(0.55);
  });

  it('waits for motion before a comfort call and spaces the next one by 4.5 to 7.5 seconds', () => {
    const model = new ComfortModel();
    const step = (speed: number) => {
      model.update(0.05, { activeStroke: true, speed, pressure: 0.9, reducedMotion: false });
      return model.consumeTrill();
    };
    for (let i = 0; i < 61; i++) expect(step(0.35)).toBe(false);
    for (let i = 0; i < 5; i++) expect(step(0)).toBe(false);
    expect(step(0.35)).toBe(true);
    for (let i = 1; i < 90; i++) expect(step(0.35)).toBe(false);
    expect(Array.from({ length: 62 }, () => step(0.35)).filter(Boolean)).toHaveLength(1);
  });

  it('builds 0 staticCharge, 0 arcs, and 0 crackles when Pikachu hand is stationary (speed = 0)', () => {
    const pikachu = getPokemonSpec('pikachu');
    const props = createProportionsState();
    const tail = new TailPhysics();
    tail.configureSpecies(pikachu, { u: 0.675, v: 0.5 }, props);

    const field = new ElectricField();
    let totalCrackles = 0;

    // Stationary hover on tail AND cheeks with full pressure and speed = 0 for 3 seconds
    for (let i = 0; i < 120; i++) {
      field.update(0.025, {
        spec: pikachu,
        activeStroke: true,
        strokingTail: i < 60,
        pressure: 0.9,
        speed: 0,
        pad: i < 60 ? { u: 0.78, v: 0.5 } : pikachu.electric!.cheekAnchorsUV[0],
        tailNodes: tail.nodes,
        cheekPositions: pikachu.electric!.cheekAnchorsUV,
        reducedMotion: false,
      });
      totalCrackles += field.drainCrackles().length;
    }

    expect(field.staticCharge).toBe(0);
    expect(field.activeArcCount).toBe(0);
    expect(totalCrackles).toBe(0);
  });

  it('builds triboelectric staticCharge during brisk petting, silences new crackles immediately on stop/withdraw, and respects reducedMotion', () => {
    const pikachu = getPokemonSpec('pikachu');
    const eevee = getPokemonSpec('eevee');
    const props = createProportionsState();
    const tail = new TailPhysics();
    tail.configureSpecies(pikachu, { u: 0.675, v: 0.5 }, props);

    const field = new ElectricField();
    let totalCrackles = 0;

    for (let i = 0; i < 45; i++) {
      field.update(0.025, {
        spec: pikachu,
        activeStroke: true,
        strokingTail: true,
        pressure: 0.9,
        speed: 0.32,
        pad: { u: 0.78, v: 0.5 },
        tailNodes: tail.nodes,
        cheekPositions: pikachu.electric!.cheekAnchorsUV,
        reducedMotion: false,
      });
      totalCrackles += field.drainCrackles().length;
    }

    expect(field.staticCharge).toBeGreaterThan(0.55);
    expect(field.activeArcCount).toBeGreaterThan(0);
    expect(field.activeArcCount).toBeLessThanOrEqual(MAX_ELECTRIC_ARCS);
    expect(field.sparks.length).toBe(MAX_SPARK_MOTES);
    expect(totalCrackles).toBeGreaterThan(0);

    // Stopping motion (speed = 0) or withdrawing (activeStroke = false) immediately stops new crackles
    // while existing short arcs finish their brief natural decay.
    let postStopCrackles = 0;
    for (let i = 0; i < 20; i++) {
      field.update(0.025, {
        spec: pikachu,
        activeStroke: i < 5, // first 5 frames stationary hover, then withdrawn
        strokingTail: i < 5,
        pressure: i < 5 ? 0.9 : 0,
        speed: 0,
        pad: i < 5 ? { u: 0.78, v: 0.5 } : null,
        tailNodes: tail.nodes,
        cheekPositions: pikachu.electric!.cheekAnchorsUV,
        reducedMotion: false,
      });
      postStopCrackles += field.drainCrackles().length;
    }
    expect(postStopCrackles).toBe(0);
    expect(field.activeArcCount).toBe(0);
    expect(field.staticCharge).toBeGreaterThan(0.2); // Still smoothly decaying

    // reducedMotion = true builds staticCharge & gentle aura without spawning arcs or crackles
    const reducedField = new ElectricField();
    let reducedCrackles = 0;
    for (let i = 0; i < 40; i++) {
      reducedField.update(0.025, {
        spec: pikachu,
        activeStroke: true,
        strokingTail: true,
        pressure: 0.9,
        speed: 0.32,
        pad: { u: 0.78, v: 0.5 },
        tailNodes: tail.nodes,
        cheekPositions: pikachu.electric!.cheekAnchorsUV,
        reducedMotion: true,
      });
      reducedCrackles += reducedField.drainCrackles().length;
    }
    expect(reducedField.staticCharge).toBeGreaterThan(0.5);
    expect(reducedField.auraPulse).toBeGreaterThan(0);
    expect(reducedField.activeArcCount).toBe(0);
    expect(reducedCrackles).toBe(0);

    // Adversarial dt=0, negative dt, NaN, Infinity safety on ElectricField
    for (const dt of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      field.update(dt, {
        spec: pikachu,
        activeStroke: true,
        strokingTail: true,
        pressure: Number.NaN,
        speed: Number.POSITIVE_INFINITY,
        pad: { u: Number.NaN, v: Number.NEGATIVE_INFINITY },
        tailNodes: tail.nodes,
        cheekPositions: pikachu.electric!.cheekAnchorsUV,
        reducedMotion: false,
      });
      expect(Number.isFinite(field.staticCharge)).toBe(true);
      expect(Number.isFinite(field.flashGlow)).toBe(true);
      expect(Number.isFinite(field.auraPulse)).toBe(true);
    }

    // Switching to non-electric species resets staticCharge & arcs cleanly
    field.update(0.016, {
      spec: eevee,
      activeStroke: true,
      strokingTail: false,
      pressure: 0.9,
      speed: 0.3,
      pad: { u: 0.5, v: 0.5 },
      tailNodes: [],
      cheekPositions: null,
      reducedMotion: false,
    });
    expect(field.staticCharge).toBe(0);
    expect(field.activeArcCount).toBe(0);
  });
});
