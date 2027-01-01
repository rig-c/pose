import type { Unit } from './compare-model-grading.ts';

export {
  COMPARE_SPEC, TIME_TOLERANCE, FINDING_SECONDS, FINDING_GAP, BARS, CLOTH, UNITS, type Unit,
} from './compare-model-grading.ts';
export type {
  Pt, Frames, Side, Span, HandScores, ClothTrack, ClothWindow, CompareInput,
} from './compare-model-input.ts';

export type Measure = 'tilt' | 'direction' | 'visibility' | 'torsoLength' | 'hipTravel' | 'footPlant' | 'lag' | 'swingRatio' | 'overshoot';

/** What a finding suggests fixing: the rig, the motion, a new drawing, the depth order (#33). Null when not derivable. */
export type FixClass = 'rig' | 'motion' | 'paint' | 'depth';

export interface Worst {
  frame: number;
  t: number;
  /** The figure the finding is ranked by (see `figureUnit`). */
  figure: number;
  /** The reference's and the render's own reading on that frame (angle, score, speed, range), when the figure is a difference. */
  reference: number | null;
  render: number | null;
}

export interface Finding {
  unit: Unit;
  measure: Measure;
  /** What was measured: `arm_r/sleeve_r1`, `hand_r`, `foot_l`, `eye line`, `torso`, `hip`, a cloth window. */
  subject: string;
  /** The points it was read from (body-18, `mid_hip`, `mid_shoulder`, or the hand's points). */
  points: string[];
  chain: string | null;
  frames: [number, number];
  seconds: number;
  /** Frames of the run over the bar (a merged gap is not). */
  over: number;
  worst: Worst;
  figureUnit: 'deg' | 'score gap' | 'hip widths per frame' | 'range ratio' | 'frames' | 'ratio' | 'fraction of the hip stroke';
  bar: string;
  fix: FixClass | null;
  /** Why that class, or why none. */
  fixWhy: string;
}

export interface MeasureResult {
  measure: Measure;
  /** What the summary line calls it. */
  label: string;
  subjects: string[];
  /** Frames over the bar, summed over its subjects, in runs of any length. */
  overBar: number;
  findings: Finding[];
  /** Why it was not measured, or null. */
  notMeasured: string | null;
  /** Its bar, as the summary line states it. */
  bar: string;
  /** Where its figures came from, when that is a choice the run made (hand points or wrists). */
  source: string | null;
  /** The body unit's ranges, per subject. */
  ranges?: Record<string, { reference: number; render: number }>;
}

export interface ClothFigures {
  lag: number;
  xcorrPeak: number;
  swingRatio: number | null;
  overshoot: number | null;
  strokes: number;
}

export interface ClothWindowResult {
  name: string;
  t: [number, number];
  frames: [number, number];
  reference: ClothFigures;
  render: ClothFigures;
  band: { lag: [number, number]; swingRatio: [number, number] | null; overshoot: [number, number] | null };
}

export interface UnitResult {
  unit: Unit;
  measures: MeasureResult[];
  /** Why the whole unit was not measured, or null. */
  notMeasured: string | null;
}

export interface Comparison {
  frames: number;
  duration: number;
  times: number[];
  /** Median |r_hip − l_hip| per side, picture px: the unit positions are compared in. */
  hipWidth: { reference: number | null; render: number | null };
  /** Median |mid_shoulder − mid_hip| per side, picture px. */
  torso: { reference: number | null; render: number | null };
  units: UnitResult[];
  /** Every finding, units in order, each measure's worst first. */
  findings: Finding[];
  /** Per window both sides' figures and the bands; the stroke threshold on each side (hip widths) and how the render's was carried. */
  cloth: { windows: ClothWindowResult[]; stroke: { reference: number; render: number; carried: string } } | null;
}
