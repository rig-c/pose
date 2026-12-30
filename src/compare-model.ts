import { type Body18 } from './joints.ts';
import { type Joint } from './pose.ts';
import { type JointMap } from './map.ts';

export const COMPARE_SPEC = 'rig-pose-compare/1';

/** Seconds: two frames are one time base when their times differ by at most this. */
export const TIME_TOLERANCE = 0.001;

/** A run over a bar lasting at least this long, in seconds, is a finding. */
export const FINDING_SECONDS = 0.15;

/** Runs over a bar this many frames apart or fewer merge into one. */
export const FINDING_GAP = 1;

/** The bars, fixed in rig-c/pose#38 before the dancer was measured. */
export const BARS = {
  /** Degrees: |direction difference| of a mapped arm segment over which it is a different arm. */
  armDirection: 20,
  /** Degrees: the same for a mapped leg segment. */
  legDirection: 20,
  /** Degrees: |eye-line tilt difference|. */
  headTilt: 15,
  /** Mean hand-point (or wrist) score: the reference at or above this sees the hand… */
  handSeen: 0.6,
  /** …while the render under this does not. */
  handHidden: 0.4,
  /** Hip widths per frame: the render's ankle moving faster than this… */
  footMoving: 0.05,
  /** …while the reference's is slower than this, is a foot sliding. */
  footStill: 0.02,
  /** The render's range of torso length (or hip height) under this fraction of the reference's: no bounce. */
  bounce: 0.5,
  /** Cloth (#34's bands): lag within the reference's ± this many frames. */
  clothLag: 1.0,
  /** Cloth: swing ratio within the reference's ± this fraction of it. */
  clothSwing: 0.25,
  /** Cloth: overshoot within the reference's ± this, absolute, floored at 0. */
  clothOvershoot: 0.1,
} as const;

/** #34's measure of a skirt's swing (HQ's CRITERIA.md and its `tools/metrics.py`), as ported here. */
export const CLOTH = {
  /** Gaussian smoothing before differentiating: σ in frames, the kernel's half-width in frames. */
  sigma: 1,
  kernel: 4,
  /** The lag search, frames: hem after hip is positive. */
  lagFrom: -6,
  lagTo: 12,
  /** A hip stroke counts from this many reference hip widths (CRITERIA Revision 1: one physical size). */
  stroke: 0.2,
  /** Frames past the last reversal the overshoot looks at, when there is no next one. */
  carryLookahead: 12,
} as const;

export const UNITS = ['head', 'arms', 'body', 'legs', 'cloth'] as const;

export type Unit = (typeof UNITS)[number];

export type Measure = 'tilt' | 'direction' | 'visibility' | 'torsoLength' | 'hipTravel' | 'footPlant' | 'lag' | 'swingRatio' | 'overshoot';

/** What a finding suggests fixing: the rig, the motion, a new drawing, the depth order (#33). Null when not derivable. */
export type FixClass = 'rig' | 'motion' | 'paint' | 'depth';

export type Pt = [number, number];

export type Frames = ReadonlyArray<Partial<Record<Body18, Joint>>>;

/** One side of the comparison: its joints per frame, the frame times, and what it is called in a message. */
export interface Side {
  where: string;
  times: readonly number[];
  frames: Frames;
}

/** A set's span from the retarget's report: the frames it shows on and the chains it depicts. */
export interface Span {
  set: string;
  chains: string[];
  frames: [number, number];
}

/** Per frame, the mean score of each hand's 21 points; null where the file has nobody. */
export interface HandScores {
  where: string;
  times: number[];
  r: Array<number | null>;
  l: Array<number | null>;
}

/** A cloth track as read: per frame the hips' midpoint x and the hem's midpoint x, in the subject's own median hip widths. */
export interface ClothTrack {
  where: string;
  /** What the median hip width was measured in, and its value. */
  unit: 'picture px' | 'rig world units';
  hipWidth: number;
  times: number[];
  hip: number[];
  hem: number[];
}

export interface ClothWindow {
  name: string;
  from: number;
  to: number;
}

export interface CompareInput {
  reference: Side;
  render: Side;
  map: JointMap;
  /** The retarget's report's spans, or null when no --retarget-report was given. */
  spans: Span[] | null;
  /** The retarget's scale, rig units per reference picture px (its report's `scale.factor`), or null. */
  retargetScale: number | null;
  hands: { reference: HandScores; render: HandScores } | null;
  cloth: { reference: ClothTrack; render: ClothTrack; windows: ClothWindow[] } | null;
}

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
