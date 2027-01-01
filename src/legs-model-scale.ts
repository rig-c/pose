import type { Side } from './legs-chains.ts';

/** A segment's straight length: this percentile of its picture length over the sequence. */
export const STRAIGHT_PERCENTILE = 0.95;

/** Linear-interpolated percentile (numpy's default) of the finite values. */
export function percentile(xs: readonly number[], q: number): number {
  if (!Number.isFinite(q) || q < 0 || q > 1) return NaN;
  const s = xs.filter((x, i) => Object.hasOwn(xs, i) && Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(s.length - 1, lo + 1);
  const a = s[lo]!, b = s[hi]!, t = pos - lo;
  const delta = b - a;
  // Keep the original rounding unless opposite signs overflow the difference.
  return Number.isFinite(delta) ? a + delta * t : a * (1 - t) + b * t;
}

export interface SupportScaleRun {
  side: Side;
  frames: [number, number];
  /** The lowest and highest scale asked on the run's frames. */
  asked: { min: number; max: number };
  /** The lowest and highest scale keyed on the run's frames (clamped at `bound` when `asked` went under #95's bound). */
  used: { min: number; max: number };
  /** Present when `asked` went under #95's bound on any frame of the run: the lowest bound on the run, and the largest hip rise (world units, ≥ 0). */
  clamped?: { bound: number; hipRise: number };
}

export interface ClampedScaleRun {
  frames: [number, number];
  limit: 'low' | 'high';
  /** The lowest and highest scale asked (`picture length ÷ straight`) on the clamped run's frames (#225). */
  asked: { min: number; max: number };
}

export interface LegScale {
  chain: string;
  bone: string;
  joints: [string, string];
  /** The straight length: the larger of the two sides' 95th-percentile picture lengths for this segment (#148), weighted by the bone's setup length share when the rig's legs differ at setup (#225), px. */
  straight: number;
  /** The picture length over the straight length, before the clamp: lowest, median, highest. */
  ratio: { min: number; median: number; max: number };
  /** The range the scale is clamped to. */
  limits: [number, number];
  /** Runs of frames clamped at the low and at the high limit. */
  low: Array<[number, number]>;
  high: Array<[number, number]>;
  /** Runs of frames clamped at the low or high limit, with the asked scale range on each run (#225). */
  clamped?: ClampedScaleRun[];
  /** The scale keyed on each frame (clamped). */
  scale: number[];
  /** The scale the pose asked for on each frame before the clamp floor (`min(ratio, limits[1])`, rig-c/pose#107). */
  asked: number[];
  /** The picture's scale on each frame, before either limit: picture length ÷ straight (rig-c/pose#237). */
  picture: number[];
  /**
   * rig-c/pose#237: on the frames this segment was clamped (`scale ≠ picture`)
   * while its side was free (the other foot supporting, or tracked), what the
   * clamps on that leg did to the free ankle: its height keyed against its
   * height with every segment of that side at the picture's scale, the other
   * leg as keyed on both. Absent with no supports read, or no clamped frame.
   */
  free?: FreeAnkleShift;
  /**
   * rig-c/pose#133: under `--plant-feet`, runs of supporting frames on this
   * segment where the asked scale went under `limits[0]` and followed `asked`
   * down to the bound #95 derives from the leg's own range (`min(limits[0], r(i))`).
   * Absent when no supporting frame on this segment asked under `limits[0]`.
   */
  support?: SupportScaleRun[];
}

/** rig-c/pose#237: one mapped leg segment's picture length ÷ its straight length (the one `--leg-scale` scales against), read with or without the flag. */
export interface LegSegmentRatio {
  chain: string;
  bone: string;
  joints: [string, string];
  /** px; null where it was not measured (`why`). */
  straight: number | null;
  /** Before any clamp: lowest, median, highest; null where it was not measured. */
  ratio: { min: number; median: number; max: number } | null;
  why?: string;
}

/** A free ankle's height moved by the leg-scale clamps (rig-c/pose#237): world units, and in that side's rig leg at setup (thigh origin → ankle). */
export interface AnkleShift {
  units: number;
  legLengths: number;
}

/** What the clamps on a free leg did to its ankle's height over a set of frames (rig-c/pose#237). */
export interface FreeAnkleShift {
  side: Side;
  /** Runs of the frames counted. */
  frames: Array<[number, number]>;
  /** How many frames. */
  count: number;
  /** The largest height above the picture's, and the largest below it (both ≥ 0); null where no frame was that way. */
  above: AnkleShift | null;
  below: AnkleShift | null;
}
