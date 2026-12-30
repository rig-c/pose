import { own, type RigcKey, type RigcTrack } from './idle-targets.ts';

/** Timelines stepped by the format: a key carries no ease and no curve, and no value lies between two keys. */
const STEPPED_BY_NATURE = new Set(['attachment', 'inherit', 'reset']);

export const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
/** Two times this close are one time (key times are written to 1e-6 s). */
export const EPS = 1e-7;

export const numeric = (v: unknown): v is number[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Sample a linear/stepped/Bézier numeric track at `t`. */
export function sampleNumericTrack(track: RigcTrack, t: number, width: number, easings: Readonly<Record<string, readonly number[]>>): number[] {
  const keys = track.keys;
  if (keys.length === 0) return Array(width).fill(1) as number[];
  if (t <= keys[0]!.t + EPS) return [...(keys[0]!.v as number[]).slice(0, width)];
  const last = keys[keys.length - 1]!;
  if (t >= last.t - EPS) return [...(last.v as number[]).slice(0, width)];
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (Math.abs(t - a.t) <= EPS) return [...(a.v as number[]).slice(0, width)];
    if (Math.abs(t - b.t) <= EPS) return [...(b.v as number[]).slice(0, width)];
    if (t > a.t && t < b.t) {
      const c = cutAt({ ...a }, b, t, easings);
      if ('v' in c) return c.v.slice(0, width);
      const va = a.v as number[];
      const vb = b.v as number[];
      return va.slice(0, width).map((v0, idx) => r6(v0 + ((t - a.t) / (b.t - a.t)) * (vb[idx]! - v0)));
    }
  }
  return [...(last.v as number[]).slice(0, width)];
}

/**
 * One idle track looped to `T` seconds: its keys repeated every `D` seconds and
 * cut at `T`, with the value interpolated there.
 *
 * - Where the idle's last key is at `D` and its first at 0 (a closed loop), the
 *   two are one key at each seam: the next cycle's first. A last key that
 *   differs from the first is a jump in the idle as a player loops it (at `D`
 *   it shows the first key), and the seam keys the first; `seams` says so.
 * - Where the last key is before `D`, the player holds it to `D`: it is keyed
 *   `stepped` (a timeline stepped by the format holds anyway).
 * - Where the first key is after 0, the player shows the setup value from each
 *   cycle's start to that key: a stepped setup key opens each later cycle. That
 *   needs the setup value as a key states it, which this reads only for a bone's
 *   translate, scale, shear and rotate (0, 1, 0, 0) and a slot's attachment.
 */
export function loopTrack(
  track: RigcTrack,
  D: number,
  T: number,
  easings: Readonly<Record<string, readonly number[]>>,
  setup: () => unknown,
): { track: RigcTrack; cycles: number; seams: string | null } | { reason: string } {
  if (track.lag !== undefined || track.stagger !== undefined) return { reason: `it carries ${track.lag !== undefined ? '"lag"' : '"stagger"'}, which shifts its keys per track or per member; a loop is cut by key time, so it is not carried` };
  const keys = track.keys;
  if (keys.length === 0) return { reason: 'it has no keys' };
  const nature = STEPPED_BY_NATURE.has(track.property);
  if (!nature && !keys.every((k) => numeric(k.v))) return { reason: 'a key\'s value is not a list of numbers (a per-member map or a model), and a cut needs the value between two keys' };
  if (!Number.isFinite(D) || D <= 0) return { reason: `the idle's duration is ${D}` };
  if (!Number.isFinite(T) || T < 0) return { reason: `the new animation's duration is ${T}; a cut needs a finite, non-negative time` };
  for (const [index, key] of keys.entries()) {
    if (!Number.isFinite(key.t) || key.t < 0 || key.t > D) return { reason: `keys[${index}] at t=${key.t}s must lie within [0, ${D}]` };
    if (index > 0 && key.t <= keys[index - 1]!.t) return { reason: `keys[${index}] at t=${key.t}s must follow t=${keys[index - 1]!.t}s strictly` };
  }
  const first = keys[0]!.t;
  const last = keys[keys.length - 1]!.t;
  let setupKey: unknown;
  if (first > EPS) {
    setupKey = setup();
    if (setupKey === undefined) return { reason: `its first key is at t=${first}s, so a loop shows the setup value of ${track.property} before it in every cycle, and this package does not read that value for this target` };
  }

  const shift = (k: RigcKey, off: number): RigcKey => {
    const out: RigcKey = { ...k, t: r6(off + k.t) };
    if (Array.isArray(k.curve)) out.curve = k.curve.map((x, i) => (i % 2 === 0 ? r6(off + x) : x));
    return out;
  };
  const hold = (k: RigcKey): void => {
    if (nature) return;
    delete k.curve;
    k.ease = 'stepped';
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const out: RigcKey[] = [];
  const jumps: number[] = [];
  let cycles = 0;
  for (let k = 0; k * D <= T + EPS; k++) {
    const off = k * D;
    if (k > 0) {
      const prev = out[out.length - 1]!;
      const opens: unknown = first > EPS ? setupKey : keys[0]!.v;
      if (prev.t >= r6(off) - EPS) {
        // The key that ends the last cycle sits on the seam: the loop shows the next cycle's start there.
        out.pop();
        if (!same(prev.v, opens)) jumps.push(r6(off));
      } else hold(prev);
      if (first > EPS) {
        const s: RigcKey = { t: r6(off), v: setupKey };
        if (!nature) s.ease = 'stepped';
        out.push(s);
      }
    }
    for (const key of keys) out.push(shift(key, off));
    cycles++;
    if (out[out.length - 1]!.t > T + EPS) break;
  }

  // The cut at T.
  const kept = out.filter((x) => x.t <= T + EPS);
  if (kept.length === 0) return { reason: `its first key, at t=${first}s, is past the new animation's ${T}s` };
  for (const x of kept) if (Math.abs(x.t - T) <= EPS) x.t = T;
  const after = out[kept.length];
  const end = kept[kept.length - 1]!;
  if (after !== undefined && end.t < T - EPS && !nature) {
    const c = cutAt(end, after, T, easings);
    if ('reason' in c) return c;
    kept.push({ t: T, v: c.v });
  }
  const tail = kept[kept.length - 1]!;
  delete tail.ease;
  delete tail.curve;
  const seams = jumps.length === 0 ? null : `the idle's last key (t=${last}s, ${JSON.stringify(keys[keys.length - 1]!.v)}) is not what it shows at its start (${JSON.stringify(first > EPS ? setupKey : keys[0]!.v)}); the loop keys the start at each seam, so it jumps at t=${jumps.map((t) => t.toFixed(3)).join(', ')}s`;
  return { track: { ...track, keys: kept }, cycles, seams };
}

/**
 * The value at `T` inside the segment from `a` to `b`, and `a`'s segment cut
 * there: stepped holds `a`; linear interpolates; a Bézier (a raw `curve`, or a
 * named easing turned into one as rigc turns it, AUTHORING §4.1) is split at
 * `T` by de Casteljau, so the part kept is the same curve.
 */
function cutAt(a: RigcKey, b: RigcKey, T: number, easings: Readonly<Record<string, readonly number[]>>): { v: number[] } | { reason: string } {
  const va = a.v as number[];
  const vb = b.v as number[];
  if (a.ease === 'stepped') return { v: [...va] };
  let curve: number[] | null = null;
  if (Array.isArray(a.curve)) curve = a.curve;
  else if (typeof a.ease === 'string') {
    const h = own(easings, a.ease);
    if (h === undefined || h.length !== 4) return { reason: `its easing "${a.ease}" is not in the motion spec's easings` };
    curve = va.flatMap((v0, c) => [a.t + (b.t - a.t) * h[0]!, v0 + (vb[c]! - v0) * h[1]!, a.t + (b.t - a.t) * h[2]!, v0 + (vb[c]! - v0) * h[3]!]);
  }
  if (curve === null) return { v: va.map((v0, c) => r6(v0 + ((T - a.t) / (b.t - a.t)) * (vb[c]! - v0))) };
  const kept: number[] = [];
  const v: number[] = [];
  va.forEach((v0, c) => {
    const [x1, y1, x2, y2] = curve.slice(c * 4, c * 4 + 4) as [number, number, number, number];
    const bez = (p0: number, p1: number, p2: number, p3: number, s: number) => {
      const u = 1 - s;
      return u * u * u * p0 + 3 * u * u * s * p1 + 3 * u * s * s * p2 + s * s * s * p3;
    };
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (bez(a.t, x1, x2, b.t, mid) < T) lo = mid;
      else hi = mid;
    }
    const s = (lo + hi) / 2;
    const lerp = (p: number, q: number) => p + (q - p) * s;
    const split = (p0: number, p1: number, p2: number, p3: number): [number, number, number] => {
      const p01 = lerp(p0, p1);
      const p12 = lerp(p1, p2);
      const p23 = lerp(p2, p3);
      const p012 = lerp(p01, p12);
      return [p01, p012, lerp(p012, lerp(p12, p23))];
    };
    const xs = split(a.t, x1, x2, b.t);
    const ys = split(v0, y1, y2, vb[c]!);
    kept.push(r6(xs[0]), r6(ys[0]), r6(xs[1]), r6(ys[1]));
    v.push(r6(ys[2]));
  });
  delete a.ease;
  a.curve = kept;
  return { v };
}
