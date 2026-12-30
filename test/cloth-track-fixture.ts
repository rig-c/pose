import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import { type SkirtPhysicsLinkParams } from '../src/cloth.ts';
import { ROOT, OMEGA, makePoseForHip } from './cloth-fixture.ts';

/**
 * Build a 3-chain × 3-link skirt rig (`bottomwear` slot, `skirt_r0..2`, `skirt_c0..2`, `skirt_l0..2`)
 * with `rig/rig.json` and `rig/motion.json` (containing an `idle` animation so multi-animation emission is tested).
 */
export function makeThreeLinkSkirtRig(
  dir: string,
  entry: { root: SkirtPhysicsLinkParams; lower: SkirtPhysicsLinkParams },
  opts?: { pinchMiddleRow?: boolean; includeConstraints?: boolean; withHairPhysics?: boolean },
): { rigDir: string; rigPath: string; mapPath: string } {
  const rigDir = join(dir, 'rig');
  mkdirSync(join(rigDir, 'images'), { recursive: true });
  const img = new Plate(80, 80);
  img.rect(0, 0, 80, 80, [210, 80, 100, 255]);
  img.writePng(join(rigDir, 'images', 'bottomwear.png'));

  const waveRig = JSON.parse(readFileSync(join(ROOT, 'examples', 'wave', 'rig', 'rig.json'), 'utf8')) as {
    bones: Array<Record<string, unknown>>;
  };
  const cols = [
    { prefix: 'skirt_r', x: -12 },
    { prefix: 'skirt_c', x: 0 },
    { prefix: 'skirt_l', x: 12 },
  ] as const;
  const linkLen = 20;
  const skirtBones: Array<Record<string, unknown>> = [];
  for (const col of cols) {
    skirtBones.push({ name: `${col.prefix}0`, parent: 'hip', x: col.x, y: 0, rotation: -90, length: linkLen });
    skirtBones.push({ name: `${col.prefix}1`, parent: `${col.prefix}0`, x: linkLen, y: 0, rotation: 0, length: linkLen });
    skirtBones.push({ name: `${col.prefix}2`, parent: `${col.prefix}1`, x: linkLen, y: 0, rotation: 0, length: linkLen });
  }
  const hairBones: Array<Record<string, unknown>> = opts?.withHairPhysics
    ? [
        { name: 'hair_0', parent: 'head', x: 0, y: 10, rotation: -90, length: linkLen },
        { name: 'hair_1', parent: 'hair_0', x: linkLen, y: 0, rotation: 0, length: linkLen },
      ]
    : [];
  const bones = [...waveRig.bones, ...skirtBones, ...hairBones];
  const slots = [{ name: 'bottomwear', bone: 'hip', attachment: 'bottomwear' }];

  // 4 rows (r = 0..3 at y_down = 0, 20, 40, 60) x 3 columns (c = 0..2 at x = -12, 0, +12):
  // When `pinchMiddleRow` is set (for fold plant tests), row 2 column 1 sits just 0.4 units right of column 0
  // so moderate intra-chain shear between link 0 and link 1 flips triangle orientation.
  const uvsGrid: Array<[number, number]> = [];
  const weightsGrid: Array<Array<{ bone: string; x: number; y: number; weight: number }>> = [];
  for (let r = 0; r <= 3; r++) {
    for (let c = 0; c < 3; c++) {
      const col = cols[c]!;
      const flare = 1 + 0.15 * r;
      const worldX = opts?.pinchMiddleRow && r === 2 && c === 1 ? cols[0]!.x * flare + 3.0 : col.x * flare;
      const dxFromCol = worldX - col.x;
      uvsGrid.push([c / 2, r / 3]);
      if (r === 0) {
        weightsGrid.push([{ bone: 'hip', x: worldX, y: 0, weight: 1 }]);
      } else {
        // In `skirt_*` local space (rotation -90°: local +x is world -y (down), local +y is world +x (right))
        weightsGrid.push([{ bone: `${col.prefix}${r - 1}`, x: linkLen, y: dxFromCol, weight: 1 }]);
      }
    }
  }
  // Spine requires hull boundary vertices first (`[0, 1, 2, 5, 8, 11, 10, 9, 6, 3]`), followed by interior vertices (`[4, 7]`).
  const order = [0, 1, 2, 5, 8, 11, 10, 9, 6, 3, 4, 7];
  const newIdx = new Map<number, number>(order.map((oldIdx, idx) => [oldIdx, idx]));
  const uvs = order.flatMap((oldIdx) => uvsGrid[oldIdx]!);
  const weights = order.map((oldIdx) => weightsGrid[oldIdx]!);
  const triangles: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 2; c++) {
      const v00 = newIdx.get(r * 3 + c)!;
      const v01 = newIdx.get(r * 3 + (c + 1))!;
      const v10 = newIdx.get((r + 1) * 3 + c)!;
      const v11 = newIdx.get((r + 1) * 3 + (c + 1))!;
      triangles.push(v00, v10, v11, v00, v11, v01);
    }
  }

  const constraints: Array<Record<string, unknown>> = [];
  if (opts?.includeConstraints !== false) {
    for (const col of cols) {
      for (let k = 0; k < 3; k++) {
        const p = k === 0 ? entry.root : entry.lower;
        constraints.push({
          type: 'physics',
          name: `${col.prefix}${k}_phys`,
          bone: `${col.prefix}${k}`,
          rotate: 1,
          inertia: p.inertia,
          strength: p.strength,
          damping: p.damping,
          mass: p.mass,
          mix: p.mix,
        });
      }
    }
    if (opts?.withHairPhysics) {
      for (const bone of ['hair_0', 'hair_1'] as const) {
        constraints.push({
          type: 'physics',
          name: `${bone}_phys`,
          bone,
          rotate: 1,
          inertia: 0.4,
          strength: 180,
          damping: 0.96,
          mass: 1,
          mix: 0.8,
        });
      }
    }
  }

  const rigPath = join(rigDir, 'rig.json');
  writeFileSync(
    rigPath,
    JSON.stringify(
      {
        spec: 'rigc-rig/1',
        name: 'wave-skirt3',
        images: 'images',
        skeleton: { width: 400, height: 600 },
        bones,
        slots,
        skins: {
          default: {
            bottomwear: {
              bottomwear: {
                type: 'mesh',
                image: 'bottomwear.png',
                uvs,
                triangles,
                weights,
              },
            },
          },
        },
        ...(constraints.length > 0 ? { constraints } : {}),
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(rigDir, 'motion.json'),
    JSON.stringify(
      {
        spec: 'rigc-motion/1',
        archetype: 'wave-skirt3',
        cut: 'wave-skirt3',
        easings: {},
        animations: {
          idle: {
            duration: 1.0,
            tracks: [
              {
                bone: 'head',
                property: 'scale',
                keys: [
                  { t: 0, v: [1, 1] },
                  { t: 1.0, v: [1, 1] },
                ],
              },
              ...(opts?.withHairPhysics
                ? [
                    {
                      physics: 'hair_0_phys',
                      property: 'inertia',
                      keys: [{ t: 0, v: [0.42] }],
                    },
                    {
                      physics: 'hair_1_phys',
                      property: 'strength',
                      keys: [
                        { t: 0, v: [185] },
                        { t: 1.0, v: [195] },
                      ],
                    },
                  ]
                : []),
            ],
          },
        },
      },
      null,
      2,
    ),
  );
  const mapPath = join(dir, 'map.json');
  writeFileSync(mapPath, readFileSync(join(ROOT, 'examples', 'wave', 'map.json'), 'utf8'));
  return { rigDir, rigPath, mapPath };
}

export const FIT_FRAMES = 169; // 7.0 s at 24 fps -> 169 frames (0..168), covering windows A (0.5-3.5s) and B (3.6-6.6s)
export const FIT_WINDOWS = '0.5-3.5,3.6-6.6';

export function makeSwayPoseFile(dir: string): string {
  // Amplitude 18 px across both Window A (0.5-3.5s) and Window B (3.6-6.6s), well above the 0.2 hip-width stroke threshold.
  const poseText = makePoseForHip((i) => 18 * Math.sin(OMEGA * i), FIT_FRAMES);
  const posePath = join(dir, 'sway.pose.json');
  writeFileSync(posePath, poseText);
  return posePath;
}
