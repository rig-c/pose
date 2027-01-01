export interface BendEvent {
  chain: string;
  joint: string;
  frame: number;
  t: number;
  /** The inner angle found, degrees, Spine's sense (counter-clockwise +). */
  angle: number;
  /** The side the hinge may bend: +1 counter-clockwise, −1 clockwise. */
  side: 1 | -1;
  rest: number;
}

/** One spread: a segment's turn over the threshold, and the frames whose angle was replaced. */
export interface Flip {
  chain: string;
  bone: string;
  /** The segment the bone carries: from joint, to joint. */
  joints: [string, string];
  /** The largest input turn in the spread, degrees, signed (Spine's sense, counter-clockwise +). */
  jump: number;
  /** Every input turn over the threshold the spread covers: `frame` is k, the turn is from frame k−1 to k. */
  turns: Array<{ frame: number; jump: number }>;
  /** First and last frame whose angle was replaced; the frames either side keep the input's. */
  frames: [number, number];
  /** The half-width the spread needed (for spreads merged from neighbouring turns, the widest). */
  h: number;
  /** The one-frame turn across the spread, degrees, signed. */
  step: number;
  /** Which end of the series cut the window short, if one did. */
  clipped: 'start' | 'end' | 'both' | null;
}

/**
 * One span of frames under `--short` (angle interpolated, `holdShort`) or under
 * `SHORT_STEP_FRACTION` with a one-frame step over `SHORT_STEP_CAP` (step
 * capped, `capShortSteps`, #110).
 */
export interface Short {
  chain: string;
  bone: string;
  /** The segment the bone carries: from joint, to joint. */
  joints: [string, string];
  /** First and last frame whose angle was replaced; the frames either side keep the input's. */
  frames: [number, number];
  /** The lowest picture length on those frames, as a fraction of the segment's median picture length. */
  minFraction: number;
  /** Present when a foreshortened segment (< `SHORT_STEP_FRACTION`) had its per-frame step capped (#110): the one-frame step after capping and the largest step asked, degrees, signed. */
  step?: number;
  asked?: number;
  /** Present when a horizontal chain across the body (`isAcross`) held its last confident angle (#184). */
  across?: boolean;
  /** Largest one-frame turn (degrees, signed) inside a held horizontal-chain span when it reversed beyond `--flip` (#184). */
  reversed?: number;
}

/**
 * A segment under the short cutoff long enough to be a pose (the limb pointing
 * at the camera), not a blur: short spans merged across a gap of `END_ON_GAP`
 * frame, lasting ≥ `END_ON_SECONDS`. The demand for an alternate drawing (#6).
 */
export interface EndOn {
  chain: string;
  bone: string;
  joints: [string, string];
  /** First and last frame of the merged run (a gap frame inside it is at or above the cutoff). */
  frames: [number, number];
  /** How long it lasts: from the first frame's key time to the end of the last frame (the next frame's key time; for the pose's last frame, one frame on). */
  seconds: number;
  minFraction: number;
}

/** A line across the body turned: short in the picture, or reversed, long enough to be a pose (the demand for a turned-body drawing). */
export interface Turn {
  /** `hip`, `shoulder` or `eye`. */
  line: string;
  /** The subject's right joint, then its left twin. */
  joints: [string, string];
  /** First and last frame of the run (merged across a gap of `TURN_GAP` frame). */
  frames: [number, number];
  seconds: number;
  /** The lowest picture length on the run's turned frames, as a fraction of the line's median. */
  minFraction: number;
  /** Whether the line points from the right joint to the left more than 90° off the subject's right-to-left on any frame of the run. */
  reversed: boolean;
}

/** A bone's rotate key past its range outside every span of a set depicting its chain: clamped there, and the demand for an alternate. */
export interface RangeDemand {
  chain: string;
  bone: string;
  /** First and last frame of the run (merged across a gap of one frame; a gap frame inside is within range or inside a span). */
  frames: [number, number];
  seconds: number;
  /** Degrees past the range, the most on any frame of the run. */
  maxOverflow: number;
  /** The rotate key the pose asked for on that frame, degrees relative to setup, before the clamp. */
  key: number;
  /** The bone's range, degrees. */
  limits: [number, number];
}

/**
 * A `reach` chain whose aim departs from its pose pair's own picture angle
 * (rig-c/pose#236), and the two things that make it: the bone's origin sits off
 * the anchor's (a lever: the target is the pair's end, so a pair turning by θ
 * about the anchor turns the aim from an origin partway up it by more than θ),
 * or a bone above it is turned, or translated other than by the anchor's own
 * travel (which the target carries too, so it cancels). A reading — the keys
 * are the reach's, unchanged.
 */
export interface ReachReading {
  chain: string;
  bone: string;
  /** The pair: the chain's first joint (the translated joint) and its second. */
  joints: [string, string];
  /** The anchor (the translated bone), and the setup distance from its origin to the bone's: world units, and as a fraction of the reached length (the pair's median picture length, scaled). */
  anchor: string;
  offset: { units: number; ofLength: number };
  /** The bones above it the animation moves: by a rotate track, or a translate track other than the anchor's. */
  above: Array<{ bone: string; property: 'rotate' | 'translate'; chain: string | null }>;
  /** aim − the pair's angle, degrees: the largest |·| over the frames and its frame, and the mean |second difference| of it, °/frame². */
  departure: { max: number; frame: number; meanD2: number | null };
  /** Mean |second difference|, °/frame², of the reach's aim and of the pair's own angle, over every frame; and aim ÷ pair (null when the pair is still: its figure rounds to 0). */
  aimD2: number | null;
  pairD2: number | null;
  ratio: number | null;
}

/**
 * rig-c/pose#282: where a `reach` chain's bone starts against the source joint
 * it re-aims from. The pose's pair starts at the translated joint, which the
 * rig puts at the translated bone's posed origin; the reach aims from its own
 * bone's posed origin. The distance between the two, at setup and on the
 * frames, is the lever #236 names — a reading, with a WARN past
 * `REACH_ORIGIN_WARN` of the segment. One per reach chain, in map order.
 */
export interface ReachOrigin {
  chain: string;
  bone: string;
  /** The pair: the chain's first joint (the translated joint) and its second. */
  joints: [string, string];
  /** The translated bone, whose posed origin is where the rig puts the source joint. */
  anchor: string;
  /** The distance at setup, world units. */
  setup: number;
  /** The largest distance as posed on the frames, world units, and its frame. */
  posed: { max: number; frame: number };
  /** The reached length: the pair's median picture length, scaled (world units). */
  segment: number;
  /** max(setup, posed.max) ÷ segment. */
  ofSegment: number;
  /** ofSegment > threshold. */
  warn: boolean;
  threshold: number;
}
