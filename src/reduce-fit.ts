import { f32 } from '@rig-c/core/compile';

/** A key as the reducer writes it: a time, its values, and a raw curve on the segment to the next key. */
export interface ReducedKey {
  t: number;
  v: number[];
  curve?: number[];
}

export interface ReduceBone {
  bone: string;
  /** The nearest mapped bone above it (whose rotate track it adds to), or null. Always one of the other bones given, or null. */
  above: string | null;
  /** The dense key value on every frame (degrees, unwrapped, already rounded to 0.001). */
  dense: number[];
  /** Frame indices that must keep a key regardless (the first and last always do). */
  keep: ReadonlySet<number>;
  /** Its own world-aim tolerance in degrees, in place of the call's (rig-c/pose#283: its chain's). */
  tolerance?: number;
}
export interface ReduceHip {
  bone: string;
  /** Dense translate key on every frame, parent-local units, rounded to 0.001. */
  dense: Array<[number, number]>;
  keep: ReadonlySet<number>;
  /** The hip's parent world matrix [a, b, c, d] at setup (wx = a·lx + b·ly, wy = c·lx + d·ly); null when it has none (identity). The tolerance is a world distance. */
  parent: [number, number, number, number] | null;
  tolerance: number;
}
export interface ReduceRow {
  bone: string;
  /** `scale`: a `scalex` track (#94), its error the bone's world x-axis length against its setup length times the scale asked. */
  kind: 'angle' | 'origin' | 'scale';
  /** Dense key count. */
  before: number;
  /** Reduced key count. */
  after: number;
  /** The largest error over all frames: degrees of world aim for a bone, world units for the hip, a fraction of the setup length for a scale. */
  worst: number;
  /** The first frame where it is. */
  frame: number;
}
export interface Reduced {
  rotate: Map<string, ReducedKey[]>;
  hip: ReducedKey[] | null;
  /** The bones in the order given, then the hip. */
  rows: ReduceRow[];
  /** Each bone's world-aim error on every frame (reduced less dense, degrees), as the poser evaluates the reduced keys. */
  errors: Map<string, number[]>;
  /**
   * rig-c/pose#320: each trunk root whose smoothing (`smoothTrunk`, #116) was not kept because it left a bone it
   * manages past that bone's own tolerance — the bone, its smoothed worst error and its tolerance (degrees); the
   * fitted keys stand. Absent when every smoothing was kept.
   */
  unsmoothed?: Array<{ root: string; bone: string; worst: number; tolerance: number }>;
}

// ---------------------------------------------------------------------------
// rig-c's evaluation
// ---------------------------------------------------------------------------

/** rig-c's `BEZIER_SIXTH` (`src/core/animation.ts`). */
const BEZIER_SIXTH = 0.16666667;
/** Pieces of the poser's polyline per Bézier segment — rig-c's `BEZIER_PIECES`. */
export const REDUCE_PIECES = 10;

/**
 * Copied verbatim from rig-c `src/core/animation.ts` (`bezierPolyline`, not
 * exported by `@rig-c/core/core`): the nine interior points of one channel's Bézier
 * segment, `[t1, v1, …, t9, v9]`, each float32, by forward differences. The
 * poser is the judge; this copy only lets the fit see what it will see.
 */
export function bezierPolyline(t0: number, v0: number, cx1: number, cy1: number, cx2: number, cy2: number, t3: number, v3: number): number[] {
  const walk = (p0: number, p1: number, p2: number, p3: number): number[] => {
    const second = (p0 - 2 * p1 + p2) * 0.03;
    const third = ((p1 - p2) * 3 - p0 + p3) * 0.006;
    let first = (p1 - p0) * 0.3 + second + third * BEZIER_SIXTH;
    let d2 = second * 2 + third;
    let at = p0;
    const out: number[] = [];
    for (let i = 1; i < REDUCE_PIECES; i++) {
      at += first;
      first += d2;
      d2 += third;
      out.push(Math.fround(at));
    }
    return out;
  };
  const ts = walk(t0, cx1, cx2, t3);
  const vs = walk(v0, cy1, cy2, v3);
  const out: number[] = [];
  for (let i = 0; i < ts.length; i++) out.push(ts[i]!, vs[i]!);
  return out;
}

const F32 = new Float32Array(1);
const F32_BITS = new Uint32Array(F32.buffer);

/** A key time as the built model states it — rig-c's `keyTime`: its own float32 name, else the float32 at or below it, named. */
function statedTime(t: number): number {
  const named = f32(t);
  if (named === t) return named;
  let f = Math.fround(t);
  if (f > t) {
    F32[0] = f;
    if (f > 0) F32_BITS[0]! -= 1;
    else if (f < 0) F32_BITS[0]! += 1;
    else F32_BITS[0] = 0x80000001;
    f = F32[0]!;
  }
  return f32(f);
}
/** A key time as the poser compares it: the float32 of the stated time. */
const storedTime = (t: number): number => Math.fround(statedTime(t));

/**
 * One channel of one segment, as the poser holds it: null for a linear
 * segment, else the polyline `[t0, v0, …nine points…, t3, v3]`. The recurrence
 * runs on the numbers the built model states (rig-c's `f32` of each, a key
 * time by `keyTime`); the two ends are the keys as stored, float32.
 */
function segmentPoints(a: ReducedKey, b: ReducedKey, channel: number): number[] | null {
  if (a.curve === undefined) return null;
  const c = a.curve.slice(channel * 4, channel * 4 + 4).map(f32);
  const ta = statedTime(a.t);
  const tb = statedTime(b.t);
  const va = f32(a.v[channel]!);
  const vb = f32(b.v[channel]!);
  const inner = bezierPolyline(ta, va, c[0]!, c[1]!, c[2]!, c[3]!, tb, vb);
  return [Math.fround(ta), Math.fround(va), ...inner, Math.fround(tb), Math.fround(vb)];
}

/** `segmentPoints`' segment at `t` — rig-c's `channelAt` past the key search. */
function pointsAt(a: ReducedKey, b: ReducedKey, channel: number, points: readonly number[] | null, t: number): number {
  if (points === null) {
    const ta = storedTime(a.t);
    const va = Math.fround(a.v[channel]!);
    return va + ((t - ta) / (storedTime(b.t) - ta)) * (Math.fround(b.v[channel]!) - va);
  }
  let i = 2;
  while (i < points.length - 2 && points[i]! < t) i += 2;
  const x0 = points[i - 2]!;
  const y0 = points[i - 1]!;
  return y0 + ((t - x0) / (points[i]! - x0)) * (points[i + 1]! - y0);
}

/** Channel `channel` of the segment from key `a` to key `b` (`a.curve` shapes it) at `t`, as rig-c's poser evaluates it. */
export function curveAt(a: ReducedKey, b: ReducedKey, channel: number, t: number): number {
  return pointsAt(a, b, channel, segmentPoints(a, b, channel), t);
}

/** Every channel of a whole track at each sample time: the key search (last key stored at or before `t`), then the segment. */
export function trackAt(keys: readonly ReducedKey[], samples: readonly number[], channels: number): number[][] {
  const stored = keys.map((k) => storedTime(k.t));
  const points = keys.map((k, j) => (j + 1 < keys.length ? Array.from({ length: channels }, (_, c) => segmentPoints(k, keys[j + 1]!, c)) : []));
  let j = 0;
  return samples.map((t) => {
    while (j + 1 < keys.length && stored[j + 1]! <= t) j++;
    const a = keys[j]!;
    const b = keys[j + 1];
    // Before the first key the track does not pose; the first key is on frame 0, stored at or below it.
    if (b === undefined || t < stored[j]!) return a.v.map((v) => Math.fround(v));
    return Array.from({ length: channels }, (_, c) => pointsAt(a, b, c, points[j]![c]!, t));
  });
}

// ---------------------------------------------------------------------------
// the fit
// ---------------------------------------------------------------------------

export const r3 = (v: number): number => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};
/** A scale as the retarget writes one (retarget.ts `r6`). */
export const r6 = (v: number): number => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};

/** One track to reduce: its targets per frame (one array per frame, a value per channel) and how a frame's error is read. */
interface Fit {
  targets: readonly (readonly number[])[];
  keep: ReadonlySet<number>;
  tolerance: number;
  /** The error at frame `i` of `values` against the target. */
  error: (i: number, values: readonly number[]) => number;
  /** How a written value is rounded: 0.001 (an angle, a translate) unless given. */
  round?: (v: number) => number;
}

/** The frame with the largest error over `frames` (the first, on a tie), or null when there is none. */
export function worstOf(frames: readonly number[], errorAt: (i: number) => number): { worst: number; frame: number } | null {
  let best: { worst: number; frame: number } | null = null;
  for (const i of frames) {
    const e = errorAt(i);
    if (best === null || e > best.worst) best = { worst: e, frame: i };
  }
  return best;
}

/** The least-squares handle values of one channel, or null when the normal equations are singular. */
function solveHandles(a: ReducedKey, b: ReducedKey, channel: number, hx1: number, hx2: number, interior: readonly number[], samples: readonly number[], target: (i: number) => number): [number, number] | null {
  const model = (cy1: number, cy2: number): number[] => {
    const c = new Array<number>(a.v.length * 4).fill(0);
    c.splice(channel * 4, 4, hx1, cy1, hx2, cy2);
    const k: ReducedKey = { t: a.t, v: a.v, curve: c };
    const points = segmentPoints(k, b, channel);
    return interior.map((i) => pointsAt(k, b, channel, points, samples[i]!));
  };
  const f00 = model(0, 0);
  const f10 = model(1, 0);
  const f01 = model(0, 1);
  let s11 = 0;
  let s12 = 0;
  let s22 = 0;
  let r1 = 0;
  let r2 = 0;
  interior.forEach((i, j) => {
    const g1 = f10[j]! - f00[j]!;
    const g2 = f01[j]! - f00[j]!;
    const r = target(i) - f00[j]!;
    s11 += g1 * g1;
    s12 += g1 * g2;
    s22 += g2 * g2;
    r1 += g1 * r;
    r2 += g2 * r;
  });
  const det = s11 * s22 - s12 * s12;
  if (!(s11 > 0 && s22 > 0) || !(det > 1e-12 * s11 * s22)) return null;
  return [(r1 * s22 - r2 * s12) / det, (r2 * s11 - r1 * s12) / det];
}

/** A track's keys: the kept frames, then a knot at the worst frame of every span over the tolerance, until none is. */
export function fitTrack(times: readonly number[], samples: readonly number[], fit: Fit): ReducedKey[] {
  const n = times.length;
  const channels = fit.targets[0]!.length;
  const round = fit.round ?? r3;
  const keyOn = (i: number): ReducedKey => ({ t: times[i]!, v: fit.targets[i]!.map(round) });
  const knots = [...new Set([0, n - 1, ...fit.keep])].sort((x, y) => x - y);
  const curves = new Map<number, number[]>();
  const done: number[] = [];
  const spans: Array<[number, number]> = [];
  for (let j = knots.length - 1; j > 0; j--) spans.push([knots[j - 1]!, knots[j]!]);
  done.push(...knots);
  while (spans.length > 0) {
    const [k0, k1] = spans.pop()!;
    if (k1 - k0 <= 1) continue;
    const a = keyOn(k0);
    const b = keyOn(k1);
    const interior = Array.from({ length: k1 - k0 - 1 }, (_, j) => k0 + 1 + j);
    const errorWith = (k: ReducedKey) => {
      const points = Array.from({ length: channels }, (_, c) => segmentPoints(k, b, c));
      return worstOf(interior, (i) => fit.error(i, points.map((p, c) => pointsAt(k, b, c, p, samples[i]!))))!;
    };
    const linear = errorWith(a);
    if (linear.worst <= fit.tolerance) continue;
    let split = linear.frame;
    const hx1 = times[k0]! + (times[k1]! - times[k0]!) / 3;
    const hx2 = times[k0]! + (2 * (times[k1]! - times[k0]!)) / 3;
    const handles = Array.from({ length: channels }, (_, c) => solveHandles(a, b, c, hx1, hx2, interior, samples, (i) => fit.targets[i]![c]!));
    if (handles.every((h) => h !== null)) {
      const curve = handles.flatMap(([cy1, cy2]) => [hx1, round(cy1), hx2, round(cy2)]);
      const bent = errorWith({ ...a, curve });
      if (bent.worst <= fit.tolerance) {
        curves.set(k0, curve);
        continue;
      }
      split = bent.frame;
    }
    done.push(split);
    spans.push([split, k1], [k0, split]);
  }
  return [...new Set(done)].sort((x, y) => x - y).map((i) => {
    const k = keyOn(i);
    const curve = curves.get(i);
    return curve === undefined ? k : { ...k, curve };
  });
}

/** The frame indices `keep` names, each checked against the frame count. */
export function keptFrames(keep: ReadonlySet<number>, n: number, label: string): Set<number> {
  for (const i of keep) {
    if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error(`reduce: ${label} keeps frame ${i}, outside the ${n} frame(s) 0–${n - 1}`);
  }
  return new Set(keep);
}

/** The times the poser samples a track at: the running sum of the frame steps (verify.ts `poseFrames`). */
export function samplesOf(times: readonly number[]): number[] {
  if (!times.length) throw new Error('reduce: no frames to reduce');
  for (const [i, t] of times.entries()) {
    if (!Number.isFinite(t) || (i > 0 && t <= times[i - 1]!)) throw new Error(`reduce: frame ${i} time is ${t}, expected finite, strictly increasing times`);
  }
  const samples: number[] = [times[0]!];
  for (let i = 1; i < times.length; i++) samples.push(samples[i - 1]! + (times[i]! - times[i - 1]!));
  return samples;
}

export function checkTrack(bone: string, label: string, xs: readonly number[], n: number): void {
  if (xs.length !== n) throw new Error(`reduce: bone "${bone}" has ${xs.length} ${label} value(s) for ${n} frame(s)`);
  for (const [i, x] of xs.entries()) {
    if (!Number.isFinite(x)) throw new Error(`reduce: bone "${bone}" ${label} at frame ${i} is ${x}, expected a finite number`);
  }
}
