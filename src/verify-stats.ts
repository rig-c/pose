export const DEG = 180 / Math.PI;

export interface Range {
  min: number;
  max: number;
  range: number;
}

export interface BounceMetric {
  reference: number;
  rig: number;
  ratio: number | null;
  corr: number | null;
}

export interface BounceSpan {
  side: 'r' | 'l';
  frames: [number, number];
  hip: BounceMetric;
  neck: BounceMetric;
  eyesNeck: BounceMetric;
}

/** Half-window (frames each side; 25-frame centred window at 24 fps ≈ 1 s) for detrending a support span's bounce (#107). */
export const POSTURE_DETREND_HALF_WINDOW = 12;

export function detrend(xs: readonly number[], w = POSTURE_DETREND_HALF_WINDOW): number[] {
  const n = xs.length;
  return xs.map((x, i) => {
    const lo = Math.max(0, i - w);
    const hi = Math.min(n - 1, i + w);
    let sum = 0;
    for (let k = lo; k <= hi; k++) sum += xs[k]!;
    return x - sum / (hi - lo + 1);
  });
}

function sdOf(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  let s2 = 0;
  for (const x of xs) s2 += (x - mean) * (x - mean);
  return Math.sqrt(s2 / xs.length);
}

function corrOf(a: readonly number[], b: readonly number[]): number | null {
  if (a.length < 2 || a.length !== b.length) return null;
  const ma = a.reduce((x, y) => x + y, 0) / a.length;
  const mb = b.reduce((x, y) => x + y, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    const xa = a[i]! - ma;
    const xb = b[i]! - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-9 ? num / den : null;
}

export function bounceMetric(ref: readonly number[], rig: readonly number[]): BounceMetric {
  const dr = detrend(ref);
  const dg = detrend(rig);
  const sr = sdOf(dr);
  const sg = sdOf(dg);
  return {
    reference: sr,
    rig: sg,
    ratio: sr > 1e-9 ? sg / sr : null,
    corr: corrOf(dr, dg),
  };
}

export function rangeOf(xs: number[]): Range {
  let min = Infinity;
  let max = -Infinity;
  for (const x of xs) {
    if (x < min) min = x;
    if (x > max) max = x;
  }
  return { min, max, range: max - min };
}

export const medianOf = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
