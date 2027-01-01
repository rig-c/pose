import type { Body18 } from './joints.ts';
import type { DepthGait } from './pose-model-depth.ts';
import type { CleanHold, CleanSeam, CleanUnheld, HoldParams } from './pose-model-holds.ts';
import type { HipsInferred } from './pose-model-hips.ts';

/**
 * The record `rig-pose clean` writes into the sequence it cleaned (#67), and
 * the one thing `retarget` requires of a sequence: the step is the record, not
 * a fixed amount of smoothing (windows of 1 are a cleaned sequence too).
 */
export const CLEAN_SPEC = 'rig-pose-clean/1';

export interface CleanSpike {
  frame: number;
  joint: Body18;
}

/** rig-c/pose#288: clean smoothed the sequence's `pelvisTilt` as its own track, over the legs' window (`loop` as the record's). */
export interface PelvisParams {
  window: number;
}

/** rig-c/pose#281: clean derived each frame's `depth` (`source: "derived"`) for this gait. */
export interface DepthParams {
  gait: DepthGait;
}

export interface CleanRecord {
  spec: typeof CLEAN_SPEC;
  /**
   * `hipsInferred` is present only when clean marked the hips (`--hips-inferred`).
   * `hold` (#91): the stillness hold's figures, or "off"; absent in a record
   * written before #91.
   */
  params: { loop: boolean; legs: number; rest: number; hipsInferred?: HipsInferred; hold?: HoldParams | 'off'; pelvis?: PelvisParams; depth?: DepthParams };
  /**
   * `found`: every joint the spike step replaced, by frame (index into `frames`)
   * and joint. `untested`: the frames the spike step did not test, because a
   * clip end cuts their window (none under `loop`).
   */
  spikes: { found: CleanSpike[]; untested: number[] };
  /** Mean |second difference| of y, px/f², before and after; null where no joint has three consecutive positions. */
  jitter: { before: number | null; after: number | null };
  /** The stillness holds (#91), per joint; present, with `unheld`, exactly when `params.hold` is an object. */
  holds?: CleanHold[];
  unheld?: CleanUnheld[];
  seams?: CleanSeam[];
}
