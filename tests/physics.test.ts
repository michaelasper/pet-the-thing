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
});

describe('ComfortModel & Pikachu ElectricField', () => {
  it('builds comfort during active moderate petting and gives 0 drive at rest', () => {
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

  it('builds triboelectric staticCharge and spawns bounded tail/jump arcs & crackles on Pikachu', () => {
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
