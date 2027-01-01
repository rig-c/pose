import { BODY18, type Body18 } from './joints.ts';
import type { HoldFound, Series, Unheld } from './clean-model.ts';
import type { holdMeasurements } from './clean-hold-spans.ts';
import { jitterOf } from './clean-filters.ts';
import { finiteHold } from './clean-holds-checks.ts';
import { Refusal } from './problems.ts';

export function holdJitter(name: Body18, xs: Series, a: number, b: number): number | null {
  const value = jitterOf([xs.slice(a, b + 1)], false).value;
  return value === null ? null : finiteHold(value, `${name} frames ${a}–${b} jitter`);
}

/** Explain unheld runs within the combined regions of all held joints. */
export function unheldRuns(
  holds: readonly HoldFound[], names: readonly Body18[], series: ReadonlyMap<Body18, Series>,
  measurements: ReturnType<typeof holdMeasurements>, speed: number, reach: number, minSeconds: number,
): Unheld[] {
  const { med, secondsOf, spanOf } = measurements;
  const unheld: Unheld[] = [];
  for (const [a, b] of holdRegions(holds)) {
    for (const name of names) {
      const xs = series.get(name)!;
      const sp = med.get(name)!;
      const covered = (i: number) => holds.some((h) => h.joint === name && i >= h.frames[0] && i <= h.frames[1]);
      const runs: Array<[number, number]> = [];
      for (let i = a; i <= b; i++) {
        if (xs[i] === null || covered(i)) continue;
        const last = runs[runs.length - 1];
        if (last !== undefined && last[1] === i - 1) last[1] = i;
        else runs.push([i, i]);
      }
      for (const [s0, s1] of runs) {
        let fastest: number | null = 0;
        for (let i = s0; i <= s1; i++) {
          const v = sp[i];
          if (v === null || v === undefined) {
            fastest = null;
            break;
          }
          fastest = Math.max(fastest, v);
        }
        const r = spanOf(name, s0, s1)!;
        const seconds = secondsOf(s0, s1);
        if (fastest === null || fastest >= speed) unheld.push({ joint: name, frames: [s0, s1], test: 'speed', value: fastest });
        else if (r.reach > reach) unheld.push({ joint: name, frames: [s0, s1], test: 'reach', value: r.reach });
        else if (seconds < minSeconds - 1e-9) unheld.push({ joint: name, frames: [s0, s1], test: 'short', value: seconds });
        else unheld.push({ joint: name, frames: [s0, s1], test: 'span', value: r.reach });
      }
    }
  }
  unheld.sort((x, y) => x.frames[0] - y.frames[0] || BODY18.indexOf(x.joint) - BODY18.indexOf(y.joint));
  return unheld;
}

/** The regions the holds cover: their spans joined where they overlap or touch, in frame order. */
export function holdRegions(holds: ReadonlyArray<{ frames: readonly [number, number] }>): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (let i = 0; i < holds.length; i++) {
    const h = Object.hasOwn(holds, i) ? holds[i] : undefined;
    const f = h && Object.hasOwn(h, 'frames') ? h.frames : undefined;
    if (!Array.isArray(f) || f.length !== 2 || !Object.hasOwn(f, 0) || !Object.hasOwn(f, 1)
      || !Number.isSafeInteger(f[0]) || !Number.isSafeInteger(f[1]) || f[0] < 0 || f[1] < f[0]) {
      throw new Refusal([{ code: 'CLEAN_HOLD', text: `hold[${i}] has frames ${f}; expected ordered, non-negative whole frame indices` }]);
    }
    spans.push([f[0], f[1]]);
  }
  spans.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of spans) {
    const last = out[out.length - 1];
    if (last !== undefined && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
