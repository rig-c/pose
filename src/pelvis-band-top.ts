import { CLIMB_SPREAD, DITHER_RADIUS, GARMENT_DIFF, diff, type Frame, type Pt, type RGB } from './pelvis-frame.ts';
import { garmentPalette, regionMedian } from './pelvis-band-palette.ts';
import { bandScanBounds } from './pelvis-band-scan.ts';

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
  const { minY } = bandScanBounds(f, tops, top);
  const ya = minY - 3 * lift;
  if (ya < top) return 0;
  const cloth = garmentPalette(f, tops, lift);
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
    for (let v = y; v <= y0 + 2 && v < f.h; v++) {
      if (f.masked(x, v)) return null;
      if (nearest(f.rgb(x, v), cloth) <= GARMENT_DIFF) return y0 - v;
    }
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
  tops.length = read.length;
  for (let i = 0; i < read.length; i++) tops[i] = read[i]!;
  return moved;
}
