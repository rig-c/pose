import { type RawBone } from '@rig-c/core/core';
import { type LayoutBinding } from './layoutmap.ts';

export const MAP_SPEC = 'rig-pose-map/1';
export const BENDS = ['rest', 'ccw', 'cw', 'free'] as const;
export type Bend = (typeof BENDS)[number];

export interface Chain {
  name: string;
  bones: string[];
  joints: string[];
  aim: string[];
  bend: Bend;
  /** Aim from the bone's posed origin at the pose's end point, anchored at the translated bone. */
  reach: boolean;
  /** Per bone of the chain: the rotate key's range, degrees relative to setup, [min, max]. */
  range: Record<string, [number, number]>;
  /** On the chain carrying the eye line (`r_eye → l_eye`): false keys no head nod and couples none (rig-c/pose#241); absent or true, the nod is read. */
  nod?: boolean;
}
export interface Translate {
  bone: string;
  joint: string;
  scale: { pose: [string, string]; rig: [string, string] };
}
/** The step sides a set may declare as its `phase` (rig-c/pose#286), and the supporting foot each one shows on: left-step: the left foot is stepping; shown while the right foot supports. */
export const PHASE_SIDE = { 'left-step': 'r', 'right-step': 'l' } as const;
export type Phase = keyof typeof PHASE_SIDE;
export type Swing = 'forward' | 'back';
/** Arm anatomy comes from the complete mapped joint triplet, never a chain name. */
export function armSide(chain: Chain): 'r' | 'l' | null {
  return (['r', 'l'] as const).find(side => chain.bones.length === 2 && chain.joints.length === 3 && chain.joints.every((joint, i) => joint === [`${side}_shoulder`, `${side}_elbow`, `${side}_wrist`][i])) ?? null;
}
/** An alternate drawing: a set of slots switched together, and the key skeleton it is selected by. */
export interface AlternateSet {
  name: string;
  /** Slot → the attachment it shows while the set shows. */
  slots: Record<string, string>;
  /** Slots that are empty while the set shows. */
  hides: string[];
  /** Names of the map's chains whose pose the drawing depicts. */
  chains: string[];
  /** The key skeleton the drawing was painted from: picture px, y down, any scale. */
  pose: Record<string, [number, number]>;
  /** Bone → its world angle as painted, Spine degrees. */
  drawn: Record<string, number>;
  /** Bone → a translate, in its parent's axes, held while the set shows. */
  offsets: Record<string, [number, number]>;
  /** Bone → how far its art may turn from `drawn` while the set shows, [min, max] degrees: the bone is clamped there, and the overflow is ART-RANGE demand. */
  turn: Record<string, [number, number]>;
  /** A stopgap: the only frames the set may show on, a list of [first, last] windows; on them it is chosen over any set without windows. Null: any frame. */
  frames: Array<[number, number]> | null;
  /** `bind` (rig-c/pose#360): the frames the set shows on, exactly — no key distance, no art-turn gate, no minimum span, no bridging, no hysteresis — and only there. Absent: the angle rule. */
  bind?: SetBind;
  /** `place: "by-hip"` (rig-c/pose#93): the chains whose wrist `pose` puts within one hip width of the mid-hip, their wrists placed by the offset from the hip while the set shows. Absent or null: the pose's angles. */
  place?: { by: 'hip'; chains: string[] } | null;
  /** `symmetric: true` (rig-c/pose#188): normalise the set's two two-bone arm chains to the drawn symmetry centre and keep their wrists inside the head silhouette while the set shows. */
  symmetric?: boolean;
  /** `support` (rig-c/pose#188): the set's chains whose bones anchor to the set's `drawn` local angles while the non-support chains track the active gesture. */
  support?: string[];
  /** `anchor` (rig-c/pose#191): the set's two-bone arm chains whose hand-tip is anchored to the set's `drawn` head-local offset while the set shows. */
  anchor?: string[];
  /** `phase` (rig-c/pose#286): the stepping foot the set is drawn for (left-step: the left foot is stepping; shown while the right foot supports); it shows exactly on that supporting foot's `feet.supports` spans, switched on the hand-over. Absent: the angle rule. */
  phase?: Phase;
  /** Authored hand order against the same-side thigh, only while this set actually shows (#444). */
  swing?: Swing;
}
/**
 * A set's `bind` (rig-c/pose#360), as the map states it: inclusive pose-frame ranges, either explicit (`cycle` null) or
 * relative to a cycle of `cycle` frames from frame 0, repeated over the sequence (`bindFrames` in `switch.ts` expands it).
 */
export interface SetBind {
  cycle: number | null;
  at: Array<[number, number]>;
}
export interface YawSet {
  set: string;
  above: number;
}
export interface FaceAxis {
  bone: string;
  slider?: string;
  range: [number, number];
  rangeStated?: boolean;
  sliderTrack?: string;
  sliderWindow?: [number, number];
  sets?: YawSet[];
}
export interface FaceMap {
  yaw?: FaceAxis;
  pitch?: FaceAxis;
  sets?: YawSet[];
}
export interface BodyMap {
  yaw?: FaceAxis;
  sets?: YawSet[];
}
export interface JointMap {
  chains: Chain[];
  translate: Translate | null;
  alternates: AlternateSet[];
  face?: FaceMap;
  body?: BodyMap;
  /** rig-c/pose#346: each layout group's depth source, bound explicitly (`src/layout.ts`); read only with `--draw-order depth`. */
  layout?: LayoutBinding[];
}

/** A slider constraint from the compiled rig (`rig-c/pose#454`). */
export interface RigSlider {
  name: string;
  animation: string;
  duration: number;
  bone: string | null;
  property: string | null;
  from: number;
  to: number;
  scale: number;
  range: [number, number];
}
export type RigSliders = ReadonlyMap<string, RigSlider>;

/** An alternate attachment set from `sets.json` (`rig-parts-sets/1`, `rig-c/pose#173`). */
export interface RigSet {
  slots: Record<string, string>;
  hides: string[];
}
export type RigSets = ReadonlyMap<string, RigSet>;

/** What a slot of the built rig shows at setup, and every attachment any skin gives it. */
export interface RigSlot {
  setup: string | null;
  attachments: ReadonlySet<string>;
  /** The bone the slot is attached to, when read from a compiled build. */
  bone?: string;
}
export type RigSlots = ReadonlyMap<string, RigSlot>;

export type InheritMode = 'normal' | 'onlyTranslation' | 'noRotationOrReflection' | 'noScale' | 'noScaleOrReflection';

/** The rig as the map is resolved against it: each bone's setup pose, by rig-c's poser. */
export interface RestBone extends RawBone {
  /** The bone's `length` in the compiled model (0 when it has none). */
  length: number;
  /** The bone's `inheritMode` in the compiled model, folded to its canonical lowercase-first name (`normal` when absent). */
  inherit?: InheritMode;
}
export type Rest = ReadonlyMap<string, RestBone>;
