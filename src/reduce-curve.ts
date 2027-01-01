import { f32 } from '@rig-c/core/compile';

/** A key as the reducer writes it: a time, its values, and a raw curve on the segment to the next key. */
export interface ReducedKey {
  t: number;
  v: number[];
  curve?: number[];
}

/** rig-c's `BEZIER_SIXTH` (`src/core/animation.ts`). */
const BEZIER_SIXTH = 0.16666667;
/** Pieces of the poser's polyline per Bézier segment — rig-c's `BEZIER_PIECES`. */
export const REDUCE_PIECES = 10;

/**
 * The forward differences follow rig-c's `bezierPolyline` in `src/core/animation.ts`.
 * The fit checks the nine interior points `[t1, v1, …, t9, v9]` for overflow
 * after the poser's float32 rounding.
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
  for (let i = 0; i < ts.length; i++) {
    if (!Number.isFinite(ts[i]) || !Number.isFinite(vs[i])) {
      throw new Error(`reduce: Bézier point ${i + 1} is (${ts[i]}, ${vs[i]}), expected finite float32 coordinates`);
    }
    out.push(ts[i]!, vs[i]!);
  }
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
export function segmentPoints(a: ReducedKey, b: ReducedKey, channel: number): number[] | null {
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
export function pointsAt(a: ReducedKey, b: ReducedKey, channel: number, points: readonly number[] | null, t: number): number {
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

/** Check keys supplied directly to the sampler, including tracks with no segments. */
function checkKey(key: ReducedKey): void {
  if (!Number.isFinite(Math.fround(key.t))) throw new Error(`reduce: key time is ${key.t}, expected a finite float32`);
  for (const [i, v] of key.v.entries()) {
    if (!Number.isFinite(Math.fround(v))) throw new Error(`reduce: key at ${key.t} channel ${i} is ${v}, expected a finite float32`);
  }
  if (key.curve) for (const [i, v] of key.curve.entries()) {
    if (!Number.isFinite(Math.fround(v))) throw new Error(`reduce: key at ${key.t} curve[${i}] is ${v}, expected a finite float32`);
  }
}

/** Channel `channel` of the segment from key `a` to key `b` (`a.curve` shapes it) at `t`, as rig-c's poser evaluates it. */
export function curveAt(a: ReducedKey, b: ReducedKey, channel: number, t: number): number {
  checkKey(a);
  checkKey(b);
  return pointsAt(a, b, channel, segmentPoints(a, b, channel), t);
}

/** Every channel of a whole track at each sample time: the key search (last key stored at or before `t`), then the segment. */
export function trackAt(keys: readonly ReducedKey[], samples: readonly number[], channels: number): number[][] {
  const stored = keys.map((k) => {
    checkKey(k);
    return storedTime(k.t);
  });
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
