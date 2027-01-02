/**
 * `rig-pose pelvis` (rig-c/pose#288): the pelvis line read off the picture, per
 * frame, written into the sequence as its own track — `pelvisTilt` on every
 * frame and the sequence's `pelvisSource` (minor 1.1, `src/pose.ts`). It runs
 * before `clean`, which smooths the track as its own; `retarget` keys the map's
 * pelvis chain from it.
 *
 * A pose detector keeps little of a drawn pelvis tilt: on a frontal walk drawn
 * with the pelvis line in every key, its hips held 4.5° of a 30.5° swing. The
 * drawing has it, so the drawing is read. Two readers, on PNG frames (one per
 * sequence frame, read with rig-c's plate; no video), each placed by the hip
 * keypoints — where the hips are and which of them is the figure's right — but
 * not reading their angle:
 *
 * - `silhouette`: the straightest edge of the drawn figure across the hip span
 *   near the hips' height — an edge pixel is a figure pixel (one that differs
 *   from the background colour) beside a background pixel, so a drawn outline and
 *   a filled shape both have one. Every straight line within ±40° of level is
 *   scored by how many columns of the hip span (between the two hip keypoints)
 *   carry an edge pixel on it, over rows within one hip width of the hips; the
 *   best is fitted by least squares on its pixels.
 * - `waistband`: the top edge of a garment covering the hips — the colour at the
 *   hips' midpoint, where it is not the background's, and in each column of the
 *   hip span the first row from 1.5 hip widths above the hips where three pixels
 *   in a row carry it; the line fitted through those tops. The colour must hold
 *   (rig-c/pose#293): ≥ `HOLD` of the patch's pixels carry its median. A dithered
 *   or paletted garment does not hold pixel by pixel — its channels alternate
 *   between palette steps — so it is read through the mean of a 5×5 window,
 *   which does; hips on the band's top edge give a patch half garment, half
 *   ground, so the patch is tried below them (up to two patch radii), and the
 *   scan runs down to where the colour was found. The first patch that holds
 *   and is not the background is the garment; with none, the midpoint's median
 *   is read as it is.
 *   The line is fitted through the band's top edge (rig-c/pose#318): where a
 *   strip of the garment is too thin for the colour test (a waistband drawn as
 *   two ink lines), the tops step between the strip's lines, and each column
 *   is followed up to its topmost garment pixel; an edge that cuts across the
 *   band under it (a fold) is declined.
 *
 * The forearms are not read: pixels near the segments elbow → wrist (and the
 * hands) are masked, since a hanging arm passes the hips in a walk. A frame
 * either reader cannot read is declined with its reason and its tilt is null —
 * marked, not guessed; `retarget` keys the hip line there and says so.
 *
 * `--pelvis-keys` is the hand override, `rig-pose-pelvis-keys/1`: tilts at
 * frames (fractional ones too, #294), linear between them (the short way round)
 * and held outside them.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Plate } from '@rig-c/core/plate';
import { type Body18 } from './joints.ts';
import { personTrack, readPoseSequence, writePoseSequence, type Joint, type PoseSequence, type PelvisSource } from './pose.ts';
import { Problems } from './problems.ts';
import { pictureAngle } from './retarget.ts';
import { makeOutDirs, planOutDirs } from './outdir.ts';
import { type Pt, type RGB, type PelvisMode, PELVIS_MODES, FIGURE_DIFF, GARMENT_DIFF, HOLD, MIN_COVER, MAX_RMS, type Reading, type CueDetail, type Frame, diff, median, fitLine } from './pelvis-frame.ts';
import { toBandTop, notTheBand } from './pelvis-band.ts';
import { meanOf } from './pelvis-garment.ts';
import { belowCover } from './pelvis-cover.ts';
import { readPelvisKeys } from './pelvis-keys.ts';
import { describePictures, readPictures, swingOf } from './pelvis-pictures.ts';
import { pelvisRegion } from './pelvis-region.ts';
import { silhouette } from './pelvis-silhouette.ts';
import { withPelvis as attachTrack } from './pelvis-track.ts';

// Array.map skips holes and can consume inherited values. A decline is an explicit null.
export function withPelvis(seq: PoseSequence, person: string, tilt: ReadonlyArray<number | null>, source: PelvisSource): PoseSequence {
  const { frames } = seq;
  if (frames.length === 0) throw new Error('PELVIS_TRACK: got 0 frames, expected at least one');
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (!Object.hasOwn(frames, i) || frame == null) throw new Error(`PELVIS_TRACK: frame ${i} is missing, expected a sequence frame`);
    if (!Object.hasOwn(frame, 't') || !Number.isFinite(frame.t) || frame.t < 0 || (i > 0 && frame.t <= frames[i - 1]!.t)) {
      throw new Error(`PELVIS_TRACK: frame ${i} time is ${frame.t}, expected an explicit finite nonnegative time increasing with each frame`);
    }
    if (!Object.hasOwn(frame, 'people') || !Array.isArray(frame.people)) {
      throw new Error(`PELVIS_TRACK: frame ${i} has no people array, expected an explicit list even when empty`);
    }
    // The track filters by id. A hole can disappear or select an inherited person.
    for (const [j, q] of frame.people.entries()) {
      if (!Object.hasOwn(frame.people, j) || q == null || !Object.hasOwn(q, 'id') || typeof q.id !== 'string' || q.id === '') {
        throw new Error(`PELVIS_TRACK: frame ${i} people[${j}] needs an explicit person with a non-empty id`);
      }
    }
  }
  if (tilt.length !== frames.length) throw new Error(`PELVIS_TRACK: got ${tilt.length} tilts for ${frames.length} frames`);
  for (let i = 0; i < tilt.length; i++) {
    if (!Object.hasOwn(tilt, i)) {
      if (tilt[i] !== undefined) throw new Error(`PELVIS_TRACK: frame ${i} tilt is inherited, expected an explicit reading or null`);
      throw new Error(`PELVIS_TRACK: frame ${i} tilt is undefined, expected finite degrees or null`);
    }
    const value = tilt[i]!;
    if (value !== null && !Number.isFinite(value)) throw new Error(`PELVIS_TRACK: frame ${i} tilt is ${value}, expected finite degrees or null`);
    if (value !== null && (value <= -180 || value > 180)) throw new Error(`PELVIS_TRACK: frame ${i} tilt is ${value}, expected degrees in (-180, 180] or null`);
  }
  return attachTrack(seq, person, tilt, source);
}

export { PELVIS_MODES, type PelvisMode, PELVIS_KEYS_SPEC, FIGURE_DIFF, GARMENT_DIFF, HOLD, DITHER_RADIUS, MAX_TILT, MIN_COVER, MAX_RMS, ARM_RADIUS, MIN_SPAN, CLIMB_SPREAD, MAX_CLOTH, CUE_SPREAD, LEG_AT, LEAVE, type Reading, type CueTilts, type CueDetail } from './pelvis-frame.ts';
export { readPelvisKeys } from './pelvis-keys.ts';

/** The picture slope of a line, as the tilt: Spine degrees of the direction from the figure's right hip toward its left. */
function tiltOf(m: number, rHip: Pt, lHip: Pt): number {
  const d: Pt = lHip[0] >= rHip[0] ? [1, m] : [-1, -m];
  return pictureAngle([0, 0], d);
}

/** An in-frame midpoint alone cannot bound the area searched by a hip-width patch. */
function readingRegion(plate: Plate, joints: Partial<Record<Body18, Joint>>) {
  // pelvisRegion scans the border before fitting. Never sample past the pixel buffer.
  if (!Object.hasOwn(plate, 'width') || !Object.hasOwn(plate, 'height') || !Object.hasOwn(plate, 'data')) {
    return { kind: 'unreadable plate', why: `plate lacks its own width, height, or data fields; expected its own positive integer dimensions and four RGBA bytes per pixel` };
  }
  const { width, height, data } = plate;
  const bytes = width * height * 4;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0
      || !Number.isSafeInteger(bytes) || !(data instanceof Uint8Array) || data.length !== bytes) {
    return { kind: 'unreadable plate', why: `plate ${width}×${height} has ${data?.length ?? 'no'} bytes; expected its own positive integer dimensions and four RGBA bytes per pixel` };
  }
  const region = pelvisRegion(plate, joints);
  const diagonal = Math.hypot(plate.width, plate.height);
  if (region.kind !== undefined) return region;
  if (!(region.span <= diagonal)) {
    return { kind: 'hips outside the frame', why: `r_hip (${region.rHip}) and l_hip (${region.lHip}) give a span of ${region.span} px; the frame diagonal is ${diagonal.toFixed(1)} px` };
  }
  // A non-finite squared length makes the segment projection NaN and silently unmasks the arm.
  for (const [elbow, wrist] of [['r_elbow', 'r_wrist'], ['l_elbow', 'l_wrist']] as const) {
    const a = region.pt(elbow);
    const b = region.pt(wrist);
    if (a === null || b === null) continue;
    const length2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    if (!Number.isFinite(length2)) {
      return { kind: 'unreadable forearm', why: `${elbow} (${a}) to ${wrist} (${b}) gives squared length ${length2}; masking needs a finite segment` };
    }
  }
  return region;
}

/**
 * Read one frame. `joints` are in the frame's own pixels (a sequence's camera
 * already undone). Pure: the same plate and joints read the same tilt.
 */
export function readPelvis(plate: Plate, joints: Partial<Record<Body18, Joint>>, mode: PelvisMode): Reading {
  if (!PELVIS_MODES.includes(mode)) throw new Error(`PELVIS_MODE: got "${mode}", expected ${PELVIS_MODES.join(', ')}`);
  const region = readingRegion(plate, joints);
  if (region.kind !== undefined) return region;
  const { f, c, span, x0, x1, cols, rHip, lHip } = region;
  if (mode === 'silhouette') return silhouette(tiltOf, f, c, span, x0, x1, cols, rHip, lHip);
  if (mode === 'waistband') return waistband(f, c, span, x0, x1, cols, rHip, lHip);
  return belowCover(region, tiltOf, waistband).reading;
}

/**
 * rig-c/pose#342: the below-cover reading of one frame with every cue's figures and points, for a picture of it. Null when
 * the frame is declined before any cue is read (no hips, side-on, outside the frame); the reading is `readPelvis`'s.
 */
export function readBelowCover(plate: Plate, joints: Partial<Record<Body18, Joint>>): { reading: Reading; detail: CueDetail | null } {
  const region = readingRegion(plate, joints);
  if (region.kind !== undefined) return { reading: region, detail: null };
  return belowCover(region, tiltOf, waistband);
}

/** `out.fit`, when given, receives the edge read (rig-c/pose#342 looks at what lies above it). */
function waistband(f: Frame, c: Pt, span: number, x0: number, x1: number, cols: number, rHip: Pt, lHip: Pt, out?: { fit?: { m: number; q: number } }): Reading {
  // The garment's colour: the median over the unmasked pixels of a patch at the hips' midpoint (or below it), as they are or through the window mean.
  const r = Math.max(2, 0.3 * span);
  const r2 = r * r;
  const raw = (x: number, y: number): RGB | null => f.rgb(x, y);
  let meanFn: ((x: number, y: number) => RGB | null) | undefined;
  const getMean = () => (meanFn ??= meanOf(f));
  const patchAt = (cy: number, colour: (x: number, y: number) => RGB | null): { g: RGB; holds: boolean } | null => {
    const patch: RGB[] = [];
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const yLo = Math.max(0, Math.floor(cy - r));
    const yHi = Math.min(f.h - 1, Math.ceil(cy + r));
    const xLo = Math.max(0, Math.floor(c[0] - r));
    const xHi = Math.min(f.w - 1, Math.ceil(c[0] + r));
    for (let y = yLo; y <= yHi; y++) {
      const dy = y - cy;
      const dy2 = dy * dy;
      for (let x = xLo; x <= xHi; x++) {
        const dx = x - c[0];
        if (dx * dx + dy2 > r2 || f.masked(x, y)) continue;
        const p = colour(x, y);
        if (p !== null) {
          patch.push(p);
          rs.push(p[0]);
          gs.push(p[1]);
          bs.push(p[2]);
        }
      }
    }
    if (patch.length === 0) return null;
    const g: RGB = [median(rs), median(gs), median(bs)];
    let kept = 0;
    for (let i = 0; i < patch.length; i++) if (diff(patch[i]!, g) <= GARMENT_DIFF) kept++;
    return { g, holds: kept >= HOLD * patch.length };
  };
  const mid = patchAt(c[1], raw);
  if (mid === null) return { kind: 'hips behind a forearm', why: 'the hips\' midpoint is covered by a forearm; no garment colour to read' };
  // The first patch that holds and is not the background: at the midpoint, then one and two patch radii below; as they are, then through the window mean.
  let found: { g: RGB; below: number; isMean: boolean } | null = null;
  for (const below of [0, r, 2 * r]) {
    for (const isMean of [false, true]) {
      const pa = below === 0 && !isMean ? mid : patchAt(c[1] + below, isMean ? getMean() : raw);
      if (pa !== null && pa.holds && diff(pa.g, f.bg) > FIGURE_DIFF) {
        found = { g: pa.g, below, isMean };
        break;
      }
    }
    if (found !== null) break;
  }
  // None: the midpoint's median as it is.
  const g = found?.g ?? mid.g;
  const isMean = found?.isMean ?? false;
  const below = found?.below ?? 0;
  if (diff(g, f.bg) <= FIGURE_DIFF) return { kind: 'no garment over the hips', why: `the colour at the hips' midpoint (${g.map((v) => v.toFixed(0)).join(', ')}) is the background's (${f.bg.map((v) => v.toFixed(0)).join(', ')})` };
  const top = Math.max(0, Math.floor(c[1] - 1.5 * span));
  const bottom = Math.min(f.h - 1, Math.floor(c[1] + below));
  const colourAt = isMean ? getMean() : raw;
  const garment = (x: number, y: number) => {
    if (y >= f.h) return false;
    const p = colourAt(x, y);
    return p !== null && diff(p, g) <= GARMENT_DIFF;
  };
  const tops: Pt[] = [];
  let above = 0;
  for (let x = x0; x <= x1; x++) {
    for (let y = top; y <= bottom; y++) {
      // A forearm crossing the column is passed over; a top edge right under it is hidden by it, and the column is not read.
      if (f.masked(x, y)) continue;
      if (garment(x, y) && garment(x, y + 1) && garment(x, y + 2)) {
        if (y === top) above++;
        else if (!f.masked(x, y - 1)) tops.push([x, y]);
        break;
      }
    }
  }
  const raised = toBandTop(f, tops, g, top, colourAt);
  const share = tops.length / cols;
  if (share < MIN_COVER) {
    return above > cols / 2 ? { kind: 'garment above the band', why: `the garment runs above the band read (${above} of ${cols} columns carry its colour ${(1.5 * span).toFixed(0)} px above the hips); no waistband edge` } : { kind: 'waistband edge too short', why: `the garment's top edge is found in ${tops.length} of the ${cols} columns between the hips (${(100 * share).toFixed(0)}% < ${100 * MIN_COVER}%)` };
  }
  const fit = fitLine(tops);
  if (fit === null) return { kind: 'no line', why: 'the garment\'s top edge does not fit a line (fewer than three columns)' };
  if (fit.rms > MAX_RMS) return { kind: 'not a straight waistband', why: `the garment's top edge lies ${fit.rms.toFixed(2)} px from its line (root mean square > ${MAX_RMS}); not a straight waistband` };
  const angleDeg = Math.atan(fit.m) * (180 / Math.PI);
  if (Math.abs(angleDeg) > 45) return { kind: 'waistband too steep', why: `the garment's top edge runs ${angleDeg.toFixed(1)}° from level; a waistband is within 45°` };
  const off = notTheBand(f, fit, tops, top, colourAt);
  if (off !== null) return off;
  if (out !== undefined) out.fit = { m: fit.m, q: fit.q };
  return { tilt: tiltOf(fit.m, rHip, lHip), cover: share, rms: fit.rms, ...(isMean ? { mean: true as const } : {}), ...(below > 0 ? { below } : {}), ...(raised > 0 ? { raised } : {}) };
}

export interface PelvisArgs {
  pose: string;
  out: string;
  frames?: string;
  mode: PelvisMode;
  keys?: string;
  person?: string;
}

/** `rig-pose pelvis` end to end: read, refuse (all at once), read every frame, print, write. */
export function runPelvis(a: PelvisArgs, say: (l: string) => void): void {
  const seq = readPoseSequence(readFileSync(a.pose, 'utf8'), a.pose);
  const p = new Problems();
  if (seq.cleaned !== undefined) p.add('PELVIS_AFTER_CLEAN', `${a.pose} carries a "cleaned" record; rig-pose pelvis reads a sequence before clean, so that clean smooths the track it writes — run it on the sequence clean read`);
  const outDirs = planOutDirs([['--out', a.out]], p);
  if (seq.pelvisSource !== undefined) p.add('PELVIS_TRACK', `${a.pose} already carries a pelvis track (pelvisSource "${seq.pelvisSource}"); a sequence is read once — run rig-pose pelvis on the sequence without it`);
  p.throwIfAny();
  const track = personTrack(seq, a.person, a.pose);
  const person = a.person ?? [...new Set(seq.frames.flatMap((f) => f.people.map((q) => q.id)))].sort()[0]!;
  const n = seq.frames.length;
  if (a.keys !== undefined) {
    const tilt = readPelvisKeys(readFileSync(a.keys, 'utf8'), a.keys, n);
    say(`rig-pose pelvis: ${n} frame(s) of person "${person}" from ${a.pose}, from the hand keys in ${a.keys}`);
    say(`  PELVIS keys: linear between the keys (the short way round) and held outside them, on all ${n} frame(s); swing ${swingOf(tilt).toFixed(2)}° (Spine degrees, r_hip → l_hip)`);
    makeOutDirs(outDirs, say);
    writeFileSync(a.out, writePoseSequence(withPelvis(seq, person, tilt, 'keys')));
    say(`  wrote ${a.out} (pelvisSource "keys", rig-pose-sequence/1.1)`);
    return;
  }
  const pictures = readPictures(a, seq, track, p, readPelvis);
  const tilt = describePictures(a, person, n, pictures, say);
  makeOutDirs(outDirs, say);
  writeFileSync(a.out, writePoseSequence(withPelvis(seq, person, tilt, a.mode)));
  say(`  wrote ${a.out} (pelvisSource "${a.mode}", rig-pose-sequence/1.1)`);
}
