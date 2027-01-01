import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import { LIMBS, type Motion, type Pt, SCALE, baseMap, poseDoc, positions, stickBones } from './gate-stick-fixture.ts';

export interface RefCase {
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
