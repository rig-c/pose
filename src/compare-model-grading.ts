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
