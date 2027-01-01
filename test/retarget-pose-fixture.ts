import { clean } from '../src/clean.ts';
import { readPoseSequence } from '../src/pose.ts';

export const RAD = Math.PI / 180;
export type Pt = [number, number];

// --- the synthetic pose ----------------------------------------------------

/**
 * Known world angles per frame, Spine degrees (y up, counter-clockwise), and
 * the hip's travel in picture px (y down).
 */
export interface Motion {
  n: number;
  dt: number;
  trunk: (i: number) => number;
  ru: (i: number) => number;
  rf: (i: number) => number;
  lu: (i: number) => number;
  lf: (i: number) => number;
  rt: (i: number) => number;
  rs: (i: number) => number;
  lt: (i: number) => number;
  ls: (i: number) => number;
  hip: (i: number) => Pt;
}

/**
 * The card's pose. Frame 0 is far from rest (the right upper arm at 120° where
 * its rest is −100°): the regression control for a landing check that compared
 * frame 0 against the setup pose. The right upper arm and forearm cross ±180° in
 * the world (120° → 240°); the left upper arm's KEY crosses ±180° (its turn from
 * rest −80°, less the chest's: 140° → 215°), which is what unwrapping is for — a
 * world angle crossing ±180° alone does not exercise it. Every hinge stays on
 * its rest side; the left knee is free.
 */
export const BASE: Motion = {
  n: 16,
  dt: 0.125,
  trunk: (i) => 90 + 10 * Math.sin(i * 0.5),
  ru: (i) => 120 + 8 * i,
  rf: (i) => 120 + 8 * i + 5 + 3 * i,
  lu: (i) => 60 + 5 * i,
  lf: (i) => 60 + 5 * i - 10 - 2 * i,
  rt: (i) => -90 + 15 * Math.sin(i * 0.4),
  rs: (i) => -90 + 15 * Math.sin(i * 0.4) - 5 - 2 * i,
  lt: (i) => -90 - 10 * Math.sin(i * 0.4),
  ls: (i) => -90 - 10 * Math.sin(i * 0.4) + 3 * Math.sin(i),
  hip: (i) => [4 * i, -1.5 * i],
};
/** The pose's trunk length, px, against the rig's hip → neck, 150 units. */
export const POSE_TRUNK = 100;
export const SCALE = 150 / POSE_TRUNK;

export const BONE_ANGLE: Record<string, keyof Motion> = {
  chest: 'trunk',
  sleeve_r0: 'ru',
  sleeve_r1: 'rf',
  sleeve_l0: 'lu',
  sleeve_l1: 'lf',
  leg_r0: 'rt',
  leg_r1: 'rs',
  leg_l0: 'lt',
  leg_l1: 'ls',
};
export const angleOf = (m: Motion, bone: string, i: number): number => (m[BONE_ANGLE[bone]!] as (i: number) => number)(i);

export const dir = (deg: number, len: number): Pt => [len * Math.cos(deg * RAD), -len * Math.sin(deg * RAD)];
export const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];

/** Every body-18 joint's picture position on frame i. */
export function positions(m: Motion, i: number): Record<string, Pt> {
  const h = m.hip(i);
  const mid: Pt = [200 + h[0], 400 + h[1]];
  const rHip = add(mid, [-15, 0]);
  const lHip = add(mid, [15, 0]);
  const neck = add(mid, dir(m.trunk(i), POSE_TRUNK));
  const rSh = add(neck, [-20, 0]);
  const lSh = add(neck, [20, 0]);
  const rEl = add(rSh, dir(m.ru(i), 60));
  const lEl = add(lSh, dir(m.lu(i), 60));
  const rKn = add(rHip, dir(m.rt(i), 80));
  const lKn = add(lHip, dir(m.lt(i), 80));
  const nose = add(neck, [0, -30]);
  return {
    nose,
    neck,
    r_shoulder: rSh,
    r_elbow: rEl,
    r_wrist: add(rEl, dir(m.rf(i), 50)),
    l_shoulder: lSh,
    l_elbow: lEl,
    l_wrist: add(lEl, dir(m.lf(i), 50)),
    r_hip: rHip,
    r_knee: rKn,
    r_ankle: add(rKn, dir(m.rs(i), 70)),
    l_hip: lHip,
    l_knee: lKn,
    l_ankle: add(lKn, dir(m.ls(i), 70)),
    r_eye: add(nose, [-6, -5]),
    l_eye: add(nose, [6, -5]),
    r_ear: add(nose, [-12, 0]),
    l_ear: add(nose, [12, 0]),
  };
}

export type JointDoc = Record<string, unknown>;
export type JointsDoc = Record<string, JointDoc>;

/** A rig-pose-sequence/1 document; `edit` may change a frame's joints in place. */
export function poseDoc(m: Motion, edit?: (i: number, joints: JointsDoc) => void): Record<string, unknown> {
  const frames = Array.from({ length: m.n }, (_, i) => {
    const joints: JointsDoc = {};
    for (const [name, at] of Object.entries(positions(m, i))) joints[name] = { state: 'observed', at, score: 0.9 };
    edit?.(i, joints);
    return { t: i * m.dt, people: [{ id: 'a', joints }] };
  });
  return { spec: 'rig-pose-sequence/1', space: { units: 'picture-px', origin: 'top-left', y: 'down' }, width: 400, height: 600, source: 'synthetic, test/retarget.test.ts', frames };
}

/**
 * The fixture as `rig-pose clean --legs 1 --rest 1` leaves it (#67): retarget
 * reads only a cleaned sequence. Windows of 1 smooth nothing, so a fixture's
 * known angles stay exact; the spike and occlusion steps still run, and the
 * positions they leave are written unrounded. A document the reader refuses,
 * or one already cleaned, is returned as it is, so the reader's own refusals
 * stay the ones a test sees.
 */
export function cleanedDoc(doc: Record<string, unknown>): Record<string, unknown> {
  let seq;
  try {
    seq = readPoseSequence(JSON.stringify(doc), 'fixture');
  } catch {
    return doc;
  }
  if (seq.cleaned !== undefined) return doc;
  const c = clean(seq, { loop: false, legs: 1, rest: 1 }, undefined, 'fixture');
  type Frame = { people: Array<{ joints: Record<string, Record<string, unknown>> }> };
  const frames = (doc.frames as Frame[]).map((f, i) => ({
    ...f,
    people: f.people.map((q) => ({
      ...q,
      joints: Object.fromEntries(Object.entries(q.joints).map(([n, j]) => {
        const at = (c.seq.frames[i]!.people[0]?.joints as Record<string, { at?: Pt }> | undefined)?.[n]?.at;
        return [n, at === undefined ? j : { ...j, at }];
      })),
    })),
  }));
  return { ...doc, cleaned: c.record, frames };
}

// ===========================================================================

export const COCO17 = [
  'nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear',
  'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_hip', 'right_hip',
  'left_knee', 'right_knee', 'left_ankle', 'right_ankle',
];
export const cocoName = (n: string): string => n.replace(/^left_/, 'l_').replace(/^right_/, 'r_');

export function cocoDoc(m: Motion, frame: (i: number, triples: Array<[number, number, number]>) => unknown = (_i, t) => t): Record<string, unknown> {
  const frames = Array.from({ length: m.n }, (_, i) => {
    const pos = positions(m, i);
    const triples = COCO17.map((n) => [...pos[cocoName(n)]!, 0.9] as [number, number, number]);
    return { t: i * m.dt, keypoints: frame(i, triples) };
  });
  return { format: 'coco17-sequence/1', width: 400, height: 600, source: 'synthetic, test/retarget.test.ts', frames };
}

export interface ReadJoint {
  state: string;
  at?: Pt;
  score?: number;
}
export interface ReadSeq {
  spec: string;
  frames: Array<{ t: number; people: Array<{ id: string; joints: Record<string, ReadJoint> }> }>;
}

// ===========================================================================

/** A longer, smooth dance for --reduce: 48 frames at 24 fps, every hinge on its rest side as in BASE. */
export const SMOOTH: Motion = {
  n: 48,
  dt: 1 / 24,
  trunk: (i) => 90 + 10 * Math.sin(i * 0.12),
  ru: (i) => 120 + 30 * Math.sin(i * 0.2),
  rf: (i) => 120 + 30 * Math.sin(i * 0.2) + 20 + 10 * Math.sin(i * 0.3),
  lu: (i) => 60 + 25 * Math.sin(i * 0.15),
  lf: (i) => 60 + 25 * Math.sin(i * 0.15) - 20 - 10 * Math.sin(i * 0.25),
  rt: (i) => -90 + 15 * Math.sin(i * 0.2),
  rs: (i) => -90 + 15 * Math.sin(i * 0.2) - 10 - 5 * Math.sin(i * 0.3),
  lt: (i) => -90 - 10 * Math.sin(i * 0.2),
  ls: (i) => -90 - 10 * Math.sin(i * 0.2) + 3 * Math.sin(i * 0.1),
  hip: (i) => [20 * Math.sin(i * 0.1), -5 * Math.sin(i * 0.2)],
};
