import type { EndOn, RangeDemand, Short, Turn } from './retarget-types.ts';
import { SHORT_STEP_CAP, SHORT_STEP_FRACTION } from './retarget-short-steps.ts';

/** A run under the short cutoff lasting at least this long, in seconds, is listed as `endOn` (rig-c/pose#22). */
export const END_ON_SECONDS = 0.15;

/** A line shorter in the picture than this fraction of its median is turned (rig-c/pose#6: between the front-facing dance's floor, 0.81, and a side-on body's 0.17–0.49). */
export const TURN_FRACTION = 0.5;
/** A turned run lasting at least this long, in seconds, is listed (as `endOn`). */
export const TURN_SECONDS = 0.15;

const spanOf = (frames: [number, number], times: readonly number[]): string =>
  frames[0] === frames[1] ? `frame ${frames[0]} (t=${times[frames[0]]!.toFixed(3)}s)` : `frames ${frames[0]}–${frames[1]} (t=${times[frames[0]]!.toFixed(3)}–${times[frames[1]]!.toFixed(3)}s)`;

export function shortLine(s: Short, times: readonly number[], cutoff: number | 'off'): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  if (s.step !== undefined && s.asked !== undefined) {
    return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: picture length down to ${s.minFraction.toFixed(2)} of its median, under ${SHORT_STEP_FRACTION.toFixed(2)}, turned ${sg(s.asked)} in one frame (over ${SHORT_STEP_CAP}°); spread to ${sg(s.step)} per frame`;
  }
  const lo = s.frames[0] - 1;
  const hi = s.frames[1] + 1;
  const held = lo < 0 && hi >= times.length
    ? 'no frame of the pose is at or above it, so nothing was held'
    : lo < 0 ? `held flat at frame ${hi}'s angle (the pose starts short)`
      : hi >= times.length ? `held flat at frame ${lo}'s angle (the pose ends short)`
        : `interpolated from frame ${lo}'s angle to frame ${hi}'s, the short way round`;
  if (s.across === true) {
    const shortWhy = cutoff !== 'off' && s.minFraction < cutoff ? `picture length down to ${s.minFraction.toFixed(2)} of its median, under ${cutoff}` : null;
    const revWhy = s.reversed !== undefined ? `reversed ${sg(s.reversed)} in one frame` : null;
    const why = shortWhy !== null && revWhy !== null ? `${shortWhy}, ${revWhy}` : shortWhy ?? `${revWhy ?? 'reversed'} (picture length down to ${s.minFraction.toFixed(2)} of its median)`;
    const action = lo < 0 && hi >= times.length
      ? 'no confident frame, so the original angles were kept'
      : `its direction is not read — ${held}`;
    return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: ${why}; ${action}`;
  }
  return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: picture length down to ${s.minFraction.toFixed(2)} of its median, under ${cutoff}; its direction is not read — ${held}`;
}

export function turnLine(e: Turn, times: readonly number[]): string {
  const how = e.reversed ? `reversed (pointing more than 90° from ${e.joints[0]} → ${e.joints[1]}'s own way), picture length down to ${e.minFraction.toFixed(2)} of its median` : `picture length down to ${e.minFraction.toFixed(2)} of its median, under ${TURN_FRACTION}`;
  return `line "${e.line}" (${e.joints[0]} → ${e.joints[1]}) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s ${how}, ≥ ${TURN_SECONDS}s — the body or head turned, a pose the rig cannot draw`;
}

export function rangeLine(e: RangeDemand, times: readonly number[]): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  return `chain "${e.chain}" bone "${e.bone}" ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s the pose asks its rotate key past its range [${e.limits[0]}, ${e.limits[1]}] (${sg(e.key)}, up to ${e.maxOverflow.toFixed(1)}° past); clamped at the limit — demand for an alternate`;
}

export function endOnLine(e: EndOn, times: readonly number[], cutoff: number): string {
  return `chain "${e.chain}" bone "${e.bone}" (${e.joints[0]} → ${e.joints[1]}) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s under ${cutoff} of its median picture length (down to ${e.minFraction.toFixed(2)}), ≥ ${END_ON_SECONDS}s — seen end-on, a pose the rig cannot draw`;
}
