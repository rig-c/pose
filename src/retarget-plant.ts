import {
  type BlendHold, type Closure, type Floor, type PathPose, type Posing, type Side, type Stance,
  holdBlend, holdSupportingFloor, plantHip, posePath, scaleSupport,
  SIDES, stanceOf, stanceRangeOf, tipOf, unshortenStanceShin,
} from './legs.ts';
import { Refusal } from './problems.ts';
import { checkFeet, freeShifts, legLengths, legProblem, worldPoint } from './retarget-plant-measures.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { LegMeasurements } from './retarget-legs.ts';
import { checkMotion, translation } from './retarget-plant-translation.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt, Retarget } from './retarget-types.ts';

export function plantLegs(input: RetargetInput, direct: DirectTargets, measurements: LegMeasurements) {
  const { rest, map, opts, t, series, n, secondsOf, p, travel, poseTravel, scale } = input;
  const { targets, restOf } = direct;
  const { legScaleOn, plantOn, inPlace, legs, feet, legPath, aimX, continuousScale, legScale, scales } = measurements;
  checkMotion(input, plantOn);
  checkFeet(measurements, n);
  const { rigLeg, legStraight } = legLengths(input, measurements);
  if (plantOn || legScaleOn) {
    if (!legPath?.length || !legs || !('legs' in legs)) legProblem('planting or scaling needs a path for both mapped legs');
    for (const side of SIDES) {
      const { ankleBone } = legs.legs[side];
      if (!legPath.includes(ankleBone)) legProblem(`ankle bone "${ankleBone}" is missing from the leg path`);
    }
  }
  let closure: Closure | null = null;
  let stance: Stance | null = null;
  let floor: Floor | null = null;
  let blendHold: BlendHold | null = null;
  const poseAt = (i: number, scaleOf: (bone: string) => number | null): PathPose => {
    if (!legPath?.length) legProblem(`frame ${i} needs a nonempty leg path`);
    const r = posePath(rest, legPath, (b): Posing | null => {
      const angles = targets.get(b);
      if (!angles) return null;
      const target = angles[i]!;
      return { turn: target - restOf.get(b)!, target, aimX: aimX.get(b)! };
    }, scaleOf);
    if (typeof r === 'string') throw new Refusal([{ code: 'LEGS_MAP', text: r }]);
    return r;
  };
  const askedScales = new Map<string, number[]>();
  for (const ls of legScale) askedScales.set(ls.bone, ls.asked);
  /** Every bone on the legs' path posed on frame i by the targets, with the given scale series read on frame `at` (#285; i by default). */
  const poseLegsWith = (i: number, sc: ReadonlyMap<string, number[]>, at = i): PathPose => {
    return poseAt(i, b => {
      const values = sc.get(b);
      if (values === undefined) return null;
      if (!Number.isFinite(values[at])) legProblem(`bone "${b}" frame ${at} scale is ${values[at]}; need a finite scale`);
      return values[at]!;
    });
  };
  /** Every bone on the legs' path posed on frame i, by the targets as they stand. */
  const poseLegs = (i: number): PathPose => poseLegsWith(i, scales);
  if (plantOn) {
    // The plant is derived from the targets before the range clamp, so nothing after may turn a bone on the legs' path.
    const onPath = new Set(legPath!);
    for (const c of map.chains) for (const b of Object.keys(c.range)) if (onPath.has(b)) p.add('LEGS_RANGE', `--plant-feet places the hip through chain "${c.name}" bone "${b}", which has a "range"; a clamp after the plant would move the planted foot — drop the range or --plant-feet`);
    for (const a of map.alternates) {
      for (const b of [...Object.keys(a.turn), ...Object.keys(a.offsets)]) if (onPath.has(b)) p.add('LEGS_RANGE', `--plant-feet places the hip through bone "${b}", which set "${a.name}" turns or offsets; that would move the planted foot — drop it from the set or --plant-feet`);
    }
    p.throwIfAny();
    if (!legs || !('legs' in legs) || !feet || !t || !scale || !legPath) legProblem('--plant-feet needs both mapped legs, their path, feet and a scaled translation');
    const L = legs.legs;
    const ankleBone = (s: Side) => L[s].ankleBone;
    // #107: the clamp floor holds the bone, not the hip; the plant places the hip from the scale the pose asked for.
    const offsets = Array.from({ length: n }, (_, i) => {
      const lp = poseLegsWith(i, askedScales);
      return { r: tipOf(rest, lp, ankleBone('r')), l: tipOf(rest, lp, ankleBone('l')) };
    });
    const tb = rest.get(t.bone)!;
    // #85: every support span on one floor — the median of their planted heights, or --floor.
    // #92: in place, the supporting ankle's own picture x, scaled, is the track its anchor follows.
    // #119: a tracked support follows the lower ankle's own picture x, scaled, on the floor until it is still.
    const track = (i: number, s: Side) => {
      const x = series.get(`${s}_ankle`)![i]![0] * scale.factor;
      if (!Number.isFinite(x)) legProblem(`${s}_ankle frame ${i} tracks x ${x}; need a finite scaled coordinate`);
      return x;
    };
    const follow = inPlace ? track : undefined;
    // #285: past its span, an outgoing plant holds its ankle with the leg as the pose asked it on its last supporting frame.
    const held = legScaleOn ? (i: number, s: Side, at: number) => tipOf(rest, poseLegsWith(i, askedScales, at), ankleBone(s)) : undefined;
    const planted = plantHip(feet, (i, s) => offsets[i]![s], (i) => poseTravel[i]!, [tb.worldX, tb.worldY], opts.floor, follow, track, held);
    const hip = planted.hip;
    floor = planted.floor;
    closure = planted.closure;
    if (floor && !Number.isFinite(floor.y)) legProblem(`bone "${t.bone}" has floor ${floor.y}; need a finite height`);
    for (const x of floor?.shifts ?? []) {
      if (!Number.isFinite(x.shift)) legProblem(`side "${x.side}" frames ${x.frames} need a finite floor shift; got ${x.shift}`);
    }
    if (closure && !Number.isFinite(closure.drift)) legProblem(`bone "${t.bone}" has drift ${closure.drift}; need finite loop travel`);
    // #425: a supported in-place walk keeps the source's vertical path. The
    // supporting leg is solved back onto the same floor below. Flights,
    // unscaled legs and clips whose scales already clamp keep the old path.
    const sourceHeight = inPlace && opts.gait === 'walk' && legScaleOn && floor !== null
      && feet.support.every((side) => side !== null)
      && legScale.every((seg) => seg.low.length === 0 && seg.high.length === 0);
    if (sourceHeight) {
      const first = hip[0]![1];
      for (let i = 0; i < n; i++) hip[i]![1] = first + poseTravel[i]![1] - poseTravel[0]![1];
    }
    // #133: on a frame where the supporting leg asks under --leg-scale's floor, its scalex follows the asked
    // value down to #95's bound so the ankle stays on #85's floor; the free leg keeps the configured clamp.
    if (legScaleOn && feet !== null) {
      scaleSupport(legScale, scales, feet, L, hip, (i, s) => offsets[i]![s], (i, s) => tipOf(rest, poseLegs(i), L[s].ankleBone));
    }
    for (let i = 0; i < n; i++) travel[i] = [hip[i]![0] - tb.worldX, hip[i]![1] - tb.worldY];
    const world = (i: number, v: Pt): Pt => worldPoint(hip[i]!, v, t.bone, i);
    /** Both legs posed on frame i by the scales as they stand, world (y up): each chain's root and ankle. */
    const posedFeet = (i: number) => {
      const lp = poseLegs(i);
      return {
        root: { r: world(i, lp.origin.get(L.r.chain.bones[0]!)!), l: world(i, lp.origin.get(L.l.chain.bones[0]!)!) },
        ankle: { r: world(i, tipOf(rest, lp, L.r.ankleBone)), l: world(i, tipOf(rest, lp, L.l.ankleBone)) },
      };
    };
    /** Every bone of a side's chain has its scalex multiplied by the stretch keyed on that side. */
    const stretchChain = (stretch: ReadonlyArray<{ side: Side; k: number } | null>) => {
      for (const side of SIDES) {
        if (!stretch.some((x) => x?.side === side)) continue;
        for (const b of L[side].chain.bones) {
          const own = scales.get(b);
          const s = own === undefined ? new Array<number>(n).fill(1) : [...own];
          stretch.forEach((x, i) => {
            if (x?.side === side) s[i] = s[i]! * x.k;
          });
          scales.set(b, s);
        }
      }
    };
    // #85: on a blend frame the hip is between two derivations; the supporting leg is stretched
    // (stanceOf's mechanism, its bounds) so its ankle stays on the floor. Before --stance, whose
    // floor is that supporting ankle. #95: the lower bound on a frame is the leg's own range there.
    const ankleSeries = { r: series.get('r_ankle')!, l: series.get('l_ankle')! };
    const lower = stanceRangeOf(ankleSeries, { r: series.get('r_hip')!, l: series.get('l_hip')! }, inPlace, continuousScale);
    blendHold = holdBlend(planted.blends, n, posedFeet, lower);
    const supportHold = sourceHeight ? holdSupportingFloor(feet, floor!.y, posedFeet, lower) : blendHold;
    if (sourceHeight) {
      for (const over of supportHold.over) p.add('LEGS_STRETCH', `source hip height, supporting ${over.side} leg frames ${over.frames[0]}–${over.frames[1]}: floor hold needs ${over.needed === null ? 'unavailable geometry' : `stretch ${over.needed}`} past the existing bounds; ${over.left} world units left to the floor`);
      p.throwIfAny();
    }
    const beforeBlendX = supportHold.stretch.map((b, i) => (b === null ? 0 : posedFeet(i).ankle[b.side][0]));
    stretchChain(supportHold.stretch);
    supportHold.stretch.forEach((b, i) => {
      if (b === null) return;
      const dx = beforeBlendX[i]! - posedFeet(i).ankle[b.side][0];
      hip[i]![0] += dx;
      travel[i]![0] += dx;
    });
    // --stance (#60): with the hip placed, a free ankle within the tolerance of the floor has its leg
    // stretched (every bone of its chain's scalex, about the chain's root) until it reaches it.
    if (opts.stance !== undefined && opts.stance !== 'off') {
      stance = stanceOf(feet, ankleSeries, opts.stance, legScaleOn ? unshortenStanceShin(scales, L, posedFeet, lower) : posedFeet, secondsOf, lower);
      // The supporting leg (the blend's) and the free leg (the stance's) are different chains on a frame.
      for (let i = 0; i < n; i++) {
        const b = supportHold.stretch[i];
        if (b !== null && b !== undefined && stance.stretch[i]?.side === b.side) p.add('LEGS_STRETCH', `frame ${i}: chain "${L[b.side].chain.name}" is stretched both as the supporting leg of a blend (k ${b.k}) and as the free leg of --stance (k ${stance.stretch[i]!.k}); one chain takes one stretch`);
      }
      p.throwIfAny();
      stretchChain(stance.stretch);
    }
  }
  // #237: what the clamps did to a free ankle's height — read, nothing keyed changes. Each side's rig
  // leg at setup is the unit; the clamped frames of a free leg go on LEG-SCALE, and a lifted or below
  // STANCE run says the pose's height was kept only where no clamp moved it.
  if (legScaleOn && feet !== null && legPath !== null && rigLeg !== null && legs !== null && 'legs' in legs) {
    const L = legs.legs;
    freeShifts(n, feet, legScale, stance, rigLeg, (i, side, scaleOf) => tipOf(rest, poseAt(i, scaleOf), L[side].ankleBone)[1]);
  }
  const { translateTrack, origin, openDrift } = translation(input, inPlace && !plantOn);
  return { poseLegs, closure, openDrift, stance, floor, blendHold, rigLeg, legStraight, translateTrack, origin };
}

export type PlantedLegs = ReturnType<typeof plantLegs>;

export function finalLegPose(input: RetargetInput, measurements: LegMeasurements, planted: PlantedLegs) {
  const { rest, n } = input;
  const { legPath, legTop, legs, legScaleOn, plantOn } = measurements;
  const { origin, poseLegs } = planted;
  // The legs on their final targets: a bone under a scaled bone is keyed through
  // its parent's posed matrix (legs.ts), and each ankle's world position is read.
  const legPoses: PathPose[] | null = legPath !== null && (legScaleOn || plantOn) ? Array.from({ length: n }, (_, i) => poseLegs(i)) : null;
  let ankles: Retarget['ankles'] = null;
  if (legPoses !== null && legs !== null && 'legs' in legs) {
    const L = legs.legs;
    const topRest = rest.get(legTop!);
    if (!topRest) legProblem(`leg path needs top bone "${legTop}" in the rest pose`);
    const at = { r: [] as Pt[], l: [] as Pt[] };
    legPoses.forEach((lp, i) => {
      const o: Pt = origin !== null && origin.bone === legTop ? origin.at[i]! : [topRest.worldX, topRest.worldY];
      for (const sd of SIDES) {
        const tip = tipOf(rest, lp, L[sd].ankleBone);
        at[sd].push(worldPoint(o, tip, L[sd].ankleBone, i));
      }
    });
    ankles = { bones: { r: L.r.ankleBone, l: L.l.ankleBone }, at };
  }
  const solvedKey = (b: string, i: number) => legPoses?.[i]!.solved.get(b);
  return { ankles, solvedKey };
}
