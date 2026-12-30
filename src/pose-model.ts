import { type Body18 } from './joints.ts';

export const POSE_SPEC = 'rig-pose-sequence/1';

/** The minor with the pelvis track (rig-c/pose#288). */
export const POSE_SPEC_PELVIS = 'rig-pose-sequence/1.1';

/** The minor with derived depth (rig-c/pose#281), and the newest minor this reader reads. */
export const POSE_SPEC_DEPTH = 'rig-pose-sequence/1.2';

export const POSE_MINOR = 2;

/**
 * The limb segments a frame's `depth` names (rig-c/pose#281), each from its
 * proximal joint to its distal one: the sign is + when the distal joint is
 * nearer the camera than the proximal one.
 */
export const DEPTH_SEGMENTS = {
  r_upper_arm: ['r_shoulder', 'r_elbow'],
  r_forearm: ['r_elbow', 'r_wrist'],
  r_thigh: ['r_hip', 'r_knee'],
  r_shin: ['r_knee', 'r_ankle'],
  l_upper_arm: ['l_shoulder', 'l_elbow'],
  l_forearm: ['l_elbow', 'l_wrist'],
  l_thigh: ['l_hip', 'l_knee'],
  l_shin: ['l_knee', 'l_ankle'],
} as const satisfies Record<string, readonly [Body18, Body18]>;

export type DepthSegment = keyof typeof DEPTH_SEGMENTS;

export const DEPTH_SEGMENT_NAMES = Object.keys(DEPTH_SEGMENTS) as DepthSegment[];

/** Where a segment's depth came from: read off the picture's 2D lengths (`clean --depth`), or a 3D detector's. */
export const DEPTH_SOURCES = ['derived', 'measured'] as const;

export type DepthSource = (typeof DEPTH_SOURCES)[number];

/**
 * One segment's depth on one frame (rig-c/pose#281): `ratio` its drawn length ÷
 * its rest length; `sign` +1 when its distal joint is nearer the camera than its
 * proximal one, −1 farther, 0 flat (or not decided); `source` as above.
 */
export interface SegmentDepth {
  ratio: number;
  sign: -1 | 0 | 1;
  source: DepthSource;
}

export type FrameDepth = Partial<Record<DepthSegment, SegmentDepth>>;

/** The gait `clean --depth` was told the clip is (rig-c/pose#336): the signs are the same for both; it decides the joint `--draw-order depth` orders the legs by. */
export const DEPTH_GAITS = ['walk', 'run'] as const;

export type DepthGait = (typeof DEPTH_GAITS)[number];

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

/**
 * The record `rig-pose clean` writes into the sequence it cleaned (#67), and
 * the one thing `retarget` requires of a sequence: the step is the record, not
 * a fixed amount of smoothing (windows of 1 are a cleaned sequence too).
 */
export const CLEAN_SPEC = 'rig-pose-clean/1';

export interface CleanSpike {
  frame: number;
  joint: Body18;
}

/**
 * Who said the hips are `inferred` (#63): `declared` — the person running
 * `rig-pose clean --hips-inferred` said so; `measured` (#86) — a tool read the
 * pelvis line off the picture (`tools/pelvis.py`, after clean) and turned the
 * hip pair to a measured angle on every frame. The exact shape:
 *
 *   { by: "measured", method: string, fit?: { frames, gain, corr },
 *     read: Run[], interpolated: Run[], scaled?: Run[], held: Run[], unmeasured?: Run[],
 *     declined: Array<{ frames: Run, why: string }> }      Run = [first, last]
 *
 * `method` names the reading. Runs are integer frame indices inside the
 * sequence, first ≤ last, increasing and not overlapping within each list.
 * Every frame of the sequence is in exactly one of `read` (the frame's own
 * reading), `interpolated` (a declined frame between two reads close in time,
 * the angle interpolated), `scaled` (#106: a longer declined run taking the
 * detector hip line scaled by `fit.gain`), `held` (the earlier read carried to
 * the end of its run; at the clip's start, the later read) and `unmeasured`
 * (#106: a longer declined run when `fit.corr` < 0.9). `declined` lists, with
 * the reason, exactly the non-read frames. Anything else is refused by name
 * (POSE_CLEANED).
 */
export type Run = [number, number];

export interface PelvisFit {
  frames: number;
  gain: number | null;
  corr: number | null;
}

export type HipsInferred =
  | { by: 'declared' }
  | {
      by: 'measured';
      method: string;
      fit?: PelvisFit;
      read: Run[];
      interpolated: Run[];
      scaled?: Run[];
      held: Run[];
      unmeasured?: Run[];
      declined: Array<{ frames: Run; why: string }>;
    };

/** A copy of the record, in the writer's key order. */
export function copyHipsInferred(h: HipsInferred): HipsInferred {
  const runs = (rs: Run[]): Run[] => rs.map(([a, b]) => [a, b]);
  if (h.by === 'declared') return { by: 'declared' };
  return {
    by: 'measured',
    method: h.method,
    ...(h.fit !== undefined ? { fit: { frames: h.fit.frames, gain: h.fit.gain, corr: h.fit.corr } } : {}),
    read: runs(h.read),
    interpolated: runs(h.interpolated),
    ...(h.scaled !== undefined ? { scaled: runs(h.scaled) } : {}),
    held: runs(h.held),
    ...(h.unmeasured !== undefined ? { unmeasured: runs(h.unmeasured) } : {}),
    declined: h.declined.map((d) => ({ frames: [d.frames[0], d.frames[1]], why: d.why })),
  };
}

/** The frames a `measured` record gives an angle on (read, interpolated, scaled, held), as a set; null for any other record or none. */
export function measuredFrames(h: HipsInferred | undefined): Set<number> | null {
  if (h === undefined || h.by !== 'measured') return null;
  const out = new Set<number>();
  for (const rs of [h.read, h.interpolated, h.scaled ?? [], h.held]) for (const [a, b] of rs) for (let f = a; f <= b; f++) out.add(f);
  return out;
}

/** The stillness hold's figures (#91): speed in trunk lengths per frame, reach in trunk lengths, the shortest hold in seconds, the blend in frames. */
export interface HoldParams {
  speed: number;
  reach: number;
  minSeconds: number;
  blend: number;
}

/**
 * One stillness hold of one joint: its frames (inclusive), and the joint's
 * jitter inside them before and after, px/f². `after` is 0 on a hold held at
 * its median throughout; on a hold that carries a seam's cross-fade it is the
 * ramp's own curvature, expected and not noise (the lines print "ramp").
 */
export interface CleanHold {
  joint: Body18;
  frames: [number, number];
  excursion?: [number, number];
  jitter: { before: number | null; after: number | null };
}

/**
 * A run of frames (`frames`, inside a region the holds cover) on which a joint
 * has a position and no hold, with the test it fails there: `speed` (its
 * largest median speed, trunk lengths a frame; null where its speed is not
 * known on some frame), `reach` (its largest distance from its median over the
 * run, trunk lengths), `short` (it passes both and the run lasts under the
 * minimum; the figure is its seconds), or `span` (it passes all three and its
 * spans broke elsewhere; the figure is its reach).
 */
/** Two holds of one joint meeting (back to back, or a gap of under 6 frames): the second's first frame, the step between their medians in trunk lengths, and the gap in frames (cross-faded). */
export interface CleanSeam {
  joint: Body18;
  frame: number;
  step: number;
  gap: number;
}

export interface CleanUnheld {
  joint: Body18;
  frames: [number, number];
  test: 'speed' | 'reach' | 'short' | 'span';
  value: number | null;
}

/** rig-c/pose#288: clean smoothed the sequence's `pelvisTilt` as its own track, over the legs' window (`loop` as the record's). */
export interface PelvisParams {
  window: number;
}

/** rig-c/pose#281: clean derived each frame's `depth` (`source: "derived"`) for this gait. */
export interface DepthParams {
  gait: DepthGait;
}

export interface CleanRecord {
  spec: typeof CLEAN_SPEC;
  /**
   * `hipsInferred` is present only when clean marked the hips (`--hips-inferred`).
   * `hold` (#91): the stillness hold's figures, or "off"; absent in a record
   * written before #91.
   */
  params: { loop: boolean; legs: number; rest: number; hipsInferred?: HipsInferred; hold?: HoldParams | 'off'; pelvis?: PelvisParams; depth?: DepthParams };
  /**
   * `found`: every joint the spike step replaced, by frame (index into `frames`)
   * and joint. `untested`: the frames the spike step did not test, because a
   * clip end cuts their window (none under `loop`).
   */
  spikes: { found: CleanSpike[]; untested: number[] };
  /** Mean |second difference| of y, px/f², before and after; null where no joint has three consecutive positions. */
  jitter: { before: number | null; after: number | null };
  /** The stillness holds (#91), per joint; present, with `unheld`, exactly when `params.hold` is an object. */
  holds?: CleanHold[];
  unheld?: CleanUnheld[];
  seams?: CleanSeam[];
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

export const holdParamsOf = (h: HoldParams | 'off'): HoldParams | 'off' => (h === 'off' ? 'off' : { speed: h.speed, reach: h.reach, minSeconds: h.minSeconds, blend: h.blend });

export const copyHold = (h: CleanHold): CleanHold => ({ joint: h.joint, frames: [h.frames[0], h.frames[1]], ...(h.excursion !== undefined ? { excursion: [h.excursion[0], h.excursion[1]] as [number, number] } : {}), jitter: { before: h.jitter.before, after: h.jitter.after } });

export const copyUnheld = (u: CleanUnheld): CleanUnheld => ({ joint: u.joint, frames: [u.frames[0], u.frames[1]], test: u.test, value: u.value });
