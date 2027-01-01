import { pictureAngle, wrap } from './retarget.ts';
import { type Pt, type RGB, type Frame, type Reading, type CueTilts, type CueDetail, FIGURE_DIFF, DITHER_RADIUS, MIN_COVER, CUE_SPREAD, diff, median, fitLine } from './pelvis-frame.ts';
import { readGarment, hemPoints, thighRoots } from './pelvis-garment.ts';
import type { pelvisRegion } from './pelvis-region.ts';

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
export function belowCover(
  region: Extract<ReturnType<typeof pelvisRegion>, { f: Frame }>,
  tiltOf: (m: number, rHip: Pt, lHip: Pt) => number,
  waistband: (f: Frame, c: Pt, span: number, x0: number, x1: number, cols: number, rHip: Pt, lHip: Pt, out: { fit?: { m: number; q: number } }) => Reading,
): { reading: Reading; detail: CueDetail | null } {
  const { f, c, span, x0, x1, cols, rHip, lHip, pt } = region;
  // The colour disc advances by whole pixels and the root scan by half pixels.
  // An unsafe step count can leave either loop incrementing the same number.
  for (const [name, hip] of [['r_knee', rHip], ['l_knee', lHip]] as const) {
    const knee = pt(name);
    if (knee === null) continue;
    const length = Math.hypot(knee[0] - hip[0], knee[1] - hip[1]);
    if (!Number.isSafeInteger(Math.ceil(length * 2))) {
      return { reading: { kind: 'unreadable thigh', why: `${name} at (${knee}) gives a thigh of ${length} px; the half-pixel scan needs a safe integer step count` }, detail: null };
    }
  }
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
