import type { Body18 } from './joints.ts';
import type { Series } from './clean-model.ts';
import { holdMeasurements } from './clean-hold-spans.ts';
import { Problems, Refusal, typeName } from './problems.ts';

export function finiteHold(value: number, where: string): number {
  if (!Number.isFinite(value)) throw new Refusal([{ code: 'CLEAN_HOLD', text: `${where} is ${value}; a hold needs a finite reading` }]);
  return value;
}

/** Null is a missing position. An absent slot would instead skip the median window's frame. */
export function checkPositions(name: Body18, xs: Series | undefined, n: number): void {
  if (!Array.isArray(xs) || xs.length !== n) {
    throw new Refusal([{ code: 'CLEAN_HOLD', text: `${name} has ${xs?.length} positions; expected one per frame (${n})` }]);
  }
  for (let i = 0; i < n; i++) {
    const point = Object.hasOwn(xs, i) ? xs[i] : undefined;
    if (point === null) continue;
    if (!Array.isArray(point) || point.length !== 2 || !Object.hasOwn(point, 0) || !Object.hasOwn(point, 1)
      || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      const found = Array.isArray(point) ? `[${point}]` : typeName(point);
      throw new Refusal([{ code: 'CLEAN_HOLD', text: `${name} frame ${i} has position ${found}; expected a finite [x, y] or null` }]);
    }
  }
}

/** Check the measured values before they can decide a greedy span or a refusal reason. */
export function checkedMeasurements(
  series: ReadonlyMap<Body18, Series>, times: readonly number[], trunk: number, speed: number,
  reach: number, loop: boolean, minSeconds: number, names: readonly Body18[],
): ReturnType<typeof holdMeasurements> {
  const p = new Problems();
  if (!Number.isFinite(trunk) || trunk <= 0) p.add('CLEAN_TRUNK', `hold trunk length is ${trunk}px; expected a finite length > 0px`);
  for (const [name, value] of [['speed', speed], ['reach', reach]] as const) {
    if (!Number.isFinite(value) || value <= 0) p.add('CLEAN_HOLD', `hold ${name} is ${value}; expected a finite number > 0`);
  }
  if (!Number.isFinite(minSeconds) || minSeconds < 0) p.add('CLEAN_HOLD', `hold minSeconds is ${minSeconds}; expected a finite duration ≥ 0`);
  for (let i = 0; i < times.length; i++) {
    const t = Object.hasOwn(times, i) ? times[i] : undefined;
    if (t === undefined || !Number.isFinite(t) || t < 0 || (i > 0 && t <= times[i - 1]!)) {
      p.add('CLEAN_HOLD', `frame ${i} time is ${t}s; expected finite, non-negative, strictly increasing times`);
    }
  }
  p.throwIfAny();
  for (const name of names) checkPositions(name, series.get(name), times.length);
  const m = holdMeasurements(series, times, trunk, speed, loop, names);
  for (const [name, speeds] of m.med) {
    speeds.forEach((v, i) => {
      if (v !== null) finiteHold(v, `${name} frame ${i} median speed`);
    });
  }
  return {
    ...m,
    secondsOf(a, b) {
      return finiteHold(m.secondsOf(a, b), `frames ${a}–${b} seconds`);
    },
    spanOf(name, a, b) {
      const span = m.spanOf(name, a, b);
      if (span !== null) finiteHold(span.reach, `${name} frames ${a}–${b} reach`);
      return span;
    },
  };
}
