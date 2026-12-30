export interface YawSetSwitch {
  set: string;
  above: number;
  leave: number;
  /** Inclusive `[first, last]` frame spans where the set is shown. */
  spans: Array<[number, number]>;
  /** Total number of attachment transitions (enter + leave boundaries inside the clip). */
  swaps: number;
  /** Any `hides` slot of this set that is also keyed by another track, with the track that keys it. */
  hidesKeyed: Array<{ slot: string; by: string }>;
}

export interface FaceSpan {
  min: number;
  max: number;
  range: number;
}

export interface FaceAxisReading {
  bone: string;
  slider?: string;
  sliderTrack?: string;
  limits: [number, number];
  /** Knee thresholds `[kneeNeg, kneePos]` in degrees (`FACE_KNEE * limits`), inside which mapping is 1:1. */
  knee: [number, number];
  read: FaceSpan;
  mapped: FaceSpan;
  /** Peak-to-limit ratios `[kNeg, kPos]` in (0, 1] for negative and positive sides. */
  scale: [number, number];
  /** Spearman rank (monotone) correlation between the read angle and the mapped keys over the clip. */
  corr: number;
  /** Per-frame read angle in degrees, before range compression. */
  raw: number[];
  /** Per-frame mapped rotate key in degrees, rounded to 0.001°. */
  keys: number[];
}

export interface FaceReading {
  ears: boolean;
  read: {
    yaw: FaceSpan;
    pitch: FaceSpan;
    rawYaw: number[];
    rawPitch: number[];
  };
  yaw?: FaceAxisReading;
  pitch?: FaceAxisReading;
  sets?: YawSetSwitch[];
}

/** Threshold in degrees at or above which a frame is listed on `BODY` as needing a turned-body drawing (`rig-c/pose#173`). */
export const BODY_TURN_DEG = 45;

export interface BodyReading {
  /** Camera-normalised standing widths in picture pixels (at frame 0's scale). */
  standing: {
    shoulder: number;
    hip: number;
  };
  read: {
    yaw: FaceSpan;
    opening: FaceSpan;
    rawYaw: number[];
  };
  /** Inclusive `[first, last]` frame spans where `|yaw| >= BODY_TURN_DEG` (`45°`). */
  over45: Array<[number, number]>;
  /** Frame indices where `|yaw| >= BODY_TURN_DEG` (`45°`). */
  framesOver45: number[];
  /** Present when the map declares `body.yaw`. */
  yaw?: FaceAxisReading;
  /** Present when the map declares `body.sets` or `body.yaw.sets`. */
  sets?: YawSetSwitch[];
}
