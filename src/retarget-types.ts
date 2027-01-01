/** The retarget options, animation and report shared by the individual passes. */
import type { ContactKeys } from './contacts.ts';
import type { BodyReading, FaceReading } from './face.ts';
import type { BlendHold, Closure, Feet, Floor, LegScale, LegSegmentRatio, Side, Stance } from './legs.ts';
import type { DepthGait, Travel } from './pose.ts';
import type { Hold } from './retarget-points.ts';
import type { FigureScaleReading, HeadNodReading, NodSkipped, PelvisReading } from './retarget-posture-types.ts';
import type { Pivot, ScaleFit } from './retarget-scale.ts';
import type { BendEvent, EndOn, Flip, RangeDemand, ReachOrigin, ReachReading, Short, Turn } from './retarget-segment-types.ts';
import type { ArtRange, ByHip, Raised, SetRuns, SlotTrack, Switch, SwitchBind, SwitchOptions } from './switch.ts';

export type {
  FigureScaleFrame, FigureScaleReading, HeadNodReading, NodSkipped, NodWindow, PelvisReading, TorsoAnchor,
} from './retarget-posture-types.ts';
export type { BendEvent, EndOn, Flip, RangeDemand, ReachOrigin, ReachReading, Short, Turn } from './retarget-segment-types.ts';

export type Pt = [number, number];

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
