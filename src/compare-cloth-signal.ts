import { CLOTH } from './compare-model.ts';
import { Refusal } from './problems.ts';

export function finiteFigure(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${label} is ${value}, expected a finite cloth measurement` }]);
  return value;
}

export function checkSeries(a: readonly number[], label: string): void {
  for (let i = 0; i < a.length; i++) {
    if (!Object.hasOwn(a, i) || !Number.isFinite(a[i])) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${label} frame ${i} is ${Object.hasOwn(a, i) ? a[i] : 'missing'}, expected a finite value on each frame` }]);
    }
  }
}

/** HQ's `smooth`: a Gaussian of σ = 1 frame over ±4 frames, the ends padded with the edge value. */
export function gaussSmooth(a: readonly number[]): number[] {
  checkSeries(a, 'smoothing input');
  const K = CLOTH.kernel;
  const g: number[] = [];
  for (let k = -K; k <= K; k++) g.push(Math.exp(-(k * k) / (2 * CLOTH.sigma * CLOTH.sigma)));
  const sum = g.reduce((s, v) => s + v, 0);
  const at = (i: number) => a[Math.min(a.length - 1, Math.max(0, i))]!;
  return a.map((_, i) => {
    let s = 0;
    for (let k = -K; k <= K; k++) s += (g[k + K]! / sum) * at(i + k);
    return finiteFigure(s, `smoothed position at frame ${i}`);
  });
}

/** numpy's `gradient`: central differences inside, one-sided at the ends. */
export function gradient(a: readonly number[]): number[] {
  checkSeries(a, 'gradient input');
  const n = a.length;
  if (n < 2) return a.map(() => 0);
  return a.map((_, i) => {
    const d = i === 0 ? a[1]! - a[0]! : i === n - 1 ? a[n - 1]! - a[n - 2]! : (a[i + 1]! - a[i - 1]!) / 2;
    return finiteFigure(d, `gradient at frame ${i}`);
  });
}

/** The lag (frames, the hem after the hip positive) at the peak of the normalised cross-correlation, refined by a parabola. `sign = -1` is the planted sign-flip mutant (`Y[i - L]`). */
export function xcorrLag(x: readonly number[], y: readonly number[], lo: number = CLOTH.lagFrom, hi: number = CLOTH.lagTo, sign: 1 | -1 = 1): { lag: number; peak: number } {
  // Bound the search before incrementing a lag too large for L + 1 to advance.
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi || (sign !== 1 && sign !== -1) ||
      !x.length || !y.length || Math.min(sign * lo, sign * hi) <= -x.length || Math.max(sign * lo, sign * hi) >= y.length) {
    throw new Refusal([{ code: 'COMPARE_CLOTH_WINDOW', text: `lag range ${lo}–${hi} (sign ${sign}) on ${x.length} and ${y.length} frames requires ordered integer lags with overlap at every shift` }]);
  }
  const z = (v: readonly number[], label: string) => {
    checkSeries(v, label);
    const m = v.reduce((s, q) => s + q, 0) / v.length;
    const sd = Math.sqrt(v.reduce((s, q) => s + (q - m) * (q - m), 0) / v.length);
    finiteFigure(sd, `${label} standard deviation`);
    return v.map((q) => (q - m) / (sd + 1e-12));
  };
  const X = z(x, 'hip velocity');
  const Y = z(y, 'hem velocity');
  const cs = new Map<number, number>();
  for (let L = lo; L <= hi; L++) {
    const shift = sign * L;
    let s = 0;
    let k = 0;
    for (let i = Math.max(0, -shift); i < X.length && i + shift < Y.length; i++) {
      s += X[i]! * Y[i + shift]!;
      k++;
    }
    cs.set(L, finiteFigure(s / k, `correlation at lag ${L}`));
  }
  let best = lo;
  for (let L = lo; L <= hi; L++) if (cs.get(L)! > cs.get(best)!) best = L;
  let off = 0;
  if (lo < best && best < hi) {
    const c0 = cs.get(best - 1)!;
    const c1 = cs.get(best)!;
    const c2 = cs.get(best + 1)!;
    const d = c0 - 2 * c1 + c2;
    off = d !== 0 ? (0.5 * (c0 - c2)) / d : 0;
  }
  return { lag: best + off, peak: cs.get(best)! };
}
