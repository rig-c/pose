import { own, type RigcKey, type RigcTrack } from './idle-targets.ts';
import { EPS, numeric, r6 } from './idle-loop.ts';

/** Slice channels `[start, end)` from a numeric track's values and raw curves. */
export function sliceTrackChannels(track: RigcTrack, property: string, start: number, end: number): RigcTrack {
  return {
    ...track,
    property,
    keys: track.keys.map((k) => {
      const out: RigcKey = { ...k };
      if (numeric(k.v)) out.v = k.v.slice(start, end);
      if (Array.isArray(k.curve)) out.curve = k.curve.slice(start * 4, end * 4);
      return out;
    }),
  };
}

/** Split `track` at any extra times so its keys sit on the union of its own times and `extraTimes`, preserving every curve segment. */
function refineTrackAtTimes(track: RigcTrack, extraTimes: readonly number[], easings: Readonly<Record<string, readonly number[]>>): { track: RigcTrack } | { reason: string } {
  const keys: RigcKey[] = track.keys.map((k) => ({ ...k, ...(Array.isArray(k.v) ? { v: [...(k.v as number[])] } : {}), ...(Array.isArray(k.curve) ? { curve: [...k.curve] } : {}) }));
  if (keys.length === 0) return { track: { ...track, keys } };
  const tFirst = keys[0]!.t;
  const tLast = keys[keys.length - 1]!.t;
  const vFirst = [...(keys[0]!.v as number[])];
  const vLast = [...(keys[keys.length - 1]!.v as number[])];
  const sorted = [...extraTimes].map(r6).sort((x, y) => x - y);
  const before: RigcKey[] = [];
  const after: RigcKey[] = [];
  for (const rawT of sorted) {
    const t = r6(rawT);
    if (t < tFirst - EPS) {
      if (!before.some((k) => Math.abs(k.t - t) <= EPS)) before.push({ t, v: [...vFirst] });
      continue;
    }
    if (t > tLast + EPS) {
      if (!after.some((k) => Math.abs(k.t - t) <= EPS)) after.push({ t, v: [...vLast] });
      continue;
    }
    if (keys.some((k) => Math.abs(k.t - t) <= EPS)) continue;
    const idx = keys.findIndex((k, i) => i < keys.length - 1 && k.t < t - EPS && keys[i + 1]!.t > t + EPS);
    if (idx < 0) continue;
    const a = keys[idx]!;
    const b = keys[idx + 1]!;
    const va = a.v as number[];
    const vb = b.v as number[];
    if (a.ease === 'stepped') {
      keys.splice(idx + 1, 0, { t, v: [...va], ease: 'stepped' });
      continue;
    }
    let fullCurve: number[] | null = null;
    if (Array.isArray(a.curve)) fullCurve = [...a.curve];
    else if (typeof a.ease === 'string') {
      const h = own(easings, a.ease);
      if (h === undefined || h.length !== 4) return { reason: `its easing "${a.ease}" is not in the motion spec's easings` };
      fullCurve = va.flatMap((v0, c) => [a.t + (b.t - a.t) * h[0]!, v0 + (vb[c]! - v0) * h[1]!, a.t + (b.t - a.t) * h[2]!, v0 + (vb[c]! - v0) * h[3]!]);
    }
    if (fullCurve === null) {
      const vMid = va.map((v0, c) => r6(v0 + ((t - a.t) / (b.t - a.t)) * (vb[c]! - v0)));
      keys.splice(idx + 1, 0, { t, v: vMid });
      continue;
    }
    const leftCurve: number[] = [];
    const rightCurve: number[] = [];
    const vMid: number[] = [];
    va.forEach((v0, c) => {
      const [x1, y1, x2, y2] = fullCurve.slice(c * 4, c * 4 + 4) as [number, number, number, number];
      const bez = (p0: number, p1: number, p2: number, p3: number, s: number) => {
        const u = 1 - s;
        return u * u * u * p0 + 3 * u * u * s * p1 + 3 * u * s * s * p2 + s * s * s * p3;
      };
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (bez(a.t, x1, x2, b.t, mid) < t) lo = mid;
        else hi = mid;
      }
      const s = (lo + hi) / 2;
      const lerp = (p: number, q: number) => p + (q - p) * s;
      const splitBoth = (p0: number, p1: number, p2: number, p3: number): [number, number, number, number, number] => {
        const p01 = lerp(p0, p1);
        const p12 = lerp(p1, p2);
        const p23 = lerp(p2, p3);
        const p012 = lerp(p01, p12);
        const p123 = lerp(p12, p23);
        const p0123 = lerp(p012, p123);
        return [p01, p012, p0123, p123, p23];
      };
      const xs = splitBoth(a.t, x1, x2, b.t);
      const ys = splitBoth(v0, y1, y2, vb[c]!);
      leftCurve.push(r6(xs[0]), r6(ys[0]), r6(xs[1]), r6(ys[1]));
      vMid.push(r6(ys[2]));
      rightCurve.push(r6(xs[3]), r6(ys[3]), r6(xs[4]), r6(ys[4]));
    });
    delete a.ease;
    a.curve = leftCurve;
    keys.splice(idx + 1, 0, { t, v: vMid, curve: rightCurve });
  }
  if (keys.length > 0) {
    delete keys[keys.length - 1]!.ease;
    delete keys[keys.length - 1]!.curve;
  }
  const allKeys = [...before, ...keys, ...after];
  if (allKeys.length > 0) {
    delete allKeys[allKeys.length - 1]!.ease;
    delete allKeys[allKeys.length - 1]!.curve;
  }
  return { track: { ...track, keys: allKeys } };
}

type SegmentCurve = { kind: 'linear'; flat: boolean } | { kind: 'stepped-jump' } | { kind: 'bezier'; curve: number[] } | { reason: string };

function segmentCurveOf(
  key: RigcKey,
  v0: readonly number[],
  v1: readonly number[],
  t0: number,
  dt: number,
  chStart: number,
  chEnd: number,
  easings: Readonly<Record<string, readonly number[]>>,
): SegmentCurve {
  const flat = v0.every((x, c) => x === v1[c]);
  if (key.ease === 'stepped') return flat ? { kind: 'linear', flat: true } : { kind: 'stepped-jump' };
  if (Array.isArray(key.curve)) return { kind: 'bezier', curve: key.curve.slice(chStart * 4, chEnd * 4) };
  if (typeof key.ease === 'string') {
    const h = own(easings, key.ease);
    if (h === undefined || h.length !== 4) return { reason: `its easing "${key.ease}" is not in the motion spec's easings` };
    return {
      kind: 'bezier',
      curve: v0.flatMap((c0, c) => {
        const dv = v1[c]! - c0;
        return [r6(t0 + dt * h[0]!), r6(c0 + dv * h[1]!), r6(t0 + dt * h[2]!), r6(c0 + dv * h[3]!)];
      }),
    };
  }
  return { kind: 'linear', flat };
}

/**
 * Fold an `own` slot `rgb` track into channels `0..2` of a looped `rgba2` or `rgb2`
 * track on the union of their key times, keeping each channel group's own interpolation.
 *
 * Per rig-c `src/timelines.ts:29-33, 47-54, 915-921` and `src/compile.ts:1176-1181,
 * 1213-1223, 1580-1594, 1634-1646, 8064-8080, 9722-9754`:
 * - `rgba2` has 7 channels `[lr,lg,lb,la,dr,dg,db]` (28 raw curve numbers: `0..11` light RGB, `12..27` alpha + dark RGB).
 * - `rgb2` has 6 channels `[lr,lg,lb,dr,dg,db]` (24 raw curve numbers: `0..11` light RGB, `12..23` dark RGB).
 * - A named easing (`key.ease` in `motion.easings`) converts to its exact per-channel Bézier (`bezierForChannel`).
 * - `"stepped"` is key-wide only (`rawCurve` accepts `"stepped"` or `channels * 4` finite numbers): a stepped hold
 *   (`v0 === v1` on those channels) is flat and equals linear/collinear Bézier; a stepped jump (`v0 !== v1`) where the
 *   other channel group is flat stays `ease: "stepped"`; a stepped jump coinciding with a moving segment on the other
 *   channel group cannot be encoded in `rigc-motion/1` and is refused by name.
 */
export function foldRgbIntoTwoColour(carried: RigcTrack, rgbTrack: RigcTrack, easings: Readonly<Record<string, readonly number[]>>): { track: RigcTrack } | { reason: string } {
  const idleRefined = refineTrackAtTimes(carried, rgbTrack.keys.map((k) => k.t), easings);
  if ('reason' in idleRefined) return idleRefined;
  const rgbRefined = refineTrackAtTimes(rgbTrack, carried.keys.map((k) => k.t), easings);
  if ('reason' in rgbRefined) return rgbRefined;
  const idleKeys = idleRefined.track.keys;
  const rgbKeys = rgbRefined.track.keys;
  const outKeys: RigcKey[] = [];
  for (let i = 0; i < idleKeys.length; i++) {
    const ik = idleKeys[i]!;
    const rk = rgbKeys[i]!;
    const t0 = ik.t;
    const rgb0 = (rk.v as number[]).slice(0, 3);
    const rest0 = (ik.v as number[]).slice(3);
    const v = [...rgb0, ...rest0];
    const inext = idleKeys[i + 1];
    const rnext = rgbKeys[i + 1];
    if (inext === undefined || rnext === undefined) {
      outKeys.push({ t: t0, v });
      continue;
    }
    const t1 = inext.t;
    const dt = t1 - t0;
    const rgb1 = (rnext.v as number[]).slice(0, 3);
    const rest1 = (inext.v as number[]).slice(3);
    const rgbSeg = segmentCurveOf(rk, rgb0, rgb1, t0, dt, 0, 3, easings);
    if ('reason' in rgbSeg) return rgbSeg;
    const restSeg = segmentCurveOf(ik, rest0, rest1, t0, dt, 3, 3 + rest0.length, easings);
    if ('reason' in restSeg) return restSeg;
    if (rgbSeg.kind === 'stepped-jump' || restSeg.kind === 'stepped-jump') {
      const rgbCanStep = rgbSeg.kind === 'stepped-jump' || (rgbSeg.kind === 'linear' && rgbSeg.flat);
      const restCanStep = restSeg.kind === 'stepped-jump' || (restSeg.kind === 'linear' && restSeg.flat);
      if (rgbCanStep && restCanStep) {
        outKeys.push({ t: t0, v, ease: 'stepped' });
        continue;
      }
      return {
        reason: `its stepped segment [${t0}, ${t1}]s jumps ${carried.property}'s non-rgb channels (${JSON.stringify(rest0)} -> ${JSON.stringify(rest1)}) while rgb moves (${JSON.stringify(rgb0)} -> ${JSON.stringify(rgb1)}), and rigc-motion/1 has no per-channel "stepped" curve`,
      };
    }
    if (rgbSeg.kind === 'linear' && restSeg.kind === 'linear') {
      outKeys.push({ t: t0, v });
      continue;
    }
    const linearBezier = (v0: readonly number[], v1: readonly number[]): number[] =>
      v0.flatMap((c0, c) => {
        const dv = v1[c]! - c0;
        return [r6(t0 + dt / 3), r6(c0 + dv / 3), r6(t0 + (2 * dt) / 3), r6(c0 + (2 * dv) / 3)];
      });
    const rgbCurve = rgbSeg.kind === 'bezier' ? rgbSeg.curve : linearBezier(rgb0, rgb1);
    const restCurve = restSeg.kind === 'bezier' ? restSeg.curve : linearBezier(rest0, rest1);
    outKeys.push({ t: t0, v, curve: [...rgbCurve, ...restCurve] });
  }
  return { track: { ...carried, keys: outKeys } };
}
