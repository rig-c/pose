import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';

// --- the stick rig ---------------------------------------------------------

export interface BoneSpec {
  name: string;
  parent?: string;
  x?: number;
  y?: number;
  rotation?: number;
  length?: number;
  scaleX?: number;
  inherit?: string;
}

/**
 * A stick figure the way @rig-c/parts turns one: the trunk bones at world 0°,
 * each limb link turned along its limb. Rest hinges: the right elbow bends
 * counter-clockwise (+20°), the left elbow clockwise (−20°), the right knee
 * clockwise (−10°); the left knee is straight.
 */
export function stickBones(): BoneSpec[] {
  return [
    { name: 'root' },
    { name: 'hip', parent: 'root', x: 0, y: 300 },
    { name: 'chest', parent: 'hip', x: 0, y: 75, rotation: 0 },
    { name: 'neck', parent: 'chest', x: 0, y: 75 },
    { name: 'sleeve_r0', parent: 'chest', x: -30, y: 65, rotation: -100, length: 70 },
    { name: 'sleeve_r1', parent: 'sleeve_r0', x: 70, y: 0, rotation: 20, length: 60 },
    { name: 'sleeve_l0', parent: 'chest', x: 30, y: 65, rotation: -80, length: 70 },
    { name: 'sleeve_l1', parent: 'sleeve_l0', x: 70, y: 0, rotation: -20, length: 60 },
    { name: 'leg_r0', parent: 'hip', x: -15, y: 0, rotation: -95, length: 80 },
    { name: 'leg_r1', parent: 'leg_r0', x: 80, y: 0, rotation: -10, length: 70 },
    { name: 'leg_l0', parent: 'hip', x: 15, y: 0, rotation: -85, length: 80 },
    { name: 'leg_l1', parent: 'leg_l0', x: 80, y: 0, rotation: 0, length: 70 },
  ];
}

export const LIMBS = ['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1', 'leg_r0', 'leg_r1', 'leg_l0', 'leg_l1'];

export interface RigOpts {
  /** Edit the bones before writing. */
  bones?: (b: BoneSpec[]) => BoneSpec[];
  /** Add a weighted mesh across the right elbow, in its own slot. */
  mesh?: boolean;
  /** Add a slot whose image file does not exist. */
  missingImage?: boolean;
  /** A motion.json to write beside rig.json. */
  motion?: Record<string, unknown>;
  /** More attachments, by slot then name, beside each slot's setup one. */
  extra?: Record<string, Record<string, Record<string, unknown>>>;
  /** More slots, after the limbs' (one with no `attachment` shows nothing at setup). */
  extraSlots?: Array<Record<string, unknown>>;
  /** A sets.json (`rig-parts-sets/1`) to write beside rig.json. */
  sets?: Record<string, unknown>;
  /** Optional constraints array for rig.json. */
  constraints?: Array<Record<string, unknown>>;
}

/** Write `<dir>/rig/rig.json` and its images; returns the rig directory. */
export function writeRig(dir: string, o: RigOpts = {}): string {
  const rigDir = join(dir, 'rig');
  mkdirSync(join(rigDir, 'images'), { recursive: true });
  const plate = new Plate(20, 60);
  plate.rect(0, 0, 20, 60, [200, 80, 80, 255]);
  plate.writePng(join(rigDir, 'images', 'seg.png'));
  const bones = (o.bones ?? ((b) => b))(stickBones());
  const slots: Array<Record<string, unknown>> = LIMBS.map((b) => ({ name: b, bone: b, attachment: 'seg' }));
  const skin: Record<string, Record<string, unknown>> = Object.fromEntries(LIMBS.map((b) => [b, { seg: { image: 'seg.png', x: 30, y: 0, rotation: 90 } }]));
  if (o.mesh === true) {
    slots.push({ name: 'arm_mesh', bone: 'sleeve_r0', attachment: 'arm_mesh' });
    const one = (bone: string, x: number, y: number) => [{ bone, x, y, weight: 1 }];
    const half = (y: number) => [
      { bone: 'sleeve_r0', x: 70, y, weight: 0.5 },
      { bone: 'sleeve_r1', x: 0, y, weight: 0.5 },
    ];
    skin.arm_mesh = {
      arm_mesh: {
        type: 'mesh',
        image: 'seg.png',
        // The outline, walked: upper arm (+), elbow (+), wrist (+), wrist (−), elbow (−), upper arm (−).
        uvs: [0, 0, 0, 0.5, 0, 1, 1, 1, 1, 0.5, 1, 0],
        triangles: [0, 1, 5, 1, 4, 5, 1, 2, 4, 2, 3, 4],
        weights: [one('sleeve_r0', 0, 10), half(10), one('sleeve_r1', 60, 10), one('sleeve_r1', 60, -10), half(-10), one('sleeve_r0', 0, -10)],
      },
    };
  }
  slots.push(...(o.extraSlots ?? []));
  for (const [slot, atts] of Object.entries(o.extra ?? {})) skin[slot] = { ...skin[slot], ...atts };
  if (o.missingImage === true) {
    slots.push({ name: 'ghost', bone: 'chest', attachment: 'ghost' });
    skin.ghost = { ghost: { image: 'ghost.png' } };
  }
  writeFileSync(join(rigDir, 'rig.json'), JSON.stringify({ spec: 'rigc-rig/1', name: 'stick', images: 'images', skeleton: { width: 400, height: 600 }, bones, slots, ...(o.constraints === undefined ? {} : { constraints: o.constraints }), skins: { default: skin } }, null, 2));
  if (o.motion !== undefined) writeFileSync(join(rigDir, 'motion.json'), JSON.stringify(o.motion, null, 2));
  if (o.sets !== undefined) writeFileSync(join(rigDir, 'sets.json'), JSON.stringify(o.sets, null, 2));
  return rigDir;
}

// --- the map ---------------------------------------------------------------

export interface ChainSpec {
  name: string;
  bones: string[];
  joints: string[];
  aim?: string[];
  bend?: string;
}
export function baseChains(): ChainSpec[] {
  return [
    { name: 'trunk', bones: ['chest'], joints: ['mid_hip', 'neck'], aim: ['neck'] },
    { name: 'arm_r', bones: ['sleeve_r0', 'sleeve_r1'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'] },
    { name: 'arm_l', bones: ['sleeve_l0', 'sleeve_l1'], joints: ['l_shoulder', 'l_elbow', 'l_wrist'] },
    { name: 'leg_r', bones: ['leg_r0', 'leg_r1'], joints: ['r_hip', 'r_knee', 'r_ankle'] },
    { name: 'leg_l', bones: ['leg_l0', 'leg_l1'], joints: ['l_hip', 'l_knee', 'l_ankle'], bend: 'free' },
  ];
}
export function baseMap(): Record<string, unknown> {
  return {
    spec: 'rig-pose-map/1',
    chains: baseChains(),
    translate: { bone: 'hip', joint: 'mid_hip', scale: { pose: ['mid_hip', 'neck'], rig: ['hip', 'neck'] } },
  };
}
