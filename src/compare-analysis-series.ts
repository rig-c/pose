import { type CompareInput, type Finding, type Worst, FINDING_GAP, FINDING_SECONDS } from './compare-model.ts';
import { finite } from './compare-analysis-boundaries.ts';
import { positionOf, dist } from './compare-points.ts';
import { runsOf } from './switch.ts';
import { pictureAngle, wrap } from './retarget.ts';

export interface Series {
  /** The figure on each frame, NaN where it is not measured. */
  figure: number[];
  over: boolean[];
  reference: number[];
  render: number[];
}

export function comparisonSeries({ reference: A, render: B }: CompareInput) {
  const n = A.frames.length;
  const times = [...A.times];
  const endOf = (i: number): number => (i + 1 < n ? times[i + 1]! : n > 1 ? 2 * times[i]! - times[i - 1]! : times[i]!);
  const secondsOf = ([start, end]: [number, number]) => {
    let duration = endOf(end) - times[start]!;
    if (!Number.isFinite(duration) && end === n - 1 && end > 0) {
      duration = (times[end]! - times[start]!) + (times[end]! - times[end - 1]!);
    }
    finite(duration, `${A.where} frames ${start}–${end} duration`, 'COMPARE_TIMES');
    const scaled = duration * 1e6;
    return Number.isFinite(scaled) ? Math.round(scaled) / 1e6 : duration;
  };
  const duration = secondsOf([0, n - 1]);

  /** Runs over the bar lasting ≥ FINDING_SECONDS, each with its worst frame. */
  const findingsOf = (s: Series, make: (run: [number, number], over: number, worst: Worst) => Finding): Finding[] => {
    const out: Finding[] = [];
    for (const run of runsOf(s.over, FINDING_GAP)) {
      if (secondsOf(run) < FINDING_SECONDS - 1e-9) continue;
      let w = -1;
      let over = 0;
      for (let i = run[0]; i <= run[1]; i++) {
        if (!s.over[i]) continue;
        over++;
        if (w < 0 || s.figure[i]! > s.figure[w]!) w = i;
      }
      out.push(make(run, over, { frame: w, t: times[w]!, figure: s.figure[w]!, reference: s.reference[w]!, render: s.render[w]! }));
    }
    return out;
  };
  const byWorst = (a: Finding, b: Finding) => b.worst.figure - a.worst.figure || a.frames[0] - b.frames[0] || (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0);
  const count = (xs: readonly boolean[]) => xs.reduce((k, x) => k + (x ? 1 : 0), 0);

  const angleSeries = (from: string, to: string, bar: number): Series => {
    const s: Series = { figure: [], over: [], reference: [], render: [] };
    for (let i = 0; i < n; i++) {
      const a0 = positionOf(A.frames[i]!, from);
      const a1 = positionOf(A.frames[i]!, to);
      const b0 = positionOf(B.frames[i]!, from);
      const b1 = positionOf(B.frames[i]!, to);
      if (a0 === null || a1 === null || b0 === null || b1 === null
        || finite(dist(a0, a1), `${A.where} frame ${i} ${from} → ${to} length`) < 1e-9
        || finite(dist(b0, b1), `${B.where} frame ${i} ${from} → ${to} length`) < 1e-9) {
        s.figure.push(NaN);
        s.over.push(false);
        s.reference.push(NaN);
        s.render.push(NaN);
        continue;
      }
      const ra = pictureAngle(a0, a1);
      const rb = pictureAngle(b0, b1);
      const d = Math.abs(wrap(rb - ra));
      s.figure.push(d);
      s.over.push(d > bar);
      s.reference.push(ra);
      s.render.push(rb);
    }
    return s;
  };

  return { times, secondsOf, duration, findingsOf, byWorst, count, angleSeries };
}
