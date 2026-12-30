import { RAD, type Pt, type BoneSpec, baseChains, baseMap, BASE, POSE_TRUNK, SCALE, dir, add, poseDoc } from './retarget-fixture.ts';

/** Hip-line tilt, Spine degrees; frame 0 is off level. */
export const tilt = (i: number): number => 12 * Math.sin(i * 0.5) + (i === 0 ? 5 : 0);
/** The chest's world angle on the rig, Spine degrees, which the pose's mid-shoulder is built from. */
const chestAngle = (i: number): number => 90 + 15 * Math.sin(i * 0.4 + 1);
/**
 * The stick rig with a control bone between hip and chest, as @rig-c/parts
 * builds one (chest_ctl 40 above the hip, the chest 35 above that): the
 * chest's posed origin is reached through an unmapped bone. The shoulders'
 * midpoint is 65 above the chest.
 */
export const ctlBones = (bs: BoneSpec[]): BoneSpec[] => bs.flatMap((b) => (b.name === 'chest' ? [{ name: 'chest_ctl', parent: 'hip', x: 0, y: 40 }, { ...b, parent: 'chest_ctl', y: 35 }] : [b]));
const CHEST: Pt = [0, 75];
const SHOULDERS = 65;
const rot = (deg: number, v: Pt): Pt => [Math.cos(deg * RAD) * v[0] - Math.sin(deg * RAD) * v[1], Math.sin(deg * RAD) * v[0] + Math.cos(deg * RAD) * v[1]];
/** The rig's mid-shoulder relative to its hip, world (y up), on frame i — what the pose is drawn from. */
export const shoulderOffset = (i: number): Pt => add(rot(tilt(i), CHEST), [SHOULDERS * Math.cos(chestAngle(i) * RAD), SHOULDERS * Math.sin(chestAngle(i) * RAD)]);

export const pelvisPose = (): Record<string, unknown> =>
  poseDoc(BASE, (i, j) => {
    const h = BASE.hip(i);
    const mid: Pt = [200 + h[0], 400 + h[1]];
    const d = dir(tilt(i), 15);
    const o = shoulderOffset(i);
    const msh: Pt = [mid[0] + o[0] / SCALE, mid[1] - o[1] / SCALE];
    const set = (name: string, at: Pt) => (j[name] = { state: 'observed', at, score: 0.9 });
    const shift = (names: string[], from: Pt, to: Pt) => {
      for (const n of names) {
        const a = j[n]!.at as Pt;
        set(n, [a[0] + to[0] - from[0], a[1] + to[1] - from[1]]);
      }
    };
    // Each limb moves with its root, so every segment keeps the card's angle.
    shift(['r_knee', 'r_ankle'], j.r_hip!.at as Pt, add(mid, [-d[0], -d[1]]));
    shift(['l_knee', 'l_ankle'], j.l_hip!.at as Pt, add(mid, d));
    shift(['r_elbow', 'r_wrist'], j.r_shoulder!.at as Pt, add(msh, [-20, 0]));
    shift(['l_elbow', 'l_wrist'], j.l_shoulder!.at as Pt, add(msh, [20, 0]));
    set('r_hip', add(mid, [-d[0], -d[1]]));
    set('l_hip', add(mid, d));
    set('r_shoulder', add(msh, [-20, 0]));
    set('l_shoulder', add(msh, [20, 0]));
    // The scale's pose length stays 100 px, so the figure scale is exactly 1.5.
    set('neck', add(mid, [0, -POSE_TRUNK]));
  });
export const pelvisMap = (reach: boolean): Record<string, unknown> => ({
  ...baseMap(),
  chains: [
    { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
    { name: 'trunk', bones: ['chest'], joints: ['mid_hip', 'mid_shoulder'], aim: ['sleeve_r0+sleeve_l0'], ...(reach ? { reach: true } : {}) },
    ...baseChains().filter((c) => c.name !== 'trunk'),
  ],
});

export const reachTrunk = (): Record<string, unknown> => ({ ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, reach: true } : c)) });

/** The chest's origin k units above the hip's, the neck kept 150 above it: the segment stays 150 units. */
export const chestAt = (k: number) => (bs: BoneSpec[]): BoneSpec[] => bs.map((b) => (b.name === 'chest' ? { ...b, y: k } : b.name === 'neck' ? { ...b, y: 150 - k } : b));
