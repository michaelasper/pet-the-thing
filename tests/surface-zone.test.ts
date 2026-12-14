import { describe, expect, it } from 'vitest';
import { resolveSurfaceZone, shellScute, type SurfaceZone } from '../src/audio/surfaceZone';
import { createProportionsState, SIZE_STOPS, WIDTH_STOPS } from '../src/core/proportions';
import type { PokemonId } from '../src/core/types';
import { BodyMesh } from '../src/physics/bodyMesh';
import { getPokemonSpec, POKEMON_ORDER } from '../src/pokemon/registry';

const contacts: Record<PokemonId, [number, number, SurfaceZone, boolean?][]> = {
  squirtle: [
    [0.525, 0.50, 'shell'], [0.52, 0.69, 'shell'], [0.27, 0.45, 'smooth-skin'],
    [0.64, 0.32, 'smooth-skin'], [0.53, 0.5, 'smooth-skin', true],
  ],
  bulbasaur: [
    [0.565, 0.495, 'bulb-leaf'], [0.58, 0.32, 'bulb-leaf'], [0.34, 0.46, 'smooth-skin'],
    [0.45, 0.64, 'smooth-skin'],
  ],
  eevee: [
    [0.40, 0.50, 'fluffy-ruff'], [0.40, 0.37, 'fluffy-ruff'], [0.54, 0.50, 'short-fur'],
    [0.30, 0.46, 'short-fur'], [0.6, 0.50, 'fluffy-ruff', true],
  ],
  pikachu: [[0.47, 0.50, 'short-fur'], [0.16, 0.30, 'short-fur'], [0.69, 0.50, 'electric-tail', true]],
  charmander: [[0.49, 0.50, 'smooth-skin'], [0.70, 0.50, 'flame-tail', true]],
  jigglypuff: [[0.55, 0.55, 'bouncy-plush'], [0.405, 0.495, 'bouncy-plush']],
};

describe('contact acoustics', () => {
  for (const id of POKEMON_ORDER) {
    it(`tracks the ${id} mesh through every Size and Chonk stop`, () => {
      const spec = getPokemonSpec(id);
      const mesh = new BodyMesh();
      for (const i of SIZE_STOPS.keys()) {
        for (const j of WIDTH_STOPS.keys()) {
          const props = createProportionsState(i, j);
          mesh.update(1 / 60, spec, props, {
            pad: spec.homePad, activeBodyContact: true, pressure: 0.9, velU: 0.3, velV: -0.12,
            breathPhase: 1.5, breathDepth: 1, comfort: 0.75, earTwitchSide: 1,
            earTwitchPulse: 0, reducedMotion: false,
          });
          for (const [u, v, expected, tail = false] of contacts[id]) {
            const pad = mesh.sampleMesh({ u, v });
            expect(resolveSurfaceZone(spec, pad, tail, mesh, props)).toBe(expected);
          }
          if (spec.shellRegion) {
            const scute = (u: number) => shellScute(spec, mesh.sampleMesh({ u, v: 0.5 }), mesh, props);
            expect(scute(0.535)).toBe(scute(0.525));
            expect(scute(0.63)).not.toBe(scute(0.525));
          }
        }
      }
    });
  }
});
