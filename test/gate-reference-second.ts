import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import type { RefCase } from './gate-reference-fixture.ts';
import { LIMBS, type Motion, type Pt, SCALE, baseMap, poseDoc, stickBones } from './gate-stick-fixture.ts';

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
