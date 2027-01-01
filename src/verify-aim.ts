import { aimEnds, pointAt, type AimBone } from './map.ts';
import { DEG } from './verify-stats.ts';

/** atan2 can return finite degrees even for a collapsed or infinite vector.
 * Inspect the posed direction before converting to degrees. */
export function measuredAim(bones: ReadonlyMap<string, AimBone>, lengths: ReadonlyMap<string, number>, bone: string, aim: string): number {
  if (aim === 'x') {
    const b = bones.get(bone);
    return b === undefined ? NaN : direction(b.a, b.c);
  }
  const [from, to] = aimEnds(bone, aim);
  const a = pointAt(bones, lengths, from);
  const b = pointAt(bones, lengths, to);
  return a === null || b === null ? NaN : direction(b[0] - a[0], b[1] - a[1]);
}

function direction(x: number, y: number): number {
  return Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0) ? Math.atan2(y, x) * DEG : NaN;
}
