import {
  DEG, RAD, type Pt, type RigOpts, type ChainSpec, baseChains, baseMap, type Motion, BASE, positions,
} from './retarget-fixture.ts';

/**
 * The stick rig's hips are its legs' roots, 30 units apart at (∓15, 300): the mid-hip (0, 300), its right
 * shoulder at (−30, 440), the arm 70 + 60. The pose's hips are 30 px apart too, but its trunk is 100 px against
 * the rig's 150 and its arm 60 + 50: the pose's angles put the rig's hand far from where the reference's is
 * against the hip. The right wrist meets the body on frames 4–11 (the set's key skeleton) and is up elsewhere.
 */
export const RIG: RigOpts = { extra: { sleeve_r0: { seg_low: { image: 'seg.png', x: 30, y: 0, rotation: -90 } } } };
export const ON = (i: number) => i >= 4 && i <= 11;
export const RIG_SHOULDER: Pt = [-30, 440];
/** The pose's right shoulder, and its mid-hip, picture px (the trunk stands still at 90°, the hip does not travel). */
const SHOULDER: Pt = [180, 300];
const MID: Pt = [200, 400];
/** The pose's right arm angles that put its wrist at mid-hip + w (px, y up), the elbow out to the side. */
const armTo = (w: Pt): { ru: number; rf: number } => {
  const v: Pt = [MID[0] + w[0] - SHOULDER[0], SHOULDER[1] - (MID[1] - w[1])];
  const d = Math.hypot(v[0], v[1]);
  const th = Math.atan2(v[1], v[0]) * DEG;
  const al = Math.acos((60 * 60 + d * d - 50 * 50) / (2 * 60 * d)) * DEG;
  const ru = th - al;
  const e: Pt = [60 * Math.cos(ru * RAD), 60 * Math.sin(ru * RAD)];
  return { ru, rf: Math.atan2(v[1] - e[1], v[0] - e[0]) * DEG };
};
/** The wrist at mid-hip + w(i) on the span, raised (30°, 50°) elsewhere. */
export const handMotion = (w: (i: number) => Pt): Motion => ({ ...BASE, trunk: () => 90, hip: () => [0, 0], ru: (i) => (ON(i) ? armTo(w(i)).ru : 30), rf: (i) => (ON(i) ? armTo(w(i)).rf : 50) });
/** In front of the hips: (−0.6, 0.6) hip widths on frame 8, drifting. */
export const CLASP = handMotion((i) => [-18 + (i - 8) * 0.8, 18 - (i - 8) * 0.4]);
/** The set's key skeleton: frame 8 of the motion at twice the scale, elsewhere; the hips are in it. */
export const keySkeleton = (m: Motion): Record<string, Pt> => {
  const p = positions(m, 8);
  const at = (q: Pt): Pt => [1000 + 2 * (q[0] - 200), 1000 + 2 * (q[1] - 400)];
  return Object.fromEntries(['r_shoulder', 'r_elbow', 'r_wrist', 'r_hip', 'l_hip'].map((j) => [j, at(p[j]!)]));
};
export const set = (m: Motion, o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'clasp', slots: { sleeve_r0: 'seg_low' }, chains: ['arm_r'], pose: keySkeleton(m), place: 'by-hip', ...o });
export const mapOf = (sets: Array<Record<string, unknown>>, chains: ChainSpec[] = baseChains()): Record<string, unknown> => ({ ...baseMap(), chains, alternates: sets });
