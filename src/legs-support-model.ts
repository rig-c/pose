import type { Side } from './legs-chains.ts';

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
