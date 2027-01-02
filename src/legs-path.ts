import type { Rest } from './map.ts';
import type { Posing, PathPose } from './legs-matrix.ts';
import { restMatrix, mul, rot, scaleX, poseNoScale } from './legs-matrix.ts';
import type { Pt, M2, LegScale } from './legs-model.ts';
import { percentile, STRAIGHT_PERCENTILE } from './legs-model.ts';
import { Refusal } from './problems.ts';
import { posedMatrixProblem } from './legs-path-checks.ts';
import { childFrame, solveLegKeys } from './legs-path-solve.ts';
import { scaleRatios, scaleReading } from './legs-lengths.ts';

/**
 * Pose a path of bones, parents first, the first the path's top (its origin is
 * (0, 0)). A mapped bone with no scaled bone above it turns rigidly from setup
 * (R(turn) · setup world · diag(scale, 1)); a mapped bone under a scaled bone
 * is solved through its parent's posed matrix; an unmapped bone keeps its setup
 * local matrix (or its `noScale` unit frame, #153). Every setup matrix and
 * origin is rig-c's.
 */
export function posePath(rest: Rest, path: readonly string[], posing: (b: string) => Posing | null, scaleOf: (b: string) => number | null): PathPose | string {
  const origin = new Map<string, Pt>();
  const m = new Map<string, M2>();
  const solved = new Map<string, { rotate: number; scale: number }>();
  const scaledAbove = new Set<string>();
  for (const b of path) {
    if (m.has(b)) return `bone "${b}" occurs twice on the leg path; each bone must occur once`;
    const rb = rest.get(b);
    if (rb === undefined) return `bone "${b}" is on the leg path but missing from the rest pose`;
    const W0 = restMatrix(rest, b);
    const pz = posing(b);
    const keyedScale = scaleOf(b);
    const s = keyedScale ?? 1;
    if (!Number.isFinite(s)) return `bone "${b}" has x scale ${s}; the leg path needs a finite scale`;
    if (pz !== null && (!Number.isFinite(pz.turn) || !Number.isFinite(pz.target))) {
      return `bone "${b}" has turn ${pz.turn}° and target ${pz.target}°; the leg path needs finite angles`;
    }
    const p = rb.parent;
    const top = origin.size === 0;
    if (top || p === null || !m.has(p)) {
      if (!top) return `bone "${b}" is on the path but its parent "${p}" is not`;
      const W = mul(mul(rot(pz?.turn ?? 0), W0), scaleX(s));
      const problem = posedMatrixProblem(b, p, W, W0, s);
      if (problem !== null) return problem;
      origin.set(b, [0, 0]);
      m.set(b, W);
      if (keyedScale !== null) scaledAbove.add(b);
      continue;
    }
    const Wp0 = restMatrix(rest, p);
    const Wp = m.get(p)!;
    const frame = childFrame(rest, b, rb, p, origin.get(p)!, Wp, Wp0, W0);
    if (typeof frame === 'string') return frame;
    origin.set(b, frame.at);
    const { L0 } = frame;
    const under = scaledAbove.has(p);
    const noScale = rb.inherit === 'noScale' || rb.inherit === 'noScaleOrReflection' ? rb.inherit : null;
    let W: M2;
    if (pz === null) W = noScale !== null ? poseNoScale(Wp, Wp0, W0, noScale, 0, 1) : mul(Wp, L0);
    else if (!under) W = mul(mul(rot(pz.turn), W0), scaleX(s));
    else {
      const keys = solveLegKeys(b, p, pz, s, Wp, W0, L0, noScale !== null);
      if (typeof keys === 'string') return keys;
      const { rotate: k, scale: sk } = keys;
      W = noScale !== null ? poseNoScale(Wp, Wp0, W0, noScale, k, sk) : mul(mul(mul(Wp, rot(k)), L0), scaleX(sk));
      solved.set(b, keys);
    }
    const xScale = pz !== null ? s : noScale !== null ? 1 : null;
    const problem = posedMatrixProblem(b, p, W, W0, xScale);
    if (problem !== null) return problem;
    m.set(b, W);
    if (under || keyedScale !== null) scaledAbove.add(b);
  }
  return { origin, m, solved };
}

/** One segment's scale per frame: picture length ÷ straight length (the larger of the two sides' 95th percentiles, #148, scaled per leg when setup leg lengths differ, #225), clamped; its asked scale without the clamp floor (#107); and the runs clamped with their asked values (#225). */
export function legScaleOf(lengths: readonly number[], limits: [number, number], straight = percentile(lengths, STRAIGHT_PERCENTILE)): Omit<LegScale, 'chain' | 'bone' | 'joints'> {
  const ratio = scaleRatios(lengths, limits, straight);
  const underflow = ratio.findIndex((r, i) => r === 0 && lengths[i]! > 0);
  if (underflow >= 0) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `segment length ${lengths[underflow]}px divided by ${straight}px on frame ${underflow} gives 0 by underflow; scale needs a positive ratio for a positive length` }]);
  }
  const scale = ratio.map((r) => Math.min(Math.max(r, limits[0]), limits[1]));
  return scaleReading(ratio, straight, limits, scale);
}
