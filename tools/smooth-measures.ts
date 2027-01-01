import { bandPower } from './smooth-band-power.ts';

type Pt = [number, number];
const LAGS = 12;

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const percentile = (xs: number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  const k = (s.length - 1) * q;
  const lo = Math.floor(k);
  return s[lo]! + (s[Math.min(lo + 1, s.length - 1)]! - s[lo]!) * (k - lo);
};

/** Round 2's jitter (#11): x's band power plus y's, in sw². */
const hfPower = (xs: Pt[], sw: number): number => bandPower(xs.map((p) => p[0] / sw)) + bandPower(xs.map((p) => p[1] / sw));
/** Round 1's jitter (#8), kept for the record: the median |second difference|, in sw/frame². */
const jitter = (xs: Pt[], sw: number): number => median(xs.slice(1, -1).map((p, i) => Math.hypot(xs[i + 2]![0] - 2 * p[0] + xs[i]![0], xs[i + 2]![1] - 2 * p[1] + xs[i]![1]))) / sw;
const speed = (xs: Pt[], sw: number): number[] => xs.slice(1).map((p, i) => Math.hypot(p[0] - xs[i]![0], p[1] - xs[i]![1]) / sw);

/** The lag (frames) at which the normalised cross-correlation of b against a peaks: b[i + lag] ~ a[i]. */
function peakLag(a: number[], b: number[]): { lag: number; r: number } {
  let best = { lag: 0, r: -Infinity };
  for (let lag = -LAGS; lag <= LAGS; lag++) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < a.length; i++) {
      const j = i + lag;
      if (j < 0 || j >= b.length) continue;
      xs.push(a[i]!);
      ys.push(b[j]!);
    }
    const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
    const my = ys.reduce((s, v) => s + v, 0) / ys.length;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let i = 0; i < xs.length; i++) {
      sxy += (xs[i]! - mx) * (ys[i]! - my);
      sxx += (xs[i]! - mx) ** 2;
      syy += (ys[i]! - my) ** 2;
    }
    const r = sxy / Math.sqrt(sxx * syy);
    if (r > best.r) best = { lag, r };
  }
  return best;
}

interface Row {
  point: string;
  hf: number;
  hfDrop: number;
  jitter: number;
  jitterDrop: number;
  lag: number;
  r: number;
  p95: number;
  p95Ratio: number;
}

/** Compare one candidate point with its baseline in reference shoulder widths. */
export function measurePoint(point: string, baseline: Pt[], candidate: Pt[], sw: number): Row {
  const hf = hfPower(candidate, sw);
  const j = jitter(candidate, sw);
  const lag = peakLag(speed(baseline, sw), speed(candidate, sw));
  const p95 = percentile(speed(candidate, sw), 0.95);
  return {
    point, hf, hfDrop: hfPower(baseline, sw) / hf,
    jitter: j, jitterDrop: jitter(baseline, sw) / j,
    lag: lag.lag, r: lag.r, p95, p95Ratio: p95 / percentile(speed(baseline, sw), 0.95),
  };
}

/** Apply the two rounds' criteria to the measured points for one candidate. */
export function assessRows(rows: Row[], baseline: boolean) {
  const failed: string[] = [];
  let round1: string | null = null;
  if (!baseline) {
    const h = rows.filter((r) => !(r.hfDrop >= 2));
    if (h.length > 0) failed.push(`1 jitter: the power in 6–12 Hz drops under 2× on ${h.map((r) => `${r.point} (${r.hfDrop.toFixed(2)}×)`).join(', ')}`);
    const t = rows.filter((r) => r.lag !== 0);
    if (t.length > 0) failed.push(`2 timing: the speed cross-correlation peaks off 0 on ${t.map((r) => `${r.point} (${r.lag > 0 ? '+' : ''}${r.lag} frames)`).join(', ')}`);
    const q = rows.filter((r) => !(r.p95Ratio >= 0.85));
    if (q.length > 0) failed.push(`3 peaks: p95 speed under 0.85× on ${q.map((r) => `${r.point} (${r.p95Ratio.toFixed(3)}×)`).join(', ')}`);
    const j = rows.filter((r) => !(r.jitterDrop >= 2));
    round1 = j.length === 0 ? 'met' : `under 2× on ${j.map((r) => `${r.point} (${r.jitterDrop.toFixed(2)}×)`).join(', ')}`;
  }
  return { failed, round1Jitter: round1 };
}
