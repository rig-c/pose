import { Refusal } from './problems.ts';
import { r3, wrap } from './retarget-angles.ts';
import { SHORT_STEP_CAP, SHORT_STEP_FRACTION, spreadShortSteps } from './retarget-short-steps.ts';
import type { Short } from './retarget-types.ts';

export { SHORT_STEP_CAP, SHORT_STEP_FRACTION };
export {
  END_ON_SECONDS, TURN_FRACTION, TURN_SECONDS, endOnLine, rangeLine, shortLine, turnLine,
} from './retarget-short-lines.ts';

type ShortSpan = Omit<Short, 'chain' | 'bone' | 'joints'>;

// Check before editing. A missing or overflowed fraction would otherwise
// compare false against the cutoff and become a trusted interpolation end.
function checkSeries(angles: readonly number[], fraction: readonly number[]): void {
  for (let i = 0; i < angles.length; i++) {
    if (!Object.hasOwn(fraction, i) || !Number.isFinite(fraction[i])) {
      throw new Refusal([{ code: 'POSE_SHORT_MEDIAN', text: `short hold frame ${i} has picture length / median ${fraction[i]}; expected a finite fraction` }]);
    }
    if (!Object.hasOwn(angles, i) || !Number.isFinite(angles[i])) {
      throw new Refusal([{ code: 'POSE_LANDS', text: `short hold frame ${i} has angle ${angles[i]}; expected finite degrees` }]);
    }
  }
}

/** A line across the body: a left joint and its right twin (r_hip → l_hip, r_eye → l_eye). */
export function isAcross(a: string, b: string): boolean {
  const twin = (x: string): string | null => (x.startsWith('r_') ? `l_${x.slice(2)}` : x.startsWith('l_') ? `r_${x.slice(2)}` : null);
  return twin(a) === b;
}

// Both kinds of hold have the same endpoint, wrapping and minimum rules.
function holdRuns(angles: number[], fraction: readonly number[], held: (i: number) => boolean): ShortSpan[] {
  const n = angles.length;
  const out: ShortSpan[] = [];
  for (let i = 0; i < n; i++) {
    if (!held(i)) continue;
    let j = i;
    while (j + 1 < n && held(j + 1)) j++;
    const lo = i - 1;
    const hi = j + 1;
    let minFraction = fraction[i]!;
    for (let k = i + 1; k <= j; k++) minFraction = Math.min(minFraction, fraction[k]!);
    if (lo >= 0 || hi < n) {
      const a = lo >= 0 ? angles[lo]! : angles[hi]!;
      const b = hi < n ? angles[hi]! : a;
      const turn = wrap(b - a);
      for (let k = i; k <= j; k++) angles[k] = lo < 0 ? b : wrap(a + (turn * (k - lo)) / (hi - lo));
    }
    out.push({ frames: [i, j], minFraction });
    i = j;
  }
  return out;
}

/**
 * The short hold on one angle series (degrees), in place. `fraction` is the
 * segment's picture length on each frame over its median. Each run of frames
 * under `cutoff` has its angles replaced by the line from the last frame before
 * it at or above the cutoff to the first one after it, the short way round; a
 * run at the start or the end of the series holds the one reliable end flat.
 * With the fraction against the median and a cutoff under 1, half the frames
 * at least are at or above it, so every run has a reliable end. Returns the runs.
 */
export function holdShort(angles: number[], fraction: readonly number[], cutoff: number): ShortSpan[] {
  checkSeries(angles, fraction);
  return holdRuns(angles, fraction, i => fraction[i]! < cutoff);
}

/**
 * Hold and interpolate across unconfident spans on a horizontal chain (`isAcross`,
 * e.g. `r_hip → l_hip`, `r_eye → l_eye`, `r_shoulder → l_shoulder`, rig-c/pose#184),
 * in place. A frame is unconfident when its picture length over its median is under
 * `shortCutoff` (with `--short`) or when its angle turns more than `flipThreshold`
 * from the last confident angle or reverses more than 90° from the line's rest
 * direction `restDir` (with `--flip`). Each contiguous unconfident run has its
 * angles interpolated between the confident frames either side (flat at the ends),
 * the short way round, exactly as `holdShort` does on limb chains.
 */
export function holdAcross(
  angles: number[],
  fraction: readonly number[],
  shortCutoff: number | 'off',
  flipThreshold: number | 'off',
  restDir = 0,
): ShortSpan[] {
  const n = angles.length;
  if (n === 0 || (shortCutoff === 'off' && flipThreshold === 'off')) return [];
  checkSeries(angles, fraction);
  const raw = [...angles];
  const unconf = new Array<boolean>(n).fill(false);
  let lastConfident = raw[0]!;
  for (let i = 0; i < n; i++) {
    const s = shortCutoff !== 'off' && fraction[i]! < shortCutoff;
    const rev = Math.abs(wrap(raw[i]! - restDir)) > 90;
    if (!s && !rev) {
      lastConfident = raw[i]!;
      break;
    }
  }
  for (let i = 0; i < n; i++) {
    const isShort = shortCutoff !== 'off' && fraction[i]! < shortCutoff;
    const isFlipped =
      flipThreshold !== 'off' &&
      (Math.abs(wrap(raw[i]! - lastConfident)) > flipThreshold || Math.abs(wrap(raw[i]! - restDir)) > 90);
    if (isShort || isFlipped) {
      unconf[i] = true;
    } else {
      lastConfident = raw[i]!;
    }
  }
  const spans = holdRuns(angles, fraction, i => unconf[i]!);
  const revThreshold = flipThreshold !== 'off' ? flipThreshold : 90;
  for (const span of spans) {
    const [i, j] = span.frames;
    let maxTurn = 0;
    for (let k = Math.max(1, i); k <= Math.min(n - 1, j + 1); k++) {
      const jmp = wrap(raw[k]! - raw[k - 1]!);
      if (Math.abs(jmp) > Math.abs(maxTurn)) maxTurn = jmp;
    }
    span.across = true;
    if (Math.abs(maxTurn) > revThreshold) span.reversed = r3(maxTurn);
  }
  return spans;
}

/** Short spans `gap` frames apart or fewer, as one run each: its first and last frame, and the lowest fraction. */
export function mergeRuns(spans: readonly ShortSpan[], gap: number): ShortSpan[] {
  const out: ShortSpan[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last !== undefined && s.frames[0] - last.frames[1] - 1 <= gap) {
      last.frames = [last.frames[0], s.frames[1]];
      last.minFraction = Math.min(last.minFraction, s.minFraction);
    } else out.push({ frames: [s.frames[0], s.frames[1]], minFraction: s.minFraction });
  }
  return out;
}

/**
 * Cap one-frame steps on a foreshortened segment (#110), in place. Where a
 * segment's picture length is under `SHORT_STEP_FRACTION` (0.60) of its median
 * on either side of a frame step (above `--short`'s hold cutoff, where two end-on
 * pixels still swing the angle faster than the limb moved) and the one-frame turn
 * exceeds `SHORT_STEP_CAP` (30°), spread the turn across a symmetric window of
 * frames the same way `spreadFlips` does (`lo = k - h - 1`, `hi = k + h`), bounded
 * by the ends of the pose and by any active alternate set on the chain (`covered`).
 */
export function capShortSteps(
  angles: number[],
  fraction: readonly number[],
  covered?: readonly boolean[],
  fractionCutoff: number = SHORT_STEP_FRACTION,
  stepCap: number = SHORT_STEP_CAP,
): ShortSpan[] {
  if (angles.length < 2) return [];
  checkSeries(angles, fraction);
  return spreadShortSteps(angles, fraction, covered, fractionCutoff, stepCap);
}
