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
import { personTrack, readPoseSequence, writePoseSequence, type Joint } from './pose.ts';
import { Problems } from './problems.ts';
import { pictureAngle, wrap } from './retarget.ts';
import { makeOutDirs, planOutDirs } from './outdir.ts';
import { type Pt, type RGB, type PelvisMode, PELVIS_MODES, FIGURE_DIFF, GARMENT_DIFF, HOLD, DITHER_RADIUS, MIN_COVER, MAX_RMS, CUE_SPREAD, type Reading, type CueTilts, type CueDetail, type Frame, diff, median, fitLine } from './pelvis-frame.ts';
import { toBandTop, notTheBand } from './pelvis-band.ts';
import { meanOf, readGarment, hemPoints, thighRoots } from './pelvis-garment.ts';
import { readPelvisKeys } from './pelvis-keys.ts';
import { describePictures, readPictures, swingOf } from './pelvis-pictures.ts';
import { pelvisRegion } from './pelvis-region.ts';
import { silhouette } from './pelvis-silhouette.ts';
import { withPelvis } from './pelvis-track.ts';

export { withPelvis } from './pelvis-track.ts';
export { PELVIS_MODES, type PelvisMode, PELVIS_KEYS_SPEC, FIGURE_DIFF, GARMENT_DIFF, HOLD, DITHER_RADIUS, MAX_TILT, MIN_COVER, MAX_RMS, ARM_RADIUS, MIN_SPAN, CLIMB_SPREAD, MAX_CLOTH, CUE_SPREAD, LEG_AT, LEAVE, type Reading, type CueTilts, type CueDetail } from './pelvis-frame.ts';
export { readPelvisKeys } from './pelvis-keys.ts';

/** The picture slope of a line, as the tilt: Spine degrees of the direction from the figure's right hip toward its left. */
function tiltOf(m: number, rHip: Pt, lHip: Pt): number {
  const d: Pt = lHip[0] >= rHip[0] ? [1, m] : [-1, -m];
  return pictureAngle([0, 0], d);
}

/** An in-frame midpoint alone cannot bound the area searched by a hip-width patch. */
function readingRegion(plate: Plate, joints: Partial<Record<Body18, Joint>>) {
  const region = pelvisRegion(plate, joints);
  const diagonal = Math.hypot(plate.width, plate.height);
  if (region.kind === undefined && !(region.span <= diagonal)) {
    return { kind: 'hips outside the frame', why: `r_hip (${region.rHip}) and l_hip (${region.lHip}) give a span of ${region.span} px; the frame diagonal is ${diagonal.toFixed(1)} px` };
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
  const { f, c, span, x0, x1, cols, rHip, lHip, pt } = region;
  if (mode === 'silhouette') return silhouette(tiltOf, f, c, span, x0, x1, cols, rHip, lHip);
  if (mode === 'waistband') return waistband(f, c, span, x0, x1, cols, rHip, lHip);
  return belowCover(f, c, span, x0, x1, cols, rHip, lHip, pt).reading;
}

/**
 * rig-c/pose#342: the below-cover reading of one frame with every cue's figures and points, for a picture of it. Null when
 * the frame is declined before any cue is read (no hips, side-on, outside the frame); the reading is `readPelvis`'s.
 */
export function readBelowCover(plate: Plate, joints: Partial<Record<Body18, Joint>>): { reading: Reading; detail: CueDetail | null } {
  const region = readingRegion(plate, joints);
  if (region.kind !== undefined) return { reading: region, detail: null };
  const { f, c, span, x0, x1, cols, rHip, lHip, pt } = region;
  return belowCover(f, c, span, x0, x1, cols, rHip, lHip, pt);
}

/** `out.fit`, when given, receives the edge read (rig-c/pose#342 looks at what lies above it). */
function waistband(f: Frame, c: Pt, span: number, x0: number, x1: number, cols: number, rHip: Pt, lHip: Pt, out?: { fit?: { m: number; q: number } }): Reading {
  // The garment's colour: the median over the unmasked pixels of a patch at the hips' midpoint (or below it), as they are or through the window mean.
  const r = Math.max(2, 0.3 * span);
  const raw = (x: number, y: number): RGB | null => f.rgb(x, y);
  const mean = meanOf(f);
  const patchAt = (cy: number, colour: (x: number, y: number) => RGB | null): { g: RGB; holds: boolean } | null => {
    const patch: RGB[] = [];
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(c[0] - r); x <= Math.ceil(c[0] + r); x++) {
        if (x < 0 || y < 0 || x >= f.w || y >= f.h || Math.hypot(x - c[0], y - cy) > r || f.masked(x, y)) continue;
        const p = colour(x, y);
        if (p !== null) patch.push(p);
      }
    }
    if (patch.length === 0) return null;
    const g: RGB = [0, 1, 2].map((k) => median(patch.map((p) => p[k]!))) as RGB;
    return { g, holds: patch.filter((p) => diff(p, g) <= GARMENT_DIFF).length >= HOLD * patch.length };
  };
  const mid = patchAt(c[1], raw);
  if (mid === null) return { kind: 'hips behind a forearm', why: 'the hips\' midpoint is covered by a forearm; no garment colour to read' };
  // The first patch that holds and is not the background: at the midpoint, then one and two patch radii below; as they are, then through the window mean.
  let found: { g: RGB; below: number; isMean: boolean } | null = null;
  for (const below of [0, r, 2 * r]) {
    for (const isMean of [false, true]) {
      const pa = below === 0 && !isMean ? mid : patchAt(c[1] + below, isMean ? mean : raw);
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
  const bottom = Math.floor(c[1] + below);
  const colourAt = isMean ? mean : raw;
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
  if (Math.abs(Math.atan(fit.m)) * (180 / Math.PI) > 45) return { kind: 'waistband too steep', why: `the garment's top edge runs ${(Math.atan(fit.m) * (180 / Math.PI)).toFixed(1)}° from level; a waistband is within 45°` };
  const off = notTheBand(f, fit, tops, top, colourAt);
  if (off !== null) return off;
  if (out !== undefined) out.fit = { m: fit.m, q: fit.q };
  return { tilt: tiltOf(fit.m, rHip, lHip), cover: share, rms: fit.rms, ...(isMean ? { mean: true as const } : {}), ...(below > 0 ? { below } : {}), ...(raised > 0 ? { raised } : {}) };
}

/**
 * rig-c/pose#342: the pelvis read below a cover. A garment hanging over the waistband (a sweater's hem) hides the band's top
 * and hangs level whatever the pelvis does, so the band-top reader reads the cover. What the cover cannot hide is read:
 *
 * - `hem`: the bottomwear's lower hem across the hip span — in each column, from the hips' row down, the last garment row
 *   before `LEAVE` rows that are not garment; a line fitted through them (≥ `MIN_COVER` of the columns);
 * - `roots`: where each thigh leaves the garment — along hip → knee (keypoints), the last garment point before `LEAVE` px
 *   that are not; the line from the right root to the left;
 * - `band`: the waistband reader's band top, used only when the ground lies above it (nothing covers it);
 * - `hips`: the keypoints' line, reported but not fitted — a detector's hips keep a fraction of a drawn tilt (#288).
 *
 * Every colour is the window mean (`DITHER_RADIUS`); a pixel is garment when it is nearest the garment's colour among the
 * garment's, each leg's (sampled `LEG_AT` along its thigh) and the ground's, so both shades of a cloth and the ink on it
 * are garment and skin or ground under the hem are not. The tilt is the mean of the cues fitted (hem, roots, an
 * uncovered band); fewer than two, or two that differ by more than `CUE_SPREAD`, decline the frame by name.
 */
function belowCover(f: Frame, c: Pt, span: number, x0: number, x1: number, cols: number, rHip: Pt, lHip: Pt, pt: (n: Body18) => Pt | null): { reading: Reading; detail: CueDetail | null } {
  const garment = readGarment(f, c, span, rHip, lHip, pt);
  if ('reading' in garment) return garment;
  const { mean, g, legs, isGarment } = garment;
  const why: CueDetail['why'] = {};
  // The hem.
  const hemPts = hemPoints(f, c, span, x0, x1, isGarment);
  const hemFit = hemPts.length >= MIN_COVER * cols ? fitLine(hemPts) : null;
  let hem: number | null = null;
  if (hemFit === null) why.hem = hemPts.length < MIN_COVER * cols ? `the hem is found in ${hemPts.length} of the ${cols} columns between the hips (< ${100 * MIN_COVER}%)` : 'the hem rows do not fit a line';
  else hem = tiltOf(hemFit.m, rHip, lHip);
  // The thigh roots.
  const { root, paths, roots, rootWhy } = thighRoots(garment);
  if (roots === null) why.roots = rootWhy.join('; ');
  // The band's top, when nothing covers it.
  const edge: { fit?: { m: number; q: number } } = {};
  const wb = waistband(f, c, span, x0, x1, cols, rHip, lHip, edge);
  let band: number | 'covered' | null = null;
  if (!('tilt' in wb) || edge.fit === undefined) why.band = 'kind' in wb ? `${wb.kind}` : 'no edge';
  else {
    const above: RGB[] = [];
    for (let x = x0; x <= x1; x++) {
      const y = Math.round(edge.fit.m * x + edge.fit.q) - 3 * (DITHER_RADIUS + 1);
      if (y < 0 || y >= f.h || f.masked(x, y)) continue;
      const p = mean(x, y);
      if (p !== null) above.push(p);
    }
    const a = above.length === 0 ? null : ([0, 1, 2].map((k) => median(above.map((p) => p[k]!))) as RGB);
    if (a !== null && diff(a, f.bg) <= FIGURE_DIFF) band = wb.tilt;
    else {
      band = 'covered';
      why.band = a === null ? 'nothing seen above the band\'s top' : `the band's top is covered (${a.map((v) => v.toFixed(0)).join(', ')} lies ${3 * (DITHER_RADIUS + 1)} px above it, not the ground)`;
    }
  }
  const hips = pictureAngle(rHip, lHip);
  const tilts: CueTilts = { hem, roots, band, hips };
  const detail: CueDetail = { tilts, why, garment: g, legs, hem: { pts: hemPts, fit: hemFit === null ? null : { m: hemFit.m, q: hemFit.q, rms: hemFit.rms } }, roots: { ...root, paths }, band: typeof band === 'number' ? edge.fit! : null };
  const fitted: Array<[string, number]> = [];
  if (hem !== null) fitted.push(['hem', hem]);
  if (roots !== null) fitted.push(['roots', roots]);
  if (typeof band === 'number') fitted.push(['band', band]);
  const fmt = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}°`;
  if (fitted.length < 2) {
    const missing = (['hem', 'roots', 'band'] as const).filter((k) => why[k] !== undefined).map((k) => `${k}: ${why[k]}`);
    return { reading: { kind: 'too few cues below the cover', why: `${fitted.length} of the cues read (${fitted.map(([n, v]) => `${n} ${fmt(v)}`).join(', ') || 'none'}); ${missing.join('; ')}` }, detail };
  }
  const base = fitted[0]![1];
  const about = fitted.map(([, v]) => base + wrap(v - base));
  const spread = Math.max(...about) - Math.min(...about);
  if (spread > CUE_SPREAD) return { reading: { kind: 'cues disagree', why: `${fitted.map(([n, v]) => `${n} ${fmt(v)}`).join(', ')}: ${spread.toFixed(1)}° apart (> ${CUE_SPREAD}°); they do not read one line (hips ${fmt(hips)}, not fitted)` }, detail };
  const tilt = wrap(about.reduce((s, v) => s + v, 0) / about.length);
  return { reading: { tilt, cover: hemPts.length / cols, rms: hemFit?.rms ?? 0, mean: true, cues: tilts }, detail };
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
