import type { Side } from './legs.ts';
import type { Phase } from './map.ts';

export interface ShortSwitchInfo {
  cutoff: number;
  fractions: ReadonlyMap<string, readonly number[]>;
  weight?: number;
}

export interface SwitchOptions {
  /** Degrees: the largest segment difference at which a set may show. */
  switchTolerance: number;
  /** Seconds: a run of one set shorter than this is dropped. */
  switchMin: number;
  /** Where a boundary is keyed: 'first' (the CLI's default) keeps the frame the selection gave it; 'peak' moves it to the fastest qualifying frame of its window (#31). */
  switchAt: 'peak' | 'first';
  /** Degrees above `switchTolerance` at which an entered set is left (#180; default: `SWITCH_LEAVE_HYSTERESIS` = 15). */
  switchHysteresis?: number;
  /** Foreshortened limb fractions for reduced weight in switch distance (#180). */
  shortInfo?: ShortSwitchInfo;
  /** Per chain, the reference pose's normalised wrist-from-shoulder offset on each frame, `(wrist - shoulder) / scale`, y down (#180). */
  handOffsets?: ReadonlyMap<string, ReadonlyArray<readonly [number, number]>>;
  /** The report's `feet.supports` (rig-c/pose#286): the spans a set with a `phase` shows on. Given only when a set declares one. */
  phaseSupports?: ReadonlyArray<{ side: Side; frames: [number, number] }>;
  /** --raised-by-head: an arm set is re-solved after selection (rig-c/pose#355's scope). */
  raisedByHead?: boolean;
}

/** A phase set's span (rig-c/pose#286): its step side, and the support hand-overs it was switched on and off at. */
export interface PhaseSpan {
  step: Phase;
  /** The supporting foot it shows on (left-step: the left foot is stepping, so the right foot supports). */
  side: Side;
  /** The hand-over it starts on: the frame, and the side that supported on the frame before (null: no foot). Null from the first frame. */
  on: { frame: number; from: Side | null } | null;
  /** The hand-over it ends on: the first frame after it, and the side that supports there (null: no foot). Null to the end. */
  off: { frame: number; to: Side | null } | null;
}

/** One boundary of a span: where the selection put it, where it is keyed, and how fast the chains it changes move on each. */
export interface Move {
  /** The frame the boundary showed on as selected, then as keyed. */
  frame: [number, number];
  /** Signed: frames, and the seconds between the two frames' times. */
  frames: number;
  seconds: number;
  /** The frames it could move to, after clipping: first and last. */
  window: [number, number];
  /** Degrees per frame on the old and the new frame: the largest |angular speed| over the segments of the chains it changes. */
  speed: { old: number; new: number };
}

export interface Switch {
  set: string;
  chains: string[];
  /** Slot → the attachment it shows over the span. */
  slots: Record<string, string>;
  /** Slots empty over the span. */
  hides: string[];
  /** Bone → the translate it holds over the span. */
  offsets: Record<string, [number, number]>;
  /** The frame time it shows from, and the time the base art comes back (the animation's end when it runs to the end). */
  from: number;
  to: number;
  /** First and last frame index shown. */
  frames: [number, number];
  /** Over the frames shown, degrees. */
  distance: { max: number; median: number };
  /** Per bone the set has a `drawn` angle for: |wrap(target − drawn)| over the frames shown, degrees. */
  artTurn: Record<string, { max: number; median: number }>;
  /** rig-c/pose#355: per bone the set draws, the runs of frames it was end-on on (under `--short`'s cutoff), held at its drawn angle. Absent: none. */
  endOnHeld?: Record<string, Array<[number, number]>>;
  /** The boundary it starts on (null from the first frame) and the one it ends on (null to the end); a boundary between two sets is in both. */
  moved: { on: Move | null; off: Move | null };
  /** Only on a set with a `phase` (rig-c/pose#286): the step side and the hand-overs the span was switched on. */
  phase?: PhaseSpan;
  /** Only on a span of a set with a `bind` (rig-c/pose#360): shown because its frames are bound, not by distance. */
  bound?: true;
}

export interface AttachmentKey {
  t: number;
  /** The attachment shown from `t`, or null for nothing. */
  v: string | null;
}

export interface SlotTrack {
  slot: string;
  property: 'attachment';
  keys: AttachmentKey[];
}

/** Inside a set's span, a bone turned from its drawn angle past its range: the demand for another drawing of that set. */
export interface ArtRange {
  set: string;
  chain: string;
  bone: string;
  /** First and last frame of the run (spans merged across a gap of one frame). */
  frames: [number, number];
  seconds: number;
  /** Degrees past the range, the most on any frame of the run. */
  maxOverflow: number;
  /** The signed art turn, wrap(target − drawn), on that frame. */
  turn: number;
  /** The bone's range, degrees. */
  limits: [number, number];
  /** Whether the bone was held at the limit (the set's `turn`) or followed the pose (its chain's `range` only). */
  clamped: boolean;
  /** --raised-by-head (#62): on a held upper arm, the most the re-aimed forearm left the wrist short of its placed point, eye distances; `turn` and `maxOverflow` are then the upper arm's on that frame. */
  shortfall?: number;
  /** `place: "by-hip"` (#93): the shortfall is in hip widths, the wrist placed against the hip. Absent: against the head, eye distances. */
  anchor?: 'hip';
}

export interface Uncovered {
  slot: string;
  attachment: string;
  /** The map's chains that move the mesh (the deepest of them). */
  chains: string[];
  /** The fold times, seconds, on which the slot still shows this mesh. */
  times: number[];
}

/** One run of frames (rig-c/pose#279): first and last frame, how many, and the seconds the minimum span measured it by (first frame's time to the next frame's, the animation's end for the last). */
export interface FrameRun {
  frames: [number, number];
  count: number;
  seconds: number;
}

/**
 * rig-c/pose#279: per set selected by angle (not `phase`), the runs of frames on which it was the nearest set within
 * the tolerance (inside its `frames` window, before bridging, hysteresis and the minimum span), and the runs the
 * minimum span dropped — shorter than `switchMin` where they stood — on frames the set did not show in the end.
 */
export interface SetRuns {
  set: string;
  nearest: FrameRun[];
  suppressed: FrameRun[];
  /** rig-c/pose#355: the runs on which its key was within the tolerance (inside its `frames` window), and the art turn of a bone it shows unaided was past the tolerance, so it was not a candidate there (it shows there only if the bridging or the hysteresis gives it the frame). */
  turned: FrameRun[];
}

export interface Switches {
  switches: Switch[];
  /** rig-c/pose#279: one per set without a `phase` or a `bind` (rig-c/pose#360), in the map's order. */
  runs: SetRuns[];
  /** The `attachment` tracks, one per slot whose picture changes. */
  slotTracks: SlotTrack[];
  /** The offsets' `translate` tracks, one per bone a shown set offsets. */
  offsetTracks: MotionTrack[];
  /** Per switched or hidden slot, what it shows on each frame (null: nothing). */
  shown: Map<string, Array<string | null>>;
  /** Final source-set ownership per slot, only when an authored swing needs it. */
  slotSets?: Map<string, Array<string | null>>;
  /** Per set, its distance on each frame, degrees. */
  distances: Map<string, number[]>;
  /** Per chain, the behind-the-torso set spans (including same-set gap holds, #136) for `clampArt`. */
  chainHolds?: Array<{ set: string; chain: string; frames: [number, number] }>;
}

// Structural motion types for offset tracks. Keep the switch reader independent of its caller.
export interface MotionKey {
  t: number;
  v: number[];
  /** `stepped`: the value holds until the next key (the offsets' translate keys). */
  ease?: 'stepped';
  /** A raw Bézier to the next key: four absolute (time, value) numbers per channel (`--reduce`, #32). */
  curve?: number[];
}
export interface MotionTrack {
  bone: string;
  property: 'rotate' | 'translate' | 'scalex' | 'scaley';
  keys: MotionKey[];
}
