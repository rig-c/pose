import type { EndOn, RangeDemand, Short, Turn } from './retarget-types.ts';
import { r3, wrap } from './retarget-angles.ts';

/** A limb segment shorter than this fraction of its median picture length has its per-frame angle step capped at `SHORT_STEP_CAP` degrees (rig-c/pose#110). */
export const SHORT_STEP_FRACTION = 0.6;
export const SHORT_STEP_CAP = 30;

/** A run under the short cutoff lasting at least this long, in seconds, is listed as `endOn` (rig-c/pose#22). */
export const END_ON_SECONDS = 0.15;

/** A line shorter in the picture than this fraction of its median is turned (rig-c/pose#6: between the front-facing dance's floor, 0.81, and a side-on body's 0.17–0.49). */
export const TURN_FRACTION = 0.5;
/** A turned run lasting at least this long, in seconds, is listed (as `endOn`). */
export const TURN_SECONDS = 0.15;

type ShortSpan = Omit<Short, 'chain' | 'bone' | 'joints'>;

/**
 * The short hold on one angle series (degrees), in place. `fraction` is the
 * segment's picture length on each frame over its median. Each run of frames
 * under `cutoff` has its angles replaced by the line from the last frame before
 * it at or above the cutoff to the first one after it, the short way round; a
 * run at the start or the end of the series holds the one reliable end flat.
 * With the fraction against the median and a cutoff under 1, half the frames
 * at least are at or above it, so every run has a reliable end. Returns the runs.
 */
/** A line across the body: a left joint and its right twin (r_hip → l_hip, r_eye → l_eye). */
export function isAcross(a: string, b: string): boolean {
  const twin = (x: string): string | null => (x.startsWith('r_') ? `l_${x.slice(2)}` : x.startsWith('l_') ? `r_${x.slice(2)}` : null);
  return twin(a) === b;
}

export function holdShort(angles: number[], fraction: readonly number[], cutoff: number): ShortSpan[] {
  const n = angles.length;
  const out: ShortSpan[] = [];
  for (let i = 0; i < n; i++) {
    if (!(fraction[i]! < cutoff)) continue;
    let j = i;
    while (j + 1 < n && fraction[j + 1]! < cutoff) j++;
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
  const out: ShortSpan[] = [];
  for (let i = 0; i < n; i++) {
    if (!unconf[i]) continue;
    let j = i;
    while (j + 1 < n && unconf[j + 1]) j++;
    const lo = i - 1;
    const hi = j + 1;
    let minFraction = fraction[i]!;
    for (let k = i + 1; k <= j; k++) minFraction = Math.min(minFraction, fraction[k]!);
    let maxTurn = 0;
    for (let k = Math.max(1, i); k <= Math.min(n - 1, j + 1); k++) {
      const jmp = wrap(raw[k]! - raw[k - 1]!);
      if (Math.abs(jmp) > Math.abs(maxTurn)) maxTurn = jmp;
    }
    if (lo >= 0 || hi < n) {
      const a = lo >= 0 ? angles[lo]! : angles[hi]!;
      const b = hi < n ? angles[hi]! : a;
      const turn = wrap(b - a);
      for (let k = i; k <= j; k++) angles[k] = lo < 0 ? b : wrap(a + (turn * (k - lo)) / (hi - lo));
    }
    const revThreshold = flipThreshold !== 'off' ? flipThreshold : 90;
    out.push({
      frames: [i, j],
      minFraction,
      across: true,
      ...(Math.abs(maxTurn) > revThreshold ? { reversed: r3(maxTurn) } : {}),
    });
    i = j;
  }
  return out;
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
  const n = angles.length;
  if (n < 2) return [];
  const out: ShortSpan[] = [];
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
      const u: number[] = new Array<number>(n).fill(0);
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

const spanOf = (frames: [number, number], times: readonly number[]): string =>
  frames[0] === frames[1] ? `frame ${frames[0]} (t=${times[frames[0]]!.toFixed(3)}s)` : `frames ${frames[0]}–${frames[1]} (t=${times[frames[0]]!.toFixed(3)}–${times[frames[1]]!.toFixed(3)}s)`;

export function shortLine(s: Short, times: readonly number[], cutoff: number | 'off'): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  if (s.step !== undefined && s.asked !== undefined) {
    return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: picture length down to ${s.minFraction.toFixed(2)} of its median, under ${SHORT_STEP_FRACTION.toFixed(2)}, turned ${sg(s.asked)} in one frame (over ${SHORT_STEP_CAP}°); spread to ${sg(s.step)} per frame`;
  }
  const lo = s.frames[0] - 1;
  const hi = s.frames[1] + 1;
  const held = lo < 0 && hi >= times.length
    ? 'no frame of the pose is at or above it, so nothing was held'
    : lo < 0 ? `held flat at frame ${hi}'s angle (the pose starts short)`
      : hi >= times.length ? `held flat at frame ${lo}'s angle (the pose ends short)`
        : `interpolated from frame ${lo}'s angle to frame ${hi}'s, the short way round`;
  if (s.across === true) {
    const shortWhy = cutoff !== 'off' && s.minFraction < cutoff ? `picture length down to ${s.minFraction.toFixed(2)} of its median, under ${cutoff}` : null;
    const revWhy = s.reversed !== undefined ? `reversed ${sg(s.reversed)} in one frame` : null;
    const why = shortWhy !== null && revWhy !== null ? `${shortWhy}, ${revWhy}` : shortWhy ?? `${revWhy ?? 'reversed'} (picture length down to ${s.minFraction.toFixed(2)} of its median)`;
    return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: ${why}; its direction is not read — ${held}`;
  }
  return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: picture length down to ${s.minFraction.toFixed(2)} of its median, under ${cutoff}; its direction is not read — ${held}`;
}

export function turnLine(e: Turn, times: readonly number[]): string {
  const how = e.reversed ? `reversed (pointing more than 90° from ${e.joints[0]} → ${e.joints[1]}'s own way), picture length down to ${e.minFraction.toFixed(2)} of its median` : `picture length down to ${e.minFraction.toFixed(2)} of its median, under ${TURN_FRACTION}`;
  return `line "${e.line}" (${e.joints[0]} → ${e.joints[1]}) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s ${how}, ≥ ${TURN_SECONDS}s — the body or head turned, a pose the rig cannot draw`;
}

export function rangeLine(e: RangeDemand, times: readonly number[]): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  return `chain "${e.chain}" bone "${e.bone}" ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s the pose asks its rotate key past its range [${e.limits[0]}, ${e.limits[1]}] (${sg(e.key)}, up to ${e.maxOverflow.toFixed(1)}° past); clamped at the limit — demand for an alternate`;
}

export function endOnLine(e: EndOn, times: readonly number[], cutoff: number): string {
  return `chain "${e.chain}" bone "${e.bone}" (${e.joints[0]} → ${e.joints[1]}) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s under ${cutoff} of its median picture length (down to ${e.minFraction.toFixed(2)}), ≥ ${END_ON_SECONDS}s — seen end-on, a pose the rig cannot draw`;
}
