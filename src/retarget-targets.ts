import { aimEnds, descends, partBone, pointParts } from './map.ts';
import { TRAVEL_IN_PLACE } from './pose.ts';
import { pictureAngle, restAngle } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import {
  type BendGroup, END_ON_SECONDS, bendGroups, bendLine, checkHinge, fillLeading, holdAcross, holdShort,
  isAcross, mergeRuns, spreadFlips, wrap,
} from './retarget-readings.ts';
import { median } from './retarget-scale.ts';
import type { BendEvent, Flip, Short, EndOn } from './retarget-types.ts';

/** Short spans this many frames apart or fewer merge into one `endOn` run. */
export const END_ON_GAP = 1;

export function directTargets(input: RetargetInput) {
  const { map, rest, opts, series, n, keyTimes, endOf, p } = input;
  // Each mapped bone's target world angle per frame, reaches last.
  const targets = new Map<string, number[]>();
  const restOf = new Map<string, number>();
  // rig-c/pose#288: the pelvis chain (one bone, joints r_hip → l_hip either way) keyed from the track where it reads.
  const pelvisChain = map.chains.find((c) => !c.reach && c.bones.length === 1 && ((c.joints[0] === 'r_hip' && c.joints[1] === 'l_hip') || (c.joints[0] === 'l_hip' && c.joints[1] === 'r_hip'))) ?? null;
  const track = opts.pelvis !== undefined && opts.pelvis.tilt.length === n ? opts.pelvis.tilt : null;
  const fromTrack = pelvisChain !== null && track !== null && track.some((v) => v !== null) ? pelvisChain.bones[0]! : null;
  for (const c of map.chains) {
    c.bones.forEach((b, k) => {
      restOf.set(b, restAngle(rest, b, c.aim[k]!));
      if (c.reach) return;
      const from = series.get(c.joints[k]!)!;
      const to = series.get(c.joints[k + 1]!)!;
      const angles: number[] = [];
      for (let i = 0; i < n; i++) {
        const v = b === fromTrack ? track![i] : null;
        if (v !== null && v !== undefined) {
          // The track is the r_hip → l_hip direction; a chain written l_hip → r_hip aims the other way.
          angles.push(c.joints[0] === 'r_hip' ? v : wrap(v + 180));
          continue;
        }
        const d = Math.hypot(to[i]![0] - from[i]![0], to[i]![1] - from[i]![1]);
        angles.push(d > 1e-9 ? pictureAngle(from[i]!, to[i]!) : (angles[i - 1] ?? NaN));
      }
      fillLeading(angles, () => p.add('POSE_SEGMENT_ZERO', `chain "${c.name}" — bone "${b}"'s segment ${c.joints[k]} → ${c.joints[k + 1]} has zero length on every frame; it has no direction`));
      targets.set(b, angles);
    });
  }
  p.throwIfAny();

  // rig-c/pose#344: an in-place walk holds the upper body over the swaying pelvis, on the first spine bone.
  const anchorOf = ((): { bone: string; trunk: string; point: string; pelvis: string; joints: [string, string] } | null => {
    if (opts.gait !== 'walk' || opts.travel !== TRAVEL_IN_PLACE || pelvisChain === null) return null;
    const pelvisBone = pelvisChain.bones[0]!;
    const trunk = map.chains.find((c) => !c.reach && c.joints[0] === 'mid_hip' && descends(rest, c.bones[0]!, pelvisBone));
    if (trunk === undefined) return null;
    const tb = trunk.bones[0]!;
    let first = tb;
    while (rest.get(first)!.parent !== pelvisBone) first = rest.get(first)!.parent!;
    // The aim's upper end (aimEnds: `neck` and `chest>neck` alike end at the neck), a rig point on the trunk bone or below it.
    const aim = trunk.aim[0]!;
    const top = aim === 'x' ? null : aimEnds(tb, aim)[1];
    const onTrunk = top !== null && pointParts(top).every((part) => {
      const b = partBone(part);
      return rest.has(b) && (b === tb || descends(rest, b, tb));
    });
    const point = onTrunk ? top! : tb;
    return { bone: first, trunk: tb, point, pelvis: pelvisBone, joints: [trunk.joints[0]!, trunk.joints[1]!] };
  })();
  if (anchorOf !== null && anchorOf.bone !== anchorOf.trunk && !targets.has(anchorOf.bone)) {
    // Not in a chain: its world turn is held at setup, so the bones below it are keyed against none.
    const a0 = restAngle(rest, anchorOf.bone, 'x');
    restOf.set(anchorOf.bone, a0);
    targets.set(anchorOf.bone, Array.from({ length: n }, () => a0));
  }

  // The short hold, on every segment the pose aims directly (not a reach): its
  // picture length against its own median, on the points the angle was read from.
  // A horizontal line across the body (`isAcross`: pelvis, shoulders, head line)
  // holds and interpolates across spans under `--short` or reversed within a frame
  // beyond `--flip` (#184), without listing the run as `endOn` (`TURN` reads turned
  // body/head lines).
  const short: Short[] = [];
  const endOn: EndOn[] = [];
  const fractions = new Map<string, { chain: string; joints: [string, string]; fraction: number[] }>();
  if (opts.short !== 'off' || opts.flip !== 'off') {
    for (const c of map.chains) {
      if (c.reach) continue;
      c.bones.forEach((b, k) => {
        const joints: [string, string] = [c.joints[k]!, c.joints[k + 1]!];
        const across = isAcross(joints[0], joints[1]);
        if (!across && opts.short === 'off') return;
        // rig-c/pose#288: a pelvis keyed from its track is not read off the hip pair's length, so it is not held across it.
        if (b === fromTrack) return;
        const from = series.get(joints[0])!;
        const to = series.get(joints[1])!;
        const lengths = from.map((f, i) => Math.hypot(to[i]![0] - f[0], to[i]![1] - f[1]));
        const med = median(lengths);
        if (med < 1e-6) {
          if (opts.short !== 'off') {
            p.add('POSE_SHORT_MEDIAN', `chain "${c.name}" — bone "${b}"'s segment ${joints[0]} → ${joints[1]} has median picture length ${med}px over the ${n} frames; --short measures a frame's length against that median, and there is none to measure against`);
          }
          return;
        }
        const fraction = lengths.map((l) => l / med);
        if (across) {
          const restDir = joints[0].startsWith('r_') ? 0 : 180;
          const spans = holdAcross(targets.get(b)!, fraction, opts.short, opts.flip, restDir);
          for (const s of spans) short.push({ chain: c.name, bone: b, joints, ...s });
          return;
        }
        const cutoff = opts.short as number;
        fractions.set(b, { chain: c.name, joints, fraction });
        const spans = holdShort(targets.get(b)!, fraction, cutoff);
        for (const s of spans) short.push({ chain: c.name, bone: b, joints, ...s });
        for (const run of mergeRuns(spans, END_ON_GAP)) {
          const seconds = Math.round((endOf(run.frames[1]) - keyTimes[run.frames[0]]!) * 1e6) / 1e6;
          if (seconds >= END_ON_SECONDS - 1e-9) endOn.push({ chain: c.name, bone: b, joints, frames: run.frames, seconds, minFraction: run.minFraction });
        }
      });
    }
  }
  p.throwIfAny();

  // The flip guard, on every segment the pose aims directly (not a reach).
  const flips: Flip[] = [];
  if (opts.flip !== 'off') {
    const threshold = opts.flip;
    for (const c of map.chains) {
      if (c.reach) continue;
      c.bones.forEach((b, k) => {
        for (const s of spreadFlips(targets.get(b)!, threshold)) {
          flips.push({ chain: c.name, bone: b, joints: [c.joints[k]!, c.joints[k + 1]!], ...s });
        }
      });
    }
  }

  // Hinges: each joint strictly inside a chain (a reach has one bone, so none).
  const bends: BendEvent[] = [];
  for (const c of map.chains) {
    for (let k = 1; k < c.bones.length; k++) checkHinge(c, k, targets, restOf, keyTimes, opts, bends, p, bendFreeRemedy);
  }
  if (opts.bends === 'refuse' && bends.length > 0) {
    // #238: one line per hinge — its count, worst angle, frame range and the remedy; the per-frame lines are its detail (--verbose).
    for (const g of bendGroups(bends)) p.add('POSE_BEND_ONE_WAY', bendGroupLine(g, 'refuse'), g.events.map((e) => ({ code: 'POSE_BEND_ONE_WAY', text: bendLine(e) })));
  }
  p.throwIfAny();
  return { targets, restOf, pelvisChain, track, fromTrack, anchorOf, short, endOn, fractions, flips, bends };
}

export type DirectTargets = ReturnType<typeof directTargets>;

/**
 * The remedy both bend refusals name (rig-c/pose#238), as docs/REFERENCE.md's map
 * section ("bend") gives it: front-facing material goes "free", a side view
 * keeps a side.
 */
export function bendFreeRemedy(chain: string): string {
  return `seen from the front, the side a hinge's picture falls on is not its limit, so for front-facing material state "bend": "free" on chain "${chain}"; keep a side ("rest", "ccw", "cw") only for a side view, where the picture's side is the joint's own`;
}

/** One hinge's collapsed line (#238): a refusal names the remedy; a clamp, that every frame was straightened. */
export function bendGroupLine(g: BendGroup, mode: 'refuse' | 'clamp'): string {
  const sense = g.side > 0 ? 'counter-clockwise (+)' : 'clockwise (−)';
  const first = g.events[0]!, last = g.events[g.events.length - 1]!;
  const range = first.frame === last.frame ? `frame ${first.frame} (t=${first.t.toFixed(3)}s)` : `frames ${first.frame}–${last.frame} (t=${first.t.toFixed(3)}–${last.t.toFixed(3)}s)`;
  const head = `chain "${g.chain}" hinge ${g.joint}, ${g.events.length} frame(s) in ${g.runs} run(s), ${range} — worst inner angle ${g.worst.angle.toFixed(1)}° at frame ${g.worst.frame} (t=${g.worst.t.toFixed(3)}s); it bends ${sense} at rest (${g.rest.toFixed(1)}°), so the angle must stay ${g.side > 0 ? '≥' : '≤'} 0`;
  return mode === 'refuse'
    ? `${head}; ${bendFreeRemedy(g.chain)}; a near-straight knee's noise takes --bends clamp or --bend-tolerance <deg> (each frame: --verbose)`
    : `${head} — clamped straight on each (each frame: --verbose; --report's "bends")`;
}
