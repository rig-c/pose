import type { Short } from './retarget-types.ts';
import { r3, wrap } from './retarget-angles.ts';

/** A limb segment shorter than this fraction of its median picture length has its per-frame angle step capped at `SHORT_STEP_CAP` degrees (rig-c/pose#110). */
export const SHORT_STEP_FRACTION = 0.6;
export const SHORT_STEP_CAP = 30;

type ShortSpan = Omit<Short, 'chain' | 'bone' | 'joints'>;

// Each uncovered interval can use its covered neighbours as fixed endpoints.
export function spreadShortSteps(
  angles: number[], fraction: readonly number[], covered: readonly boolean[] | undefined,
  fractionCutoff: number, stepCap: number,
): ShortSpan[] {
  const n = angles.length;
  const out: ShortSpan[] = [];
  const u = new Array<number>(n);
  for (let segStart = 0; segStart < n;) {
    if (covered?.[segStart] === true) {
      segStart++;
      continue;
    }
    let segEnd = segStart;
    while (segEnd + 1 < n && covered?.[segEnd + 1] !== true) segEnd++;
    const loBound = Math.max(0, segStart - 1);
    const hiBound = Math.min(n - 1, segEnd + 1);
    if (hiBound - loBound >= 2) {
      u[loBound] = angles[loBound]!;
      for (let i = loBound + 1; i <= hiBound; i++) u[i] = u[i - 1]! + wrap(angles[i]! - angles[i - 1]!);
      const fits = (lo: number, hi: number) => Math.abs(u[hi]! - u[lo]!) <= stepCap * (hi - lo);
      interface Win { lo: number; hi: number; asked: number }
      const wins: Win[] = [];
      for (let k = loBound + 1; k <= hiBound; k++) {
        if (!(Math.min(fraction[k - 1]!, fraction[k]!) < fractionCutoff)) continue;
        const jump = u[k]! - u[k - 1]!;
        if (Math.abs(jump) <= stepCap) continue;
        let h = 1;
        let lo = Math.max(loBound, k - h - 1);
        let hi = Math.min(hiBound, k + h);
        while (!fits(lo, hi) && (lo > loBound || hi < hiBound)) {
          h++;
          lo = Math.max(loBound, k - h - 1);
          hi = Math.min(hiBound, k + h);
        }
        wins.push({ lo, hi, asked: jump });
      }
      for (let changed = true; changed;) {
        changed = false;
        wins.sort((a, b) => a.lo - b.lo);
        for (let i = 0; i + 1 < wins.length; i++) {
          const a = wins[i]!;
          const b = wins[i + 1]!;
          if (b.lo >= a.hi) continue;
          wins.splice(i, 2, { lo: a.lo, hi: Math.max(a.hi, b.hi), asked: Math.abs(b.asked) > Math.abs(a.asked) ? b.asked : a.asked });
          changed = true;
          break;
        }
        if (changed) continue;
        for (const w of wins) {
          if (fits(w.lo, w.hi) || (w.lo === loBound && w.hi === hiBound)) continue;
          w.lo = Math.max(loBound, w.lo - 1);
          w.hi = Math.min(hiBound, w.hi + 1);
          changed = true;
        }
      }
      for (const w of wins) {
        if (w.lo + 1 > w.hi - 1) continue;
        const step = (u[w.hi]! - u[w.lo]!) / (w.hi - w.lo);
        for (let i = w.lo + 1; i < w.hi; i++) angles[i] = wrap(u[w.lo]! + step * (i - w.lo));
        let minFraction = Infinity;
        for (let i = w.lo + 1; i <= w.hi - 1; i++) minFraction = Math.min(minFraction, fraction[i]!);
        if (!(minFraction < fractionCutoff)) {
          minFraction = Math.min(minFraction, fraction[w.lo]!, fraction[w.hi]!);
        }
        out.push({ frames: [w.lo + 1, w.hi - 1], minFraction, step: r3(step), asked: r3(w.asked) });
      }
    }
    segStart = segEnd + 1;
  }
  return out;
}
