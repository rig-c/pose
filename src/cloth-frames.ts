import type { Plate } from '@rig-c/core/plate';
import { basename } from 'node:path';
import { Problems } from './problems.ts';
import type { Pt, ClothPlant, ClothTrackDocument, ClothSwingWindow, RawFrame } from './cloth-types.ts';
import type { ClothWindow } from './compare.ts';
import { median } from './compare.ts';
import type { Hold } from './retarget.ts';
import { wrap } from './retarget.ts';
import { DEG, buildClothTrack } from './cloth-track.ts';
import { measureSkirtPlate } from './cloth-geometry.ts';
import type { PoseSequence } from './pose.ts';
import { personTrack } from './pose.ts';

/**
 * Hold a joint's missing/unplaced frames in camera-normalised space from the nearest good frame
 * (last good, or first good before it), recording each held span, then apply each frame's own camera transform.
 */
function holdJointTrack(
  seq: PoseSequence,
  track: ReturnType<typeof personTrack>,
  joint: 'r_hip' | 'l_hip',
): { at: Pt[]; holds: Hold[] } | null {
  const raw: Array<Pt | string> = track.map((joints) => {
    const j = joints[joint];
    if (j === undefined || j.state === 'missing') return 'missing';
    if (j.at === undefined) return `${j.state} without a position`;
    return [j.at[0], j.at[1]];
  });
  const firstGood = raw.findIndex((x): x is Pt => typeof x !== 'string');
  if (firstGood < 0) return null;
  let last = firstGood;
  let span: Hold | null = null;
  const holds: Hold[] = [];
  const normAt: Pt[] = [];
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]!;
    if (typeof v !== 'string') {
      normAt.push(v);
      last = i;
      span = null;
      continue;
    }
    normAt.push(raw[last]! as Pt);
    if (span !== null && span.source === last && span.why === v) span.to = i;
    else {
      span = { point: joint, from: i, to: i, source: last, why: v };
      holds.push(span);
    }
  }
  const at: Pt[] = normAt.map((pt, i) => {
    const cam = seq.camera?.[i];
    return cam === undefined ? [pt[0], pt[1]] : [cam.s * pt[0] + cam.tx, cam.s * pt[1] + cam.ty];
  });
  return { at, holds };
}

/** Measure a cloth track from isolated skirt PNG frames and a pose sequence (Mode 2). */
export function measureFramesCloth(
  plates: ReadonlyArray<{ name: string; plate: Plate }>,
  seq: PoseSequence,
  poseWhere: string,
  framesWhere: string,
  opts: { person?: string; alphaMin: number; windows?: readonly ClothWindow[]; plant?: ClothPlant },
): { doc: ClothTrackDocument; windows: ClothSwingWindow[]; holds: Hold[] } {
  const p = new Problems();
  const track = personTrack(seq, opts.person, poseWhere);
  const n = seq.frames.length;
  if (plates.length !== n) {
    p.add('CLOTH_FRAMES', `--frames ${framesWhere} holds ${plates.length} PNG file(s) and ${poseWhere} ${n} frame(s); the frames are read one PNG per sequence frame, in file-name order`);
    p.throwIfAny();
  }
  const rHips = holdJointTrack(seq, track, 'r_hip');
  const lHips = holdJointTrack(seq, track, 'l_hip');
  if (rHips === null || lHips === null) {
    p.add('CLOTH_HIP', `${poseWhere}: ${rHips === null && lHips === null ? '"r_hip" and "l_hip" have positions' : rHips === null ? '"r_hip" has a position' : '"l_hip" has a position'} on no frame`);
    p.throwIfAny();
  }
  const holds: Hold[] = [...rHips!.holds, ...lHips!.holds];

  const rawFrames: RawFrame[] = [];
  plates.forEach(({ name, plate }, i) => {
    const t = seq.frames[i]!.t;
    if (plate.width !== seq.width || plate.height !== seq.height) {
      p.add('CLOTH_FRAMES', `${name} (frame ${i}) is ${plate.width}×${plate.height} and ${poseWhere} is ${seq.width}×${seq.height}; the joints are in the frames' pixels`);
      return;
    }
    const m = measureSkirtPlate(plate, opts.alphaMin, opts.plant?.half);
    if (m === null) {
      p.add('CLOTH_EMPTY_FRAME', `${name} (frame ${i}, t=${t.toFixed(3)}s) has no pixel with alpha ≥ ${opts.alphaMin} (or colour distance ≥ ${opts.alphaMin} from an opaque border background)`);
      return;
    }
    const rHip = rHips!.at[i]!;
    const lHip = lHips!.at[i]!;
    const hipX = 0.5 * (rHip[0] + lHip[0]);
    const hipY = 0.5 * (rHip[1] + lHip[1]);
    const hipW = Math.hypot(lHip[0] - rHip[0], lHip[1] - rHip[1]);
    const tiltDeg = wrap(Math.atan2(-(lHip[1] - rHip[1]), lHip[0] - rHip[0]) * DEG);
    rawFrames.push({
      i,
      t,
      hipX,
      hipY,
      hipW,
      tiltDeg,
      hemL: m.hemL,
      hemR: m.hemR,
      hemLY: m.hemLY,
      hemRY: m.hemRY,
      hemBandCx: m.hemBandCx,
      skirtCx: m.skirtCx,
      skirtTop: m.skirtTop,
      skirtBottom: m.skirtBottom,
    });
  });
  p.throwIfAny();

  const times = seq.frames.map((f) => f.t);
  const dts = times.slice(1).map((t, i) => t - times[i]!);
  const fps = dts.length === 0 ? 24 : Number((1 / median(dts)).toFixed(3));

  const built = buildClothTrack(
    rawFrames,
    {
      subject: basename(framesWhere),
      method: `png-alpha-silhouette(alpha>=${opts.alphaMin})`,
      source: framesWhere,
      fps,
      unit: 'picture px',
    },
    opts.windows,
    p,
    opts.plant,
  );
  return { ...built, holds };
}
