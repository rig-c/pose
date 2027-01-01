import type { Body18 } from './joints.ts';
import type { CleanRecord } from './pose-model-clean.ts';
import type { FrameDepth } from './pose-model-depth.ts';

export { CLEAN_SPEC, type CleanRecord, type CleanSpike, type DepthParams, type PelvisParams } from './pose-model-clean.ts';
export {
  DEPTH_SEGMENTS, type DepthSegment, DEPTH_SEGMENT_NAMES, DEPTH_SOURCES, type DepthSource,
  type SegmentDepth, type FrameDepth, DEPTH_GAITS, type DepthGait,
} from './pose-model-depth.ts';
export { type Run, type PelvisFit, type HipsInferred, copyHipsInferred, measuredFrames } from './pose-model-hips.ts';
export {
  type HoldParams, type CleanHold, type CleanSeam, type CleanUnheld, holdParamsOf, copyHold, copyUnheld,
} from './pose-model-holds.ts';

export const POSE_SPEC = 'rig-pose-sequence/1';

/** The minor with the pelvis track (rig-c/pose#288). */
export const POSE_SPEC_PELVIS = 'rig-pose-sequence/1.1';

/** The minor with derived depth (rig-c/pose#281), and the newest minor this reader reads. */
export const POSE_SPEC_DEPTH = 'rig-pose-sequence/1.2';

export const POSE_MINOR = 2;

/**
 * Where a sequence's `pelvisTilt` came from (rig-c/pose#288): `silhouette` — the
 * straight edge of the drawn figure across the hips; `waistband` — the top edge
 * of a garment covering them; `below-cover` — the cues under a garment hanging
 * over the waistband (rig-c/pose#342); `keys` — a hand file (`--pelvis-keys`).
 */
export const PELVIS_SOURCES = ['silhouette', 'waistband', 'below-cover', 'keys'] as const;

export type PelvisSource = (typeof PELVIS_SOURCES)[number];

export const POSE_SPACE = { units: 'picture-px', origin: 'top-left', y: 'down' } as const;

/**
 * `inferred` (rig-c/pose#63): a position the detector supplied but did not see
 * — it carries `at` like `observed`, and retarget keys it the same; what it
 * changes is what a reading may claim from it (POSTURE does not read a hip tilt
 * off inferred hips).
 */
export const STATES = ['observed', 'occluded', 'missing', 'inferred'] as const;

export type JointState = (typeof STATES)[number];

export interface Joint {
  state: JointState;
  at?: [number, number];
  score?: number;
}

export interface Person {
  id: string;
  joints: Partial<Record<Body18, Joint>>;
}

export interface PoseFrame {
  t: number;
  people: Person[];
  /**
   * rig-c/pose#288, minor 1.1: the pelvis line on this frame, read off the picture —
   * Spine degrees (counter-clockwise, y up) of the direction from the figure's
   * right hip to its left hip, the angle `pictureAngle(r_hip, l_hip)` gives the
   * hip keypoints (about 0 for a figure facing the camera, about ±180 facing
   * away); null where the reading declined the frame. Present on every frame of
   * a sequence with a `pelvisSource`, on none of one without.
   */
  pelvisTilt?: number | null;
  /**
   * rig-c/pose#281, minor 1.2: each limb segment's depth on this frame (a segment
   * whose joints are not both placed on the frame is not named). Present on every
   * frame of a sequence with depth, on none of one without.
   */
  depth?: FrameDepth;
}

/**
 * The picture's camera on one frame against frame 0's (rig-c/pose#63), as
 * `tools/scan.py` reads it off the background: a point p₀ of frame 0's picture
 * appears at `s · p₀ + (tx, ty)` on this frame. The joints of a sequence that
 * carries a camera are already normalised by it, `p′ = (p − t) / s`. `inliers`
 * is the number of background features the fit kept.
 */
export interface CameraFrame {
  s: number;
  tx: number;
  ty: number;
  inliers: number;
}

export interface PoseSequence {
  spec: typeof POSE_SPEC;
  space: typeof POSE_SPACE;
  width: number;
  height: number;
  source: string;
  /** Optional, only with `camera`: where it came from — "tracked", "hand-labelled, N keys" (#63), or "hand windows, floor-snapped: …" (#82). */
  cameraSource?: string;
  /** Optional: one per frame, when a scan read the camera (#63). */
  camera?: CameraFrame[];
  /** Present once `rig-pose clean` has run on the sequence (#67). */
  cleaned?: CleanRecord;
  /**
   * Optional (rig-c/pose#92): the clip's frame of reference. "in-place" — a
   * gait filmed without the figure travelling (a treadmill or reel walk, a
   * loop) — is the one value; `clean --loop` writes it, and it may be written
   * by hand. Absent: the figure's travel in the picture is its travel.
   */
  travel?: Travel;
  /** rig-c/pose#288, minor 1.1: where every frame's `pelvisTilt` came from; present exactly when the frames carry it. */
  pelvisSource?: PelvisSource;
  frames: PoseFrame[];
}

/** The one value of a sequence's `travel` (rig-c/pose#92). */
export const TRAVEL_IN_PLACE = 'in-place';

export type Travel = typeof TRAVEL_IN_PLACE;

/**
 * The older name the same file went by: `rig-c-pose-frames/0`, written by the
 * extraction jobs this package's own demos were made from. It is this format
 * under another spec string, with `space.units` "painting-px" and an `fps` key
 * (the time is in each frame's `t`, which wins). It is read as it is; nothing
 * else about it differs.
 */
export const POSE_SPEC_FRAMES0 = 'rig-c-pose-frames/0';
