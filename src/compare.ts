/**
 * `rig-pose compare` (rig-c/pose#38): the reference (the source video's
 * keypoints) against the rig's render (the same detector run on rigc's render
 * of the retargeted motion), frame for frame on one time base, reported per
 * body unit: head, arms, body, legs, cloth.
 *
 * Pure: it reads parsed inputs and returns findings; the files are read and
 * written by `runcompare.ts`. The bars below were fixed in the issue before any
 * render-side keypoints existed, and they are grading lines (rig-c/exam): a
 * change to one is a new comment on the issue first, then a change here and in
 * docs/REFERENCE.md together.
 *
 * A finding is a run of frames over a measure's bar lasting ≥ 0.15 s (from the
 * first frame's time to the end of the last frame's, as `endOn`), spans merged
 * across a gap of one frame; findings are listed worst first within a measure.
 */

export {
  COMPARE_SPEC,
  TIME_TOLERANCE,
  FINDING_SECONDS,
  FINDING_GAP,
  BARS,
  CLOTH,
  UNITS,
  type Unit,
  type Measure,
  type FixClass,
  type Frames,
  type Side,
  type Span,
  type HandScores,
  type ClothTrack,
  type ClothWindow,
  type CompareInput,
  type Worst,
  type Finding,
  type MeasureResult,
  type ClothFigures,
  type ClothWindowResult,
  type UnitResult,
  type Comparison,
} from './compare-model.ts';
export {
  HANDS_SPEC,
  HAND_POINTS,
  readHands,
  CLOTH_SPEC,
  CLOTH_UNITS,
  readCloth,
  readSpans,
  parseWindows,
} from './compare-readers.ts';
export { positionOf, median, limbOf } from './compare-points.ts';
export { compare } from './compare-analysis.ts';
export { gaussSmooth, gradient, xcorrLag, reversals, clothFigures } from './compare-cloth.ts';
export { figureText, findingLine, summaryLine, writeComparison } from './compare-report.ts';
