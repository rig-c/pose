/**
 * The pose sequence: `rig-pose-sequence/1`.
 *
 * It is @rig-c/parts' `spine-parts-keypoints/1` (one picture's joints) extended
 * to frames, with the same vocabulary — `space`, `width`/`height`, `source`,
 * `people[].id`, `people[].joints.<body-18 name>.{state, at, score}` — and one
 * new level, `frames[]`, each carrying its time `t` in seconds:
 *
 *   { "spec": "rig-pose-sequence/1",
 *     "space": { "units": "picture-px", "origin": "top-left", "y": "down" },
 *     "width": 1080, "height": 1920,
 *     "source": "what produced the file",
 *     "frames": [ { "t": 0, "people": [ { "id": "a", "joints": {
 *         "neck": { "state": "observed", "at": [540, 400], "score": 0.93 } } } ] } ] }
 *
 * Differences from the keypoints file, each a consequence of what a sequence
 * is: the unit is `picture-px` (a video frame is not a painting), and `at` may
 * lie outside the picture (a dancer's hand leaves the frame; a pose model
 * places it anyway, and its score says how much to believe it).
 *
 * The minor (rig-c/pose#288): `rig-pose-sequence/1.1` adds the pelvis track —
 * a per-frame `pelvisTilt` and the sequence's `pelvisSource` (`rig-pose
 * pelvis`). The writer writes the minor the content needs: a sequence with the
 * track is "rig-pose-sequence/1.1", every other one "rig-pose-sequence/1", so
 * a sequence without it stays readable by a reader of /1. The spec string is
 * the version the file records of what wrote it: a file of a minor newer than
 * this reader's is read, and each key it does not know is refused naming the
 * minor the file says it was written as.
 *
 * `rig-pose-sequence/1.2` (rig-c/pose#281) adds derived depth: a per-frame
 * `depth`, one `{ ratio, sign, source }` per limb segment, written by `clean
 * --depth walk|run` (`source: "derived"`) or by a 3D detector (`"measured"`,
 * read and never written here). A minor includes the keys of the minors before
 * it, so a sequence with depth is "/1.2" whether or not it also carries the
 * pelvis track; one with the track and no depth stays "/1.1".
 */

export {
  POSE_SPEC,
  POSE_SPEC_PELVIS,
  POSE_SPEC_DEPTH,
  DEPTH_SEGMENTS,
  type DepthSegment,
  DEPTH_SEGMENT_NAMES,
  DEPTH_SOURCES,
  type DepthSource,
  type SegmentDepth,
  type FrameDepth,
  DEPTH_GAITS,
  type DepthGait,
  PELVIS_SOURCES,
  type PelvisSource,
  POSE_SPACE,
  type JointState,
  type Joint,
  type Person,
  type PoseFrame,
  type CameraFrame,
  CLEAN_SPEC,
  type CleanSpike,
  type Run,
  type PelvisFit,
  type HipsInferred,
  copyHipsInferred,
  measuredFrames,
  type HoldParams,
  type CleanHold,
  type CleanSeam,
  type CleanUnheld,
  type PelvisParams,
  type DepthParams,
  type CleanRecord,
  type PoseSequence,
  TRAVEL_IN_PLACE,
  type Travel,
  POSE_SPEC_FRAMES0,
} from './pose-model.ts';
export { readPoseSequence } from './pose-reader.ts';
export { personTrack } from './pose-track.ts';
export { COCO_SPEC, convertCoco17 } from './pose-coco.ts';
export { sortedJoints, writePoseSequence } from './pose-writer.ts';
