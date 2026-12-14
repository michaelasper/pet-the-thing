import { isoDist, ROOM_ASPECT } from '../core/math';
import { invertProportions } from '../core/proportions';
import type { OvalRegion, PokemonSpec, ProportionsState, Vec2 } from '../core/types';
import type { BodyMesh } from '../physics/bodyMesh';

export type RubZone =
  | 'damp-skin' | 'bulb-leaf' | 'scales' | 'flame-tail' | 'slick-skin' | 'shell' | 'bouncy-plush';
export type SurfaceZone = RubZone | 'short-fur' | 'fluffy-ruff' | 'electric-tail';

type Mesh = Pick<BodyMesh, 'sampleMesh'>;

function restPad(spec: PokemonSpec, pad: Vec2, mesh: Mesh, props: ProportionsState): Vec2 {
  const { sizeScale, widthScale } = props;
  const rest = invertProportions(pad, spec, sizeScale, widthScale);
  // Correct the inverse for local breathing, drag and shell tilt.
  const displaced = mesh.sampleMesh(rest);
  const corrected = { u: 2 * pad.u - displaced.u, v: 2 * pad.v - displaced.v };
  return invertProportions(corrected, spec, sizeScale, widthScale);
}

function inOval(point: Vec2, { centerUV, rx, ry }: OvalRegion): boolean {
  return Math.hypot((point.u - centerUV.u) / rx, (point.v - centerUV.v) * ROOM_ASPECT / ry) <= 1;
}

export function resolveSurfaceZone(
  spec: PokemonSpec, pad: Vec2, strokingTail: boolean, mesh: Mesh, props: ProportionsState
): SurfaceZone {
  const { secondary, shellRegion, ruffRegion } = spec;
  if (strokingTail && secondary.topology === 'rear-tail') {
    switch (secondary.variant.kind) {
      case 'lightning-bolt': return 'electric-tail';
      case 'fluffy-brush': return 'fluffy-ruff';
      case 'flame-tail': return 'flame-tail';
      case 'wave-curl': return 'slick-skin';
    }
  }
  if (secondary.topology === 'cranial-curl') return 'bouncy-plush';
  if (secondary.topology === 'dorsal-bulb') {
    const point = restPad(spec, pad, mesh, props);
    return isoDist(point, secondary.bulbAnchorUV) <= secondary.bulbRadius ? 'bulb-leaf' : 'damp-skin';
  }
  if (shellRegion) return inOval(restPad(spec, pad, mesh, props), shellRegion) ? 'shell' : 'slick-skin';
  if (ruffRegion && inOval(restPad(spec, pad, mesh, props), ruffRegion)) return 'fluffy-ruff';
  return spec.material === 'smooth-warm' ? 'scales' : 'short-fur';
}

export function shellScute(spec: PokemonSpec, pad: Vec2, mesh: Mesh, props: ProportionsState): number {
  const shell = spec.shellRegion;
  if (!shell) return 0;
  const point = restPad(spec, pad, mesh, props);
  const x = (point.u - shell.centerUV.u) / shell.rx;
  const y = (point.v - shell.centerUV.v) * ROOM_ASPECT / shell.ry;
  // A central hexagon surrounded by six plates, fixed in shell coordinates.
  const sector = Math.round(Math.atan2(y, x) / (Math.PI / 3));
  const angle = sector * Math.PI / 3;
  return x * Math.cos(angle) + y * Math.sin(angle) < 0.36 ? 0 : 1 + (sector + 6) % 6;
}
