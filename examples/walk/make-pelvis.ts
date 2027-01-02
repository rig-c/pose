/**
 * The walk with a drawn pelvis tilt (rig-c/pose#288): line-art PNG frames of the
 * walk's figure, drawn with rig-c's plate, beside the sequence a pose detector
 * would give of them — hips that keep only a share of the tilt.
 *
 * Every frame is drawn from formulae (no randomness, no clock): the same call
 * writes the same bytes.
 *
 *   bun examples/walk/make-pelvis.ts <out-dir> [drawn|covered|masked|dithered|dithered-edge|dithered-fold|dithered-strip|sweater|sweater-thigh]
 *
 * writes <out-dir>/frames/f00.png … f23.png and <out-dir>/pose.json (before
 * clean); the test (test/pelvis.test.ts) writes them into a temporary folder.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addAll, dir, type Pt } from './geometry.ts';
import { walkCycle, walkDoc, type WalkFrame } from './make-walk.ts';
import {
  BAND_TOP,
  bandTilt,
  dither216,
  drawFrame,
  FOLD_TURN,
  hasFold,
  hasThigh,
  PALETTE_STEP,
  pelvisTilt,
  RAISED_KNEE,
  VARIANTS,
  type Variant,
} from './pelvis-draw.ts';

export {
  bandTilt,
  dither216,
  drawFrame,
  FOLD_TURN,
  hasFold,
  hasThigh,
  PALETTE_STEP,
  pelvisTilt,
  VARIANTS,
  type Variant,
};

/** The share of the drawn tilt the hip keypoints keep: a detector's damped hip line. */
export const HIP_GAIN = 0.15;

/** The fold's edge in `dithered-fold` (Spine degrees), or null on a frame without the fold. */
export const foldTilt = (f: WalkFrame): number | null => (hasFold(f.phi) ? bandTilt(f.phi) + FOLD_TURN : null);

/** The cycle with the tilt drawn and the hips damped. */
export const tiltedCycle = (): WalkFrame[] => walkCycle({ tilt: pelvisTilt, hipGain: HIP_GAIN });

/** The waistband's top edge above mid_hip: the band's top line passes through this point (px, y down). */
export const bandEdgeMid = (f: WalkFrame): Pt => addAll(f.drawn.midHip, dir(bandTilt(f.phi) + 90, BAND_TOP));

/** The cycle a variant's sequence is written from: for `dithered-edge`, the hip keypoints moved so their midpoint lies on the band's top edge. */
export function variantCycle(variant: Variant): WalkFrame[] {
  const cycle = tiltedCycle();
  if (variant === 'sweater-thigh') {
    return cycle.map((f) => (hasThigh(f.phi) ? { ...f, joints: { ...f.joints, l_knee: addAll(f.drawn.lHip, RAISED_KNEE) } } : f));
  }
  if (variant !== 'dithered-edge') return cycle;
  return cycle.map((f) => {
    const [ex, ey] = bandEdgeMid(f);
    const [mx, my] = f.drawn.midHip;
    const up = (p: Pt): Pt => [p[0] + ex - mx, p[1] + ey - my];
    return { ...f, joints: { ...f.joints, r_hip: up(f.joints.r_hip!), l_hip: up(f.joints.l_hip!) } };
  });
}

/** Write a variant's frames and its sequence (before clean) into `dir`; returns their paths. */
export function writePelvisFixture(dirPath: string, variant: Variant): { frames: string; pose: string } {
  const cycle = variantCycle(variant);
  const frames = join(dirPath, 'frames');
  mkdirSync(frames, { recursive: true });
  cycle.forEach((f, i) => drawFrame(f, variant).writePng(join(frames, `f${String(i).padStart(2, '0')}.png`)));
  const pose = join(dirPath, 'pose.json');
  writeFileSync(pose, `${JSON.stringify(walkDoc(cycle, `examples/walk/make-pelvis.ts: the walk with a drawn pelvis tilt (−15·sin φ), its hip keypoints keeping ${HIP_GAIN} of it (${variant})`), null, 2)}\n`);
  return { frames, pose };
}

if (import.meta.main) {
  const [out, v = 'drawn'] = process.argv.slice(2);
  if (out === undefined || !(VARIANTS as readonly string[]).includes(v)) {
    process.stderr.write(`usage: bun examples/walk/make-pelvis.ts <out-dir> [${VARIANTS.join('|')}]\n`);
    process.exit(2);
  }
  const w = writePelvisFixture(out, v as Variant);
  process.stdout.write(`wrote ${w.frames} (24 PNG) and ${w.pose}\n`);
}
