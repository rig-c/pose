import type { RigcKey, RigcTrack } from './idle-targets.ts';
import { EPS, r6 } from './idle-loop.ts';
import { easingHandles, finiteChannels, trackProblem } from './idle-colour-input.ts';
import { refineTrackAtTimes } from './idle-colour-refine.ts';

export { sliceTrackChannels } from './idle-colour-input.ts';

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
    const h = easingHandles(easings, key.ease);
    if ('reason' in h) return h;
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
  if (!Object.hasOwn(carried, 'slot') || !Object.hasOwn(rgbTrack, 'slot') ||
      typeof carried.slot !== 'string' || carried.slot === '' || carried.slot !== rgbTrack.slot) {
    return { reason: 'both colour tracks must name the same nonempty slot in their own slot fields' };
  }
  if ((carried.property !== 'rgb2' && carried.property !== 'rgba2') || rgbTrack.property !== 'rgb') {
    return { reason: `folding ${carried.property} with ${rgbTrack.property} needs rgb2 or rgba2 and rgb on the same slot` };
  }
  const width = carried.property === 'rgb2' ? 6 : 7;
  const reason = trackProblem(carried, width) ?? trackProblem(rgbTrack, 3);
  if (reason) return { reason };
  const idleRefined = refineTrackAtTimes(carried, rgbTrack.keys.map((k) => k.t), easings);
  if ('reason' in idleRefined) return idleRefined;
  const rgbRefined = refineTrackAtTimes(rgbTrack, carried.keys.map((k) => k.t), easings);
  if ('reason' in rgbRefined) return rgbRefined;
  const idleKeys = idleRefined.track.keys;
  const rgbKeys = rgbRefined.track.keys;
  if (idleKeys.length !== rgbKeys.length || idleKeys.some((k, i) => {
    const t = rgbKeys[i]!.t;
    return Math.abs(k.t - t) > EPS && r6(k.t) !== r6(t);
  })) {
    return { reason: `${carried.property} and rgb cannot align their key times (${idleKeys.length} and ${rgbKeys.length} keys)` };
  }
  const outKeys: RigcKey[] = [];
  for (let i = 0; i < idleKeys.length; i++) {
    const ik = idleKeys[i]!;
    const rk = rgbKeys[i]!;
    const t0 = ik.t;
    const rgb0 = (rk.v as number[]).slice(0, 3);
    const rest0 = (ik.v as number[]).slice(3);
    const v = [...rgb0, ...rest0];
    if (!finiteChannels(v, width)) return { reason: `${carried.property} interpolation overflows at t=${t0}s` };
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
    const curve = [...rgbCurve, ...restCurve];
    if (!finiteChannels(curve, width * 4)) return { reason: `${carried.property} curve overflows at t=${t0}s` };
    outKeys.push({ t: t0, v, curve });
  }
  return { track: { ...carried, keys: outKeys } };
}
