import type { YawSet } from './map.ts';
import { axisRefusal } from './face-inputs.ts';
import { Refusal } from './problems.ts';

function timeRefusal(text: string): Refusal {
  return new Refusal([{ code: 'POSE_TIME', text }]);
}

/** Measure both hysteresis runs and gaps on the same, finite frame intervals. */
export function yawSpanSeconds(
  raw: readonly number[], times: readonly number[], switchMin: number,
): (lo: number, hi: number) => number {
  if (!Number.isFinite(switchMin) || switchMin < 0) {
    throw timeRefusal(`yaw selection minimum hold is ${switchMin}s, expected finite seconds ≥ 0`);
  }
  const n = raw.length;
  if (times.length !== n) {
    throw timeRefusal(`yaw selection has ${times.length} times for ${n} frames, expected one time per frame`);
  }
  for (let i = 0; i < n; i++) {
    if (!Object.hasOwn(raw, i) || !Number.isFinite(raw[i])) {
      throw axisRefusal(`yaw selection frame ${i} angle is ${raw[i]}, expected an own finite reading in degrees`);
    }
    const time = times[i]!;
    if (!Object.hasOwn(times, i) || !Number.isFinite(time) || time < 0) {
      throw timeRefusal(`yaw selection frame ${i} time is ${time}, expected an own finite time ≥ 0 seconds`);
    }
    if (i > 0 && time <= times[i - 1]!) {
      throw timeRefusal(`yaw selection frame ${i} time is ${time}s after ${times[i - 1]}s, expected times to strictly increase`);
    }
  }

  const last = times[n - 1]!;
  const prev = n > 1 ? times[n - 2]! : last;
  let end = n > 1 ? 2 * last - prev : last;
  // Keep the existing operation order until doubling itself would overflow.
  if (!Number.isFinite(end)) end = last + (last - prev);
  if (!Number.isFinite(end)) {
    throw timeRefusal(`yaw selection frame ${n - 1} end is ${end}s, expected a finite end after time ${last}s`);
  }
  return (lo, hi) => (hi + 1 < n ? times[hi + 1]! : end) - times[lo]!;
}

export function checkYawDeclarations(declared: readonly YawSet[]): void {
  const seen = new Set<string>();
  for (let i = 0; i < declared.length; i++) {
    const decl = declared[i];
    if (!Object.hasOwn(declared, i) || decl === undefined || decl === null ||
        !Object.hasOwn(decl, 'set') || typeof decl.set !== 'string' || decl.set === '') {
      throw new Refusal([{ code: 'MAP_SET_NAME', text: `yaw set entry ${i} has name ${decl?.set}, expected an own non-empty set name` }]);
    }
    if (seen.has(decl.set)) {
      throw new Refusal([{ code: 'MAP_SET_NAME', text: `yaw set "${decl.set}" is declared twice; each yaw set name must be unique` }]);
    }
    seen.add(decl.set);
    if (!Object.hasOwn(decl, 'above') || !Number.isFinite(decl.above) || decl.above <= 0) {
      throw new Refusal([{ code: 'MAP_SET_ABOVE', text: `yaw set "${decl.set}" has threshold ${decl.above}, expected an own positive finite value in degrees` }]);
    }
  }
}
