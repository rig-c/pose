import { SIDES, type Pt, type Side } from './legs-model.ts';
import { Refusal, type Problem } from './problems.ts';

export function checkSupportSamples(
  ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, times: readonly number[],
): void {
  const problems: Problem[] = [];
  for (const [kind, series] of [['ankle', ankle], ['hip', hip]] as const) {
    for (const side of SIDES) {
      const points = series[side];
      if (!Object.hasOwn(series, side) || !Array.isArray(points)) {
        problems.push({ code: 'LEGS_MAP', text: `side "${side}" has no own ${kind} track; support needs a point array` });
        continue;
      }
      const i = points.findIndex((p, i) =>
        !Object.hasOwn(points, i) || !Array.isArray(p) || !Object.hasOwn(p, 0) || !Object.hasOwn(p, 1)
        || typeof p[0] !== 'number' || typeof p[1] !== 'number',
      );
      if (i >= 0) {
        problems.push({ code: 'LEGS_MAP', text: `side "${side}" has a missing or malformed ${kind} sample on frame ${i}; support needs an own numeric point for that frame` });
      }
    }
  }
  if (Object.hasOwn(ankle, 'r') && Array.isArray(ankle.r)) {
    for (let i = 0; i < ankle.r.length; i++) {
      if (!Object.hasOwn(times, i) || !Number.isFinite(times[i])) {
        problems.push({ code: 'POSE_TIME', text: `support frame ${i} has time ${times[i]}; the rolling floor needs a finite time in each frame's own entry` });
      }
    }
  }
  if (problems.length > 0) throw new Refusal(problems);
}
