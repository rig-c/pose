import type { Chain, JointMap } from './map.ts';

export type Pt = [number, number];

/** A world 2×2: columns (a, c) — the x axis — and (b, d) — the y axis. */
export type M2 = [number, number, number, number];

/** A change of support needs the other ankle this many leg lengths lower … */
export const PLANT_SWITCH = 0.02;

/** … for at least this long, in seconds (first frame's time to the end of the last, as END-ON times a run). */
export const PLANT_SWITCH_SECONDS = 0.1;

/** A change of support (and a landing) blends the hip over this many frames. */
export const PLANT_BLEND = 3;

/** Both ankles and mid_hip more than this many leg lengths above their rolling floors: a jump. */
export const JUMP_RISE = 0.05;

/** A rolling floor: this percentile of the picture y around the frame. */
export const FLOOR_PERCENTILE = 0.95;

/** A segment's straight length: this percentile of its picture length over the sequence. */
export const STRAIGHT_PERCENTILE = 0.95;

export type Side = 'r' | 'l';

export const SIDES: readonly Side[] = ['r', 'l'];

/** A segment of one side's hip, knee and ankle. */
export function isLegSegment(a: string, b: string): boolean {
  const side = (x: string) => (x.startsWith('r_') ? 'r' : x.startsWith('l_') ? 'l' : null);
  if (a === b || side(a) === null || side(a) !== side(b)) return false;
  const LEG = ['hip', 'knee', 'ankle'];
  return LEG.includes(a.slice(2)) && LEG.includes(b.slice(2));
}

/** Linear-interpolated percentile (numpy's default) of the finite values. */
export function percentile(xs: readonly number[], q: number): number {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(s.length - 1, lo + 1);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

export interface Leg {
  side: Side;
  chain: Chain;
  /** The chain's last bone: its x axis ends at the ankle (`<bone>:tip`). */
  ankleBone: string;
}

/**
 * Each side's leg: the (non-reach) chain whose last joint is that side's
 * ankle. Every refusal names what it found.
 */
export function legsOf(map: JointMap, why: string): { legs: Record<Side, Leg> } | { problems: string[] } {
  const problems: string[] = [];
  const legs: Partial<Record<Side, Leg>> = {};
  for (const side of SIDES) {
    const ankle = `${side}_ankle`;
    const found = map.chains.filter((c) => !c.reach && c.joints[c.joints.length - 1] === ankle);
    if (found.length !== 1) {
      problems.push(`${why} needs one chain ending at "${ankle}" (its last bone's x axis ends at the ankle); the map has ${found.length === 0 ? 'none' : found.map((c) => `"${c.name}"`).join(', ')}`);
      continue;
    }
    const chain = found[0]!;
    const k = chain.bones.length - 1;
    if (chain.aim[k] !== 'x') problems.push(`${why}: chain "${chain.name}" ends at "${ankle}" with bone "${chain.bones[k]}" aimed ${JSON.stringify(chain.aim[k])}; the ankle is read as that bone's tip, so it must be aimed along its own x axis ("x")`);
    legs[side] = { side, chain, ankleBone: chain.bones[k]! };
  }
  return problems.length > 0 ? { problems } : { legs: legs as Record<Side, Leg> };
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

/** The points a jump reads, each above its rolling floor by more than `JUMP_RISE` leg lengths. */
export const JUMP_POINTS = ['r_ankle', 'l_ankle', 'mid_hip'] as const;

/** A jump lasts at least this many frames. */
export const JUMP_FRAMES = 2;

/** A rolling floor: `FLOOR_PERCENTILE` of the picture y over ± this many seconds around the frame. */
export const FLOOR_SECONDS = 1.0;

/** A supporting ankle moving more than this many leg lengths a frame is stepping: its plant is released. */
export const STEP_SPEED = 0.03;

/** A released ankle re-plants once it moves less than this many leg lengths a frame … */
export const STILL_SPEED = 0.01;

/** … for this many frames. */
export const STILL_FRAMES = 2;

export interface Step {
  side: Side;
  /** First frame the ankle moved past `STEP_SPEED`, and the last frame before it re-planted (or the last frame). */
  frames: [number, number];
  /** The frame it re-planted on (still for `STILL_FRAMES`), or null if it never did. */
  replant: number | null;
  /** The side that took support when it released, or null: the hip followed the pose's travel. */
  to: Side | null;
}

export interface Feet {
  /** Each side's median picture length hip → ankle, px; the unit of every threshold below (mid_hip: their mean). */
  legLength: Record<Side, number>;
  /** Per frame: the side that supports, or null (a jump, or a step with no other foot planted). */
  support: Array<Side | null>;
  /** Runs of one supporting side: [first, last] frames and the side. */
  supports: Array<{ side: Side; frames: [number, number] }>;
  /** Runs of jump frames. */
  jumps: Array<[number, number]>;
  /** Every release of a supporting foot by a step. */
  steps: Step[];
  /** The frames a change of support (or a landing, or a re-plant) was keyed on: the blend starts there. */
  changes: Array<{ frame: number; from: Side | null; to: Side }>;
  /**
   * rig-c/pose#113, read from the lower ankle: each run of frames whose
   * supporting side differs from the reading before #113 (`was`, `now`; null:
   * no foot is planted). Absent where the rule does not apply (in place, or
   * without `lowerAnkle`).
   */
  lowered?: Lowered[];
  /**
   * rig-c/pose#119: runs of frames after a jump or a release where no foot is
   * planted because the only foot free under #113 is the higher one, and the
   * lower foot supports as a tracked foot (its x follows its own scaled ankle
   * track, its y sits on #85's floor) until a foot plants. Absent where the
   * rule does not apply.
   */
  tracked?: Array<{ side: Side; frames: [number, number] }>;
  /**
   * rig-c/pose#280: the second support signal (the ankle's vertical speed), how
   * often it contradicts ankle height, and which one decided each frame. Set by
   * `supportsOf` on every reading.
   */
  signal?: SupportSignal;
  /**
   * rig-c/pose#303: what `--contact-keys` did — the keys, the frames they cover,
   * the support without them and the runs they changed. Set by `contactKeysOf`,
   * applied last; absent without the flag.
   */
  contactKeys?: ContactKeysReading;
}

/** A run of frames whose support the lower-ankle rule (rig-c/pose#113) reads differently from the reading before it. */
export interface Lowered {
  frames: [number, number];
  was: Side | null;
  now: Side | null;
  /**
   * Why no foot supports, where `now` is null: `released` — the supporting foot
   * was released on the run's first frame because the other ankle had been lower
   * past the margin for `PLANT_SWITCH_SECONDS` and could not take support
   * (released by a step, or moving); `higher` — the only foot free to take
   * support was the higher one.
   */
  cause?: 'released' | 'higher';
}

/** A foot's contact on one frame, read from the ankles' vertical speed: one side, both, or neither (null). */
export type Contact = Side | 'both' | null;

export interface SpeedSignal {
  /** Each side's ground speed: the median of its ankle's vertical step (picture px a frame, y down) over the frames outside every jump. */
  ground: Record<Side, number>;
  /** Per frame: the feet that move with the ground, on the step into the frame or the step out of it, and are not `DEPTH_BAND` or more above the other (null on a jump frame or where neither does). */
  contact: Contact[];
  /** The frames the two signals contradict: the lower ankle (by ≥ `PLANT_SWITCH` leg lengths) leaves the ground's speed while the higher moves with it. */
  contradict: number[];
  /** The frames both signals read: outside every jump. */
  read: number;
}

/**
 * rig-c/pose#369: the most height a frontal view draws between two feet on the
 * floor, in leg lengths (the clip's mean). Seen from the front a foot's depth is
 * drawn as height, so a planted foot behind may sit above one in front — by a
 * step's depth foreshortened by the camera's elevation: 0.14 on the tests'
 * synthetic frontal walk (#280), where that is the gap on every frame both feet
 * are down. A foot higher than the other by this much or more is in the air and
 * the vertical speed does not read it down. Near the top of a run's swing the
 * lifted foot is nearly still while the landed foot still settles, so on a run's
 * short stances it read as moving with the ground and was planted (0.36 above
 * on the tests' frontal run carried on a floor, 0.72 on a frontal run
 * reference); ankle height reads those frames.
 */
export const DEPTH_BAND = 0.25;

/** rig-c/pose#280: the two support signals of a clip, and which one decided each frame's support. */
export interface SupportSignal {
  /** The frames the signals contradict (`speedSignalOf`), of `read` frames both read. */
  contradict: number[];
  read: number;
  /** Each side's ankle range in the picture, relative to its hip (5th to 95th percentile), px: the stride shows in y on a frontal view and in x on a side view. */
  range: Record<Side, { x: number; y: number }>;
  /** The stride shows in depth (y range over x range on both sides), the signals contradict on more than `FRONTAL_DISAGREE` of the frames, and the ground's motion is resolved (`groundResolved`): the support comes from the vertical speed. */
  frontal: boolean;
  /** Each side's ground speed (`speedSignalOf`): the median vertical step of its ankle, picture px a frame, y down. */
  ground: Record<Side, number>;
  /** The hips' ground speed: the median vertical step of mid_hip outside every jump, picture px a frame, y down (the body approaching a fixed camera, rig-c/pose#379). */
  hipStep: number;
  /**
   * rig-c/pose#379: the ground moves in the picture by at least `STILL_SPEED` a
   * frame — each side's planted feet slide that fast (a gait in place), or the
   * hips do (a gait travelling toward a fixed camera). Only then can the vertical
   * speed tell a still ankle (a heel held on its toe, a swing foot at its apex
   * or hovering before it lands) from one moving with the ground, and only then
   * does it decide. False: the clip is read by ankle height whatever the
   * contradictions, which the `support:` line then says.
   */
  groundResolved: boolean;
  /** Per frame, the vertical speed's reading: the side down, both, or null (a jump, or neither foot moving with the ground). */
  contact: Contact[];
  /** Per frame, ankle height's reading (the support before #280). */
  height: Array<Side | null>;
  /** Per frame, the signal that decided the support: `speed`, `height`, or null where no foot supports. */
  by: Array<'speed' | 'height' | null>;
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

/** A contact key's value: the foot down, both, or none (flight). */
export type ContactSide = Side | 'both' | 'none';

export interface ContactKeys {
  /** The file's keys, as read: strictly increasing frames within the sequence's span. */
  keys: Array<{ frame: number; side: ContactSide }>;
  /** Per frame, the key in force (the last key at or before the frame), or null before the first key. */
  key: Array<ContactSide | null>;
  /** The frames of keys no frame takes: the next key comes before the next whole frame (two keys between two frames). */
  unreached: number[];
}

/** rig-c/pose#303: what the contact keys did to a clip's support, set on `Feet` by `contactKeysOf`. */
export interface ContactKeysReading {
  keys: ContactKeys['keys'];
  /** Per frame, the key in force, or null before the first key. */
  key: Array<ContactSide | null>;
  /** The first frame a key covers; every frame from it to the last is covered. */
  from: number;
  /** Per frame, the support read without the keys (#280's or ankle height's). */
  before: Array<Side | null>;
  /** Per frame, whether a key decided its support (false outside the cover, and on a `both` run no side names, `kept`). */
  keyed: boolean[];
  /** The frames of `both` runs that keep the reading without keys: no keyed support before, no single-foot key after. */
  kept: number[];
  /** Runs of frames whose support the keys changed: the support without them (`was`) and with them (`now`; null: flight). */
  changed: Array<{ frames: [number, number]; was: Side | null; now: Side | null }>;
  /** As `ContactKeys.unreached`. */
  unreached: number[];
}
