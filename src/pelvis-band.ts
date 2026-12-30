import { type Pt, type RGB, FIGURE_DIFF, GARMENT_DIFF, DITHER_RADIUS, MIN_COVER, MAX_RMS, CLIMB_SPREAD, MAX_CLOTH, type Reading, type Frame, diff, fitLine } from './pelvis-frame.ts';

/**
 * rig-c/pose#318: the band's top edge, the topmost garment boundary in each column. The three-row test misses garment
 * above the row it finds when a strip of it is too thin to carry the colour three rows deep (through the window mean,
 * a strip between two ink lines never does), so the tops step between a strip's top line and the cloth under its lower
 * line. The garment's colours are the picture's own: the pixels of three rows in each column `DITHER_RADIUS + 1` below
 * the row the scan found, clear of the edge's blend (an outline there would lend the colour above to the garment). The
 * thing above has one colour, `a`: the median, over the columns read, of the rows from the scan's top down to
 * `3 · (DITHER_RADIUS + 1)` above the topmost top — clear of the edge's blend, an outline and a window, and by area, so
 * a line crossing it or a tilted band's outline in a few of its rows does not move it. From each top
 * the column is followed up, pixel by pixel, while a pixel is no nearer to `a` than to the nearest garment pixel (cloth
 * of any shade, and the ink lines on it, are); a climb that reaches the scan's top or a forearm does not see the top.
 * The band's top is the topmost cloth pixel on the path (within `GARMENT_DIFF` of a garment pixel), from where the climb
 * stopped down to the scan's three rows: an outline above it, or a line leaving the band upward, is ink, not garment;
 * a thin strip's cloth between its two lines is garment. A clean edge climbs
 * about the same rows in every column — the distance between two boundaries each found to a row — so only when the
 * climbs differ by more than `CLIMB_SPREAD` rows (90th less 10th percentile) do the columns take their topmost garment
 * row — and a column whose top was not seen is then not read, since its scan top is the lower level; otherwise the
 * tops stay exactly as read. Nothing is done when the colour above is the garment's (its median
 * within `GARMENT_DIFF`). Rewrites `tops` in place; returns how many moved.
 */
export function toBandTop(f: Frame, tops: Pt[], g: RGB, top: number, colourAt: (x: number, y: number) => RGB | null): number {
  if (tops.length === 0) return 0;
  const lift = DITHER_RADIUS + 1;
  const ya = Math.min(...tops.map((p) => p[1])) - 3 * lift;
  if (ya < top) return 0;
  // The garment's colours, at most `MAX_CLOTH`: a paletted garment's few, as they are; a painted one's many, as the mean
  // colours of the `MAX_CLOTH` fullest cells of a `GARMENT_DIFF / 2` grid (first filled first among equals). The climb
  // compares each pixel against them all, so their number is bounded whatever the span.
  const exact = new Map<string, RGB>();
  const cells = new Map<string, { s: RGB; n: number }>();
  const step = GARMENT_DIFF / 2;
  for (const [x, y0] of tops) {
    for (let k = 0; k < 3; k++) {
      const y = y0 + lift + k;
      if (y < 0 || y >= f.h || f.masked(x, y)) continue;
      const p = f.rgb(x, y);
      if (exact.size <= MAX_CLOTH) exact.set(p.join(','), p);
      const key = p.map((v) => Math.floor(v / step)).join(',');
      const c = cells.get(key);
      if (c === undefined) cells.set(key, { s: [p[0], p[1], p[2]], n: 1 });
      else {
        c.s[0] += p[0];
        c.s[1] += p[1];
        c.s[2] += p[2];
        c.n++;
      }
    }
  }
  const cloth: RGB[] = exact.size <= MAX_CLOTH ? [...exact.values()] : [...cells.values()].sort((u, v) => v.n - u.n).slice(0, MAX_CLOTH).map((c) => [c.s[0] / c.n, c.s[1] / c.n, c.s[2] / c.n]);
  if (cloth.length === 0) return 0;
  // The colour above: the median of the region, channel by channel, read twice over it rather than held.
  const a = regionMedian((visit) => {
    for (const [x] of tops) {
      for (let y = top; y <= ya; y++) {
        const p = f.masked(x, y) ? null : colourAt(x, y);
        if (p !== null) visit(p);
      }
    }
  });
  if (a === null) return 0;
  if (diff(a, g) <= GARMENT_DIFF) return 0;
  const nearest = (p: RGB, cs: RGB[]) => Math.min(...cs.map((q) => diff(p, q)));
  const climbs = tops.map(([x, y0]) => {
    let y = y0;
    while (true) {
      if (y - 1 < top || f.masked(x, y - 1)) return null;
      const p = f.rgb(x, y - 1);
      if (diff(p, a) < nearest(p, cloth)) break;
      y--;
    }
    // The band's top: the topmost cloth pixel on the path, from where the climb stopped down to the scan's three rows.
    for (let v = y; v <= y0 + 2; v++) if (v < f.h && nearest(f.rgb(x, v), cloth) <= GARMENT_DIFF) return y0 - v;
    return null;
  });
  const ks = climbs.filter((k): k is number => k !== null).sort((p, q) => p - q);
  if (ks.length === 0) return 0;
  const rank = (q: number) => ks[Math.min(ks.length - 1, Math.max(0, Math.ceil(q * ks.length) - 1))]!;
  if (rank(0.9) - rank(0.1) <= CLIMB_SPREAD) return 0;
  let moved = 0;
  const read = tops.flatMap((t, i): Pt[] => {
    const k = climbs[i];
    if (k === null || k === undefined) return [];
    if (k !== 0) moved++;
    return [[t[0], t[1] - k]];
  });
  tops.splice(0, tops.length, ...read);
  return moved;
}

/**
 * The median, channel by channel, of the colours a region yields (`median`'s value: the middle one, or the mean of the
 * two middle ones), without holding them: a first pass counts each channel's values by whole step (0–255), which names
 * the step the middle rank falls in; a second keeps only the values in that step, as distinct values and counts. Memory
 * is the 256 counts and the distinct values of one step. Null for an empty region.
 */
function regionMedian(each: (visit: (p: RGB) => void) => void): RGB | null {
  const bin = (v: number) => Math.max(0, Math.min(255, Math.floor(v)));
  const hist = [new Float64Array(256), new Float64Array(256), new Float64Array(256)];
  let n = 0;
  each((p) => {
    n++;
    for (let k = 0; k < 3; k++) hist[k]![bin(p[k]!)]!++;
  });
  if (n === 0) return null;
  const m = n >> 1;
  const ranks = n % 2 === 1 ? [m] : [m - 1, m];
  // For each channel and rank: the step it falls in and its rank within the step.
  const want = [0, 1, 2].map((k) => ranks.map((r) => {
    let below = 0;
    for (let b = 0; b < 256; b++) {
      const c = hist[k]![b]!;
      if (r < below + c) return { b, r: r - below };
      below += c;
    }
    throw new Error('unreachable: a rank beyond the count');
  }));
  const kept = [0, 1, 2].map(() => new Map<number, Map<number, number>>());
  for (let k = 0; k < 3; k++) for (const w of want[k]!) kept[k]!.set(w.b, new Map());
  each((p) => {
    for (let k = 0; k < 3; k++) {
      const vs = kept[k]!.get(bin(p[k]!));
      if (vs !== undefined) vs.set(p[k]!, (vs.get(p[k]!) ?? 0) + 1);
    }
  });
  const at = (k: number, w: { b: number; r: number }) => {
    let below = 0;
    for (const [v, c] of [...kept[k]!.get(w.b)!.entries()].sort((u, z) => u[0] - z[0])) {
      if (w.r < below + c) return v;
      below += c;
    }
    throw new Error('unreachable: a rank beyond the step');
  };
  return [0, 1, 2].map((k) => {
    const vs = want[k]!.map((w) => at(k, w));
    return vs.length === 1 ? vs[0]! : (vs[0]! + vs[1]!) / 2;
  }) as RGB;
}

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
  const xa = Math.min(...tops.map((p) => p[0]));
  const xb = Math.max(...tops.map((p) => p[0]));
  const ta = edgeAt(xa) - (band.m * xa + band.q);
  const tb = edgeAt(xb) - (band.m * xb + band.q);
  if (Math.abs(ta - tb) <= Math.min(ta, tb)) return null;
  const deg = (m: number) => Math.atan(m) * (180 / Math.PI);
  const allow = Math.max(0, Math.min(ta, tb));
  return {
    kind: 'edge leaves the band',
    why: `the garment's edge fitted across the hips runs ${Math.abs(deg(fit.m) - deg(band.m)).toFixed(1)}° from the top of the band above it (${bandTops.length} of ${tops.length} columns; the band ${ta.toFixed(1)} px thick at x ${xa} and ${tb.toFixed(1)} px at x ${xb}); an edge inside a band ${allow.toFixed(1)} px thick at its thinnest departs from it by at most ${deg(allow / (xb - xa)).toFixed(1)}° across the ${xb - xa} px read, so this edge cuts across the garment (a fold), not along the band`,
  };
}
