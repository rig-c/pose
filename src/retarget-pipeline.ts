import type { Body18 } from './joints.ts';
import type { JointMap, Rest, RigSets, RigSlots } from './map.ts';
import type { Joint } from './pose.ts';
import { validateAlternates, selectAlternates } from './retarget-alternates.ts';
import { bridgeGestures } from './retarget-bridges.ts';
import { r6 } from './retarget-geometry.ts';
import { gestureSolvers } from './retarget-gestures.ts';
import { prepareInput } from './retarget-input.ts';
import { keyMotion } from './retarget-keys.ts';
import { measureLegs } from './retarget-legs.ts';
import { readNod } from './retarget-nod.ts';
import { placeWrists } from './retarget-placement.ts';
import { plantLegs } from './retarget-plant.ts';
import { pelvisReadingOf, reachOrigins, reachReadings } from './retarget-readings.ts';
import { pivotOf, rootsApart, scaleFitOf } from './retarget-scale.ts';
import { directTargets } from './retarget-targets.ts';
import type { RetargetOptions, Retarget } from './retarget-types.ts';
import { poseWorld } from './retarget-world.ts';
import { switchBinds } from './switch.ts';

/**
 * Retarget. Refuses (every reason at once) when a point the map needs is never
 * good, when a hinge's side cannot be read off a straight rest, and — with
 * `bends: 'refuse'` — when a hinge bends the wrong way.
 */
export function retarget(rest: Rest, map: JointMap, frames: ReadonlyArray<Partial<Record<Body18, Joint>>>, times: readonly number[], opts: RetargetOptions, slots: RigSlots = new Map(), rigSets: RigSets = new Map()): Retarget {
  const input = prepareInput(rest, map, frames, times, opts, slots, rigSets);
  const direct = directTargets(input);
  const measurements = measureLegs(input);
  const phased = validateAlternates(input, measurements);
  const planted = plantLegs(input, direct, measurements);

  // A reach starts at the planted hip. Select the drawings before clamping
  // their uncovered ranges, then place the wrists against the posed anchors.
  const world = poseWorld(input, direct);
  const alternates = selectAlternates(input, direct, world, measurements, phased);
  const { sw, range } = alternates;
  const nod = readNod(input, world, measurements, sw);
  const solvers = gestureSolvers(input, direct, world, alternates, nod);
  const { raised, byHip, artRange } = placeWrists(input, direct, world, sw, solvers);
  bridgeGestures(input, direct, world, alternates, solvers);

  const { tracks, ankles, anchor, face, body } = keyMotion(input, direct, world, measurements, planted, alternates, nod);
  const { n, t0, keyTimes, t, series, good, holds, scale, scaleLengths, turns, turnsUnread } = input;
  const { targets, pelvisChain, track, fromTrack, bends, short, endOn, flips } = direct;
  const { feet, legs, plantOn, legScale, segments, scales, figureScale } = measurements;
  const { origin, legStraight, rigLeg, stance, floor, blendHold, closure, openDrift } = planted;
  const { reachAims, reachGaps } = world;
  const { headNodReading, nodSkipped } = nod;
  const reach = reachReadings(rest, map, tracks, reachAims, t?.bone ?? null);
  const reachOrigin = reachOrigins(rest, map, reachAims, reachGaps, t?.bone ?? null);

  const pivot = pivotOf(rest, t?.bone ?? null, legs);
  const pelvis = pelvisReadingOf(pelvisChain, opts.pelvis, track, fromTrack, tracks);
  if (pelvis !== null && anchor !== null) pelvis.anchor = anchor;
  const scaleFit = t === null || scale === null || origin === null ? null : scaleFitOf({
    joints: t.scale.pose, joint: t.joint, bone: t.bone, lengths: scaleLengths, factor: scale.factor,
    series, good, legLength: feet?.legLength ?? null, legStraight, rigLeg,
    rigHip: legs !== null && 'legs' in legs ? rootsApart(rest, legs.legs.r.chain.bones[0]!, legs.legs.l.chain.bones[0]!) : null,
    origin: origin.at,
  });
  return {
    // #275: timestamps state the cadence, not an fps field. Use the mean interval across the
    // distinct frames, before rounding, so microsecond timestamps do not accumulate rounding error.
    animation: { duration: opts.loop === true && n > 1 ? r6((times[n - 1]! - t0) * n / (n - 1)) : keyTimes[n - 1]!, tracks },
    times: keyTimes, targets, origin, holds, bends, short, endOn, flips, scale, scaleFit,
    switches: sw.switches, switchRuns: sw.runs, switchBinds: switchBinds(map, n), shown: sw.shown, ...(sw.slotSets === undefined ? {} : { slotSets: sw.slotSets }), distances: sw.distances, turns, turnsUnread, range, artRange,
    legScale, segments, legStraight, rigLeg, scales, feet, planted: plantOn, stance, floor, blendHold, closure, openDrift, ankles, pivot, raised, byHip, face, body, figureScale, headNod: headNodReading, nodSkipped, reach, reachOrigin, pelvis,
  };
}
