import type { Limb } from './depth.ts';
import type { Body18 } from './joints.ts';
import type { CleanRecord, DepthGait, DepthSegment, Joint } from './pose-model.ts';

export type Joints = Partial<Record<Body18, Joint>>;
export interface ShadeTrack { slot: string; property: 'rgb'; keys: Array<{ t: number; v: number[] }> }
export interface ShadeSelection { mode: 'default-legs' | 'explicit'; requested: string[] | null; chains: string[] }
export type ShadeCleanParams = Pick<CleanRecord['params'], 'loop' | 'legs' | 'rest' | 'depth'>;
export type Sign = -1 | 1;
export interface ShadeHeldSpan { frames: [number, number]; sign: Sign; seedFrame: number; reason: 'flat-band' | 'above-band' | 'side-on-or-unread' }
export interface ShadeUnreadSpan { frames: [number, number]; reason: 'leading-undecided' | 'all-undecided'; sourceReason: ShadeHeldSpan['reason'] }
export interface ShadeSegmentReading { segment: DepthSegment; sourceSigns: Array<-1 | 0 | 1>; signs: Array<Sign | null>; held: ShadeHeldSpan[]; unreadFrames: number[]; unreadSpans: ShadeUnreadSpan[] }
export interface ShadeLimb {
  limb: Limb;
  slots: string[];
  joints: Body18[];
  window: number;
  segments: ShadeSegmentReading[];
  depth: Array<number | null>;
  smoothedDepth: Array<number | null>;
  farthest: number;
  farness: Array<number | null>;
  unreadFrames: number[];
  unreadSpans: Array<{ frames: [number, number]; reason: 'sign-unread' | 'geometry-unread'; objects: string[] }>;
  status: 'read' | 'partly-unread' | 'unread' | 'no-far';
}
export interface ShadeReconstruction {
  selection?: ShadeSelection;
  method: 'held-segment-depth-sg/1';
  stage: 'retarget-on-cleaned-joints';
  source: { kind: 'derived'; gait: DepthGait; cleaned: { loop: boolean; legs: number; rest: number }; rest: 'drawn/recorded-ratio' };
  tie: { flatBand: [number, number]; policy: 'last-decided-through-every-recorded-zero'; initial: 'loop-last-decision/nonloop-unread'; unreadMultiplier: 1 };
  limbs: Array<Pick<ShadeLimb, 'limb' | 'joints' | 'window' | 'segments' | 'unreadFrames' | 'unreadSpans' | 'status'>>;
}
