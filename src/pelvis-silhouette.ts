import { FIGURE_DIFF, MAX_RMS, MAX_TILT, MIN_COVER, diff, fitLine, type Frame, type Pt, type Reading } from './pelvis-frame.ts';

/** Fit the straightest figure edge and use the same hip orientation as the garment readers. */
export function silhouette(
  tiltOf: (m: number, rHip: Pt, lHip: Pt) => number,
  f: Frame, c: Pt, span: number, x0: number, x1: number, cols: number, rHip: Pt, lHip: Pt,
): Reading {
  const yA = Math.max(1, Math.floor(c[1] - span));
  const yB = Math.min(f.h - 2, Math.ceil(c[1] + span));
  const figure = (x: number, y: number) => !f.masked(x, y) && diff(f.rgb(x, y), f.bg) > FIGURE_DIFF;
  const ground = (x: number, y: number) => !f.masked(x, y) && diff(f.rgb(x, y), f.bg) <= FIGURE_DIFF;
  const edges: Pt[] = [];
  for (let y = yA; y <= yB; y++) {
    for (let x = Math.max(1, x0); x <= Math.min(f.w - 2, x1); x++) {
      if (figure(x, y) && (ground(x - 1, y) || ground(x + 1, y) || ground(x, y - 1) || ground(x, y + 1))) edges.push([x, y]);
    }
  }
  if (edges.length === 0) return { kind: 'no edge near the hips', why: `no edge of the figure within ${span.toFixed(0)} px of the hips' height across the hip span (the pelvis blank, or the figure the background's colour there)` };
  // Every line within ±MAX_TILT of level, at 0.5° and 1 px: the edge pixels within 1 px of it (its score), and the columns of the span they cover.
  const R = Math.ceil(2 * span) + 2;
  const bins = 2 * R + 1;
  let best = { count: -1, cover: 0, a: 0, rho: 0 };
  const mark = new Uint8Array(bins * cols);
  const hist = new Int32Array(bins);
  for (let k = -2 * MAX_TILT; k <= 2 * MAX_TILT; k++) {
    const a = (k / 2) * (Math.PI / 180);
    const nx = -Math.sin(a);
    const ny = Math.cos(a);
    mark.fill(0);
    hist.fill(0);
    for (const [x, y] of edges) {
      const b = Math.round(nx * (x - c[0]) + ny * (y - c[1])) + R;
      if (b < 0 || b >= bins) continue;
      mark[b * cols + (x - x0)] = 1;
      hist[b]!++;
    }
    for (let b = 1; b < bins - 1; b++) {
      const count = hist[b - 1]! + hist[b]! + hist[b + 1]!;
      const rho = b - R;
      // Ties: the line nearer the hips, then the more level, then the lower angle — a fixed order.
      if (!(count > best.count || (count === best.count && (Math.abs(rho) < Math.abs(best.rho) || (Math.abs(rho) === Math.abs(best.rho) && Math.abs(k) < Math.abs(best.a)))))) continue;
      let cover = 0;
      for (let x = 0; x < cols; x++) if (mark[(b - 1) * cols + x]! | mark[b * cols + x]! | mark[(b + 1) * cols + x]!) cover++;
      best = { count, cover, a: k, rho };
    }
  }
  const share = best.cover / cols;
  if (share < MIN_COVER) return { kind: 'no straight edge spans the hips', why: `the best line covers ${best.cover} of the ${cols} columns between them (${(100 * share).toFixed(0)}% < ${100 * MIN_COVER}%)` };
  const a = (best.a / 2) * (Math.PI / 180);
  const on = edges.filter(([x, y]) => Math.abs(-Math.sin(a) * (x - c[0]) + Math.cos(a) * (y - c[1]) - best.rho) <= 2.5);
  const fit = fitLine(on);
  if (fit === null) return { kind: 'no line', why: 'the best line\'s pixels do not fit a line (fewer than three, or one column)' };
  if (fit.rms > MAX_RMS) return { kind: 'not a straight edge', why: `the best line's pixels lie ${fit.rms.toFixed(2)} px from it (root mean square > ${MAX_RMS}); not a straight edge` };
  return { tilt: tiltOf(fit.m, rHip, lHip), cover: share, rms: fit.rms };
}
