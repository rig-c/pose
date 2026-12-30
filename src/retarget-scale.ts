/** Figure measurements in picture pixels and setup units. */
import type { Rest } from './map.ts';
import { type legsOf, percentile, SIDES, type Side, STRAIGHT_PERCENTILE } from './legs.ts';

/** The hip's pivot against the thigh roots, at setup (rig-c/pose#47). */
export interface Pivot {
  bone: string;
  roots: [string, string];
  /** Hip origin − the roots' midpoint, world units. */
  offset: Pt;
  distance: number;
  /** The distance in hip widths (the roots' distance apart). */
  hipWidths: number;
}

type Pt = [number, number];

/** A ratio band, rig units per picture px: the rig's length over the picture's straight (95th percentile) length, to over its median. */
export interface ScaleBand {
  /** rig / picture 95th percentile — the factor that matches the length where the picture shows it longest. */
  lo: number;
  /** rig / picture median — the factor that matches it on the median frame. */
  hi: number;
}

/** rig-c/pose#240: the figure scale beside what it could have been read off instead. */
export interface ScaleFit {
  /** The `translate.scale.pose` segment: its median picture length (what the factor divides by) against its 95th percentile. */
  segment: { joints: [string, string]; median: number; straight: number; ratio: number };
  /** Each side's leg, hip → ankle: the rig's at setup (thigh origin → ankle, units), the picture's median and 95th percentile (px), and the band rig ÷ those; null without both legs. */
  leg: { rig: Record<Side, number>; median: Record<Side, number>; straight: Record<Side, number>; band: ScaleBand; within: boolean } | null;
  /** The hips' width: the rig's thigh roots apart at setup (units), the picture's r_hip → l_hip median and 95th percentile (px), and the band; null without both legs and both hips read. */
  hip: { rig: number; median: number; straight: number; band: ScaleBand; within: boolean } | null;
  /** Whether `scale.factor` lies outside the leg band and outside the hip band (`withinPx`); null unless both are read. */
  outside: boolean | null;
  /** The translated joint's range over the frames, x and y: the pose's in px, the keyed bone's world origin in units — each also in leg lengths (the pose's straight leg, the rig's at setup, the two sides' mean) and hip widths (the pose's 95th percentile, the rig's at setup); null where the unit is not read. */
  travel: {
    joint: string;
    bone: string;
    pose: { x: number; y: number; legs: [number, number] | null; hips: [number, number] | null };
    rig: { x: number; y: number; legs: [number, number] | null; hips: [number, number] | null };
  };
}

/**
 * Whether `scale.factor` sizes a length as the picture shows it: the rig's
 * length carried into the picture by the factor (rig ÷ factor, px) lies between
 * the picture's median and 95th percentile, give or take one picture px — the
 * picture's own unit, so a band the picture never widened (a length it shows the
 * same on every frame) is not missed by a rounding the picture cannot show.
 */
export function withinPx(factor: number, rig: number, median: number, straight: number): boolean {
  const px = rig / factor;
  return px >= Math.min(median, straight) - 1 && px <= Math.max(median, straight) + 1;
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The translated bone's origin against the midpoint of the two legs' first bones, at setup. */
export function pivotOf(rest: Rest, bone: string | null, legs: ReturnType<typeof legsOf> | null): Pivot | null {
  if (bone === null || legs === null || !('legs' in legs)) return null;
  const roots: [string, string] = [legs.legs.r.chain.bones[0]!, legs.legs.l.chain.bones[0]!];
  const a = rest.get(roots[0])!;
  const b = rest.get(roots[1])!;
  const h = rest.get(bone)!;
  const offset: Pt = [h.worldX - (a.worldX + b.worldX) / 2, h.worldY - (a.worldY + b.worldY) / 2];
  const width = Math.hypot(b.worldX - a.worldX, b.worldY - a.worldY);
  const distance = Math.hypot(offset[0], offset[1]);
  return { bone, roots, offset, distance, hipWidths: width > 1e-9 ? distance / width : NaN };
}

/** Two bones' setup origins apart, world units: the rig's hip width when they are the thigh roots. */
export function rootsApart(rest: Rest, a: string, b: string): number {
  const x = rest.get(a)!;
  const y = rest.get(b)!;
  return Math.hypot(y.worldX - x.worldX, y.worldY - x.worldY);
}

const rangeOf = (xs: readonly number[]): number => (xs.length === 0 ? 0 : Math.max(...xs) - Math.min(...xs));

/** rig-c/pose#240: the SCALE reading, from fields the retarget already read — nothing here changes a key. */
export function scaleFitOf(o: {
  joints: [string, string]; joint: string; bone: string; lengths: number[]; factor: number;
  series: ReadonlyMap<string, Pt[]>; good: ReadonlyMap<string, boolean[]>;
  legLength: Record<Side, number> | null; legStraight: Record<Side, number> | null; rigLeg: Record<Side, number> | null;
  rigHip: number | null; origin: readonly Pt[];
}): ScaleFit {
  const segMedian = median(o.lengths);
  const segStraight = percentile(o.lengths, STRAIGHT_PERCENTILE);
  const leg = o.legLength === null || o.legStraight === null || o.rigLeg === null ? null : (() => {
    const rig = o.rigLeg!, med = o.legLength!, str = o.legStraight!;
    const at = (q: Record<Side, number>) => SIDES.map((s) => rig[s] / q[s]);
    return { rig, median: med, straight: str, band: { lo: Math.min(...at(str)), hi: Math.max(...at(med)) }, within: SIDES.some((s) => withinPx(o.factor, rig[s], med[s], str[s])) };
  })();
  const hipWidths: number[] = [];
  const R = o.series.get('r_hip'), L = o.series.get('l_hip'), gr = o.good.get('r_hip'), gl = o.good.get('l_hip');
  if (R !== undefined && L !== undefined && gr !== undefined && gl !== undefined) {
    for (let i = 0; i < R.length; i++) if (gr[i] && gl[i]) hipWidths.push(Math.hypot(L[i]![0] - R[i]![0], L[i]![1] - R[i]![1]));
  }
  const hipMedian = hipWidths.length === 0 ? NaN : median(hipWidths);
  const hipStraight = percentile(hipWidths, STRAIGHT_PERCENTILE);
  const hip = o.rigHip === null || !(hipMedian > 1e-6) || !(hipStraight > 1e-6) || !(o.rigHip > 1e-6) ? null
    : { rig: o.rigHip, median: hipMedian, straight: hipStraight, band: { lo: o.rigHip / hipStraight, hi: o.rigHip / hipMedian }, within: withinPx(o.factor, o.rigHip, hipMedian, hipStraight) };
  const P = o.series.get(o.joint)!;
  const px = rangeOf(P.map((p) => p[0])), py = rangeOf(P.map((p) => p[1]));
  const ux = rangeOf(o.origin.map((p) => p[0])), uy = rangeOf(o.origin.map((p) => p[1]));
  const mean = (q: Record<Side, number>) => (q.r + q.l) / 2;
  const per = (x: number, y: number, unit: number | null): [number, number] | null => (unit === null || !(unit > 1e-6) ? null : [x / unit, y / unit]);
  return {
    segment: { joints: o.joints, median: segMedian, straight: segStraight, ratio: segMedian / segStraight },
    leg,
    hip,
    outside: leg === null || hip === null ? null : !leg.within && !hip.within,
    travel: {
      joint: o.joint,
      bone: o.bone,
      pose: { x: px, y: py, legs: per(px, py, o.legStraight === null ? null : mean(o.legStraight)), hips: per(px, py, hip === null ? null : hip.straight) },
      rig: { x: ux, y: uy, legs: per(ux, uy, o.rigLeg === null ? null : mean(o.rigLeg)), hips: per(ux, uy, hip === null ? null : hip.rig) },
    },
  };
}

/**
 * Centred figure measurements use the nearest full window at both ends.
 * Keep its finite values in stable order as it slides. Removing the first
 * equal value and inserting after ties preserves even the order of signed
 * zeros. Interpolate in the same arithmetic order as legs.ts percentile.
 */
export function windowPercentile(xs: readonly number[], radius: number, q: number): number[] {
  const n = xs.length;
  const w = Math.min(radius, Math.floor((n - 1) / 2));
  if (w <= 0) return [...xs];
  const sorted = xs.slice(0, 2 * w + 1).filter(Number.isFinite).sort((a, b) => a - b);
  const out = new Array<number>(n);
  for (let i = w; i < n - w; i++) {
    if (i > w) {
      const leaving = xs[i - w - 1]!;
      const entering = xs[i + w]!;
      if (Number.isFinite(leaving)) sorted.splice(sorted.indexOf(leaving), 1);
      if (Number.isFinite(entering)) {
        let left = 0;
        let right = sorted.length;
        while (left < right) {
          const mid = (left + right) >>> 1;
          if (sorted[mid]! <= entering) left = mid + 1;
          else right = mid;
        }
        sorted.splice(left, 0, entering);
      }
    }
    const pos = q * (sorted.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(sorted.length - 1, lo + 1);
    out[i] = sorted.length === 0 ? NaN : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
  }
  out.fill(out[w]!, 0, w);
  out.fill(out[n - 1 - w]!, n - w);
  return out;
}
