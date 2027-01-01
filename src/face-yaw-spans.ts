import { BODY_TURN_DEG, type BodyReading, type YawSetSwitch } from './face-model.ts';
import { median } from './face-stats.ts';

/** Complete the active mask after hysteresis and count the transitions inside the clip. */
export function yawSetSpans(
  active: boolean[], spanSec: (lo: number, hi: number) => number, switchMin: number,
): Pick<YawSetSwitch, 'spans' | 'swaps'> {
  const n = active.length;
  // #162: bridge any remaining gap between two spans of the same set shorter than switchMin.
  for (let k = 0; k < n;) {
    if (active[k]) {
      k++;
      continue;
    }
    let j = k;
    while (j + 1 < n && !active[j + 1]) j++;
    if (k > 0 && j + 1 < n && active[k - 1] && active[j + 1] && spanSec(k, j) < switchMin - 1e-9) {
      for (let m = k; m <= j; m++) active[m] = true;
    }
    k = j + 1;
  }
  const spans: Array<[number, number]> = [];
  for (let k = 0; k < n; k++) {
    if (!active[k]) continue;
    const last = spans[spans.length - 1];
    if (last !== undefined && last[1] === k - 1) last[1] = k;
    else spans.push([k, k]);
  }
  let swaps = 0;
  for (const [lo, hi] of spans) {
    swaps++;
    if (hi < n - 1) swaps++;
  }
  return { spans, swaps };
}

/** Even-sized samples may overflow the sum of the middle widths before the division by two. */
function medianWidth(widths: readonly number[]): number {
  const m = median(widths);
  return m === Infinity ? 2 * median(widths.map(w => w / 2)) : m;
}

export function standingWidth(widths: readonly number[]): number {
  return Math.max(1e-6, Math.min(medianWidth(widths.slice(0, 48)), medianWidth(widths)));
}

export function bodyTurnSpans(yaw: readonly number[]): Pick<BodyReading, 'framesOver45' | 'over45'> {
  const framesOver45: number[] = [];
  const over45: Array<[number, number]> = [];
  for (let i = 0; i < yaw.length; i++) {
    if (Math.abs(yaw[i]!) >= BODY_TURN_DEG) {
      framesOver45.push(i);
      const last = over45[over45.length - 1];
      if (last !== undefined && last[1] === i - 1) last[1] = i;
      else over45.push([i, i]);
    }
  }
  return { framesOver45, over45 };
}
