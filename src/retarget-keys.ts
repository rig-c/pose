import type { RigSlots } from './map.ts';
import type { Alternates } from './retarget-alternates.ts';
import { r6 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { LegMeasurements } from './retarget-legs.ts';
import { type Nod, coupleNod } from './retarget-nod.ts';
import { type PlantedLegs, finalLegPose } from './retarget-plant.ts';
import { r3, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { MotionKey, MotionTrack, SliderTrack, Animation } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import { keyDials } from './retarget-yaw.ts';
import type { SlotTrack } from './switch.ts';

export function keyMotion(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, measurements: LegMeasurements,
  planted: PlantedLegs, alternates: Alternates, nod: Nod,
) {
  const { map, n, keyTimes } = input;
  const { mappedAbove, turn } = world;
  const { scales, trunkScaleBone, trunkScale } = measurements;
  const { translateTrack } = planted;
  const { headNodTrack } = nod;
  const { sw } = alternates;

  const { ankles, solvedKey } = finalLegPose(input, measurements, planted);
  const nodCoupled = coupleNod(input, direct, world, alternates, nod);

  // Keys: the bone's turn less the turn of the nearest mapped bone above it.
  const tracks: Array<MotionTrack | SlotTrack | SliderTrack> = [];
  for (const c of map.chains) {
    for (const b of c.bones) {
      const above = mappedAbove(b);
      let prev = 0;
      const keys: MotionKey[] = [];
      for (let i = 0; i < n; i++) {
        const raw = turn(b, i) - (above === null ? 0 : turn(above, i));
        const v = i === 0 ? wrap(raw) : prev + wrap(raw - prev);
        prev = v;
        keys.push({ t: keyTimes[i]!, v: [r3(v)] });
      }
      tracks.push({ bone: b, property: 'rotate', keys });
      // A bone under a scaled bone: the rotate key that lands it through its parent's scale (legs.ts).
      if (solvedKey(b, 0) !== undefined) {
        let last = 0;
        keys.forEach((k, i) => {
          const raw = solvedKey(b, i)!.rotate;
          last = i === 0 ? wrap(raw) : last + wrap(raw - last);
          k.v = [r3(last)];
        });
      }
    }
  }
  const anchor = world.keyTorso(tracks);
  const { face, body } = keyDials(input, direct, world, measurements, sw, tracks, nodCoupled);

  // Scale keys: a scaled leg segment's own scale, or the scale that lands a bone under one at its asked length.
  for (const c of map.chains) {
    for (const b of c.bones) {
      if (!scales.has(b) && solvedKey(b, 0) === undefined) continue;
      tracks.push({ bone: b, property: 'scalex', keys: Array.from({ length: n }, (_, i) => ({ t: keyTimes[i]!, v: [r6(solvedKey(b, i)?.scale ?? scales.get(b)?.[i] ?? 1)] })) });
    }
  }
  if (trunkScaleBone !== null && trunkScale !== null) {
    tracks.push({ bone: trunkScaleBone, property: 'scaley', keys: trunkScale.map((v, i) => ({ t: keyTimes[i]!, v: [r6(v)] })) });
  }
  if (translateTrack !== null) tracks.push(translateTrack);
  if (headNodTrack !== null) tracks.push(headNodTrack);
  tracks.push(...sw.offsetTracks, ...sw.slotTracks);
  return { tracks, ankles, anchor, face, body };
}

/**
 * #275: close the retarget's own tracks after reduction, which fits only the distinct pose frames.
 * A duration alone leaves the last value held; the runtime's duration is its last timeline key.
 * Discrete offsets hold through the last interval, and attachments return to their frame-0 state.
 * A rotate closes to the equivalent first angle nearest its last, preserving an unwrapped turn.
 */
export function closeAnimationLoop(animation: Animation, slots: RigSlots): void {
  for (const tr of animation.tracks) {
    // A singleton has no cadence; a zero-duration or already-closed track needs no duplicate time.
    if (tr.keys.length === 0 || tr.keys.at(-1)!.t >= animation.duration) continue;
    if (tr.property === 'attachment') {
      const first = tr.keys[0]!;
      const v = first.t === 0 ? first.v : slots.get(tr.slot)!.setup;
      if (first.t > 0) tr.keys.unshift({ t: 0, v });
      tr.keys.push({ t: animation.duration, v });
    } else {
      const first = tr.keys[0]!;
      const last = tr.keys.at(-1)!;
      const v = [...first.v];
      if (tr.property === 'rotate') v[0] = r3(v[0]! + 360 * Math.round((last.v[0]! - v[0]!) / 360));
      // Only switch.ts's offset tracks hold every span. A mixed track's earlier hold
      // does not decide the closing interval's interpolation.
      if (tr.property === 'translate' && tr.keys.length > 1 && tr.keys.slice(0, -1).every((k) => k.ease === 'stepped')) last.ease = 'stepped';
      tr.keys.push({ t: animation.duration, v });
    }
  }
}
