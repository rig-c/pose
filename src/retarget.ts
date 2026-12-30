/**
 * The retarget: a pose sequence and a joint map, over a rig's setup pose, to one
 * animation in rig-c's motion format. Pure — no file, no clock, no process.
 *
 * Per frame and per mapped bone, the segment the bone carries points somewhere
 * in the picture. Its angle in Spine's world (y up, counter-clockwise; the flip
 * is rig-c's `screenToSpineDegrees`) minus the bone's rest angle (its aim at
 * the setup pose, by rig-c's poser) is how far the bone must turn in the world,
 * `D`. rig-c's `rotate` key ADDS to the setup rotation, and a child with the
 * `normal` inherit mode turns with its parent, so the key is the bone's turn
 * less the turn of the nearest mapped bone above it: `key = D(bone) − D(parent)`.
 * Keys are unwrapped across frames, because the runtime interpolates an angle as
 * a plain number (350 → 10 passes through 180).
 *
 * A chain with `reach` (a trunk from mid_hip) is the one exception to "the
 * bone points along the pose's segment": its bone is aimed from where its
 * origin is posed — the translated bone moved by the hip's travel, and every
 * bone between turned by the nearest mapped bone above it — at the point the
 * pose puts the segment's end, relative to the translated joint and scaled. So
 * the hip and its travel are computed before any bone's target.
 *
 * Smoothing is not done here: the sequence comes cleaned (`clean.ts`, #67 —
 * spikes, occlusion, a per-joint Savitzky–Golay), and its record says how.
 *
 * The short hold (rig-c/pose#22) comes next: a segment whose picture length on
 * a frame is under `short` of its own median length over the sequence is seen
 * end-on, or collapsed by blur, and its picture direction there is noise. Its
 * angle on those frames is not read from the pose but interpolated, the short
 * way round, between the frames either side at or above the cutoff (flat at the
 * ends: `holdShort`). A run under the cutoff lasting ≥ `END_ON_SECONDS` (spans
 * merged across a gap of `END_ON_GAP` frame) is listed as `endOn`: a pose the
 * rig cannot draw, the demand for an alternate drawing (#6).
 *
 * The flip guard (rig-c/pose#15) then spreads a segment's turn greater than
 * `flip` degrees in one frame over the frames around it, linearly and centred on
 * the jump (`spreadFlips`). It reads the mapped segments' target angles after
 * holds and the short hold, and before the hinge check. A reach's
 * target is aimed later, from posed positions, and is neither held short nor
 * guarded.
 *
 * Then the switches (rig-c/pose#6, `switch.ts`): with every target known —
 * reaches included — each alternate set's distance to the pose is read, and the
 * spans each set shows are chosen, each boundary keyed at its window's speed
 * peak (#31). Only then the range clamp: outside the spans
 * of a set depicting its chain, a bone whose rotate key would leave its
 * `range` is clamped at the limit (its target becomes the clamped world angle),
 * in depth order, so a bone below takes the clamped parent into its own key
 * and still follows the pose; a reach below is aimed again from where the
 * clamped bones put its origin. Every overflow is listed as `range` demand.
 * Inside a span nothing is clamped, but a bone with a `drawn` angle is read
 * against it (`artTurn`, and `artRange` where it leaves its range).
 *
 * With `raisedByHead` (rig-c/pose#62), after the range clamp and before the art
 * turn is read: inside each span of a set that draws an arm raised, the arm is
 * solved last, so its wrist lands where the reference's is against the head, in
 * eye distances (each side's median over the span). The head and the shoulder
 * are posed from the final targets of the bones above. A target out of reach
 * goes to the reach limit along the head-relative direction (REACH); the set's
 * `turn` is part of the solve, and only a forearm it still holds is ART-RANGE.
 * A set with `place: "by-hip"` (rig-c/pose#93) gets the same solve against the
 * hip, in the same pass: each of its chains whose key skeleton puts the wrist
 * within one hip width of the mid-hip lands where the reference's wrist is from
 * its mid-hip, in hip widths.
 *
 * The lines across the body — hips, shoulders, eyes — are read from the pose
 * after holds, whether the map uses them or not: a line under
 * `TURN_FRACTION` of its median picture length, or reversed (pointing more
 * than 90° from the subject's right to left), for ≥ `TURN_SECONDS`, is a `TURN`:
 * the body or head turned, a pose a flat rig cannot draw. It changes no key.
 *
 * What this cannot know is held to account afterwards: `verify.ts` poses the
 * gated build with rig-c's poser and measures where each bone landed.
 */

export {
  type BendGroup, type Hips, END_ON_SECONDS, REACH_OFFSET, REACH_ORIGIN_WARN, SHORT_STEP_CAP,
  SHORT_STEP_FRACTION, TURN_FRACTION, TURN_SECONDS, bendGroups, bendLine, capShortSteps, endOnLine,
  flipLine, hipOf, holdAcross, holdLine, holdShort, isAcross, meanSecondDiff, mergeRuns, pelvisLine,
  rangeLine, reachCostLine, reachOriginLine, reachOriginWarn, shortLine, spreadFlips, turnLine, wrap,
} from './retarget-readings.ts';

export { type Hold, pointOn } from './retarget-points.ts';
export { type Pivot, type ScaleBand, type ScaleFit, withinPx } from './retarget-scale.ts';
export {
  type NodWindow, type HeadNodReading, type NodSkipped, type RetargetOptions, type TorsoAnchor,
  type PelvisReading, type BendEvent, type Flip, type Short, type EndOn, type MotionKey, type MotionTrack,
  type SliderTrack, type Animation, type Turn, type RangeDemand, type ReachReading, type ReachOrigin,
  type Retarget, type FigureScaleFrame, type FigureScaleReading,
} from './retarget-types.ts';
export { pictureAngle, restAngle } from './retarget-geometry.ts';
export { TURN_LINES, TURN_GAP } from './retarget-input.ts';
export { END_ON_GAP, bendFreeRemedy, bendGroupLine } from './retarget-targets.ts';
export { RANGE_GAP } from './retarget-alternates.ts';
export { NOD_RESIDUAL_PITCH_GAIN, NOD_RESIDUAL_HEAD_GAIN, nodLine } from './retarget-nod.ts';
export { HEAD_ANCHOR_FRAME } from './retarget-gestures.ts';
export { HELD_MISS } from './retarget-placement.ts';
export { closeAnimationLoop } from './retarget-keys.ts';
export { retarget } from './retarget-pipeline.ts';
