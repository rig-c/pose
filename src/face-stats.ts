import type { FaceSpan } from './face-model.ts';

export const r3 = (v: number): number => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Even-sized samples can overflow `a + b` before dividing by 2. */
export function safeMedian(xs: readonly number[]): number {
  const m = median(xs);
  return Math.abs(m) === Infinity ? 2 * median(xs.map((v) => v / 2)) : m;
}

export function spanOf(xs: readonly number[]): FaceSpan {
  let min = Infinity;
  let max = -Infinity;
  for (const x of xs) {
    if (x < min) min = x;
    if (x > max) max = x;
  }
  return { min: r3(min), max: r3(max), range: r3(max - min) };
}

function ranksOf(xs: readonly number[]): number[] {
  const idx = xs.map((_, i) => i).sort((a, b) => xs[a]! - xs[b]!);
  const out = new Array<number>(xs.length).fill(0);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && xs[idx[j + 1]!]! === xs[idx[i]!]!) j++;
    const rank = 0.5 * (i + j);
    for (let k = i; k <= j; k++) out[idx[k]!] = rank;
    i = j + 1;
  }
  return out;
}

export function corrOf(a: readonly number[], b: readonly number[]): number {
  if (a.length < 2 || a.length !== b.length) return 1;
  const ra = ranksOf(a);
  const rb = ranksOf(b);
  const ma = ra.reduce((x, y) => x + y, 0) / ra.length;
  const mb = rb.reduce((x, y) => x + y, 0) / rb.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    const xa = ra[i]! - ma;
    const xb = rb[i]! - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-9 ? r3(num / den) : 1;
}
