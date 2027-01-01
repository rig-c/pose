/**
 * Derived depth (rig-c/pose#281): which way each limb segment leans out of the
 * picture, read off its 2D length, and the limbs' front-to-back order from it.
 *
 * A sequence carries x and y only, so nothing downstream can say which limb is
 * nearer the camera. A segment drawn shorter than its rest length is tilted out
 * of the picture plane, and by how much its length says: `ratio` = drawn length
 * ÷ rest length, the rest length being the larger of the two sides' 95th
 * percentile picture lengths of that segment over the clip — the straight length
 * the leg scale reads (`STRAIGHT_PERCENTILE`, #148), per segment. Which way it
 * tilts the length cannot say; the sign comes from the body:
 *
 * | segment   | sense when foreshortened | why |
 * | --------- | ------------------------ | --- |
 * | thigh     | forward                  | a hip flexes forward; it extends back too little to foreshorten past the band |
 * | shin      | back                     | the owner's walk statement (rig-c/pose#336): the lifted foot is behind the supporting leg — a knee folds the shin back |
 * | upper arm | with the opposite leg    | in a gait each arm swings with the opposite leg: forward when the other side's thigh is the more foreshortened of the two, back when its own is; forward (a shoulder flexes forward) when neither thigh is foreshortened |
 * | forearm   | forward                  | an elbow bends toward the back of the body, so the forearm folds forward |
 *
 * The thigh's row is the owner's run statement (rig-c/pose#336): the lifted leg
 * is in front, its knee protruding — a raised thigh brings the knee forward.
 * The table is the same in a walk and a run, so `clean --depth walk|run` writes
 * the same signs for both; the gait it records decides which joint
 * `--draw-order depth` orders the legs by (`src/draworder.ts`): a walk by the
 * ankle (the lifted foot behind), a run by the knee (the lifted knee in front).
 *
 * "Forward" is the trunk's facing: toward the camera (+1) when the figure faces
 * it (its left shoulder and hip drawn right of its right ones), away (−1) when
 * it faces away, and undecided (sign 0) when the trunk is side-on — shoulders
 * and hips drawn less than `SIDE_ON` trunk lengths wide — since forward is then
 * across the picture, not into it. A ratio within `FLAT_BAND` is flat, sign 0,
 * and so is one above it (drawn longer than rest is not a tilt).
 *
 * The layers: each joint's depth is its parent's plus its segment's,
 * sign × rest × √(1 − ratio²) px (rest = drawn ÷ ratio), from the shoulders and
 * hips at 0; a limb's depth is the mean of its middle and end joints'; the limbs
 * are ordered nearest first, equal depths (to 0.01 px) sharing a layer. A limb
 * whose segments are not both named on a frame is not ordered on it.
 *
 * Pure: no clock, no randomness, no disk.
 */
import { checkFrames, drawn, facingAt, jointDepth, segmentOf, type Joints } from './depth-geometry.ts';
import { LIMBS, LIMB_NAMES, type FrameLayers, type Limb } from './depth-readings.ts';
import { percentile, STRAIGHT_PERCENTILE } from './legs.ts';
import { roundMeasurement } from './measurement-math.ts';
import { DEPTH_SEGMENT_NAMES, type DepthSegment, type FrameDepth } from './pose.ts';
import { Refusal } from './problems.ts';

export { SIDE_ON, facingOf, segmentDepth } from './depth-geometry.ts';
export {
  LIMBS, LIMB_NAMES, depthLine, depthRecleanText, depthSourceOf, forwardShinFrames, orderText,
  type FrameLayers, type Limb,
} from './depth-readings.ts';

/** A ratio within this band is flat (sign 0): cos 18.2° = 0.95, so a segment within about 18° of the picture plane reads flat. */
export const FLAT_BAND: readonly [number, number] = [0.95, 1.05];

const kindOf = (s: DepthSegment) => s.slice(2) as 'upper_arm' | 'forearm' | 'thigh' | 'shin';
const other = (s: DepthSegment): DepthSegment => `${s.startsWith('r_') ? 'l' : 'r'}_${s.slice(2)}` as DepthSegment;

export interface DerivedDepth {
  /** Per frame, each segment whose joints are placed. */
  frames: FrameDepth[];
  /** Each segment kind's rest length, px (the larger side's 95th percentile); null where neither side is ever placed. */
  rest: Record<'upper_arm' | 'forearm' | 'thigh' | 'shin', number | null>;
  /** Frames the trunk faced the camera, faced away, and was side-on (or not placed). */
  facing: { toward: number; away: number; side: number };
  /** Segment-frames by sign. */
  signs: { toward: number; away: number; flat: number };
}

/** Each frame's depth, derived from the picture's lengths (the table above; the same for every gait). */
export function deriveDepth(track: readonly Joints[]): DerivedDepth {
  checkFrames(track, 'joint track');
  const lengths = new Map(DEPTH_SEGMENT_NAMES.map((s) => [s, track.map((j, i) => {
    const length = drawn(j, s);
    if (length !== null && !Number.isFinite(length)) {
      throw new Refusal([{ code: 'POSE_DEPTH', text: `frame ${i} segment "${s}" has drawn length ${length}px, expected a finite length` }]);
    }
    return length;
  })]));
  const rest = {} as DerivedDepth['rest'];
  for (const k of ['upper_arm', 'forearm', 'thigh', 'shin'] as const) {
    const sides = (['r', 'l'] as const).map((side) => percentile(lengths.get(`${side}_${k}`)!.filter((v): v is number => v !== null), STRAIGHT_PERCENTILE)).filter((v) => Number.isFinite(v) && v > 0);
    rest[k] = sides.length === 0 ? null : Math.max(...sides);
  }
  const facing = { toward: 0, away: 0, side: 0 };
  const signs = { toward: 0, away: 0, flat: 0 };
  const frames = track.map((joints, i) => {
    const face = facingAt(joints, i);
    if (face === 1) facing.toward++;
    else if (face === -1) facing.away++;
    else facing.side++;
    const ratio = (s: DepthSegment): number | null => {
      const d = lengths.get(s)![i];
      const r = rest[kindOf(s)];
      if (d === null || r === null) return null;
      const value = d / r;
      if (!Number.isFinite(value)) {
        throw new Refusal([{ code: 'POSE_DEPTH', text: `frame ${i} segment "${s}" has ratio ${value} (${d}px / ${r}px), expected a finite ratio` }]);
      }
      return value;
    };
    const out: FrameDepth = {};
    for (const s of DEPTH_SEGMENT_NAMES) {
      const r = ratio(s);
      if (r === null) continue;
      let sense: -1 | 1;
      const kind = kindOf(s);
      if (kind === 'shin') sense = -1;
      else if (kind === 'upper_arm') {
        // The arm swings with the opposite leg: its own thigh and the other side's, by how foreshortened each is.
        const own = ratio(`${s.slice(0, 2)}thigh` as DepthSegment);
        const opp = ratio(other(`${s.slice(0, 2)}thigh` as DepthSegment));
        sense = own === null || opp === null || Math.min(own, opp) >= FLAT_BAND[0] || own === opp ? 1 : opp < own ? 1 : -1;
      } else sense = 1;
      const sign = (r < FLAT_BAND[0] ? face * sense : 0) as -1 | 0 | 1;
      if (sign === 1) signs.toward++;
      else if (sign === -1) signs.away++;
      else signs.flat++;
      out[s] = { ratio: r, sign: sign === 0 ? 0 : sign, source: 'derived' };
    }
    return out;
  });
  return { frames, rest, facing, signs };
}

/**
 * A limb's two joint depths on one frame, px (+ toward the camera): its middle joint (the upper segment's) and its end
 * joint (the middle's plus the lower segment's), from the shoulder or hip at 0, unrounded. Null where the upper segment
 * is not named and placed; `end` null where the lower one is not (the middle joint does not need it: rig-c/pose#336).
 */
export function limbJointDepths(joints: Joints, depth: FrameDepth, limb: Limb): { mid: number; end: number | null } | null {
  if (!Object.hasOwn(LIMBS, limb)) {
    throw new Refusal([{ code: 'POSE_DEPTH', text: `unknown limb "${limb}", expected one of ${LIMB_NAMES.join(', ')}` }]);
  }
  const [upper, lower] = LIMBS[limb];
  const du = segmentOf(depth, upper);
  const dl = segmentOf(depth, lower);
  const lu = drawn(joints, upper);
  const ll = drawn(joints, lower);
  if (du === undefined || lu === null) return null;
  const mid = jointDepth(du, lu, 0);
  if (mid === null) return null;
  return { mid, end: dl === undefined || ll === null ? null : jointDepth(dl, ll, mid) };
}

/** The limbs' front-to-back order on one frame, from its depth and its joints' drawn lengths. */
export function layersOf(joints: Joints, depth: FrameDepth): FrameLayers {
  const z: Partial<Record<Limb, number>> = {};
  for (const limb of LIMB_NAMES) {
    const j = limbJointDepths(joints, depth, limb);
    if (j === null || j.end === null) continue;
    const sum = j.mid + j.end;
    z[limb] = roundMeasurement(Number.isFinite(sum) ? sum / 2 : j.mid / 2 + j.end / 2, 2);
  }
  const placed = LIMB_NAMES.filter((l) => Object.hasOwn(z, l)).sort((a, b) => z[b]! - z[a]! || LIMB_NAMES.indexOf(a) - LIMB_NAMES.indexOf(b));
  const order: Limb[][] = [];
  for (const l of placed) {
    const last = order[order.length - 1];
    if (last !== undefined && z[last[0]!] === z[l]) last.push(l);
    else order.push([l]);
  }
  return { order, depth: z };
}
