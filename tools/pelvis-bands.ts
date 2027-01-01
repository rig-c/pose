import type { Feet, Side } from '../src/legs.ts';

type Pt = [number, number];

export interface PelvisPaths {
  windows: Array<[number, number]>;
  refHip: Array<Pt | null>;
  rigHip: Pt[];
  refWidth: number;
  rigWidth: number;
  refLeg: number;
  rigLeg: number;
}

export const median = (xs: number[]): number => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

const range = (xs: number[]): number => Math.max(...xs) - Math.min(...xs);

export interface Band {
  window: [number, number];
  vertical: { reference: number; rig: number; ratio: number; referenceHipWidths: number; rigHipWidths: number };
  lateral: { reference: number; rig: number; ratio: number };
  rebound: { minima: Array<{ frame: number; reference: number; rig: number; ratio: number }>; median: number | null };
  feet: { plants: Array<{ side: string; frames: [number, number]; vertical: number; horizontal: number }>; worstVertical: number; worstHorizontal: number; lowest: number; lowestFrames: number };
}

/** Compare hip motion and planted feet inside each requested frame window. */
export function measureBands(
  paths: PelvisPaths, n: number, feet: Pick<Feet, 'jumps' | 'supports'> | null,
  rigLegSide: Record<Side, number>, tip: (i: number, side: Side) => Pt,
): Band[] {
  const { windows, refHip, rigHip, refWidth, rigWidth, refLeg, rigLeg } = paths;
  const jump = new Set<number>();
  for (const [a, b] of feet?.jumps ?? []) for (let i = a; i <= b; i++) jump.add(i);

  return windows.map(([a, b]): Band => {
    const idx = Array.from({ length: b - a + 1 }, (_, k) => a + k);
    const ry = idx.flatMap((i) => (refHip[i] ? [refHip[i]![1]] : []));
    if (ry.length === 0) throw new Error(`window ${a}–${b} has no reference hip positions, expected at least one frame with both hips`);
    const rx = idx.flatMap((i) => (refHip[i] ? [refHip[i]![0]] : []));
    const gy = idx.map((i) => rigHip[i]![1]);
    const gx = idx.map((i) => rigHip[i]![0]);
    const vertical = { reference: range(ry) / refLeg, rig: range(gy) / rigLeg, ratio: 0, referenceHipWidths: range(ry) / refWidth, rigHipWidths: range(gy) / rigWidth };
    vertical.ratio = vertical.rig / vertical.reference;
    const lateral = { reference: range(rx) / refWidth, rig: range(gx) / rigWidth, ratio: 0 };
    lateral.ratio = lateral.rig / lateral.reference;
    // Heights: the reference's −y (picture y down), the rig's y (world y up), each in its own leg lengths.
    const hRef = (i: number) => (refHip[i] ? -refHip[i]![1] / refLeg : NaN);
    const hRig = (i: number) => rigHip[i]![1] / rigLeg;
    const acc = (h: (i: number) => number, k: number) => (k - 1 >= 0 && k + 1 < n ? h(k + 1) - 2 * h(k) + h(k - 1) : NaN);
    const minima: Band['rebound']['minima'] = [];
    for (let i = a + 2; i <= b - 2; i++) {
      const v = hRef(i);
      if (!Number.isFinite(v)) continue;
      let lowest = true;
      for (let j = i - 2; j <= i + 2; j++) if (j !== i && (hRef(j) < v || (hRef(j) === v && j < i))) lowest = false;
      if (!lowest) continue;
      const peak = (h: (i: number) => number) => Math.max(...[-2, -1, 0, 1, 2].map((d) => acc(h, i + d)).filter(Number.isFinite));
      const pr = peak(hRef);
      const pg = peak(hRig);
      minima.push({ frame: i, reference: pr, rig: pg, ratio: pg / pr });
    }
    const rebound = { minima, median: minima.length === 0 ? null : median(minima.map((m) => m.ratio)) };
    const plants: Band['feet']['plants'] = [];
    for (const s of feet?.supports ?? []) {
      const lo = Math.max(a, s.frames[0]);
      const hi = Math.min(b, s.frames[1]);
      if (lo > hi) continue;
      const pts = Array.from({ length: hi - lo + 1 }, (_, k) => tip(lo + k, s.side));
      plants.push({ side: s.side, frames: [lo, hi], vertical: range(pts.map((p) => p[1])) / rigLegSide[s.side], horizontal: range(pts.map((p) => p[0])) / rigLegSide[s.side] });
    }
    const low = idx.filter((i) => !jump.has(i)).map((i) => Math.min(tip(i, 'r')[1], tip(i, 'l')[1]));
    return {
      window: [a, b],
      vertical,
      lateral,
      rebound,
      feet: {
        plants,
        worstVertical: Math.max(0, ...plants.map((p) => p.vertical)),
        worstHorizontal: Math.max(0, ...plants.map((p) => p.horizontal)),
        lowest: low.length === 0 ? NaN : range(low) / rigLeg,
        lowestFrames: low.length,
      },
    };
  });
}
