import type { Side } from './legs-chains.ts';

export { SIDES, isLegSegment, legsOf, type Leg, type Side } from './legs-chains.ts';
export {
  DEPTH_BAND, FLOOR_PERCENTILE, FLOOR_SECONDS, JUMP_FRAMES, JUMP_POINTS, JUMP_RISE,
  PLANT_BLEND, PLANT_SWITCH, PLANT_SWITCH_SECONDS, STEP_SPEED, STILL_FRAMES, STILL_SPEED,
} from './legs-support-model.ts';
export type {
  Contact, ContactKeys, ContactKeysReading, ContactSide, Feet, Lowered, SpeedSignal, Step, SupportSignal,
} from './legs-support-model.ts';

export type Pt = [number, number];

/** A world 2×2: columns (a, c) — the x axis — and (b, d) — the y axis. */
export type M2 = [number, number, number, number];

/** A segment's straight length: this percentile of its picture length over the sequence. */
export const STRAIGHT_PERCENTILE = 0.95;

/** Linear-interpolated percentile (numpy's default) of the finite values. */
export function percentile(xs: readonly number[], q: number): number {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(s.length - 1, lo + 1);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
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

/** One support span's shift onto the floor (rig-c/pose#85): its side, its frames, and floor − its planted height, world units. */
export interface FloorShift {
  side: Side;
  frames: [number, number];
  shift: number;
}

/** Where the planted feet were put (rig-c/pose#85): the floor's world y, whether `--floor` gave it, and each support span's shift. */
export interface Floor {
  y: number;
  given: boolean;
  shifts: FloorShift[];
}

/** In place (rig-c/pose#92): the hip's x travel from the first frame to the last before the loop was closed, world units, and the frames it was spread over. */
export interface Closure {
  drift: number;
  frames: number;
}

/** A frame inside the blend after a change of support (or a landing): the side now supporting, and the world y its plant holds the ankle at. */
export interface BlendFrame {
  frame: number;
  side: Side;
  y: number;
}

/**
 * A free leg is scaled within these factors to reach the floor (raised from below or lowered from above); past them the frame is reported, not forced.
 * The default: a frame whose leg the picture folds further has its lower bound from the leg's own range (`stanceRangeOf`, #95).
 */
export const STANCE_BOUNDS: readonly [number, number] = [0.92, 1.08];

/** Per side, per frame: the lower bound of the leg's stretch (#95). */
export type StanceLower = Record<Side, readonly number[]>;

/**
 * A free ankle's state on a frame (#60, #114): `both`, within the tolerance of
 * the supporting one in either direction, so both feet are planted; `lifted`,
 * past it above; `below`, past it below — a support error, not a stance, never
 * planted. Past the tolerance either way the pose's height is kept.
 */
export type StanceState = 'both' | 'lifted' | 'below';

/** A run of frames with one free side in one state. */
export interface StanceRun {
  /** `both`: the free ankle within the tolerance of the floor, so both feet are planted; `lifted`: past it above, `below`: past it below (#114), the pose's height kept. */
  state: StanceState;
  /** The side that is not supporting. */
  side: Side;
  frames: [number, number];
  /** The free ankle's largest height above the supporting one in the picture, in that side's leg lengths (negative where it is below on every frame). */
  maxHeight: number;
  /** `below` (#114): the free ankle's largest distance below the supporting one in the picture, in that side's leg lengths. */
  maxDepth?: number;
  /** `both`: the smallest and largest stretch keyed (bounded); `lifted`: null. */
  k: { min: number; max: number } | null;
  /** #87: a run read in `state`, shorter than `STANCE_MIN_SECONDS` between two runs of the other state, which took their state; its frames are in their run too, and `k` is null. */
  absorbed?: true;
  /** rig-c/pose#237, on a `lifted` or `below` run under `--leg-scale`: the frames whose free ankle the clamps moved off the pose's height, and by how much. Absent when the pose's height was kept on every frame. */
  moved?: FreeAnkleShift;
}

/** A run of planted-both frames whose stretch needed a factor past the bounds (or could not reach: `needed` null). */
export interface StanceOver {
  side: Side;
  frames: [number, number];
  /** The stretch the floor needed furthest from 1, or null where the free ankle is not below its leg's root. */
  needed: number | null;
  /** The free ankle's largest distance left from the floor after the bound, world units. */
  left: number;
  /** #95: the bound on the frame of `needed`, where the leg's own range set it below the default. */
  bound?: [number, number];
}

export interface Stance {
  /** The tolerance, in leg lengths (FEET's: the median picture hip → ankle of the free side). */
  tolerance: number;
  /** A lifted foot is planted again under `release × tolerance` (#87). */
  release: number;
  /** The shortest run kept as its own state, seconds (#87). */
  minSeconds: number;
  bounds: readonly [number, number];
  /** #95: per side, the lowest lower bound the leg's own range set on a planted-both frame, where any is below `bounds[0]`. */
  range?: Partial<Record<Side, number>>;
  runs: StanceRun[];
  over: StanceOver[];
  /** Per frame: the free side and the stretch keyed on it, or null (lifted, a jump, no support). */
  stretch: Array<{ side: Side; k: number } | null>;
}

/** World positions (y up) on one frame: each leg chain's first bone's origin and each ankle. */
export interface StancePosed {
  root: Record<Side, Pt>;
  ankle: Record<Side, Pt>;
}
