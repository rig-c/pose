/** The retarget options, animation and report shared by the individual passes. */
import type { ContactKeys } from './contacts.ts';
import type { BodyReading, FaceReading } from './face.ts';
import type { BlendHold, Closure, Feet, Floor, LegScale, LegSegmentRatio, Side, Stance } from './legs.ts';
import type { DepthGait, Travel } from './pose.ts';
import type { Hold } from './retarget-points.ts';
import type { Pivot, ScaleFit } from './retarget-scale.ts';
import type { ArtRange, ByHip, Raised, SetRuns, SlotTrack, Switch, SwitchBind, SwitchOptions } from './switch.ts';

export type Pt = [number, number];

/** How the nod's baseline was read (rig-c/pose#241): none on an in-place sequence (frame 0, no clamp), else the ±0.5 s detrend window, wrapped on a `clean --loop` sequence or cut at the clip's ends. */
export type NodWindow = 'in-place' | 'wrapped' | 'cut';

export interface HeadNodReading {
  bone: string;
  /** The chain that carries the eye line (rig-c/pose#241). */
  chain: string;
  maxNod: number;
  rawY: number[];
  clampedY: number[];
  residual: number[];
  /** The baseline's window (#241), and its half width in frames (0 in place). */
  window: NodWindow;
  halfWin: number;
  /** Whether a translate track was keyed (false: the eyes did not move against the neck past the writer's rounding). */
  keyed: boolean;
}

/** Why the eye-line chain keys no nod (rig-c/pose#241): switched off in the map, or a reading it cannot take. */
export interface NodSkipped {
  bone: string;
  chain: string;
  why: string;
}

export interface RetargetOptions extends SwitchOptions {
  /** A joint with a score below this is not good on that frame (a joint with no score is). */
  minScore: number;
  /** What a hinge bent the wrong way does: refuse the run, or straighten that hinge on that frame. */
  bends: 'refuse' | 'clamp';
  /** Degrees past straight a hinge may bend the wrong way before it counts. */
  bendTolerance: number;
  /** A segment turning more than this many degrees in one frame is spread (`spreadFlips`); 'off' keeps every turn. */
  flip: number | 'off';
  /** A segment shorter in the picture than this fraction of its median length has its angle held there (`holdShort`); 'off' reads every frame. */
  short: number | 'off';
  /** Leg segments scaled along their x axis by picture length over straight length, clamped to [min, max] (`legs.ts`); 'off' (the default) scales nothing. */
  legScale?: [number, number] | 'off';
  /** Foot-only perspective, applied by run after the existing leg solve. */
  depthScale?: [number, number];
  /** The hip derived from the supporting foot (`legs.ts`); false (the default) moves it by the pose's travel. */
  plantFeet?: boolean;
  /** With plantFeet: a free ankle within this many leg lengths of the floor plants both feet, its leg stretched to reach it (`legs.ts` stanceOf, #60); 'off' (the default) plants one. */
  stance?: number | 'off';
  /** With plantFeet: the floor's world y every support span is planted on (#85); absent, the median of the spans' planted heights. */
  floor?: number;
  /** While a set whose arm is drawn raised shows, its wrist is placed against the rig's head in eye distances (rig-c/pose#62); false (the default) keeps the pose's angles. */
  raisedByHead?: boolean;
  /** The sequence's `travel` (rig-c/pose#92, #242): "in-place" reads the supports, the camera-zoom normalisations and the head nod as a loop, with or without --plant-feet, and makes --plant-feet let the supporting foot follow its own track and close the loop; absent, nothing changes. */
  travel?: Travel;
  /** The sequence was cleaned with `--loop` (its `cleaned.params.loop`): the head nod's detrend window wraps (#241), and the animation includes the closing frame interval (#275). */
  loop?: boolean;
  /**
   * rig-c/pose#288: the sequence's pelvis track (`pelvisTilt` per frame, null where
   * declined, and its `pelvisSource`). The pelvis chain's bone (a chain whose
   * joints are r_hip → l_hip) is keyed from it on every frame it reads, and from
   * the hip line on the frames it does not; absent, from the hip line.
   */
  pelvis?: { source: string; tilt: ReadonlyArray<number | null> };
  /**
   * rig-c/pose#303: the hand contact keys (`--contact-keys`), read against the
   * sequence. Applied last over the supports read (`contactKeysOf`): on every
   * frame they cover they decide the support. Absent, nothing changes.
   */
  contactKeys?: ContactKeys;
  /**
   * rig-c/pose#344: the gait the sequence was cleaned as (its `cleaned.params.depth.gait`, `clean --depth`). An
   * in-place walk anchors the upper body (`TorsoAnchor`): the pelvis sways under it. Absent, or a run, nothing changes.
   */
  gait?: DepthGait;
}

/**
 * rig-c/pose#344: in an in-place walk the upper body is the anchor and the pelvis sways under it. The pelvis bone
 * carries the torso (its child), so its turn and its travel would swing the chest around it; the first spine bone
 * (`bone`: the pelvis bone's child on the way to the trunk chain's bone) is keyed with the counter: a rotate of minus
 * the pelvis's turn (none when it is the trunk bone itself, whose aim is already in the world), and a translate that
 * puts its origin back where the pelvis's turn moved it from, up and down, and sideways where it carries `point`
 * (the trunk chain's aim bone: the top of the trunk) on the drawn neck's own sideways path: about the world x `x`
 * (the setup x plus the pelvis's mean travel), the picture's `joint` x less its mean, times `factor` — the pelvis's
 * sideways sway in the rig against the drawing's (`joints[0]`, mid_hip), each its standard deviation over the frames,
 * so the neck sways against the pelvis as the drawing's does; the figure's scale where the drawing's pelvis does not
 * sway. The pelvis's own keys are as read; `neck` is the carried path's peak-to-peak and `sway` the first spine bone's
 * sideways counter's, world units.
 */
export interface TorsoAnchor {
  gait: DepthGait;
  bone: string;
  point: string;
  joint: string;
  x: number;
  factor: number;
  neck: number;
  sway: number;
}

/**
 * rig-c/pose#288: where the pelvis bone's rotation came from. `source` is the
 * track's (`silhouette`, `waistband`, `keys`) or "hip line"; `bone`/`chain` the
 * map's pelvis chain (null without one, when nothing is keyed); `swing` the
 * peak-to-peak of its rotate keys, degrees (null when not keyed); `track` and
 * `hipLine` how many frames each keyed; `trackSource` the track's source when the
 * sequence carries one (also when it read no frame and the hip line was keyed).
 */
export interface PelvisReading {
  source: string;
  trackSource: string | null;
  bone: string | null;
  chain: string | null;
  swing: number | null;
  track: number;
  hipLine: number;
  /** The frames keyed from the hip line on a sequence that carries a track: the frames its reading declined. */
  declined: Array<[number, number]>;
  /** rig-c/pose#344: the torso held over the swaying pelvis, in an in-place walk only. */
  anchor?: TorsoAnchor;
}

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
export interface SliderTrack {
  slider: string;
  property: 'time' | 'mix';
  keys: MotionKey[];
}
export interface Animation {
  duration: number;
  /** The bone tracks, then any slot `attachment` tracks the switches add (`switch.ts`). */
  tracks: Array<MotionTrack | SlotTrack | SliderTrack>;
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

export interface Retarget {
  animation: Animation;
  /** Key times, seconds from the first frame, as written. */
  times: number[];
  /** Per mapped bone, the world angle (Spine degrees) its aim must reach on each frame. */
  targets: Map<string, number[]>;
  /** The translated bone's world origin on each frame, when the map translates one. */
  origin: { bone: string; at: Array<[number, number]> } | null;
  holds: Hold[];
  bends: BendEvent[];
  /** The short hold's spans, per segment in map order. */
  short: Short[];
  /** The short runs long enough to be a pose seen end-on. */
  endOn: EndOn[];
  flips: Flip[];
  /** The figure scale, rig units per picture pixel, and the lengths it came from. */
  scale: { factor: number; pose: number; rig: number } | null;
  /** rig-c/pose#240: what the figure scale is read against — its segment's foreshortening, the legs' and hips' ratios, the hip's travel; null without a scale. */
  scaleFit: ScaleFit | null;
  /** The spans each alternate set shows, with their art turn. */
  switches: Switch[];
  /** rig-c/pose#279: per set without a `phase`, the runs it was nearest on and the runs the minimum span suppressed. */
  switchRuns: SetRuns[];
  /** rig-c/pose#360: per set with a `bind`, its bound frames. */
  switchBinds: SwitchBind[];
  /** Per switched or hidden slot, what it shows on each frame (null: nothing). */
  shown: Map<string, Array<string | null>>;
  /** Source-set ownership after every attachment selector, only for authored swing. */
  slotSets?: Map<string, Array<string | null>>;
  /** Per set, its distance to the pose on each frame, degrees. */
  distances: Map<string, number[]>;
  /** The lines across the body turned long enough to be a pose. */
  turns: Turn[];
  /** The lines across the body that could not be read, and why. */
  turnsUnread: Array<{ line: string; joints: [string, string]; why: string }>;
  /** Every run a bone's key was clamped at its range. */
  range: RangeDemand[];
  /** Every run a bone inside a span turned from its drawn angle past its range. */
  artRange: ArtRange[];
  /** With --leg-scale: each leg segment's scale, straight length and clamped runs. */
  legScale: LegScale[];
  /** rig-c/pose#237: every mapped leg segment's picture length ÷ straight (min, median, max), with or without --leg-scale. */
  segments: LegSegmentRatio[];
  /** rig-c/pose#237: each side's straight leg, the 95th percentile of its picture length hip → ankle, px (LEG-SCALE's percentile, against FEET's median); null without both legs read. */
  legStraight: Record<Side, number> | null;
  /** rig-c/pose#237: each side's rig leg at setup, thigh origin → ankle, world units — the leg length a clamp's shift of the ankle is read in; null without both legs. */
  rigLeg: Record<Side, number> | null;
  /** Per scaled bone, the scale its x axis must reach on each frame (relative to setup); the scalex key of a bone under a scaled bone differs from it. */
  scales: Map<string, number[]>;
  /** The supports and jumps read off the reference ankles, when the map has both legs (whether or not --plant-feet used them). */
  feet: Feet | null;
  /** Whether the hip was derived from the supporting foot. */
  planted: boolean;
  /** With --stance: the frames planted both and lifted, and the free leg's stretch (#60). */
  stance: Stance | null;
  /** With --plant-feet: the one floor every support span was planted on, and each span's shift onto it (#85). */
  floor: Floor | null;
  /** With --plant-feet: the supporting leg stretched on the blend frames so its ankle stays on the floor (#85). */
  blendHold: BlendHold | null;
  /** With --plant-feet on an in-place sequence: the hip's x drift closed over the loop (#92). */
  closure: Closure | null;
  /** On an in-place sequence without --plant-feet (#242): the translated bone's world x on the last frame less its x on the first, which nothing closes; null otherwise, and when no bone is translated. */
  openDrift: number | null;
  /** Each ankle's world position on every frame, as the keys put it, when legs are scaled or feet planted. */
  ankles: { bones: Record<Side, string>; at: Record<Side, Pt[]> } | null;
  /** The translated bone's origin against its thigh roots' midpoint, at setup. */
  pivot: Pivot | null;
  /** With --raised-by-head: each raised set's span on each raised chain, its wrist placed against the head. */
  raised: Raised[];
  /** Each span of a `place: "by-hip"` set on each chain it places, its wrist placed against the hip (#93). */
  byHip: ByHip[];
  /** With "face" in the map (#138): per-frame yaw/pitch reading and range-compressed mapping. */
  face: FaceReading | null;
  /** Per-frame body yaw read from camera-normalised shoulder and hip width (#173), and optional "body.yaw" dial mapping. */
  body: BodyReading | null;
  /** Continuous per-frame figure scale relative to frame 0 (`#163`, `#161`). */
  figureScale: FigureScaleReading;
  /** Per-frame vertical head nod reading (`rawY`, `clampedY`, and clamped `residual`, `#111`, `#181`, `#190`). */
  headNod: HeadNodReading | null;
  /** The eye-line chain keys no nod, and why (rig-c/pose#241); null when it does or when no chain carries the eye line. */
  nodSkipped: NodSkipped | null;
  /** Each `reach` chain hanging below a bone the animation turns or translates (#236): its aim's departure from the pose pair's angle. */
  reach: ReachReading[];
  /** rig-c/pose#282: each `reach` chain's origin against the source joint it re-aims from; empty when the map has none. */
  reachOrigin: ReachOrigin[];
  /** rig-c/pose#288: the pelvis bone's source; null when the map has no pelvis chain and the sequence no track. */
  pelvis: PelvisReading | null;
}

export interface FigureScaleFrame {
  frame: number;
  t: number;
  /** Continuous rate-limited figure scale relative to frame 0 (`s[0] = 1`, step ≤ 1%/frame, held on frozen spans). */
  s: number;
  /** Raw standing-height ratio relative to frame 0 (`raw[i] / raw[0]`). */
  rawS: number;
}

export interface FigureScaleReading {
  /** Largest frame-to-frame relative change `|s[i] - s[i-1]| / s[i-1]` and the frame `i` where it occurs. */
  maxStep: { step: number; frame: number; t: number };
  /** Ending scale over frame 0 (`s[n-1] / s[0]`). */
  endOverStart: number;
  /** Per-frame continuous scale `s` and raw scale `rawS`. */
  frames: FigureScaleFrame[];
}
