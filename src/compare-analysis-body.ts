import { type CompareInput, type Comparison, type MeasureResult, type Side, type UnitResult, BARS } from './compare-model.ts';
import { finite } from './compare-analysis-boundaries.ts';
import { positionOf, dist, median } from './compare-points.ts';

function range(values: number[], where: string): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return finite(hi - lo, where);
}

/** Torso length and hip height, each over the whole run. */
export function bodyUnit({ reference: A, render: B }: CompareInput, hipWidth: Comparison['hipWidth'], torso: Comparison['torso'], duration: number): UnitResult {
  const n = A.frames.length;
  const times = A.times;
  const ranged = (measure: 'torsoLength' | 'hipTravel', label: string, subject: string, points: string[], valueOf: (side: Side, i: number) => number | null, why: string | null): MeasureResult => {
    const m: MeasureResult = { measure, label, subjects: [subject], overBar: 0, findings: [], notMeasured: why, bar: `render range < ${BARS.bounce} × reference range`, source: null };
    if (why !== null) return m;
    const va = Array.from({ length: n }, (_, i) => valueOf(A, i));
    const vb = Array.from({ length: n }, (_, i) => valueOf(B, i));
    const ga = va.filter((v): v is number => v !== null);
    const gb = vb.filter((v): v is number => v !== null);
    if (ga.length === 0 || gb.length === 0) {
      m.notMeasured = `${points.join(' and ')} on no frame of ${ga.length === 0 ? 'the reference' : 'the render'}`;
      return m;
    }
    const ra = range(ga, `${A.where} ${label} range`);
    const rb = range(gb, `${B.where} ${label} range`);
    m.ranges = { [subject]: { reference: ra, render: rb } };
    if (rb < BARS.bounce * ra) {
      const med = finite(median(ga), `${A.where} median ${label}`);
      let w = -1;
      for (let i = 0; i < n; i++) if (va[i] !== null && (w < 0 || Math.abs(va[i]! - med) > Math.abs(va[w]! - med))) w = i;
      m.overBar = 1;
      m.findings.push({
        unit: 'body', measure, subject, points, chain: null, frames: [0, n - 1], seconds: duration, over: n,
        worst: { frame: w, t: times[w]!, figure: rb / ra, reference: ra, render: rb },
        figureUnit: 'range ratio', bar: `render range < ${BARS.bounce} × reference range`, fix: 'motion', fixWhy: 'the render does not carry the reference\'s bounce: the motion lacks it',
      });
    }
    return m;
  };
  const torsoOf = (side: Side, i: number) => {
    const med = side === A ? torso.reference : torso.render;
    const a = positionOf(side.frames[i]!, 'mid_hip');
    const b = positionOf(side.frames[i]!, 'mid_shoulder');
    return med === null || a === null || b === null ? null : finite(dist(a, b) / med, `${side.where} frame ${i} normalised torso length`);
  };
  const hipOf = (side: Side, i: number) => {
    const hw = side === A ? hipWidth.reference : hipWidth.render;
    const a = positionOf(side.frames[i]!, 'mid_hip');
    return hw === null || a === null ? null : finite(a[1] / hw, `${side.where} frame ${i} normalised hip height`);
  };
  const torsoWhy = torso.reference === null || torso.render === null ? `mid_hip → mid_shoulder has no length on any frame of ${torso.reference === null ? 'the reference' : 'the render'}` : null;
  const hipWhy = hipWidth.reference === null || hipWidth.render === null ? `r_hip → l_hip has no length on any frame of ${hipWidth.reference === null ? 'the reference' : 'the render'}, so there is no hip width to normalise by` : null;
  return {
    unit: 'body',
    measures: [
      ranged('torsoLength', 'torso length', 'torso', ['mid_hip', 'mid_shoulder'], torsoOf, torsoWhy),
      ranged('hipTravel', 'hip vertical travel', 'hip', ['mid_hip'], hipOf, hipWhy),
    ],
    notMeasured: null,
  };
}
