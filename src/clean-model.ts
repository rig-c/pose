import {
  type CleanUnheld,
  type CleanSeam,
  type DepthGait,
  type CleanSpike,
  type PoseSequence,
  type CleanRecord,
} from './pose.ts';
import { type Body18 } from './joints.ts';
import { type FigureScale } from './figurescale.ts';
import { type DerivedDepth } from './depth.ts';

/** A joint not held inside a region where others are (#91): the test it fails there and its figure. */
export type Unheld = CleanUnheld;

/** Two holds of one joint back to back (#91): the second's first frame, and the step between their medians. */
export type Seam = CleanSeam;

/** A spike is a joint this many trunk lengths or more from its median. */
export const SPIKE_TRUNKS = 0.2;

/** The spike median's window, in frames. */
export const SPIKE_WINDOW = 5;

/** The occlusion median's window, in frames. */
export const OCCLUSION_WINDOW = 3;

/** A joint scored under this is treated as occluded. */
export const OCCLUSION_SCORE = 0.3;

/** The joints smoothed over `legs`; every other joint is smoothed over `rest`. */
export const LEGS: readonly Body18[] = ['r_hip', 'r_knee', 'r_ankle', 'l_hip', 'l_knee', 'l_ankle'];

/** The polynomial's degree. */
export const ORDER = 2;

/** The stillness hold (#91): a joint's speed, trunk lengths per frame, under which a frame can be still (`--hold-speed`). */
export const HOLD_SPEED = 0.015;

/** The stillness hold: how far, in trunk lengths, a joint may lie from its span median (`--hold-reach`). */
export const HOLD_REACH = 0.03;

/** The shortest hold, seconds: the first frame's time to the end of the last. */
export const HOLD_MIN_SECONDS = 0.5;

/** The frames before a hold over which the positions blend into it. */
export const HOLD_BLEND = 6;

/** The longest excursion inside a hold (#108), frames: a run over the reach that is kept while the span around it stays held. */
export const HOLD_EXCURSION = 6;

/** The speed's median window, frames. */
export const HOLD_SPEED_WINDOW = 5;

export interface CleanParams {
  /** The sequence is one cycle: every window wraps, and the floor is re-pinned. */
  loop: boolean;
  /** Savitzky–Golay window over the legs, frames: 1 (none), or odd and ≥ 5. */
  legs: number;
  /** Savitzky–Golay window over every other joint, frames: 1 (none), or odd and ≥ 5. */
  rest: number;
  /** Mark r_hip and l_hip `inferred` wherever they have a position (#63): the person running clean declares it. */
  hipsInferred?: boolean;
  /**
   * The stillness hold (#91): its thresholds, or "off". Absent, the step is not
   * run and the record does not name it (a caller written before #91); the CLI
   * always passes one.
   */
  hold?: { speed: number; reach: number } | 'off';
  /**
   * rig-c/pose#281: derive each frame's depth (`src/depth.ts`) on the cleaned
   * positions, and record this gait (rig-c/pose#336: it decides the joint the
   * draw order reads, not a sign). Absent, no depth is derived and the output is
   * what it was before #281.
   */
  depth?: DepthGait;
}

/** The joints `--hips-inferred` marks. */
export const HIPS: readonly Body18[] = ['r_hip', 'l_hip'];

export type Pt = [number, number];

/** One joint's positions over the frames; null where it has none. */
export type Series = Array<Pt | null>;

export interface SpikeFound extends CleanSpike {
  /** Its distance from the median, px. */
  off: number;
}

export interface Occluded {
  joint: Body18;
  frame: number;
  /** How far the median moved it, px. */
  moved: number;
  why: string;
}

export interface Floor {
  /** The lowest ankle's y before smoothing, and after, px. */
  before: number;
  after: number;
  /** The y every joint was moved by, px. */
  shift: number;
}

export interface HoldFound {
  joint: Body18;
  /** The span, inclusive. */
  frames: [number, number];
  /** A short run inside the span that left the reach and was kept, not held (#108); null when every frame was held. */
  excursion: [number, number] | null;
  /** First frame's time to the end of the last, seconds. */
  seconds: number;
  /** The joint's largest 5-frame median speed on the span, trunk lengths per frame. */
  speed: number;
  /** Its largest distance from its span median, trunk lengths. */
  reach: number;
  /** The frames blended in before it and out after it, inclusive; null where there are none. */
  blendIn: [number, number] | null;
  blendOut: [number, number] | null;
  /** The joint's jitter over the triples inside the span, px/f²: cleaned, and held. */
  jitter: { before: number | null; after: number | null };
}

export interface Cleaned {
  seq: PoseSequence;
  record: CleanRecord;
  /** Advisory input measurement, kept outside the strict pose/cleaned format. */
  figureScale: FigureScale;
  person: string;
  /** Neck → mid_hip, the median picture length, px, and over how many frames. */
  trunk: { length: number; frames: number };
  spikes: SpikeFound[];
  occluded: Occluded[];
  /** Joints without a position on some frames, as runs: left without one. */
  missing: Array<{ joint: Body18; from: number; to: number }>;
  /** The frames the spike step did not test (a clip end cuts their window). */
  untested: number[];
  /** With loop, where an ankle exists; else null. */
  floor: Floor | null;
  /** How many (joint, three-frame) runs the jitter was read over: before, after. */
  triples: number;
  /** With `hipsInferred`: how many joint-frames were marked `inferred`, per hip. */
  inferred: { r_hip: number; l_hip: number } | null;
  /** The stillness holds (#91), one per joint and span, in frame then body-18 order; empty when none was found or the step is off or not run. */
  holds: HoldFound[];
  /** The joints not held inside a region where others are, with the test each fails there. */
  unheld: Unheld[];
  /** Back-to-back holds of one joint, cross-faded, in frame then body-18 order. */
  seams: Seam[];
  /**
   * rig-c/pose#288: the sequence's pelvis track, smoothed as its own track over the
   * legs' window (wrapped with loop): its source, how many frames carry a reading,
   * and the largest change smoothing made, degrees; null without a track.
   */
  pelvis: { source: string; window: number; read: number; frames: number; moved: number } | null;
  /** rig-c/pose#281: the depth derived with `depth` (its rest lengths and counts); null without it. */
  depth: DerivedDepth | null;
}
