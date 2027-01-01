import { type ReducedKey, trackAt } from './reduce-fit.ts';

// ---------------------------------------------------------------------------
// trunk-chain smoothing within the stated tolerance (rig-c/pose#116)
// ---------------------------------------------------------------------------

export interface TrackBasis {
  keys: readonly ReducedKey[];
  samples: readonly number[];
  K: number;
  spans: number;
  P: number;
  hx1s: number[];
  hx2s: number[];
  f0: number[];
  cols: Float64Array[];
  d2Cols: Float64Array[];
  activeFrames: number[][];
  activeD2: number[][];
  x0: Float64Array;
}

export function checkFrames(label: string, values: readonly number[], n: number): void {
  if (values.length !== n) throw new Error(`reduce: trunk ${label} has ${values.length} values for ${n} frames`);
  for (let i = 0; i < n; i++) {
    const v = Object.hasOwn(values, i) ? values[i] : undefined;
    if (!Number.isFinite(v)) throw new Error(`reduce: trunk ${label} at frame ${i} is ${v}, expected a finite number`);
  }
}

function checkTrack(keys: readonly ReducedKey[], samples: readonly number[]): void {
  if (!keys.length || !samples.length) throw new Error(`reduce: trunk has ${keys.length} keys and ${samples.length} samples, expected at least one of each`);
  checkFrames('sample time', samples, samples.length);
  for (let i = 1; i < samples.length; i++) {
    if (samples[i]! <= samples[i - 1]!) throw new Error(`reduce: trunk sample ${i} time is ${samples[i]} after ${samples[i - 1]}, expected increasing times`);
  }
  const storable = (x: number) => Number.isFinite(x) && Number.isFinite(Math.fround(x));
  for (let j = 0; j < keys.length; j++) {
    const k = keys[j];
    if (!Object.hasOwn(keys, j) || !k || !Object.hasOwn(k, 't') || !storable(k.t) || (j > 0 && k.t <= keys[j - 1]!.t)) {
      throw new Error(`reduce: trunk key ${j} time is ${k?.t}, expected an own finite float32 time in increasing order`);
    }
    if (!Object.hasOwn(k, 'v') || !Array.isArray(k.v) || !Object.hasOwn(k.v, 0) || !storable(k.v[0]!)) {
      throw new Error(`reduce: trunk key ${j} value is ${k.v?.[0]}, expected an own finite float32 value`);
    }
    const c = k.curve;
    if (c !== undefined && (!Object.hasOwn(k, 'curve') || !Array.isArray(c) || c.length !== 4 || [0, 1, 2, 3].some((i) => !Object.hasOwn(c, i) || !storable(c[i]!)))) {
      throw new Error(`reduce: trunk key ${j} curve is [${c}], expected four own finite float32 coordinates`);
    }
  }
}

function evaluate(keys: readonly ReducedKey[], samples: readonly number[]): number[] {
  return trackAt(keys, samples, 1).map(([v], i) => {
    if (!Number.isFinite(v)) throw new Error(`reduce: trunk evaluated to ${v} at frame ${i} (t=${samples[i]}), expected a finite angle`);
    return v!;
  });
}

export function evalTrack1D(keys: readonly ReducedKey[], samples: readonly number[]): number[] {
  checkTrack(keys, samples);
  return evaluate(keys, samples);
}

export function buildBasis(keys: readonly ReducedKey[], samples: readonly number[]): TrackBasis {
  checkTrack(keys, samples);
  const K = keys.length;
  const n = samples.length;
  const spans = K - 1;
  const hx1s: number[] = [];
  const hx2s: number[] = [];
  for (let j = 0; j < spans; j++) {
    const t0 = keys[j]!.t;
    const t1 = keys[j + 1]!.t;
    hx1s.push(t0 + (t1 - t0) / 3);
    hx2s.push(t0 + (2 * (t1 - t0)) / 3);
  }
  const zeroKeys: ReducedKey[] = keys.map((k, j) => (j + 1 < K ? { t: k.t, v: [0], curve: [hx1s[j]!, 0, hx2s[j]!, 0] } : { t: k.t, v: [0] }));
  const f0 = evaluate(zeroKeys, samples);
  const P = K + 2 * spans;
  const cols: Float64Array[] = [];
  for (let p = 0; p < P; p++) {
    const testKeys = zeroKeys.map((k) => ({ t: k.t, v: [...k.v], ...(k.curve !== undefined ? { curve: [...k.curve] } : {}) }));
    if (p < K) testKeys[p]!.v[0] = 1;
    else if (p < K + spans) testKeys[p - K]!.curve![1] = 1;
    else testKeys[p - K - spans]!.curve![3] = 1;
    const fp = evaluate(testKeys, samples);
    const col = new Float64Array(n);
    for (let i = 0; i < n; i++) col[i] = fp[i]! - f0[i]!;
    cols.push(col);
  }
  const d2Cols: Float64Array[] = cols.map((col) => {
    const d = new Float64Array(Math.max(0, n - 2));
    for (let i = 0; i < n - 2; i++) d[i] = col[i + 2]! - 2 * col[i + 1]! + col[i]!;
    return d;
  });
  const activeFrames: number[][] = cols.map((col) => {
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (Math.abs(col[i]!) > 1e-9) idx.push(i);
    return idx;
  });
  const activeD2: number[][] = d2Cols.map((dcol) => {
    const idx: number[] = [];
    for (let i = 0; i < dcol.length; i++) if (Math.abs(dcol[i]!) > 1e-9) idx.push(i);
    return idx;
  });
  const x0 = new Float64Array(P);
  for (let j = 0; j < K; j++) x0[j] = keys[j]!.v[0]!;
  for (let j = 0; j < spans; j++) {
    const c = keys[j]!.curve;
    if (c !== undefined) {
      x0[K + j] = c[1]!;
      x0[K + spans + j] = c[3]!;
    } else {
      x0[K + j] = (2 * keys[j]!.v[0]! + keys[j + 1]!.v[0]!) / 3;
      x0[K + spans + j] = (keys[j]!.v[0]! + 2 * keys[j + 1]!.v[0]!) / 3;
    }
  }
  return { keys, samples, K, spans, P, hx1s, hx2s, f0, cols, d2Cols, activeFrames, activeD2, x0 };
}
