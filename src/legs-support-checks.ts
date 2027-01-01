import { SIDES, type Pt, type Side } from './legs-model.ts';
import { Refusal } from './problems.ts';

export function checkSupportSamples(
  ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, times: readonly number[],
): void {
  for (const [kind, series] of [['ankle', ankle], ['hip', hip]] as const) {
    for (const side of SIDES) {
      const points = series[side];
      if (!Object.hasOwn(series, side) || !Array.isArray(points)) {
        throw new Refusal([{ code: 'LEGS_MAP', text: `side "${side}" has no own ${kind} track; support needs a point array` }]);
      }
      const i = points.findIndex((p, i) =>
        !Object.hasOwn(points, i) || !Array.isArray(p) || !Object.hasOwn(p, 0) || !Object.hasOwn(p, 1)
        || typeof p[0] !== 'number' || typeof p[1] !== 'number',
      );
      if (i >= 0) {
        throw new Refusal([{ code: 'LEGS_MAP', text: `side "${side}" has a missing or malformed ${kind} sample on frame ${i}; support needs an own numeric point for that frame` }]);
      }
    }
  }
  for (let i = 0; i < ankle.r.length; i++) {
    if (!Object.hasOwn(times, i) || !Number.isFinite(times[i])) {
      throw new Refusal([{ code: 'POSE_TIME', text: `support frame ${i} has time ${times[i]}; the rolling floor needs a finite time in each frame's own entry` }]);
    }
  }
}
