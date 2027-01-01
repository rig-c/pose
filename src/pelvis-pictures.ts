import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readPlate, type Plate } from '@rig-c/core/plate';
import type { personTrack, PoseSequence } from './pose.ts';
import type { Problems } from './problems.ts';
import { wrap } from './retarget.ts';
import type { PelvisMode, Reading } from './pelvis-frame.ts';
import { declinedRuns, viaNote } from './pelvis-track.ts';

type Track = ReturnType<typeof personTrack>;

/** Read the ordered PNGs, mapping each person's joints back into that picture's pixels. */
export function readPictures(
  a: { frames?: string; pose: string; mode: PelvisMode }, seq: PoseSequence, track: Track, p: Problems,
  readPelvis: (plate: Plate, joints: Track[number], mode: PelvisMode) => Reading,
) {
  const n = seq.frames.length;
  const dir = a.frames!;
  const files = readdirSync(dir).filter((f) => /\.png$/i.test(f) && statSync(join(dir, f)).isFile()).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  if (files.length !== n) p.add('PELVIS_FRAMES', `--frames ${dir} holds ${files.length} PNG file(s) and ${a.pose} ${n} frame(s); the frames are read one PNG per sequence frame, in file-name order`);
  p.throwIfAny();
  const readings: Reading[] = files.map((file, i) => {
    const path = join(dir, file);
    let plate: Plate;
    try {
      plate = readPlate(path);
    } catch (e) {
      p.add('PELVIS_FRAME', `${path} (frame ${i}): ${(e as Error).message}`);
      return { kind: 'unreadable', why: 'unreadable' };
    }
    if (plate.width !== seq.width || plate.height !== seq.height) {
      p.add('PELVIS_FRAME', `${path} (frame ${i}) is ${plate.width}×${plate.height} and the sequence's picture ${seq.width}×${seq.height}; the joints are in the frames' pixels`);
      return { kind: 'size', why: 'size' };
    }
    // A sequence with a camera carries joints normalised to frame 0's: back into this frame's pixels, p = s·p′ + t.
    const cam = seq.camera?.[i];
    const joints = cam === undefined ? track[i]! : Object.fromEntries(Object.entries(track[i]!).map(([k, j]) => [k, j.at === undefined ? j : { ...j, at: [cam.s * j.at[0] + cam.tx, cam.s * j.at[1] + cam.ty] }]));
    return readPelvis(plate, joints, a.mode);
  });
  p.throwIfAny();
  return { dir, files, readings };
}

export function swingOf(vs: number[]) {
  if (vs.length === 0) return 0;
  const first = vs[0]!;
  const about = vs.map((v) => first + wrap(v - first));
  return Math.max(...about) - Math.min(...about);
}

/** Report all cues and declines before the sequence is written. */
export function describePictures(
  a: { pose: string; mode: PelvisMode }, person: string, n: number,
  pictures: ReturnType<typeof readPictures>, say: (l: string) => void,
) {
  const { dir, files, readings } = pictures;
  const tilt = readings.map((r) => ('tilt' in r ? r.tilt : null));
  const read = tilt.filter((v): v is number => v !== null);
  say(`rig-pose pelvis: ${n} frame(s) of person "${person}" from ${a.pose}, read by ${a.mode} off ${dir} (${files.length} PNG)`);
  if (a.mode === 'below-cover') {
    // rig-c/pose#342: every frame's cues, read or not, so a decline or a reading can be checked cue by cue.
    const fmt = (v: number | 'covered' | null) => (v === null ? 'not read' : v === 'covered' ? 'covered' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}°`);
    readings.forEach((r, i) => {
      if (!('tilt' in r) || r.cues === undefined) return;
      // The hips stay out of the vote; their sign is printed beside the fit, and an opposite sign is warned.
      const sign = (v: number) => (Math.abs(v) < 0.5 ? '0' : v > 0 ? '+' : '−');
      say(`  CUES frame ${i}: hem ${fmt(r.cues.hem)}, roots ${fmt(r.cues.roots)}, band ${fmt(r.cues.band)}, hips ${fmt(r.cues.hips)} (not fitted) → ${fmt(r.tilt)}; hips sign ${sign(r.cues.hips)}, fit sign ${sign(r.tilt)}`);
      if (sign(r.cues.hips) !== '0' && sign(r.tilt) !== '0' && sign(r.cues.hips) !== sign(r.tilt)) say(`  HIPS-SIGN frame ${i}: the hip keypoints tilt ${fmt(r.cues.hips)}, opposite the fit's ${fmt(r.tilt)} (the hips are not fitted)`);
    });
  }
  for (const d of declinedRuns(readings)) say(`  DECLINED frame${d.from === d.to ? ` ${d.from}` : `s ${d.from}–${d.to}`} (${d.to - d.from + 1}): ${d.kind} — ${d.same ? d.why : `frame ${d.from}: ${d.why}; the figures differ frame to frame`}`);
  if (read.length > 0) {
    const covers = readings.flatMap((r) => ('tilt' in r ? [r.cover] : []));
    const rms = readings.flatMap((r) => ('tilt' in r ? [r.rms] : []));
    say(`  PELVIS ${a.mode} read ${read.length} of ${n} frame(s), ${n - read.length} declined (null: marked, not guessed); swing ${swingOf(read).toFixed(2)}° over the frames read (Spine degrees, r_hip → l_hip); cover ${(100 * Math.min(...covers)).toFixed(0)}–${(100 * Math.max(...covers)).toFixed(0)}% of the hip span, fit within ${Math.max(...rms).toFixed(2)} px${viaNote(readings)}`);
  } else {
    say(`  PELVIS ${a.mode} read none of the ${n} frame(s) (every frame null: marked, not guessed); retarget keys the hip line and its PELVIS line says so`);
  }
  return tilt;
}
