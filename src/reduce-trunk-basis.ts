import type { ReducedKey } from './reduce-fit.ts';
import { wrap180 } from './reduce-scale.ts';
import { type TrackBasis, checkFrames } from './reduce-trunk-basis-track.ts';
import { optimizeBasis } from './reduce-trunk-basis-optimize.ts';

export { type TrackBasis, buildBasis, evalTrack1D } from './reduce-trunk-basis-track.ts';
export { optimizeBasis };

function msdDeg(arr: readonly number[]): number {
  if (arr.length < 3) return 0;
  let s = 0;
  for (let i = 1; i < arr.length - 1; i++) s += Math.abs(wrap180(arr[i + 1]! - arr[i]!) - wrap180(arr[i]! - arr[i - 1]!));
  return s / (arr.length - 2);
}

function d2Of(arr: readonly number[]): number[] {
  const res: number[] = [];
  for (let i = 0; i < arr.length - 2; i++) res.push(arr[i + 2]! - 2 * arr[i + 1]! + arr[i]!);
  return res;
}

export function solveLimbPreservingJitter(
  basis: TrackBasis,
  yOld: readonly number[],
  lb: readonly number[],
  ub: readonly number[],
): { keys: ReducedKey[]; y: number[] } {
  checkFrames('previous angle', yOld, basis.samples.length);
  const jOld = msdDeg(yOld);
  const baseD2 = d2Of(yOld);
  let scale = 1.0;
  let sm = optimizeBasis(basis, lb, ub, 4.0, yOld, baseD2);
  for (let sIter = 0; sIter < 2; sIter++) {
    const jNew = msdDeg(sm.y);
    if (Math.abs(jNew - jOld) <= 0.02 || jNew < 1e-6) break;
    scale *= jOld / jNew;
    sm = optimizeBasis(basis, lb, ub, 4.0, yOld, baseD2.map((d) => d * scale));
  }
  return sm;
}
