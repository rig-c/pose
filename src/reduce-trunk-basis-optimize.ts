import { type ReducedKey, r3 } from './reduce-fit.ts';
import { type TrackBasis, checkFrames, evalTrack1D } from './reduce-trunk-basis-track.ts';

function solveMinPWL(terms: ReadonlyArray<{ a: number; b: number; w: number }>, lo: number, hi: number): number {
  const cands = [lo, hi];
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i]!;
    if (Math.abs(t.a) > 1e-12) {
      const r = -t.b / t.a;
      if (r > lo && r < hi) cands.push(r);
    }
  }
  let bestX = lo;
  let bestVal = Infinity;
  for (let c = 0; c < cands.length; c++) {
    const x = cands[c]!;
    let val = 0;
    for (let i = 0; i < terms.length; i++) {
      const t = terms[i]!;
      val += t.w * Math.abs(t.a * x + t.b);
    }
    if (!Number.isFinite(val)) throw new Error(`reduce: trunk objective at step ${x} is ${val}, expected a finite loss`);
    if (val < bestVal) {
      bestVal = val;
      bestX = x;
    }
  }
  return bestX;
}

export function optimizeBasis(
  basis: TrackBasis,
  lb: readonly number[],
  ub: readonly number[],
  wSmooth = 1.0,
  refY?: readonly number[],
  refD2?: readonly number[],
): { keys: ReducedKey[]; y: number[] } {
  const { keys, samples, K, spans, P, hx1s, hx2s, f0, cols, d2Cols, activeFrames, activeD2, x0 } = basis;
  const n = samples.length;
  checkFrames('lower bound', lb, n);
  checkFrames('upper bound', ub, n);
  if (refY !== undefined) checkFrames('reference angle', refY, n);
  if (refD2 !== undefined) checkFrames('reference second difference', refD2, Math.max(0, n - 2));
  if (!Number.isFinite(wSmooth) || wSmooth < 0) throw new Error(`reduce: trunk smoothing weight is ${wSmooth}, expected a finite nonnegative weight`);
  let stepLimit = 5;
  for (let i = 0; i < n; i++) {
    stepLimit = Math.max(stepLimit, Math.abs(ub[i]! - lb[i]!) * 5);
    if (!Number.isFinite(stepLimit)) throw new Error(`reduce: trunk step limit at frame ${i} is ${stepLimit} for bounds ${lb[i]} to ${ub[i]}, expected a finite step`);
  }
  const x = new Float64Array(x0);
  // An unsampled handle on a constant track would drift on every tied sweep.
  // Moving tracks retain the original first-candidate tie break (#251).
  const angle = keys[0]!.v[0]!;
  const flat = keys.every(({ v, curve }) => v[0] === angle && (curve === undefined || (curve[1] === angle && curve[3] === angle)));
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = f0[i]!;
    for (let p = 0; p < P; p++) s += cols[p]![i]! * x[p]!;
    y[i] = s;
  }
  const seamWeight = Math.abs(y[n - 1]! - y[0]!) < 2.0 ? 20.0 : 0.0;
  const seamDiff0 = y[n - 1]! - y[0]!;
  for (const pen of [2, 10, 50, 500, 10000, 100000]) {
    for (let sweep = 0; sweep < 12; sweep++) {
      for (let p = 0; p < P; p++) {
        const col = cols[p]!;
        const dcol = d2Cols[p]!;
        const af = activeFrames[p]!;
        const ad = activeD2[p]!;
        const terms: Array<{ a: number; b: number; w: number }> = [];
        for (let k = 0; k < ad.length; k++) {
          const i = ad[k]!;
          const targetD2 = refD2 !== undefined ? refD2[i]! : 0;
          const curD2 = y[i + 2]! - 2 * y[i + 1]! + y[i]! - targetD2;
          terms.push({ a: dcol[i]!, b: curD2, w: wSmooth / Math.max(1, n - 2) });
        }
        if (seamWeight > 0 && (Math.abs(col[0]!) > 1e-9 || Math.abs(col[n - 1]!) > 1e-9)) {
          const aSeam = col[n - 1]! - col[0]!;
          const bSeam = y[n - 1]! - y[0]! - seamDiff0;
          terms.push({ a: aSeam, b: bSeam, w: seamWeight });
        }
        for (let k = 0; k < af.length; k++) {
          const i = af[k]!;
          const ci = col[i]!;
          const mid = 0.5 * (lb[i]! + ub[i]!);
          const half = Math.max(1e-6, 0.5 * (ub[i]! - lb[i]!));
          const bMid = y[i]! - mid;
          terms.push({ a: ci, b: bMid - half, w: pen * 0.5 });
          terms.push({ a: ci, b: bMid + half, w: pen * 0.5 });
          if (refY !== undefined) {
            terms.push({ a: ci, b: y[i]! - refY[i]!, w: 1.0 / n });
          } else {
            terms.push({ a: ci, b: bMid, w: 1e-5 / n });
          }
        }
        if (flat && terms.length === 0) continue;
        const dx = solveMinPWL(terms, -stepLimit, stepLimit);
        if (Math.abs(dx) > 1e-9) {
          x[p]! += dx;
          for (let k = 0; k < af.length; k++) y[af[k]!]! += col[af[k]!]! * dx;
        }
      }
    }
  }
  const outKeys: ReducedKey[] = keys.map((k, j) => {
    const v0 = r3(x[j]!);
    if (j + 1 < K) {
      const cy1 = r3(x[K + j]!);
      const cy2 = r3(x[K + spans + j]!);
      if (k.curve === undefined) {
        const v1 = r3(x[j + 1]!);
        const lin1 = r3((2 * v0 + v1) / 3);
        const lin2 = r3((v0 + 2 * v1) / 3);
        if (Math.abs(cy1 - lin1) <= 0.001 && Math.abs(cy2 - lin2) <= 0.001) return { t: k.t, v: [v0] };
      }
      return { t: k.t, v: [v0], curve: [hx1s[j]!, cy1, hx2s[j]!, cy2] };
    }
    return { t: k.t, v: [v0] };
  });
  return { keys: outKeys, y: evalTrack1D(outKeys, samples) };
}
