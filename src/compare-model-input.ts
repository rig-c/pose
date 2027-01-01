import { type Body18 } from './joints.ts';
import { type Joint } from './pose.ts';
import { type JointMap } from './map.ts';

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
