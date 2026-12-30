import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readModel, type CompiledDocument } from '@rig-c/core/core';
import { Plate } from '@rig-c/core/plate';
import { clean } from '../src/clean.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { FPS, run as groundedRun, sequence as groundedSequence } from './flight-fixture.ts';

export const ROOT = join(import.meta.dir, '..');
export const CLI = join(ROOT, 'cli.ts');
export const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
export const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;
export const SLOW = 60_000;
const POSE_TRUNK = 100;
const SCALE = 150 / POSE_TRUNK;

type Pt = [number, number];

export const wrap = (d: number): number => {
  let x = d % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
};

export const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-gate-'));
  made.push(d);
  return d;
}

interface BoneSpec {
  name: string;
  parent?: string;
  x?: number;
  y?: number;
  rotation?: number;
  length?: number;
}

function stickBones(headY = 20): BoneSpec[] {
  return [
    { name: 'root' },
    { name: 'hip', parent: 'root', x: 0, y: 300 },
    { name: 'chest', parent: 'hip', x: 0, y: 75, rotation: 0 },
    { name: 'neck', parent: 'chest', x: 0, y: 75 },
    { name: 'sleeve_r0', parent: 'chest', x: -30, y: 65, rotation: -100, length: 70 },
    { name: 'sleeve_r1', parent: 'sleeve_r0', x: 70, y: 0, rotation: 0, length: 60 },
    { name: 'sleeve_l0', parent: 'chest', x: 30, y: 65, rotation: -80, length: 70 },
    { name: 'sleeve_l1', parent: 'sleeve_l0', x: 70, y: 0, rotation: 0, length: 60 },
    { name: 'leg_r0', parent: 'hip', x: -15, y: 0, rotation: -95, length: 80 },
    { name: 'leg_r1', parent: 'leg_r0', x: 80, y: 0, rotation: -10, length: 70 },
    { name: 'leg_l0', parent: 'hip', x: 15, y: 0, rotation: -85, length: 80 },
    { name: 'leg_l1', parent: 'leg_l0', x: 80, y: 0, rotation: 0, length: 70 },
    { name: 'head', parent: 'neck', x: 0, y: headY },
    { name: 'eye_r', parent: 'head', x: -6, y: 10 },
    { name: 'eye_l', parent: 'head', x: 6, y: 10 },
    { name: 'pitch_dial', parent: 'head', x: 0, y: 0 },
  ];
}

const LIMBS = ['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1', 'leg_r0', 'leg_r1', 'leg_l0', 'leg_l1'];

interface ChainSpec {
  name: string;
  bones: string[];
  joints: string[];
  aim?: string[];
  bend?: string;
  range?: Record<string, [number, number]>;
}

function baseChains(): ChainSpec[] {
  return [
    { name: 'trunk', bones: ['chest'], joints: ['mid_hip', 'neck'], aim: ['neck'] },
    {
      name: 'arm_r',
      bones: ['sleeve_r0', 'sleeve_r1'],
      joints: ['r_shoulder', 'r_elbow', 'r_wrist'],
      bend: 'free',
      range: { sleeve_r0: [-130, 50], sleeve_r1: [-175, 50] },
    },
    {
      name: 'arm_l',
      bones: ['sleeve_l0', 'sleeve_l1'],
      joints: ['l_shoulder', 'l_elbow', 'l_wrist'],
      bend: 'free',
      range: { sleeve_l0: [-50, 130], sleeve_l1: [-50, 175] },
    },
    { name: 'leg_r', bones: ['leg_r0', 'leg_r1'], joints: ['r_hip', 'r_knee', 'r_ankle'] },
    { name: 'leg_l', bones: ['leg_l0', 'leg_l1'], joints: ['l_hip', 'l_knee', 'l_ankle'], bend: 'free' },
    { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
  ];
}

export function baseMap(): Record<string, unknown> {
  return {
    spec: 'rig-pose-map/1',
    chains: baseChains(),
    translate: { bone: 'hip', joint: 'mid_hip', scale: { pose: ['mid_hip', 'neck'], rig: ['hip', 'neck'] } },
    face: {
      pitch: { bone: 'pitch_dial', range: [-25, 25] },
    },
  };
}

interface Motion {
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

const dir = (deg: number, len: number): Pt => [len * Math.cos(deg * RAD), -len * Math.sin(deg * RAD)];
export const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];

function positions(m: Motion, i: number): Record<string, Pt> {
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

type JointDoc = Record<string, unknown>;
type JointsDoc = Record<string, JointDoc>;

function poseDoc(m: Motion, edit?: (i: number, joints: JointsDoc) => void): string {
  const frames = Array.from({ length: m.n }, (_, i) => {
    const joints: JointsDoc = {};
    for (const [name, at] of Object.entries(positions(m, i))) joints[name] = { state: 'observed', at, score: 0.95 };
    edit?.(i, joints);
    return { t: i * m.dt, people: [{ id: 'a', joints }] };
  });
  const doc = {
    spec: 'rig-pose-sequence/1',
    space: { units: 'picture-px', origin: 'top-left', y: 'down' },
    width: 400,
    height: 600,
    source: 'synthetic, test/gate.test.ts',
    frames,
  };
  const seq = readPoseSequence(JSON.stringify(doc), 'fixture');
  const c = clean(seq, { loop: false, legs: 1, rest: 1 }, undefined, 'fixture');
  return writePoseSequence(c.seq);
}

interface RefCase {
  name: 'dancer' | 'second' | 'run';
  dir: string;
  rigDir: string;
  posePath: string;
  mapPath: string;
  outPath: string;
  buildDir: string;
  reportPath: string;
  args: string[];
  n: number;
  dt: number;
}

/**
 * Reference 1 (`dancer`): 36-frame multi-set gesture reference with:
 * - `K1_sym` (`symmetric: true`, frames 0..7),
 * - `K1 -> K2` bridge (frames 8..11) and `K2_hips` (frames 12..18),
 * - `K2 -> K3` entry bridge with `loShow` delay (frames 19..21) and `K3_sup` (`support: 'arm_l'`, frames 22..28),
 * - Extended hold gap (frames 29..31) back to `K2_hips` (frames 32..35),
 * - Head nod vertical excursions on frames 13..17 (clamped at ±2% of neck length) + `face.pitch` dial.
 */
export function setupDancerRef(rootDir: string): RefCase {
  const dir = join(rootDir, 'dancer');
  const rigDir = join(dir, 'rig');
  mkdirSync(join(rigDir, 'images'), { recursive: true });
  const plate = new Plate(20, 60);
  plate.rect(0, 0, 20, 60, [200, 80, 80, 255]);
  plate.writePng(join(rigDir, 'images', 'seg.png'));

  const N = 36;
  const DT = 1 / 24;
  const att = { image: 'seg.png', x: 30, y: 0, rotation: -90 };
  const slots: Array<Record<string, unknown>> = [
    { name: 'back_r0', bone: 'sleeve_r0', attachment: null },
    { name: 'back_r1', bone: 'sleeve_r1', attachment: null },
    { name: 'back_l0', bone: 'sleeve_l0', attachment: null },
    { name: 'back_l1', bone: 'sleeve_l1', attachment: null },
    { name: 'topwear', bone: 'chest', attachment: 'seg' },
    { name: 'skirt', bone: 'hip', attachment: 'skirt' },
    ...LIMBS.map((b) => ({ name: b, bone: b, attachment: 'seg' })),
  ];
  const skin: Record<string, Record<string, unknown>> = Object.fromEntries(
    LIMBS.map((b) => [b, { seg: { image: 'seg.png', x: 30, y: 0, rotation: 90 } }]),
  );
  skin.back_r0 = { k1_r0: att, k3_r0: att };
  skin.back_r1 = { k1_r1: att, k3_r1: att };
  skin.back_l0 = { k1_l0: att, k3_l0: att };
  skin.back_l1 = { k1_l1: att, k3_l1: att };
  skin.topwear = { seg: att, top_k1: att, top_k2: att, top_k3: att };
  skin.skirt = {
    skirt: {
      type: 'mesh',
      image: 'seg.png',
      uvs: [0, 0, 0, 1, 1, 1, 1, 0],
      triangles: [0, 1, 3, 1, 2, 3],
      weights: [
        [{ bone: 'hip', x: -15, y: 0, weight: 1 }],
        [{ bone: 'leg_r0', x: 40, y: 0, weight: 1 }],
        [{ bone: 'leg_l0', x: 40, y: 0, weight: 1 }],
        [{ bone: 'hip', x: 15, y: 0, weight: 1 }],
      ],
    },
  };
  skin.sleeve_r0 = { ...skin.sleeve_r0, k1_r0: att, k2_r0: att, k3_r0: att };
  skin.sleeve_r1 = { ...skin.sleeve_r1, k1_r1: att, k2_r1: att, k3_r1: att };
  skin.sleeve_l0 = { ...skin.sleeve_l0, k1_l0: att, k2_l0: att, k3_l0: att };
  skin.sleeve_l1 = { ...skin.sleeve_l1, k1_l1: att, k2_l1: att, k3_l1: att };

  writeFileSync(
    join(rigDir, 'rig.json'),
    JSON.stringify(
      {
        spec: 'rigc-rig/1',
        name: 'dancer_ref',
        images: 'images',
        skeleton: { width: 400, height: 600 },
        bones: stickBones(42),
        slots,
        skins: { default: skin },
      },
      null,
      2,
    ),
  );

  const baseM: Motion = {
    n: N,
    dt: DT,
    hip: () => [0, 0],
    trunk: () => 90,
    ru: () => 116,
    rf: () => 25,
    lu: () => 62,
    lf: () => 155,
    rt: () => -90,
    rs: () => -90,
    lt: () => -90,
    ls: () => -90,
  };
  const kp1 = positions({ ...baseM, n: 1, ru: () => 116, rf: () => 25, lu: () => 62, lf: () => 155 }, 0);
  const kp2 = positions({ ...baseM, n: 1, ru: () => -70, rf: () => -30, lu: () => -110, lf: () => -150 }, 0);
  const kp3 = positions({ ...baseM, n: 1, ru: () => 95, rf: () => 85, lu: () => -85, lf: () => -145 }, 0);

  const mSeq: Motion = {
    ...baseM,
    ru: (i) => {
      if (i <= 7) return 116;
      if (i === 8) return 90;
      if (i === 9) return 80;
      if (i === 10) return 50;
      if (i === 11) return -25;
      if (i <= 18) return -70;
      if (i === 19) return -40;
      if (i === 20) return -25;
      if (i === 21) return 45;
      if (i <= 28) return 95;
      if (i === 29) return -20;
      if (i === 30) return -35;
      if (i === 31) return -50;
      return -70;
    },
    rf: (i) => {
      if (i <= 7) return 25;
      if (i === 8) return 35;
      if (i === 9) return 35;
      if (i === 10) return 35;
      if (i === 11) return 10;
      if (i <= 18) return -30;
      if (i === 19) return -20;
      if (i === 20) return 0;
      if (i === 21) return 45;
      if (i <= 28) return 85;
      if (i === 29) return -5;
      if (i === 30) return -10;
      if (i === 31) return -20;
      return -30;
    },
    lu: (i) => {
      if (i <= 7) return 62;
      if (i === 8) return 45;
      if (i === 9) return 40;
      if (i === 10) return 10;
      if (i === 11) return -55;
      if (i <= 18) return -110;
      if (i === 19) return -106;
      if (i === 20) return -102;
      if (i === 21) return -92;
      if (i <= 28) return -85;
      if (i === 29) return -105;
      if (i === 30) return -108;
      return -110;
    },
    lf: (i) => {
      if (i <= 7) return 155;
      if (i === 8) return 145;
      if (i === 9) return 145;
      if (i === 10) return 145;
      if (i === 11) return -95;
      if (i <= 18) return -150;
      if (i === 19) return -149;
      if (i === 20) return -148;
      if (i === 21) return -146;
      if (i <= 28) return -145;
      if (i <= 31) return -135;
      return -150;
    },
  };

  const poseText = poseDoc(mSeq, (i, j) => {
    const nod = i >= 12 && i <= 18 ? 8.0 * Math.sin(((i - 12) / 6) * 2 * Math.PI) : 0;
    if (nod === 0) return;
    const dyPic = -nod / SCALE;
    const rEye = j.r_eye!.at as Pt;
    const lEye = j.l_eye!.at as Pt;
    const midEyeY = (rEye[1] + lEye[1]) / 2 + dyPic;
    const midEyeX = (rEye[0] + lEye[0]) / 2;
    j.r_eye = { state: 'observed', at: [rEye[0], rEye[1] + dyPic], score: 0.95 };
    j.l_eye = { state: 'observed', at: [lEye[0], lEye[1] + dyPic], score: 0.95 };
    j.r_ear = { state: 'observed', at: [midEyeX - 18, midEyeY], score: 0.95 };
    j.l_ear = { state: 'observed', at: [midEyeX + 18, midEyeY], score: 0.95 };
    j.nose = { state: 'observed', at: [midEyeX, midEyeY], score: 0.95 };
  });

  const mapDoc: Record<string, unknown> = {
    ...baseMap(),
    alternates: [
      {
        name: 'K1_sym',
        slots: { back_r0: 'k1_r0', back_r1: 'k1_r1', back_l0: 'k1_l0', back_l1: 'k1_l1', topwear: 'top_k1' },
        hides: ['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1'],
        chains: ['arm_r', 'arm_l'],
        pose: {
          r_shoulder: kp1.r_shoulder!,
          r_elbow: kp1.r_elbow!,
          r_wrist: kp1.r_wrist!,
          l_shoulder: kp1.l_shoulder!,
          l_elbow: kp1.l_elbow!,
          l_wrist: kp1.l_wrist!,
        },
        drawn: { sleeve_r0: 116, sleeve_r1: 25, sleeve_l0: 62, sleeve_l1: 155 },
        turn: { sleeve_r0: [-20, 20], sleeve_r1: [-20, 20], sleeve_l0: [-20, 20], sleeve_l1: [-20, 20] },
        symmetric: true,
      },
      {
        name: 'K2_hips',
        slots: { sleeve_r0: 'k2_r0', sleeve_r1: 'k2_r1', sleeve_l0: 'k2_l0', sleeve_l1: 'k2_l1', topwear: 'top_k2' },
        hides: ['back_r0', 'back_r1', 'back_l0', 'back_l1'],
        chains: ['arm_r', 'arm_l'],
        pose: {
          r_shoulder: kp2.r_shoulder!,
          r_elbow: kp2.r_elbow!,
          r_wrist: kp2.r_wrist!,
          l_shoulder: kp2.l_shoulder!,
          l_elbow: kp2.l_elbow!,
          l_wrist: kp2.l_wrist!,
        },
        drawn: { sleeve_r0: -70, sleeve_r1: -30, sleeve_l0: -110, sleeve_l1: -150 },
        turn: { sleeve_r0: [-5, 5], sleeve_r1: [-5, 5], sleeve_l0: [-5, 5], sleeve_l1: [-5, 5] },
      },
      {
        name: 'K3_sup',
        slots: { back_r0: 'k3_r0', back_r1: 'k3_r1', back_l0: 'k3_l0', back_l1: 'k3_l1', topwear: 'top_k3' },
        hides: ['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1'],
        chains: ['arm_r', 'arm_l'],
        pose: {
          r_shoulder: kp3.r_shoulder!,
          r_elbow: kp3.r_elbow!,
          r_wrist: kp3.r_wrist!,
          l_shoulder: kp3.l_shoulder!,
          l_elbow: kp3.l_elbow!,
          l_wrist: kp3.l_wrist!,
        },
        drawn: { sleeve_r0: 95, sleeve_r1: 85, sleeve_l0: -85, sleeve_l1: -145 },
        turn: { sleeve_r0: [-20, 20], sleeve_r1: [-20, 20], sleeve_l0: [-15, 15], sleeve_l1: [-15, 15] },
        support: 'arm_l',
      },
    ],
  };

  const posePath = join(dir, 'pose.json');
  const mapPath = join(dir, 'map.json');
  const outPath = join(dir, 'motion.json');
  const buildDir = join(dir, 'build');
  const reportPath = join(dir, 'report.json');
  writeFileSync(posePath, poseText);
  writeFileSync(mapPath, JSON.stringify(mapDoc, null, 2));

  return {
    name: 'dancer',
    dir,
    rigDir,
    posePath,
    mapPath,
    outPath,
    buildDir,
    reportPath,
    args: ['--bends', 'clamp', '--short', '0.35', '--raised-by-head', '--switch-min', '0.1'],
    n: N,
    dt: DT,
  };
}

/**
 * Reference 2 (`second`): 32-frame single-sheet continuous reference with large
 * 2D head-to-neck vertical excursions (clamped at ±2% of neck length, leaving a
 * ±11u residual on `head.translate.y`), continuous arm waves, and a `face.pitch`
 * dial. Exercises #205 on a second, non-switching rig.
 */
export function setupSecondRef(rootDir: string): RefCase {
  const dir = join(rootDir, 'second');
  const rigDir = join(dir, 'rig');
  mkdirSync(join(rigDir, 'images'), { recursive: true });
  const plate = new Plate(20, 60);
  plate.rect(0, 0, 20, 60, [80, 160, 200, 255]);
  plate.writePng(join(rigDir, 'images', 'seg.png'));

  const N = 32;
  const DT = 1 / 24;
  const slots: Array<Record<string, unknown>> = LIMBS.map((b) => ({ name: b, bone: b, attachment: 'seg' }));
  const skin: Record<string, Record<string, unknown>> = Object.fromEntries(
    LIMBS.map((b) => [b, { seg: { image: 'seg.png', x: 30, y: 0, rotation: 90 } }]),
  );

  writeFileSync(
    join(rigDir, 'rig.json'),
    JSON.stringify(
      {
        spec: 'rigc-rig/1',
        name: 'second_ref',
        images: 'images',
        skeleton: { width: 400, height: 600 },
        bones: stickBones(50),
        slots,
        skins: { default: skin },
      },
      null,
      2,
    ),
  );

  const mSeq: Motion = {
    n: N,
    dt: DT,
    hip: (i) => [2 * Math.sin((2 * Math.PI * i) / (N - 1)), 0],
    trunk: (i) => 90 + 4 * Math.sin((2 * Math.PI * i) / (N - 1)),
    ru: (i) => -95 + 10 * Math.sin((2 * Math.PI * i) / (N - 1)),
    rf: (i) => -75 + 12 * Math.sin((2 * Math.PI * i) / (N - 1)),
    lu: (i) => -85 - 10 * Math.sin((2 * Math.PI * i) / (N - 1)),
    lf: (i) => -105 - 12 * Math.sin((2 * Math.PI * i) / (N - 1)),
    rt: () => -90,
    rs: () => -90,
    lt: () => -90,
    ls: () => -90,
  };

  const poseText = poseDoc(mSeq, (i, j) => {
    j.r_ankle = { state: 'observed', at: [-20, 350], score: 0.95 };
    j.l_ankle = { state: 'observed', at: [20, 320], score: 0.95 };
    const nod = i < 6 ? 0 : 12.0 * Math.sin(((2 * i) / N) * 2 * Math.PI);
    const dyPic = -nod / SCALE;
    const rEye = j.r_eye!.at as Pt;
    const lEye = j.l_eye!.at as Pt;
    const midEyeY = (rEye[1] + lEye[1]) / 2 + dyPic;
    const midEyeX = (rEye[0] + lEye[0]) / 2;
    j.r_eye = { state: 'observed', at: [rEye[0], rEye[1] + dyPic], score: 0.95 };
    j.l_eye = { state: 'observed', at: [lEye[0], lEye[1] + dyPic], score: 0.95 };
    j.r_ear = { state: 'observed', at: [midEyeX - 18, midEyeY], score: 0.95 };
    j.l_ear = { state: 'observed', at: [midEyeX + 18, midEyeY], score: 0.95 };
    j.nose = { state: 'observed', at: [midEyeX, midEyeY], score: 0.95 };
  });

  const posePath = join(dir, 'pose.json');
  const mapPath = join(dir, 'map.json');
  const outPath = join(dir, 'motion.json');
  const buildDir = join(dir, 'build');
  const reportPath = join(dir, 'report.json');
  writeFileSync(posePath, poseText);
  writeFileSync(mapPath, JSON.stringify(baseMap(), null, 2));

  return {
    name: 'second',
    dir,
    rigDir,
    posePath,
    mapPath,
    outPath,
    buildDir,
    reportPath,
    args: ['--bends', 'clamp', '--short', '0.35'],
    n: N,
    dt: DT,
  };
}

/** #375: reuse #369's generated floor-carried run, not an exam solve. */
export function setupRunRef(rootDir: string): RefCase {
  const dir = join(rootDir, 'run');
  mkdirSync(dir, { recursive: true });
  const posePath = join(dir, 'pose.json');
  writeFileSync(posePath, groundedSequence());
  return {
    name: 'run', dir,
    rigDir: join(ROOT, 'examples', 'wave', 'rig'),
    mapPath: join(ROOT, 'examples', 'walk', 'map.json'),
    posePath, outPath: join(dir, 'motion.json'), buildDir: join(dir, 'build'),
    reportPath: join(dir, 'report.json'),
    // The frontal arm foreshortening needs the existing flip guard to satisfy
    // the standing 45°/frame continuity ceiling; no ceiling is relaxed.
    args: ['--plant-feet', '--stance', '0.07', '--leg-scale', '0.5,1.05', '--floor', '0', '--flip', '45'],
    n: groundedRun().length, dt: 1 / FPS,
  };
}

export interface TrackSpec {
  bone?: string;
  slot?: string;
  property: string;
  keys: Array<{ t: number; v: unknown; curve?: unknown }>;
}

export interface RefRunOutput {
  ref: RefCase;
  tracks: TrackSpec[];
  report: Record<string, unknown>;
  buildDoc: CompiledDocument;
}

export function runReference(ref: RefCase, cliPath = CLI): RefRunOutput {
  const res = spawnSync(
    'bun',
    [
      cliPath,
      'retarget',
      '--rig',
      ref.rigDir,
      '--pose',
      ref.posePath,
      '--map',
      ref.mapPath,
      '--name',
      'dance',
      '--out',
      ref.outPath,
      '--build',
      ref.buildDir,
      '--report',
      ref.reportPath,
      ...ref.args,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`retarget failed on ${ref.name} (exit ${res.status}):\n${res.stderr}`);
  }
  const motion = JSON.parse(readFileSync(ref.outPath, 'utf8')) as {
    animations: Record<string, { tracks: TrackSpec[] }>;
  };
  const report = JSON.parse(readFileSync(ref.reportPath, 'utf8')) as Record<string, unknown>;
  const buildDoc = readModel(readFileSync(join(ref.buildDir, 'skeleton.model.json'), 'utf8'));
  return {
    ref,
    tracks: motion.animations.dance!.tracks,
    report,
    buildDoc,
  };
}
