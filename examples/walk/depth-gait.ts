import { RAD, type Pt } from './geometry.ts';

export type Gait = 'walk' | 'run';
export type View = 'front' | 'back' | 'side';
export type V3 = [number, number, number];

/** Frames per stride. */
export const STRIDE: Record<Gait, number> = { walk: 24, run: 20 };
/** The run's largest knee fold, degrees: the kicked-back shin at 0.41 of its length. */
export const RUN_KNEE = 102;
/** The run's hip flexion over its swing, degrees, on top of its −15° → +15° travel: the knee forward from toe-off (rig-c/pose#343). */
export const RUN_LIFT = 40;
/** The walk's largest knee fold, degrees: the lifted foot behind, its shin at 0.42 of its length. */
export const WALK_KNEE = 65;
/** Where each gait's swing starts in the stride (the foot leaves the floor). */
export const SWING: Record<Gait, number> = { walk: 0.6, run: 0.35 };
/** The flat band's low edge and the depth a segment within it can hide, per unit length. */
export const FLAT = 0.95;
export const TIE = Math.sqrt(1 - FLAT * FLAT);
export const LEN = { upper: 70, fore: 60, thigh: 80, shin: 70 };

export const SEGMENTS = {
  r_upper_arm: ['r_shoulder', 'r_elbow'],
  r_forearm: ['r_elbow', 'r_wrist'],
  r_thigh: ['r_hip', 'r_knee'],
  r_shin: ['r_knee', 'r_ankle'],
  l_upper_arm: ['l_shoulder', 'l_elbow'],
  l_forearm: ['l_elbow', 'l_wrist'],
  l_thigh: ['l_hip', 'l_knee'],
  l_shin: ['l_knee', 'l_ankle'],
} as const;
export type Segment = keyof typeof SEGMENTS;
export const LIMBS = { r_arm: ['r_elbow', 'r_wrist'], l_arm: ['l_elbow', 'l_wrist'], r_leg: ['r_knee', 'r_ankle'], l_leg: ['l_knee', 'l_ankle'] } as const;
export type Limb = keyof typeof LIMBS;

/**
 * The depth a limb can hold while both its segments read flat, per unit of `TIE`: its depth is the mean of its middle
 * joint (up to TIE × upper) and its end (up to TIE × (upper + lower)), so TIE × (upper + lower / 2) — arm 100, leg 115.
 */
export const HIDDEN: Record<Limb, number> = {
  r_arm: LEN.upper + LEN.fore / 2,
  l_arm: LEN.upper + LEN.fore / 2,
  r_leg: LEN.thigh + LEN.shin / 2,
  l_leg: LEN.thigh + LEN.shin / 2,
};

export interface DepthFrame {
  /** The joints as drawn, picture px. */
  joints: Record<string, Pt>;
  /** Each joint's true depth, px, + toward the camera. */
  z: Record<string, number>;
  /** Each segment's true ratio (drawn ÷ length) and sign. */
  truth: Record<Segment, { ratio: number; sign: -1 | 0 | 1 }>;
  /** Each limb's true depth (mean of its middle and end joints). */
  limb: Record<Limb, number>;
  /** The legs in their swing on this frame (the foot off the floor): one, or both in a run's flight, or none in a walk's double support. */
  lifted: Array<'r' | 'l'>;
}

/**
 * rig-c/pose#379: a walk's push-off, in fractions of the leg's cycle u (textbook gait phases) and of its length. The
 * stance lasts until `toeOff` (the swing, and truth's `lifted`, start there instead of at `SWING.walk`); from `heelOff`
 * the heel rises, the knee folding so the ankle is `height` × (u − heelOff) / (toeOff − heelOff) leg lengths (world Y)
 * above the straight leg's; the swing after toe-off is the walk's own over what remains, the toe-off fold released
 * linearly. The other leg still lands half a cycle later.
 */
export interface PushOff {
  heelOff: number;
  toeOff: number;
  height: number;
}

/** The floor's world Y under a run carried on it (`depthCycle`'s `ground`), and its flight's rise above the straight line from toe-off to landing, px. */
export const RUN_FLOOR = -150;
export const RUN_FLIGHT = 16;
/** Where the swing starts in the stride of a run carried on the floor: each foot down on 4 of the stride's 20 frames, a flight of 6 after each. */
export const GROUND_SWING = 0.16;

export const addV3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** A segment of length L swung a° forward in its sagittal plane and leaning b° outward on side s (+1 left, −1 right). */
export const seg3 = (L: number, a: number, b: number, s: number): V3 => [s * L * Math.sin(b * RAD), -L * Math.cos(a * RAD) * Math.cos(b * RAD), L * Math.sin(a * RAD) * Math.cos(b * RAD)];
const ease = (v: number) => (1 - Math.cos(Math.PI * v)) / 2;

/** The knee fold, degrees, that puts the ankle `height` leg lengths (world Y) above the straight leg's, the thigh at `thigh`° and the shin behind it. */
function foldFor(thigh: number, height: number): number {
  const c = Math.cos(thigh * RAD) - (height * (LEN.thigh + LEN.shin)) / LEN.shin;
  return thigh + Math.acos(c) / RAD;
}

/** One leg at phase u: thigh angle and knee bend, degrees. */
export function legAngles(gait: Gait, u: number, s = SWING[gait], push?: PushOff): { thigh: number; knee: number } {
  if (gait === 'walk') {
    if (push !== undefined) {
      const t = push.toeOff;
      const fold = foldFor(-10, push.height);
      if (u < t) {
        const thigh = 10 - 20 * (u / t);
        return { thigh, knee: u < push.heelOff ? 0 : foldFor(thigh, (push.height * (u - push.heelOff)) / (t - push.heelOff)) };
      }
      const v = (u - t) / (1 - t);
      return { thigh: -10 + 20 * ease(v) + 10 * Math.sin(Math.PI * v), knee: WALK_KNEE * Math.sin(Math.PI * Math.sqrt(v)) + fold * (1 - v) };
    }
    if (u < s) return { thigh: 10 - 20 * (u / s), knee: 0 };
    const v = (u - s) / (1 - s);
    return { thigh: -10 + 20 * ease(v) + 10 * Math.sin(Math.PI * v), knee: WALK_KNEE * Math.sin(Math.PI * Math.sqrt(v)) };
  }
  if (u < s) {
    const v = u / s;
    return { thigh: 15 - 30 * v, knee: 25 * Math.sin(Math.PI * v) };
  }
  const v = (u - s) / (1 - s);
  return { thigh: -15 + 30 * ease(v) + RUN_LIFT * Math.sin(Math.PI * v ** 0.6), knee: RUN_KNEE * Math.sin(Math.PI * v) };
}

/** The ankle's world Y against the hip on leg phase u and frame phase phi: the leg's two segments, leaning by the abduction. */
function ankleY(gait: Gait, u: number, phi: number): number {
  const { thigh, knee } = legAngles(gait, u, GROUND_SWING);
  const b = 6 * Math.sin(phi) * RAD;
  return -(LEN.thigh * Math.cos(thigh * RAD) + LEN.shin * Math.cos((thigh - knee) * RAD)) * Math.cos(b);
}

/**
 * rig-c/pose#369: the figure's height on the floor at the right leg's phase x, for a run carried on a floor. On a
 * frame with one foot in its stance the figure stands on it: that ankle at `RUN_FLOOR`. In each of the stride's two
 * flights (both feet in their swing) it travels from its toe-off height to its landing height on a parabola that
 * rises `RUN_FLIGHT` above the straight line between them, so both feet leave the floor and mid_hip rises.
 */
export function heightOf(gait: Gait, x: number): number {
  const s = GROUND_SWING;
  const stance = (side: 'r' | 'l', xr: number) => RUN_FLOOR - ankleY(gait, side === 'r' ? xr : (xr + 0.5) % 1, 2 * Math.PI * xr);
  const flight = (from: number, to: number, side0: 'r' | 'l', side1: 'r' | 'l') => {
    const w = (x - from) / (to - from);
    const h0 = stance(side0, from);
    const h1 = stance(side1, to % 1);
    return h0 + (h1 - h0) * w + 4 * RUN_FLIGHT * w * (1 - w);
  };
  if (x < s) return stance('r', x);
  if (x < 0.5) return flight(s, 0.5, 'r', 'l');
  if (x < 0.5 + s) return stance('l', x);
  return flight(0.5 + s, 1, 'l', 'r');
}
