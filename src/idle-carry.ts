import { foldRgbIntoTwoColour } from './idle-colour.ts';
import { EPS, loopTrack, r6 } from './idle-loop.ts';
import type { RigcTrack, Target } from './idle-targets.ts';

function invalidKey(track: RigcTrack): string | null {
  for (const [i, key] of track.keys.entries()) {
    if (!Number.isFinite(key.t) || (i > 0 && key.t <= track.keys[i - 1]!.t)) {
      return `keys[${i}] at t=${key.t}s must have a finite, strictly increasing time after looping`;
    }
    for (const field of ['v', 'curve'] as const) {
      const values = key[field];
      if (!Array.isArray(values)) continue;
      const channel = values.findIndex((v, j) => !Object.hasOwn(values, j) || !Number.isFinite(v));
      if (channel !== -1) return `keys[${i}].${field}[${channel}] is ${values[channel]}, required a finite number`;
    }
  }
  return null;
}

/** A two-colour track can replace a slot RGB track only after both passes
 * succeed. A grouped RGB track also owns other slots and cannot be absorbed. */
export function carryTrack(
  track: RigcTrack, target: Target, period: number, duration: number,
  easings: Readonly<Record<string, readonly number[]>>, setup: () => unknown,
  rgb?: readonly RigcTrack[],
): { track: RigcTrack; cycles: number; seams: string | null; absorbed?: RigcTrack } | { reason: string } {
  // Each complete cycle needs at least one distinct key in a JS array.
  if (period > 0 && Number.isFinite(duration) && (duration + EPS) / period >= 2 ** 32) {
    return { reason: `a ${period}s idle over ${duration}s exceeds the number of keys an array can hold` };
  }
  if (period > 0 && duration >= period && r6(period) === 0) {
    return { reason: `the idle's ${period}s period rounds to zero at key precision` };
  }
  const loop = loopTrack(track, period, duration, easings, setup);
  if ('reason' in loop) return loop;
  const reason = invalidKey(loop.track);
  if (reason !== null) return { reason };
  if (rgb === undefined) return loop;

  const own = rgb.find(t => t.property === 'rgb' && Object.hasOwn(t, 'slot') && t.slot === target.name);
  if (own === undefined) return { reason: `slot "${target.name}" shares rgb with a group and needs a standalone track to fold into ${track.property}` };
  if (own.keys.length === 0) return { reason: `slot "${target.name}" rgb has no keys to fold into ${track.property}` };
  const invalid = invalidKey(own);
  if (invalid !== null) return { reason: `slot "${target.name}" rgb ${invalid}` };
  for (const [i, key] of own.keys.entries()) {
    if (!Array.isArray(key.v) || key.v.length !== 3) {
      return { reason: `slot "${target.name}" rgb keys[${i}] requires three channels to fold into ${track.property}` };
    }
  }
  const folded = foldRgbIntoTwoColour(loop.track, own, easings);
  if ('reason' in folded) return folded;
  const failure = invalidKey(folded.track);
  return failure === null ? { ...loop, track: folded.track, absorbed: own } : { reason: failure };
}
