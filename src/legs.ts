/**
 * The legs (rig-c/pose#47): foreshortening by length, and the hip derived from
 * the supporting foot. Pure — no file, no clock, no process.
 *
 * This module re-exports the acyclic solver helpers under `src/legs-*.ts`:
 * - `legs-path.ts`: parent-first posed bone paths and per-segment leg scales.
 * - `legs-support-choose.ts`: ankle-height support state machine (#102, #113, #119, #142).
 * - `legs-support-frontal.ts`: vertical-speed support signal and frontal view switch (#280, #379).
 * - `legs-hip-place.ts`: hip placement on one floor and in-place loop closure (#85, #92, #103, #224, #285).
 * - `legs-stance.ts`: figure-scale projection, leg stance range, and two-foot stance (#60, #87, #95, #114, #163).
 */
import type { Pt, Side, Feet } from './legs-model.ts';
import { checkSupportSamples } from './legs-support-checks.ts';
import { heightSupportsOf } from './legs-support-choose.ts';
import { frontalOf } from './legs-support-frontal.ts';

export { posePath, legScaleOf } from './legs-path.ts';
export { speedSignalOf, FRONTAL_DISAGREE } from './legs-support-frontal.ts';
export { plantHip, closeLoop } from './legs-hip-place.ts';
export {
  FIGURE_SCALE_STEP, figureScaleOf, stanceRangeOf, STANCE_RELEASE, STANCE_MIN_SECONDS, stanceOf,
} from './legs-stance.ts';

export { closeHeights } from './legs-loop.ts';
export { FROZEN_STEP_PX, FROZEN_MIN_FRAMES } from './legs-figure-scale.ts';
export { scaleSupport } from './legs-support-scale.ts';
export type {
  M2, Side, Leg, SupportScaleRun, ClampedScaleRun, LegScale, LegSegmentRatio, AnkleShift,
  FreeAnkleShift, Step, Feet, Lowered, Contact, SpeedSignal, SupportSignal, FloorShift,
  Floor, Closure, BlendFrame, StanceLower, StanceState, StanceRun, StanceOver, Stance,
  StancePosed,
} from './legs-model.ts';
export {
  PLANT_SWITCH, PLANT_SWITCH_SECONDS, PLANT_BLEND, JUMP_RISE, FLOOR_PERCENTILE,
  STRAIGHT_PERCENTILE, SIDES, isLegSegment, percentile, legsOf, JUMP_POINTS, JUMP_FRAMES,
  FLOOR_SECONDS, STEP_SPEED, STILL_SPEED, STILL_FRAMES, DEPTH_BAND, STANCE_BOUNDS,
} from './legs-model.ts';
export type { Posing, PathPose } from './legs-matrix.ts';
export { restMatrix, poseNoScale, tipOf, pathFrom, rootOf } from './legs-matrix.ts';
export { freeAnkleShiftOf, shiftOver, rollingFloor } from './legs-floor.ts';
export type { BlendRun, BlendHold } from './legs-blend.ts';
export { unshortenStanceShin, BLEND_HOLD_WITHIN, holdSupportingFloor, holdBlend } from './legs-blend.ts';

/**
 * Which foot supports on each frame, from the reference ankles and hips (picture
 * px, y down). Validates samples first, reads ankle-height support, then checks
 * whether a resolved frontal clip switches to the vertical-speed signal (#280).
 */
export function supportsOf(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, times: readonly number[], secondsOf: (run: [number, number]) => number, inPlace = false, lowerAnkle = false): Feet {
  checkSupportSamples(ankle, hip, times);
  return frontalOf(ankle, hip, heightSupportsOf(ankle, hip, times, secondsOf, inPlace, lowerAnkle));
}
