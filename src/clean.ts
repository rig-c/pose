/**
 * `rig-pose clean` (rig-c/pose#67): the sequence-cleaning step every sequence
 * passes through before `retarget`. A pose model reads each frame alone, so a
 * hanging wrist moves ±20 px a frame and a cloak-hidden leg jumps 100+ px; this
 * removes that once, at the sequence, where others can inspect the result.
 *
 * Five steps, in this order, each on one person's joints:
 *
 * 1. **Spikes.** A joint more than `SPIKE_TRUNKS` (0.2) trunk lengths from its
 *    `SPIKE_WINDOW`-frame (5) median takes the median. The trunk is neck →
 *    mid_hip (the hips' midpoint), the median of its picture length over the
 *    frames where all three have a position. Every replacement is listed by
 *    frame and joint. Without `loop`, a frame whose window a clip end cuts
 *    (the first and last two) is not tested, and is listed as untested: on a
 *    cut window the median is a neighbour's value, so a joint moving steadily
 *    would read as a spike there. Reflecting the window at the end does not
 *    help — the median of [x2, x1, x0, x1, x2] is still x1.
 * 2. **Occlusion.** A joint whose state is not `observed`, or whose score is
 *    under `OCCLUSION_SCORE` (0.3), takes its `OCCLUSION_WINDOW`-frame (3)
 *    median.
 * 3. **Smoothing.** A quadratic Savitzky–Golay per joint: the legs (`LEGS`:
 *    both hips, knees and ankles) over `legs` frames, every other joint over
 *    `rest`. A window of 1 is none.
 * 4. **Floor.** With `loop` only: the whole figure is moved in y by one
 *    constant, so the lowest ankle over the cycle (the largest y of either
 *    ankle on any frame) is at its height before smoothing. A loop is also
 *    written with `travel: "in-place"` (rig-c/pose#92): one cycle of a gait,
 *    repeated, does not travel, whatever its supporting foot does in the
 *    picture.
 * 5. **Hold** (#91, unless `hold` is "off"). A joint that has stopped is
 *    written at one position: detector noise on a still joint is not motion.
 *    `holdStill` below states the test and the write.
 *
 * What a median is here: per coordinate (x and y apart), over the frames of the
 * window on which the joint has a position — its own frame included, any state.
 * An even count takes the mean of the middle two. The windows are centred; with
 * `loop` they wrap (the sequence is one cycle, its last frame followed by its
 * first), without it they are cut at the ends. The medians read the step's
 * input, never a value the same step already replaced.
 *
 * What is never invented: a joint with no position on a frame (`missing`, or a
 * frame the person is absent from) gets none here. It has nothing to take a
 * median of on its own frame, and a value made from its neighbours would be a
 * guess; `retarget` holds it, and says so with a HOLD line. A joint's state and
 * score are the detector's and are written as they were read: this step moves
 * positions only — with one stated exception, `hipsInferred` below.
 *
 * `hipsInferred` (rig-c/pose#63, `--hips-inferred`): after the steps, r_hip
 * and l_hip are marked `inferred` on every frame where they have a position,
 * and the record says who said so (`{ by: 'declared' }`, the person running
 * clean). Positions and scores are not touched by it, so retarget's keys are
 * the same with and without it; what changes is POSTURE, which does not read a
 * hip tilt off inferred hips. The occlusion step reads `inferred` as it reads
 * `observed`: a cleaned file cleaned again moves its hips the same way.
 *
 * The smoothing fits the frames of the window where the joint has a position;
 * where fewer than three are there, the polynomial's degree drops to fit the
 * ones that are (two give a line, one returns the frame's own value).
 *
 * Jitter, the step's figure, is the mean |second difference| of y, in px/f²,
 * over every joint and every three consecutive frames on which it has a
 * position (wrapping with `loop`), before (the sequence as read) and after
 * (the cleaned positions, before the writer rounds them to 0.01 px).
 *
 * Pure: no clock, no randomness, no disk.
 */

export {
  type Unheld,
  type Seam,
  SPIKE_TRUNKS,
  SPIKE_WINDOW,
  OCCLUSION_WINDOW,
  OCCLUSION_SCORE,
  LEGS,
  HOLD_SPEED,
  HOLD_REACH,
  HOLD_MIN_SECONDS,
  HOLD_BLEND,
  HOLD_EXCURSION,
  HOLD_SPEED_WINDOW,
  type CleanParams,
  HIPS,
  type Pt,
  type Series,
  type SpikeFound,
  type Occluded,
  type Floor,
  type HoldFound,
  type Cleaned,
} from './clean-model.ts';
export { smoothPelvis, windowProblem, medianAt, testedAt, spikesOf, savitzkyGolay, jitterOf } from './clean-filters.ts';
export { FACE, holdStill, holdRegions } from './clean-holds.ts';
export { clean } from './clean-pipeline.ts';
export { untestedText, cleanLine, cleanSummaryLine, unheldText, inferredSource } from './clean-report.ts';
