import { FLAT_BAND } from './depth.ts';
import type { ShadeCleanParams, ShadeLimb, ShadeReconstruction, ShadeSelection, ShadeTrack } from './depthshade-model.ts';
import { shadeLimit } from './depthshade-problems.ts';

export function shadeReconstruction(rows: readonly ShadeLimb[], params: ShadeCleanParams, selection?: ShadeSelection): ShadeReconstruction {
  return { ...(selection === undefined ? {} : { selection }), method: 'held-segment-depth-sg/1', stage: 'retarget-on-cleaned-joints', source: { kind: 'derived', gait: params.depth!.gait, cleaned: { loop: params.loop, legs: params.legs, rest: params.rest }, rest: 'drawn/recorded-ratio' }, tie: { flatBand: [FLAT_BAND[0], FLAT_BAND[1]], policy: 'last-decided-through-every-recorded-zero', initial: 'loop-last-decision/nonloop-unread', unreadMultiplier: 1 }, limbs: rows.map(({ limb, joints, window, segments, unreadFrames, unreadSpans, status }) => ({ limb, joints, window, segments, unreadFrames, unreadSpans, status })) };
}
/** The shade key writer rounds RGB once to 1e-6, like the other dense key writers.
 * The motion JSON serializer does not round again; rig-c owns its later hex encoding.
 * RGB multiplies setup RGB and leaves alpha to setup/alpha tracks. k=1 or known no-far
 * depth writes no colour track, preserving idle colour ownership as an identity. */
export function depthShadeTracks(rows: readonly ShadeLimb[], k: number, times: readonly number[], duration: number, loop: boolean, setupColours: ReadonlyMap<string, string | undefined> = new Map()): ShadeTrack[] {
  shadeLimit(k);
  if (k === 1) return [];
  return rows.filter(row => row.farthest > 0 || row.unreadFrames.length > 0).flatMap(row => row.slots.map(slot => {
    const colour = setupColours.get(slot) ?? 'ffffffff';
    const rgb = [0, 2, 4].map(i => parseInt(colour.slice(i, i + 2), 16) / 255);
    const keys = times.map((t, i) => {
      const f = row.farness[i];
      const factor = f === null || f === undefined ? 1 : 1 + (k - 1) * f;
      return { t, v: rgb.map(value => Math.round(value * factor * 1e6) / 1e6) };
    });
    if (loop && keys.length > 0 && keys.at(-1)!.t < duration) keys.push({ t: duration, v: [...keys[0]!.v] });
    return { slot, property: 'rgb' as const, keys };
  }));
}
