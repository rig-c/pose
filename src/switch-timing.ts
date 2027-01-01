import { Refusal } from './problems.ts';
import { wrap } from './switch-angles.ts';
import type { AlternateSet, JointMap } from './map.ts';
import type { SwitchOptions, Move } from './switch-types.ts';

export const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export const r3 = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * Per frame, the largest |angular speed| over the given bones' target world
 * angles, degrees per frame: a central difference, one-sided on the first and
 * the last frame.
 */
export function speeds(bones: readonly string[], targets: ReadonlyMap<string, readonly number[]>, n: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const lo = Math.max(0, k - 1);
    const hi = Math.min(n - 1, k + 1);
    let v = 0;
    if (hi > lo) for (const b of bones) {
      const row = targets.get(b);
      const from = row && Object.hasOwn(row, lo) ? row[lo] : undefined;
      const to = row && Object.hasOwn(row, hi) ? row[hi] : undefined;
      if (from === undefined || to === undefined || !Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(to - from)) {
        throw new Refusal([{ code: 'POSE_TARGET', text: `bone "${b}" speed on frame ${k} needs a finite difference between frames ${lo} (${from}°) and ${hi} (${to}°)` }]);
      }
      v = Math.max(v, Math.abs(wrap(to - from)) / (hi - lo));
    }
    out.push(v);
  }
  return out;
}

/** A moved boundary may newly show a set only on frames within this many times the tolerance of its key skeleton (#31). */
export const MOVE_BOUND = 2;

/**
 * Move each boundary of one group's segments to the fastest frame of its
 * window (`switchAt: 'peak'`), in time order, each clipped against its
 * neighbours as they stand; `vals[s]` is what segment s shows (null: the base
 * art) and `pos[m]` the frame boundary m shows on, between segments m and m+1.
 * A candidate frame qualifies only if every frame the move newly shows a set
 * on is within `MOVE_BOUND` × the tolerance of it; none qualifying, the
 * boundary stays. Returns one `Move` per boundary.
 */
export function moveBoundaries(vals: ReadonlyArray<AlternateSet | null>, pos: readonly number[], map: JointMap, targets: ReadonlyMap<string, readonly number[]>, distances: ReadonlyMap<string, readonly number[]>, times: readonly number[], duration: number, opts: SwitchOptions, art?: ReadonlyMap<string, readonly boolean[]>): Move[] {
  const n = times.length;
  const at = [...pos];
  const end = (b: number) => (b < n ? times[b]! : duration);
  const len = (a: number, b: number) => end(b) - times[a]!;
  /** What a segment must keep: the minimum span for a set's, and for a gap between two spans of one set (the bridging); never less than it had. */
  const need = (s: number, had: number): number => {
    const v = vals[s];
    const kept = v !== null || (s > 0 && s + 1 < vals.length && vals[s - 1] !== null && vals[s - 1] === vals[s + 1]);
    return kept ? Math.min(opts.switchMin, had) : 0;
  };
  const allowed = (a: AlternateSet | null, k: number) => a === null || a.frames === null || a.frames.some(([f, l]) => k >= f && k <= l);
  const bonesOf = (a: AlternateSet | null): string[] => (a === null ? [] : a.chains.flatMap((cn) => map.chains.find((c) => c.name === cn)!.bones));
  const moves: Move[] = [];
  for (let m = 0; m < at.length; m++) {
    const b = at[m]!;
    const prev = m === 0 ? 0 : at[m - 1]!;
    const next = m + 1 < at.length ? at[m + 1]! : n;
    const leaving = vals[m] ?? null;
    const arriving = vals[m + 1] ?? null;
    const needPrev = need(m, len(prev, b));
    const needNext = need(m + 1, len(b, next));
    // The pose's times are read to the microsecond, so a frame exactly half a minimum span away may read a hair past it.
    const half = opts.switchMin / 2 + 1e-6;
    // Earlier: frames b' … b−1 show the arriving segment.
    // rig-c/pose#360: a boundary of a bound set's span stays on its bound frame.
    const pinned = leaving?.bind !== undefined || arriving?.bind !== undefined;
    let lo = b;
    while (!pinned && lo - 1 > prev && times[b]! - times[lo - 1]! <= half && len(prev, lo - 1) >= needPrev - 1e-9 && allowed(arriving, lo - 1)) lo--;
    // Later: frames b … b'−1 show the leaving one.
    let hi = b;
    while (!pinned && hi + 1 < next && times[hi + 1]! - times[b]! <= half && len(hi + 1, next) >= needNext - 1e-9 && allowed(leaving, hi)) hi++;
    const sp = speeds([...new Set([...bonesOf(leaving), ...bonesOf(arriving)])], targets, n);
    // A frame qualifies only if the set it newly shows is within twice the tolerance of its key skeleton on every
    // frame it newly shows it on (round 1 on the dancer: speed alone showed a set up to 135° from its pose).
    const near = (a: AlternateSet | null, from: number, to: number): boolean => {
      if (a === null) return true;
      const d = distances.get(a.name)!;
      const shows = art?.get(a.name);
      for (let k = from; k < to; k++) if (d[k]! > MOVE_BOUND * opts.switchTolerance || shows?.[k] === false) return false;
      return true;
    };
    const qualifies = (k: number) => (k < b ? near(arriving, k, b) : near(leaving, b, k));
    let best = b;
    if (opts.switchAt === 'peak' && !pinned) {
      for (let k = lo; k <= hi; k++) {
        if (!qualifies(k)) continue;
        const d = sp[k]! - sp[best]!;
        if (d > 1e-9 || (Math.abs(d) <= 1e-9 && (Math.abs(k - b) < Math.abs(best - b) || (Math.abs(k - b) === Math.abs(best - b) && k < best)))) best = k;
      }
    }
    at[m] = best;
    moves.push({ frame: [b, best], frames: best - b, seconds: r6(times[best]! - times[b]!), window: [lo, hi], speed: { old: r3(sp[b]!), new: r3(sp[best]!) } });
  }
  return moves;
}

/**
 * The key time for a stepped change that shows on frame i: half a frame before it, 0 on the first frame. A key
 * exactly on a frame time is a tie the render breaks either way (its track time is a running sum of 1/fps, key
 * times are held as float32, and a key applies when its time ≤ the track time), so about half such keys land a
 * frame late (rig-c/pose#325); the midpoint sits half a frame from both ties. Every discrete key pose writes goes
 * through it: the attachment and offset keys in `switch.ts`, the draw-order keys in `draworder.ts`, and the face and body yaw
 * sets' attachment keys in `retarget.ts` (rig-c/pose#334).
 */
export const keyAtFrame = (times: readonly number[], i: number): number => (i === 0 ? 0 : r6((times[i - 1]! + times[i]!) / 2));
