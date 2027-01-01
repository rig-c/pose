import { GARMENT_DIFF, MAX_CLOTH, type Frame, type Pt, type RGB } from './pelvis-frame.ts';

/** Sample the raw garment colours below the scan edge, bounding the comparison palette. */
export function garmentPalette(f: Frame, tops: Pt[], lift: number): RGB[] {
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
  return exact.size <= MAX_CLOTH ? [...exact.values()] : [...cells.values()].sort((u, v) => v.n - u.n).slice(0, MAX_CLOTH).map((c) => [c.s[0] / c.n, c.s[1] / c.n, c.s[2] / c.n]);
}

/**
 * The median, channel by channel, of the colours a region yields (`median`'s value: the middle one, or the mean of the
 * two middle ones), without holding them: a first pass counts each channel's values by whole step (0–255), which names
 * the step the middle rank falls in; a second keeps only the values in that step, as distinct values and counts. Memory
 * is the 256 counts and the distinct values of one step. Null for an empty region.
 */
export function regionMedian(each: (visit: (p: RGB) => void) => void): RGB | null {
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
