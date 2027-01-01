import type { Side } from './legs-chains.ts';
import type { FreeAnkleShift } from './legs-model-scale.ts';

export {
  STRAIGHT_PERCENTILE, percentile, type SupportScaleRun, type ClampedScaleRun, type LegScale,
  type LegSegmentRatio, type AnkleShift, type FreeAnkleShift,
} from './legs-model-scale.ts';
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
