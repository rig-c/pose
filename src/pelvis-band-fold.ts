import { DITHER_RADIUS, FIGURE_DIFF, GARMENT_DIFF, MAX_RMS, MIN_COVER, diff, fitLine, type Frame, type Pt, type Reading, type RGB } from './pelvis-frame.ts';
import { bandScanBounds } from './pelvis-band-scan.ts';

/**
 * rig-c/pose#318: the edge the waistband reader fitted is declined when it cuts across the band instead of running
 * along it — a fold's edge under a band the colour test passed over. Above the edge, in each column read, the colour
 * `DITHER_RADIUS + 1` rows up (past the outline and the window's blend) is followed up while it holds within
 * `GARMENT_DIFF`; where it stops is the band's top. When at least `MIN_COVER` of the columns read show such a band (not
 * the ground, not open up to the scan's top), its top is fitted as a line. The two lines bound a strip of thickness
 * `ta` and `tb` at the read columns' ends. A line inside a band of thickness t across a width W departs from the band's
 * direction by at most atan(t / W); an edge whose strip more than doubles across the hips (|ta − tb| > min(ta, tb)), or
 * crosses the band's top, cuts across the garment instead of running along the band.
 *
 * Null when the edge is the band's (or nothing above it is a band to hold it to).
 */
export function notTheBand(f: Frame, fit: { m: number; q: number }, tops: Pt[], top: number, colourAt: (x: number, y: number) => RGB | null): Reading | null {
  if (tops.length === 0) return null;
  const { minX: xa, maxX: xb } = bandScanBounds(f, tops, top);
  if (!Number.isFinite(fit.m) || !Number.isFinite(fit.q)) {
    return { kind: 'no line', why: `the garment edge has slope ${fit.m} and intercept ${fit.q}; the waistband needs a finite line` };
  }
  const edgeAt = (x: number) => fit.m * x + fit.q;
  const bandTops: Pt[] = [];
  for (const [x, y] of tops) {
    const s = y - (DITHER_RADIUS + 1);
    if (s < top || f.masked(x, s)) continue;
    const c0 = colourAt(x, s);
    if (c0 === null || diff(c0, f.bg) <= FIGURE_DIFF) continue;
    let v = s;
    let closed = false;
    while (v - 1 >= top) {
      if (f.masked(x, v - 1)) break;
      const p = colourAt(x, v - 1);
      if (p === null) break;
      if (diff(p, c0) > GARMENT_DIFF) {
        closed = true;
        break;
      }
      v--;
    }
    if (closed) bandTops.push([x, v]);
  }
  if (bandTops.length < MIN_COVER * tops.length) return null;
  const band = fitLine(bandTops);
  if (band === null || band.rms > MAX_RMS) return null;
  const ta = edgeAt(xa) - (band.m * xa + band.q);
  const tb = edgeAt(xb) - (band.m * xb + band.q);
  const spread = Math.abs(ta - tb);
  if (!Number.isFinite(spread)) {
    return { kind: 'no line', why: `the waistband's thickness is ${ta} px at x ${xa} and ${tb} px at x ${xb}, a spread of ${spread} px; the line fit needs finite thicknesses and spread` };
  }
  if (spread <= Math.min(ta, tb)) return null;
  const deg = (m: number) => Math.atan(m) * (180 / Math.PI);
  const allow = Math.max(0, Math.min(ta, tb));
  return {
    kind: 'edge leaves the band',
    why: `the garment's edge fitted across the hips runs ${Math.abs(deg(fit.m) - deg(band.m)).toFixed(1)}° from the top of the band above it (${bandTops.length} of ${tops.length} columns; the band ${ta.toFixed(1)} px thick at x ${xa} and ${tb.toFixed(1)} px at x ${xb}); an edge inside a band ${allow.toFixed(1)} px thick at its thinnest departs from it by at most ${deg(allow / (xb - xa)).toFixed(1)}° across the ${xb - xa} px read, so this edge cuts across the garment (a fold), not along the band`,
  };
}
