import {
  type BodyReading, type FaceReading, type YawSetSwitch, readBody, readFace, readFaceAngles, selectYawSets,
} from './face.ts';
import { bodyYawSets, faceYawSets, knownSetsOf } from './map.ts';
import { restAngle } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { LegMeasurements } from './retarget-legs.ts';
import { NOD_RESIDUAL_PITCH_GAIN } from './retarget-nod.ts';
import { wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Animation } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import { type AttachmentKey, type SlotTrack, keyAtFrame, type Switches } from './switch.ts';

export function keyDials(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, measurements: LegMeasurements,
  sw: Switches, tracks: Animation['tracks'], nodCoupled: number[] | null,
) {
  const { map, opts, rest, slots, rigSets, series, heldOf, heldPt, n, keyTimes } = input;
  const { targets } = direct;
  const { mappedAbove, turn } = world;
  const { inPlace, continuousScale } = measurements;
  let face: FaceReading | null = null;
  if (map.face !== undefined) {
    const rEar = series.get('r_ear') ?? (() => {
      const h = heldOf('r_ear');
      return 'never' in h ? null : h.at;
    })();
    const lEar = series.get('l_ear') ?? (() => {
      const h = heldOf('l_ear');
      return 'never' in h ? null : h.at;
    })();
    face = readFace(map.face, series.get('nose')!, series.get('r_eye')!, series.get('l_eye')!, rEar, lEar, nodCoupled, NOD_RESIDUAL_PITCH_GAIN);
    for (const axis of ['yaw', 'pitch'] as const) {
      const ax = face[axis];
      if (ax === undefined) continue;
      if (ax.sliderTrack !== undefined) {
        tracks.push({ slider: ax.sliderTrack, property: 'time', keys: ax.keys.map((v, i) => ({ t: keyTimes[i]!, v: [v] })) });
        continue;
      }
      const rest0 = restAngle(rest, ax.bone, 'x');
      const above = mappedAbove(ax.bone);
      targets.set(ax.bone, ax.keys.map((v, i) => wrap(rest0 + (above === null ? 0 : turn(above, i)) + v)));
      tracks.push({ bone: ax.bone, property: 'rotate', keys: ax.keys.map((v, i) => ({ t: keyTimes[i]!, v: [v] })) });
    }
    const fSets = faceYawSets(map.face);
    if (fSets !== undefined) face.sets = selectYawSets(face.read.rawYaw, fSets, keyTimes, opts.switchMin);
  }
  let body: BodyReading | null = null;
  {
    const rSh = heldPt('r_shoulder');
    const lSh = heldPt('l_shoulder');
    if (rSh !== null && lSh !== null) {
      const rHip = heldPt('r_hip');
      const lHip = heldPt('l_hip');
      const neck = heldPt('neck');
      const faceYaw = face !== null ? face.read.rawYaw : (() => {
        const nose = heldPt('nose');
        const rEye = heldPt('r_eye');
        const lEye = heldPt('l_eye');
        if (nose === null || rEye === null || lEye === null) return null;
        return readFaceAngles(nose, rEye, lEye, heldPt('r_ear'), heldPt('l_ear')).yaw;
      })();
      body = readBody(map.body, rSh, lSh, rHip, lHip, neck, !inPlace && n > 25 ? continuousScale : null, faceYaw);
      const bodyAx = body.yaw;
      if (bodyAx !== undefined) {
        if (bodyAx.sliderTrack !== undefined) {
          tracks.push({ slider: bodyAx.sliderTrack, property: 'time', keys: bodyAx.keys.map((v, i) => ({ t: keyTimes[i]!, v: [v] })) });
        } else {
          const rest0 = restAngle(rest, bodyAx.bone, 'x');
          const above = mappedAbove(bodyAx.bone);
          targets.set(bodyAx.bone, bodyAx.keys.map((v, i) => wrap(rest0 + (above === null ? 0 : turn(above, i)) + v)));
          tracks.push({ bone: bodyAx.bone, property: 'rotate', keys: bodyAx.keys.map((v, i) => ({ t: keyTimes[i]!, v: [v] })) });
        }
      }
      const bSets = bodyYawSets(map.body);
      if (bSets !== undefined) body.sets = selectYawSets(body.read.rawYaw, bSets, keyTimes, opts.switchMin);
    }
  }
  const activeYawSets: YawSetSwitch[] = [...(face?.sets ?? []), ...(body?.sets ?? [])];
  if (activeYawSets.some((s) => s.spans.length > 0)) {
    const known = knownSetsOf(map, rigSets);
    const slotOrder: string[] = [];
    for (const tr of sw.slotTracks) if (!slotOrder.includes(tr.slot)) slotOrder.push(tr.slot);
    for (const s of activeYawSets) {
      const def = known.get(s.set);
      if (def === undefined) continue;
      for (const sl of [...Object.keys(def.slots), ...def.hides]) {
        if (!slotOrder.includes(sl)) slotOrder.push(sl);
      }
    }
    for (const s of activeYawSets) {
      const def = known.get(s.set);
      if (def === undefined) continue;
      const values: Array<[string, string | null]> = [...Object.entries(def.slots), ...def.hides.map((h): [string, null] => [h, null])];
      for (const [sl, v] of values) {
        if (!sw.shown.has(sl)) sw.shown.set(sl, Array.from({ length: n }, () => slots.get(sl)?.setup ?? null));
        const row = sw.shown.get(sl)!;
        for (const [lo, hi] of s.spans) {
          for (let i = lo; i <= hi; i++) {
            row[i] = v;
            if (sw.slotSets !== undefined) {
              if (!sw.slotSets.has(sl)) sw.slotSets.set(sl, Array<string | null>(n).fill(null));
              sw.slotSets.get(sl)![i] = s.set;
            }
          }
        }
      }
    }
    const rebuilt: SlotTrack[] = [];
    for (const sl of slotOrder) {
      const row = sw.shown.get(sl);
      if (row === undefined) continue;
      let prev = slots.get(sl)?.setup ?? null;
      const keys: AttachmentKey[] = [];
      row.forEach((v, i) => {
        if (v === prev) return;
        // Half a frame before the frame it shows on, as every discrete key pose writes (`keyAtFrame`, rig-c/pose#334):
        // written on their frames' exact times, 7 of the 10 yaw swaps of the 24 fps head turn in test/retarget.test.ts
        // showed a frame late under the render's clock.
        keys.push({ t: keyAtFrame(keyTimes, i), v });
        prev = v;
      });
      if (keys.length > 0) rebuilt.push({ slot: sl, property: 'attachment', keys });
    }
    sw.slotTracks.splice(0, sw.slotTracks.length, ...rebuilt);
  }
  if (activeYawSets.length > 0) {
    const known = knownSetsOf(map, rigSets);
    const otherSlotKeyers = new Map<string, string[]>();
    const addKeyer = (sl: string, who: string) => {
      const list = otherSlotKeyers.get(sl) ?? [];
      if (!list.includes(who)) list.push(who);
      otherSlotKeyers.set(sl, list);
    };
    for (const aSw of sw.switches) {
      for (const sl of [...Object.keys(aSw.slots), ...aSw.hides]) addKeyer(sl, `set "${aSw.set}"`);
    }
    for (const s of activeYawSets) {
      if (s.spans.length === 0) continue;
      const def = known.get(s.set);
      if (def === undefined) continue;
      for (const sl of [...Object.keys(def.slots), ...def.hides]) addKeyer(sl, `set "${s.set}"`);
    }
    for (const s of activeYawSets) {
      const def = known.get(s.set);
      if (def === undefined) continue;
      for (const h of def.hides) {
        const keyers = (otherSlotKeyers.get(h) ?? []).filter((who) => who !== `set "${s.set}"`);
        if (keyers.length > 0) {
          s.hidesKeyed.push({ slot: h, by: `slot "${h}" attachment (${keyers.join(', ')})` });
        }
      }
    }
  }
  return { face, body };
}
