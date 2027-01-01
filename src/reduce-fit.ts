import { type ReducedKey, pointsAt, segmentPoints } from './reduce-curve.ts';

export { type ReducedKey, REDUCE_PIECES, bezierPolyline, curveAt, trackAt } from './reduce-curve.ts';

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
// the fit
// ---------------------------------------------------------------------------

function rounded(v: number, scale: number): number {
  // At this magnitude there are no fractional digits left, and scaling can overflow.
  if (Math.abs(v) >= Number.MAX_SAFE_INTEGER) return v;
  const r = Math.round(v * scale) / scale;
  return Object.is(r, -0) ? 0 : r;
}
export const r3 = (v: number): number => rounded(v, 1000);
/** A scale as the retarget writes one (retarget.ts `r6`). */
export const r6 = (v: number): number => rounded(v, 1e6);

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
    if (!Number.isFinite(e)) throw new Error(`reduce: frame ${i} error is ${e}, expected a finite number`);
    if (best === null || e > best.worst) best = { worst: e, frame: i };
  }
  return best;
}

/** The least-squares handles, or null to split a singular or unrepresentable fit. */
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
  const handles: [number, number] = [(r1 * s22 - r2 * s12) / det, (r2 * s11 - r1 * s12) / det];
  return handles.every(v => Number.isFinite(Math.fround(v))) ? handles : null;
}

/** A track's keys: the kept frames, then a knot at the worst frame of every span over the tolerance, until none is. */
export function fitTrack(times: readonly number[], samples: readonly number[], fit: Fit): ReducedKey[] {
  const n = times.length;
  const channels = fit.targets[0]!.length;
  const round = fit.round ?? r3;
  const keyOn = (i: number): ReducedKey => {
    const t = times[i]!;
    if (!Number.isFinite(Math.fround(t))) throw new Error(`reduce: frame ${i} time is ${t}, expected a finite float32`);
    const v = fit.targets[i]!.map(round);
    for (const [c, x] of v.entries()) {
      if (!Number.isFinite(Math.fround(x))) throw new Error(`reduce: frame ${i} channel ${c} is ${x}, expected a finite float32`);
    }
    return { t, v };
  };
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
  for (let i = 1; i < times.length; i++) {
    const step = times[i]! - times[i - 1]!;
    const sample = samples[i - 1]! + step;
    if (!Number.isFinite(sample)) throw new Error(`reduce: frame ${i} time step ${step} gives sample ${sample}, expected a finite time`);
    samples.push(sample);
  }
  return samples;
}

export function checkTrack(bone: string, label: string, xs: readonly number[], n: number): void {
  if (xs.length !== n) throw new Error(`reduce: bone "${bone}" has ${xs.length} ${label} value(s) for ${n} frame(s)`);
  for (const [i, x] of xs.entries()) {
    if (!Number.isFinite(x) || !Number.isFinite(Math.fround(x))) throw new Error(`reduce: bone "${bone}" ${label} at frame ${i} is ${x}, expected a finite float32`);
  }
}
