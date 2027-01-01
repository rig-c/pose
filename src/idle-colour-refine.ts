import type { RigcKey, RigcTrack } from './idle-targets.ts';
import { EPS, r6 } from './idle-loop.ts';
import { easingHandles, finiteChannels, stepped } from './idle-colour-input.ts';

/** Split `track` at any extra times so its keys sit on the union of its own times and `extraTimes`, preserving every curve segment. */
export function refineTrackAtTimes(track: RigcTrack, extraTimes: readonly number[], easings: Readonly<Record<string, readonly number[]>>): { track: RigcTrack } | { reason: string } {
  const keys = track.keys.map((k): RigcKey => {
    const copy = { ...k };
    if (stepped(k.curve)) {
      delete copy.curve;
      copy.ease = 'stepped';
    }
    return copy;
  });
  const tFirst = keys[0]!.t;
  const tLast = keys[keys.length - 1]!.t;
  const vFirst = [...(keys[0]!.v as number[])];
  const vLast = [...(keys[keys.length - 1]!.v as number[])];
  const before: RigcKey[] = [];
  const after: RigcKey[] = [];
  // Compare at both original and writer precision. Looping may have rounded one side already.
  for (const rawT of extraTimes) {
    const t = r6(rawT);
    if (keys.some(k => Math.abs(k.t - rawT) <= EPS || r6(k.t) === t)) continue;
    if (t < tFirst - EPS) {
      if (!before.some((k) => Math.abs(k.t - t) <= EPS)) before.push({ t, v: [...vFirst] });
      continue;
    }
    if (t > tLast + EPS) {
      if (!after.some((k) => Math.abs(k.t - t) <= EPS)) after.push({ t, v: [...vLast] });
      continue;
    }
    const idx = keys.findIndex((k, i) => i < keys.length - 1 && k.t < t - EPS && keys[i + 1]!.t > t + EPS);
    if (idx < 0) return { reason: `${track.property} cannot locate a segment for t=${t}s` };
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
      const h = easingHandles(easings, a.ease);
      if ('reason' in h) return h;
      fullCurve = va.flatMap((v0, c) => [a.t + (b.t - a.t) * h[0]!, v0 + (vb[c]! - v0) * h[1]!, a.t + (b.t - a.t) * h[2]!, v0 + (vb[c]! - v0) * h[3]!]);
    }
    if (fullCurve === null) {
      const vMid = va.map((v0, c) => r6(v0 + ((t - a.t) / (b.t - a.t)) * (vb[c]! - v0)));
      keys.splice(idx + 1, 0, { t, v: vMid });
      continue;
    }
    if (!finiteChannels(fullCurve, va.length * 4)) return { reason: `${track.property} curve overflows at t=${a.t}s` };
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
  return { track: { ...track, keys: [...before, ...keys, ...after] } };
}
