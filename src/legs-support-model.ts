import type { Side } from './legs-chains.ts';
import type { ContactKeysReading } from './legs-support-model-contacts.ts';
import type { SupportSignal } from './legs-support-model-signals.ts';

export {
  DEPTH_BAND, FLOOR_PERCENTILE, FLOOR_SECONDS, JUMP_FRAMES, JUMP_POINTS, JUMP_RISE,
  PLANT_BLEND, PLANT_SWITCH, PLANT_SWITCH_SECONDS, STEP_SPEED, STILL_FRAMES, STILL_SPEED,
} from './legs-support-model-thresholds.ts';
export type { ContactKeys, ContactKeysReading, ContactSide } from './legs-support-model-contacts.ts';
export type { Contact, SpeedSignal, SupportSignal } from './legs-support-model-signals.ts';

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
