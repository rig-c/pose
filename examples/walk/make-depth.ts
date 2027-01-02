/**
 * Writes the fixtures of rig-c/pose#281 (derived depth): a figure with the walk's
 * proportions (examples/wave/rig) walking or running in place, made in 3D from
 * joint angles and drawn by an orthographic camera in front of it or beside it.
 * The generator knows every joint's true depth, so it is the hand-read table
 * the derived depth is held to: per frame, each limb segment's true sign and
 * the limbs' true front-to-back order.
 *
 *   bun examples/walk/make-depth.ts <out-dir>   (writes run.json, walk.json, side.json before clean)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  addV3,
  FLAT,
  GROUND_SWING,
  heightOf,
  HIDDEN,
  legAngles,
  LEN,
  LIMBS,
  RUN_FLIGHT,
  RUN_FLOOR,
  RUN_KNEE,
  RUN_LIFT,
  seg3,
  SEGMENTS,
  STRIDE,
  SWING,
  TIE,
  WALK_KNEE,
  type DepthFrame,
  type Gait,
  type Limb,
  type PushOff,
  type Segment,
  type V3,
  type View,
} from './depth-gait.ts';
import { poseSequenceDoc, RAD, type Pt } from './geometry.ts';

export {
  FLAT,
  GROUND_SWING,
  LIMBS,
  RUN_FLIGHT,
  RUN_FLOOR,
  RUN_KNEE,
  RUN_LIFT,
  SEGMENTS,
  STRIDE,
  SWING,
  TIE,
  WALK_KNEE,
  type DepthFrame,
  type Gait,
  type Limb,
  type PushOff,
  type Segment,
  type View,
};

/**
 * The cycle, `cycles` strides of the gait, drawn by `view`'s camera. `ground` (rig-c/pose#369, the run only): the
 * figure is carried on a floor instead of hung from a fixed mid_hip. `elevation`: the front camera tilted down.
 * `pushOff` (the walk only, rig-c/pose#379): the heel rises from heel-off to toe-off (`PushOff`).
 */
export function depthCycle(gait: Gait, view: View, cycles = 1, ground = false, elevation = 0, pushOff?: PushOff): DepthFrame[] {
  if (pushOff !== undefined && gait !== 'walk') throw new Error(`depthCycle: pushOff is the walk's; gait "${gait}" takes none`);
  if (elevation !== 0 && view !== 'front') throw new Error(`depthCycle: elevation ${elevation}° is the front camera's; view "${view}" takes 0`);
  const ce = Math.cos(elevation * RAD);
  const se = Math.sin(elevation * RAD);
  const P = STRIDE[gait];
  const armGain = gait === 'walk' ? -0.6 : -0.9;
  const elbow = gait === 'walk' ? 20 : 70;
  const mid = gait === 'walk' ? 0 : 7.5;
  return Array.from({ length: P * cycles }, (_, i) => {
    const phi = (2 * Math.PI * (i % P)) / P;
    const midHip: V3 = [0, 0, 0];
    const neck: V3 = [0, 150, 0];
    const j3: Record<string, V3> = { neck };
    const lifted: Array<'r' | 'l'> = [];
    for (const [side, s, du] of [['r', -1, 0], ['l', 1, 0.5]] as const) {
      const u = ((i % P) / P + du) % 1;
      const swing = ground ? GROUND_SWING : pushOff !== undefined ? pushOff.toeOff : SWING[gait];
      if (u >= swing - (ground ? 1e-9 : 0)) lifted.push(side);
      const { thigh, knee } = legAngles(gait, u, swing, pushOff);
      const legB = 6 * Math.sin(phi);
      const armB = 4 * Math.cos(phi);
      const hip = addV3(midHip, [s * 15, 0, 0]);
      const kneeP = addV3(hip, seg3(LEN.thigh, thigh, legB, s));
      const ankle = addV3(kneeP, seg3(LEN.shin, thigh - knee, legB, s));
      const sh = addV3(neck, [s * 30, -10, 0]);
      const ua = armGain * (thigh - mid);
      const el = addV3(sh, seg3(LEN.upper, ua, armB, s));
      const wr = addV3(el, seg3(LEN.fore, ua + elbow, armB, s));
      Object.assign(j3, { [`${side}_hip`]: hip, [`${side}_knee`]: kneeP, [`${side}_ankle`]: ankle, [`${side}_shoulder`]: sh, [`${side}_elbow`]: el, [`${side}_wrist`]: wr });
    }
    const nose = addV3(neck, [0, 30, 8]);
    Object.assign(j3, { nose, r_eye: addV3(nose, [-6, 5, -2]), l_eye: addV3(nose, [6, 5, -2]), r_ear: addV3(nose, [-14, 2, -10]), l_ear: addV3(nose, [14, 2, -10]) });
    if (ground) {
      const h = heightOf(gait, (i % P) / P);
      for (const k of Object.keys(j3)) j3[k] = addV3(j3[k]!, [0, h, 0]);
    }
    const tilted = view === 'front' && elevation !== 0;
    const draw = (p: V3): Pt => (tilted ? [200 + p[0], 400 - (p[1] * ce - p[2] * se)] : view === 'front' ? [200 + p[0], 400 - p[1]] : view === 'back' ? [200 - p[0], 400 - p[1]] : [200 + p[2], 400 - p[1]]);
    const near = (p: V3): number => (tilted ? p[1] * se + p[2] * ce : view === 'front' ? p[2] : view === 'back' ? -p[2] : -p[0]);
    const joints = Object.fromEntries(Object.entries(j3).map(([n, p]) => [n, draw(p)]));
    const z = Object.fromEntries(Object.entries(j3).map(([n, p]) => [n, near(p)]));
    const truth = {} as DepthFrame['truth'];
    for (const [name, [a, b]] of Object.entries(SEGMENTS) as Array<[Segment, readonly [string, string]]>) {
      const pa = joints[a]!;
      const pb = joints[b]!;
      const L = Math.hypot(...([0, 1, 2].map((k) => j3[b]![k]! - j3[a]![k]!) as V3));
      const ratio = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) / L;
      const dz = z[b]! - z[a]!;
      truth[name] = { ratio, sign: ratio >= FLAT ? 0 : dz > 0 ? 1 : -1 };
    }
    const limb = Object.fromEntries((Object.entries(LIMBS) as Array<[Limb, readonly [string, string]]>).map(([l, [m, e]]) => [l, (z[m]! + z[e]!) / 2])) as Record<Limb, number>;
    return { joints, z, truth, limb, lifted };
  });
}

/** The true order between two limbs on a frame: +1 a in front, −1 b in front, 0 tied (closer than the band can tell). */
export function trueOrder(f: DepthFrame, a: Limb, b: Limb): -1 | 0 | 1 {
  const d = f.limb[a] - f.limb[b];
  return Math.abs(d) < TIE * Math.min(HIDDEN[a], HIDDEN[b]) ? 0 : d > 0 ? 1 : -1;
}

/** What a flat segment chain can hide at each leg joint, per unit of `TIE`: the knee the thigh's, the ankle the whole leg's. */
const JOINT_HIDDEN = { knee: LEN.thigh, ankle: LEN.thigh + LEN.shin } as const;

/**
 * The true order of the two legs at one joint (rig-c/pose#336): +1 the right leg's joint in front, −1 the left's, 0 tied.
 */
export function trueJointOrder(f: DepthFrame, joint: 'knee' | 'ankle'): -1 | 0 | 1 {
  const d = f.z[`r_${joint}`]! - f.z[`l_${joint}`]!;
  return Math.abs(d) < TIE * JOINT_HIDDEN[joint] ? 0 : d > 0 ? 1 : -1;
}

/** The cycle as a rig-pose-sequence/1 document, before clean. */
export function depthDoc(cycle: DepthFrame[], source: string): Record<string, unknown> {
  return poseSequenceDoc(cycle, source);
}

/** The three fixtures: the frontal run (3 strides), the frontal walk (2 strides) and the run seen from the side. */
export const FIXTURES = {
  run: () => depthCycle('run', 'front', 3),
  walk: () => depthCycle('walk', 'front', 2),
  side: () => depthCycle('run', 'side', 3),
} as const;

if (import.meta.main) {
  const out = process.argv[2];
  if (out === undefined) {
    process.stderr.write('make-depth.ts: give the folder to write run.json, walk.json and side.json into\n');
    process.exit(2);
  }
  mkdirSync(out, { recursive: true });
  for (const [name, make] of Object.entries(FIXTURES)) {
    const doc = depthDoc(make(), `examples/walk/make-depth.ts: ${name}, made in 3D from joint angles, no picture`);
    writeFileSync(join(out, `${name}.json`), `${JSON.stringify(doc)}\n`);
  }
  process.stdout.write(`wrote run.json, walk.json and side.json into ${out}\n`);
}
