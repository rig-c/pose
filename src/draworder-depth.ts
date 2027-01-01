import type { Body18 } from './joints.ts';
import { FLAT_BAND, LIMBS, segmentDepth, type Limb } from './depth.ts';
import { roundMeasurement, sortedMedian } from './measurement-math.ts';
import type { LegJoint } from './draworder-pair.ts';
import { DEPTH_SEGMENTS, type DepthSegment, type FrameDepth, type Joint } from './pose.ts';

/** What one segment inside the flat band can hide out of the picture, per unit of its rest length: √(1 − 0.95²). */
export const TIE_PER_LENGTH = Math.sqrt(1 - FLAT_BAND[0] * FLAT_BAND[0]);
/**
 * Whole-leg foreshortening ceiling below which a flat-band walk thigh (`du.sign === 0`) adds its geometric tilt
 * to the shin's backward fold (rig-c/pose#424): `FLAT_BAND[0] - 0.01 = 0.94`. On #348's 38-frame walk stride,
 * the lifted left-step swing peak on frames 8–10 has `l_thigh` just inside the flat band (`0.951–0.960`) with
 * whole-leg ratio `0.9303–0.9388 < 0.94`, while near-level stance frames 7 (`r_ank_y − l_ank_y = +2.7 px`,
 * `legRatio = 0.9423`) and 17 (`−2.7 px`, `legRatio = 0.9478`) stay above `0.94`; at `0.95` (`FLAT_BAND[0]`),
 * frames 7 (`96.71 px`) and 17 (`89.00 px`) cross the `87.27 px` ankle tie and flip 60 of 380 frames (`f=7, 17–21`
 * per cycle) against the gait phase (`320/380` phase frames and `290/300` lifted frames instead of `380/380` and `300/300`).
 */
export const WALK_FLAT_THIGH_LEG_RATIO = 0.94;

export type Joints = Partial<Record<Body18, Joint>>;

/** A segment's rest length as the depth states it (drawn ÷ ratio), the median over the frames that name it; null where none does. */
function restOf(track: readonly Joints[], depth: ReadonlyArray<FrameDepth | undefined>, s: DepthSegment): number | null {
  const [p, q] = DEPTH_SEGMENTS[s];
  const vals: number[] = [];
  track.forEach((j, i) => {
    const d = depth[i]?.[s];
    const a = j[p];
    const b = j[q];
    if (d === undefined || !Number.isFinite(d.ratio) || !(d.ratio > 0) || a?.at === undefined || b?.at === undefined || a.state === 'missing' || b.state === 'missing') return;
    const length = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]) / d.ratio;
    if (Number.isFinite(length)) vals.push(length);
  });
  if (vals.length === 0) return null;
  vals.sort((x, y) => x - y);
  return sortedMedian(vals);
}

/**
 * #281's tie for two limbs, px: √(1 − 0.95²) × (upper + lower ÷ 2), the smaller limb's; null where a rest length is unread.
 * By a joint (#336): √(1 − 0.95²) × upper at the knee, × (upper + lower) at the ankle — what a flat chain can hold there.
 * `leg` is that limb's upper + lower rest length (#324's unit for the gap).
 */
export function tieOf(track: readonly Joints[], depth: ReadonlyArray<FrameDepth | undefined>, limbs: readonly [Limb, Limb], by: LegJoint | undefined): { tie: number | null; leg: number | null } {
  const rests = limbs.map((l) => {
    const [u, w] = LIMBS[l].map((s) => restOf(track, depth, s));
    // The knee's tie needs the upper segment alone (#336: a leg whose ankle is never placed still orders at the knee).
    if (by === 'knee') return u === null || u === undefined ? null : { hidden: u, leg: w === null || w === undefined ? null : u + w };
    return u === null || u === undefined || w === null || w === undefined ? null : { hidden: by === 'ankle' ? u + w : u + w / 2, leg: u + w };
  });
  if (rests[0] == null || rests[1] == null) return { tie: null, leg: null };
  const r = rests[1].hidden < rests[0].hidden ? rests[1] : rests[0];
  if (!Number.isFinite(r.hidden)) return { tie: null, leg: null };
  return { tie: roundMeasurement(TIE_PER_LENGTH * r.hidden, 2), leg: Number.isFinite(r.leg) ? r.leg : null };
}

/**
 * A walk leg's ankle depth on one frame, px (+ toward the camera), unrounded (rig-c/pose#424):
 * in a walk, the lifted foot goes behind the supporting leg (#336), so both segments of a leg
 * whose shin folds back contribute in the shin's sense rather than the thigh's run-rule forward sense.
 * When the thigh sits inside the flat band while the leg as a whole is foreshortened below
 * `WALK_FLAT_THIGH_LEG_RATIO` (`0.94`), its geometric tilt folds with the shin as well.
 */
export function walkAnkleDepth(joints: Joints, depth: FrameDepth, limb: Limb): number | null {
  const [upper, lower] = LIMBS[limb];
  const du = depth[upper];
  const dl = depth[lower];
  const [up, uq] = DEPTH_SEGMENTS[upper];
  const [lp, lq] = DEPTH_SEGMENTS[lower];
  const [ua, ub, la, lb] = [joints[up], joints[uq], joints[lp], joints[lq]];
  if (du === undefined || dl === undefined || !Number.isFinite(du.ratio) || !Number.isFinite(dl.ratio) || !(du.ratio > 0) || !(dl.ratio > 0)) return null;
  if (ua?.at === undefined || ub?.at === undefined || la?.at === undefined || lb?.at === undefined) return null;
  if (ua.state === 'missing' || ub.state === 'missing' || la.state === 'missing' || lb.state === 'missing') return null;
  if (dl.sign === 0) return 0;
  const lu = Math.hypot(ub.at[0] - ua.at[0], ub.at[1] - ua.at[1]);
  const ll = Math.hypot(lb.at[0] - la.at[0], lb.at[1] - la.at[1]);
  const legRatio = (lu + ll) / (lu / du.ratio + ll / dl.ratio);
  const r = Math.min(du.ratio, 1);
  const th = du.sign !== 0 ? Math.abs(segmentDepth(du, lu)) : legRatio < WALK_FLAT_THIGH_LEG_RATIO ? (lu / du.ratio) * Math.sqrt(Math.max(0, 1 - r * r)) : 0;
  const z = dl.sign * (th + Math.abs(segmentDepth(dl, ll)));
  return Number.isFinite(z) ? z : null;
}
