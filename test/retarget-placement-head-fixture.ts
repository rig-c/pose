import {
  readFileSync, poseRawAnimation, type RawBone, DEG, RAD, type Pt, type BoneSpec, type RigOpts,
  type ChainSpec, baseChains, baseMap, type Motion, BASE, dir, add, positions, type JointsDoc,
  loadBuild, byName,
} from './retarget-fixture.ts';

/** The stick rig with a head and two eye points 12 units apart, 30 above the neck; its right shoulder 10 below the neck and 30 out; the arm 70 + 60. */
const headBones = (b: BoneSpec[]): BoneSpec[] => [
  ...b,
  { name: 'head', parent: 'neck', x: 0, y: 20 },
  { name: 'eye_r', parent: 'head', x: -6, y: 10 },
  { name: 'eye_l', parent: 'head', x: 6, y: 10 },
];
export const RIG: RigOpts = { bones: headBones, extra: { sleeve_r0: { seg_up: { image: 'seg.png', x: 30, y: 0, rotation: -90 } } } };
/** The rig's head centre and right shoulder at setup (the trunk and the head stand still in every pose below). */
export const RIG_CENTRE: Pt = [0, 480];
export const RIG_SHOULDER: Pt = [-30, 440];
/**
 * The pose's proportions are not the rig's: its eyes are 12 px apart 35 px above the neck and its shoulder 20 px out
 * level with it (1.67, 2.92 eye distances from the shoulder to the head centre), where the rig's is (2.5, 3.33).
 * The right arm is raised on frames 4–11 (the set's key skeleton) and low elsewhere; the trunk stands still.
 */
export const ON = (i: number) => i >= 4 && i <= 11;
export const raisedMotion = (ru: (i: number) => number, rf: (i: number) => number): Motion => ({ ...BASE, trunk: () => 90, hip: () => [0, 0], ru: (i) => (ON(i) ? ru(i) : 30), rf: (i) => (ON(i) ? rf(i) : 50) });
export const RAISED = raisedMotion((i) => 110 + i, (i) => 70 - i);
/** The eyes `half(i)` px either side of their midpoint (6 is the pose as positions() writes it). */
export const eyesApart = (half: (i: number) => number) => (i: number, j: JointsDoc): void => {
  const r = j.r_eye!.at as Pt;
  const l = j.l_eye!.at as Pt;
  const mid: Pt = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
  j.r_eye = { state: 'observed', at: [mid[0] - half(i), mid[1]], score: 0.9 };
  j.l_eye = { state: 'observed', at: [mid[0] + half(i), mid[1]], score: 0.9 };
};
/** The key skeleton: the arm at the given angles, at another scale and place than the pose's. */
export const keySkeleton = (ru: number, rf: number): Record<string, Pt> => {
  const sh: Pt = [1000, 1000];
  const el = add(sh, dir(ru, 300));
  return { r_shoulder: sh, r_elbow: el, r_wrist: add(el, dir(rf, 250)) };
};
export const set = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'up', slots: { sleeve_r0: 'seg_up' }, chains: ['arm_r'], pose: keySkeleton(117.5, 62.5), drawn: { sleeve_r0: 100, sleeve_r1: 60 }, turn: { sleeve_r0: [-90, 90], sleeve_r1: [-90, 90] }, ...o });
export const headChain = (aim = 'eye_r>eye_l'): ChainSpec => ({ name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: [aim] });
export const mapOf = (o: { sets?: Array<Record<string, unknown>>; head?: ChainSpec | null } = {}): Record<string, unknown> => ({
  ...baseMap(),
  // The right elbow bends the other way from the stick rig's rest, as a V sign does: "free", as HQ's map states it.
  chains: [...baseChains().map((c) => (c.name === 'arm_r' ? { ...c, bend: 'free' } : c)), ...(o.head === null ? [] : [o.head ?? headChain()])],
  alternates: o.sets ?? [set()],
});
/** The reference's wrist − head centre on frame i, in `eye` px (picture y turned up). */
export const refOffset = (m: Motion, i: number, eye = 12): Pt => {
  const p = positions(m, i);
  return [(p.r_wrist![0] - (p.r_eye![0] + p.l_eye![0]) / 2) / eye, -(p.r_wrist![1] - (p.r_eye![1] + p.l_eye![1]) / 2) / eye];
};
export const posedBones = (build: string, m: Motion) => poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: m.n - 1 }, () => m.dt)).map((p) => byName(p.bones));
export const tipOf = (b: Map<string, RawBone>): Pt => {
  const f = b.get('sleeve_r1')!;
  return [f.worldX + f.a * 60, f.worldY + f.c * 60];
};
/** The rig's wrist − head centre in its eye distances (12 units), posed by rig-c from the gated build. */
export const rigOffsets = (build: string, m: Motion): Pt[] =>
  posedBones(build, m).map((b) => {
    const er = b.get('eye_r')!;
    const el = b.get('eye_l')!;
    const w = tipOf(b);
    return [(w[0] - (er.worldX + el.worldX) / 2) / 12, (w[1] - (er.worldY + el.worldY) / 2) / 12];
  });
/** Every frame of the span where the rig's wrist is more than `tol` eye distances off `want(i)`, in x or y. */
export const offBy = (build: string, m: Motion, tol: number, want: (i: number) => Pt = (i) => refOffset(m, i)): string[] => {
  const rig = rigOffsets(build, m);
  const out: string[] = [];
  for (let i = 0; i < m.n; i++) {
    if (!ON(i)) continue;
    const r = want(i);
    if (!(Math.abs(rig[i]![0] - r[0]) <= tol && Math.abs(rig[i]![1] - r[1]) <= tol)) out.push(`frame ${i}: rig (${rig[i]![0].toFixed(3)}, ${rig[i]![1].toFixed(3)}) want (${r[0].toFixed(3)}, ${r[1].toFixed(3)})`);
  }
  return out;
};
/** The pose's right arm angles that put its wrist at `w` (picture px from the neck), the elbow bent clockwise. */
export const armTo = (w: Pt): { ru: number; rf: number } => {
  const v: Pt = [w[0] + 20, -w[1]];
  const d = Math.hypot(v[0], v[1]);
  const th = Math.atan2(v[1], v[0]) * DEG;
  const al = Math.acos((60 * 60 + d * d - 50 * 50) / (2 * 60 * d)) * DEG;
  const ru = th + al;
  const e: Pt = [60 * Math.cos(ru * RAD), 60 * Math.sin(ru * RAD)];
  return { ru, rf: Math.atan2(v[1] - e[1], v[0] - e[0]) * DEG };
};
type ReportOut = { options: Record<string, unknown>; raised: Array<{ eyes: { rig: number; reference: number }; placed: Pt[]; worst: { before: Pt; after: Pt; placed: number }; short: Array<{ frames: [number, number]; how: string; shortfall: { max: number } }>; upperHeld: number[]; reach: { min: number; max: number; farthest: number } }> };
export const reportOf = (path: string): ReportOut => JSON.parse(readFileSync(path, 'utf8')) as ReportOut;
