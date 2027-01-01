import { own, type RigcKey } from './idle-targets.ts';

export const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;

function finiteChannels(values: unknown, width: number): values is number[] {
  return Array.isArray(values) && values.length === width
    && values.findIndex((value, i) => !Object.hasOwn(values, i) || !Number.isFinite(value)) === -1;
}

export const numeric = (v: unknown): v is number[] => Array.isArray(v) && v.length > 0 && finiteChannels(v, v.length);

export function keyCurveProblem(key: RigcKey, width: number): string | undefined {
  for (const field of ['ease', 'curve'] as const) {
    if (field in key && !Object.hasOwn(key, field)) return `inherits ${field}; interpolation must be stated on the key`;
  }
  const curve = own<unknown>(key, 'curve');
  if (key.ease !== undefined && (typeof key.ease !== 'string' || !key.ease || curve !== undefined)) {
    return 'needs one easing name or one raw curve';
  }
  if (curve !== undefined && curve !== 'stepped' && !finiteChannels(curve, width * 4)) {
    return `curve needs ${width * 4} finite numbers or "stepped"`;
  }
}

/**
 * The value at `T` inside the segment from `a` to `b`, and `a`'s segment cut
 * there: stepped holds `a`; linear interpolates; a Bézier (a raw `curve`, or a
 * named easing turned into one as rigc turns it, AUTHORING §4.1) is split at
 * `T` by de Casteljau, so the part kept is the same curve.
 */
export function cutAt(a: RigcKey, b: RigcKey, T: number, easings: Readonly<Record<string, readonly number[]>>): { v: number[] } | { reason: string } {
  const va = a.v as number[];
  const vb = b.v as number[];
  const raw = own<unknown>(a, 'curve');
  if (a.ease === 'stepped' || raw === 'stepped') return { v: [...va] };
  const at = `t=${T}s in the segment at ${a.t}–${b.t}s`;
  let curve: number[] | null = null;
  if (Array.isArray(raw)) curve = raw as number[];
  else if (typeof a.ease === 'string') {
    const h = own(easings, a.ease);
    if (h === undefined) return { reason: `its easing "${a.ease}" is not in the motion spec's easings` };
    if (!finiteChannels(h, 4)) return { reason: `its easing "${a.ease}" needs four finite handles` };
    curve = va.flatMap((v0, c) => [a.t + (b.t - a.t) * h[0]!, v0 + (vb[c]! - v0) * h[1]!, a.t + (b.t - a.t) * h[2]!, v0 + (vb[c]! - v0) * h[3]!]);
  }
  if (curve === null) {
    const v = va.map((v0, c) => r6(v0 + ((T - a.t) / (b.t - a.t)) * (vb[c]! - v0)));
    const bad = v.findIndex(n => !Number.isFinite(n));
    return bad === -1 ? { v } : { reason: `channel ${bad} needs a finite cut value at ${at}, found ${v[bad]}` };
  }
  const bad = curve.findIndex(n => !Number.isFinite(n));
  if (bad !== -1) return { reason: `curve handle ${bad} is ${curve[bad]} at ${at}; a cut needs finite handles` };
  const kept: number[] = [];
  const v: number[] = [];
  for (const [c, v0] of va.entries()) {
    const [x1, y1, x2, y2] = curve.slice(c * 4, c * 4 + 4) as [number, number, number, number];
    const bez = (p0: number, p1: number, p2: number, p3: number, s: number) => {
      const u = 1 - s;
      return u * u * u * p0 + 3 * u * u * s * p1 + 3 * u * s * s * p2 + s * s * s * p3;
    };
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      const x = bez(a.t, x1, x2, b.t, mid);
      if (!Number.isFinite(x)) return { reason: `channel ${c} produced curve time ${x} at ${at}; a cut needs finite times` };
      if (x < T) lo = mid;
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
    const values = [r6(xs[0]), r6(ys[0]), r6(xs[1]), r6(ys[1]), r6(ys[2])];
    if (!values.every(Number.isFinite)) return { reason: `channel ${c} needs finite cut handles and value at ${at}, found [${values}]` };
    kept.push(...values.slice(0, 4));
    v.push(values[4]!);
  }
  delete a.ease;
  a.curve = kept;
  return { v };
}
