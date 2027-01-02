import { Refusal } from './problems.ts';

/** Consecutive frames whose raw figure height stays within this many pixels over ≥ `FROZEN_MIN_FRAMES` frames hold their span median (`rig-c/pose#163`). */
export const FROZEN_STEP_PX = 0.5;

export const FROZEN_MIN_FRAMES = 5;

function medianOf(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Continuous per-frame figure scale `s[i]` (`s[0] = 1`, `rig-c/pose#163`,
 * `rig-c/pose#161`): L2 projection of `log(raw)` onto the rate-limited corridor
 * `|log(s[i+1] / s[i])| <= log(1 + FIGURE_SCALE_STEP)` (`≤ 1%` per frame),
 * holding any frozen span (`≥ FROZEN_MIN_FRAMES` frames where consecutive raw
 * heights move by `≤ FROZEN_STEP_PX`) constant at its span median.
 */
export function projectFigureScale(raw: readonly number[], maxStep: number): number[] {
  if (!Number.isFinite(maxStep) || maxStep < 0) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `figure scale maxStep ${maxStep}; projection needs a non-negative finite step` }]);
  }
  const m = raw.length;
  if (m === 0) return [];
  const u = raw.map((v) => Math.log(Math.max(1e-6, v)));
  const spans: Array<{ lo: number; hi: number; val: number }> = [];
  for (let i = 0; i < m - 1;) {
    if (Math.abs(raw[i + 1]! - raw[i]!) > FROZEN_STEP_PX) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j + 1 < m && Math.abs(raw[j + 1]! - raw[j]!) <= FROZEN_STEP_PX) j++;
    if (j - i + 1 >= FROZEN_MIN_FRAMES) {
      const med = Math.log(Math.max(1e-6, medianOf(raw.slice(i, j + 1))));
      for (let k = i; k <= j; k++) u[k] = med;
      spans.push({ lo: i, hi: j, val: med });
    }
    i = j + 1;
  }
  const r0 = Math.log(1 + maxStep);
  const r = new Array<number>(Math.max(0, m - 1)).fill(r0);
  for (const sp of spans) {
    for (let i = sp.lo; i < sp.hi; i++) r[i] = 0;
  }
  for (let k = 0; k + 1 < spans.length; k++) {
    const a = spans[k]!;
    const b = spans[k + 1]!;
    const gap = b.lo - a.hi;
    if (gap > 0) {
      const needed = Math.abs(b.val - a.val) / gap;
      if (needed > r0) {
        for (let i = a.hi; i < b.lo; i++) {
          r[i] = Math.max(needed, Math.abs(u[i + 1]! - u[i]!)) * 1.0001;
        }
      }
    }
  }
  const lam = new Array<number>(Math.max(0, m - 1)).fill(0);
  const y = [...u];
  for (let iter = 0; iter < 5000; iter++) {
    let maxChange = 0;
    for (let i = 0; i < m - 1; i++) {
      const z = lam[i]! + 0.5 * (y[i + 1]! - y[i]!);
      const thresh = 0.5 * r[i]!;
      const next = z > thresh ? z - thresh : z < -thresh ? z + thresh : 0;
      const d = next - lam[i]!;
      if (Math.abs(d) > 1e-12) {
        lam[i] = next;
        y[i] = y[i]! + d;
        y[i + 1] = y[i + 1]! - d;
        if (Math.abs(d) > maxChange) maxChange = Math.abs(d);
      }
    }
    if (maxChange < 1e-11) break;
  }
  const y0 = y[0]!;
  return y.map((v) => Math.exp(v - y0));
}
