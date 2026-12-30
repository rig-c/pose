/**
 * The joint map: `rig-pose-map/1` — which bones of the rig carry which joints.
 *
 *   { "spec": "rig-pose-map/1",
 *     "chains": [
 *       { "name": "arm_r", "bones": ["sleeve_r0", "sleeve_r1"], "joints": ["r_shoulder", "r_elbow", "r_wrist"] },
 *       { "name": "trunk", "bones": ["chest"], "joints": ["mid_hip", "neck"], "aim": ["neck"] } ],
 *     "translate": { "bone": "hip", "joint": "mid_hip",
 *                    "scale": { "pose": ["mid_hip", "neck"], "rig": ["hip", "neck"] } } }
 *
 * A chain's bone k carries the segment from joint k to joint k+1, so a chain
 * has one joint more than it has bones; each bone after the first must descend
 * from the one before it. Each joint strictly inside a chain is a hinge, and
 * `bend` says which way it may bend (see `checkBends`).
 *
 * `aim` says which direction of the rig's bone the segment is, one entry per
 * bone: `"x"` (the default) is the bone's own x axis — right for a chain link
 * @rig-c/parts turned along its limb; a bone name is the direction from this
 * bone's origin to that descendant's origin — right for a trunk bone, whose
 * own axis @rig-c/parts leaves at world 0°; and `"a>b"` is the direction from
 * point a to point b, each the bone itself or a descendant (`name:tip` is the
 * end of a bone's x axis) — right for a head, whose eye line
 * (`"eye_r>eye_l"` against the joints `r_eye`, `l_eye`) turns with it.
 *
 * Wherever the map names a point of the rig — an aim's end, a scale's end — it
 * may also be `"a+b"`, the midpoint of two points (each a bone or `name:tip`):
 * `"sleeve_r0+sleeve_l0"` is the rig's mid-shoulder.
 *
 * `reach: true` on a one-bone chain whose first joint is the translated joint
 * (a trunk from mid_hip) aims the bone not along the pose's segment but from
 * where its origin is posed — the hip moved and turned — at the point where the
 * pose puts the segment's end, relative to the translated joint and scaled: so a
 * tilted pelvis does not carry the chest off the shoulders' line. Its aim is one
 * point (a bone, `name:tip` or `a+b`), measured from the bone's own origin.
 *
 * `translate` moves one bone by the travel of one point, scaled by the ratio of
 * a length measured on the rig (between two points: a bone's origin, `name:tip`
 * the end of a bone's x axis, or `a+b`) to the same length measured in the pose
 * (its median over the frames where both points are good).
 *
 * A chain may carry `range: { "<bone>": [min, max] }`: the rotate key, degrees
 * relative to the bone's setup rotation, within which its cut art still reads
 * well. Outside a set's span the retarget clamps the key there, and lists the
 * overflow as demand (`RANGE`).
 *
 * The chain whose joints carry the eye line (`r_eye → l_eye`) keys the head's
 * nod; `"nod": false` on it keys none and couples none (rig-c/pose#241). "nod"
 * on any other chain is refused (`MAP_NOD`): a switch with nothing to turn off
 * would be read as having turned something off.
 *
 * `alternates` lists the rig's alternate drawings as sets: `{ name, slots,
 * hides, chains, pose, drawn?, offsets? }`. While a set shows, every slot in
 * `slots` shows its attachment and every slot in `hides` is empty; `pose` is the
 * key skeleton it is selected by (picture px, y down, any scale — only its
 * directions are read), holding every joint its `chains` use; `drawn` is each
 * bone's world angle as painted (a reading: `artTurn`); `offsets` is a
 * translate per bone, in its parent's axes, held while the set shows.
 * `place: "by-hip"` (rig-c/pose#93) places the wrist of each of its chains that
 * `pose` puts within one hip width of the mid-hip by its offset from the hip
 * (`byHipChains`; the retarget solves it).
 * `phase: "left-step" | "right-step"` (rig-c/pose#286) declares a gait set drawn
 * for the foot that is stepping (swinging), named by it — left-step: the left foot is stepping; shown while the right foot supports (right-step
 * mirrors it). It shows exactly on the report's `feet.supports` spans of the
 * supporting foot and is switched on the support hand-over, not on angle
 * distance (`PHASE_SIDE`).
 * `switch.ts` decides when each one shows.
 */
export {
  MAP_SPEC, BENDS, type Bend, type Chain, type Translate, PHASE_SIDE, type Phase, type Swing,
  armSide, type AlternateSet, type SetBind, type YawSet, type FaceAxis, type FaceMap, type BodyMap,
  type JointMap, type RigSlider, type RigSliders, type RigSet, type RigSets, type RigSlot,
  type RigSlots, type InheritMode, type RestBone, type Rest,
} from './map-model.ts';
export {
  pointParts, partBone, descends, aimEnds, type AimBone, aimAngle, pointAt, rigPoint,
} from './map-points.ts';
export { faceYawSets, bodyYawSets } from './map-axes.ts';
export { WRISTS, byHipChains } from './map-alternates.ts';
export { readMap } from './map-read.ts';
export { knownSetsOf, resolveMap } from './map-resolve.ts';
