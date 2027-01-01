import {
  CLOTH,
  type CompareInput,
  type ClothTrack,
  type Comparison,
  type MeasureResult,
  BARS,
  type ClothWindowResult,
  type Finding,
} from './compare-model.ts';
import { Refusal } from './problems.ts';
import { checkSeries, finiteFigure } from './compare-cloth-signal.ts';
import { clothFigures } from './compare-cloth-figures.ts';
import { clothWindows } from './compare-cloth-windows.ts';

export { gaussSmooth, gradient, xcorrLag } from './compare-cloth-signal.ts';
export { clothFigures, reversals } from './compare-cloth-figures.ts';

export function compareCloth(
  c: NonNullable<CompareInput['cloth']>,
  retargetScale: number | null,
  times: readonly number[],
  torso: Comparison['torso'],
  secondsOf: (run: [number, number]) => number,
): { measures: MeasureResult[]; result: Comparison['cloth']; why: string | null } {
  const n = times.length;
  // The stroke threshold is one physical size, 0.2 reference hip widths (CRITERIA Revision 1), expressed in the
  // render's own hip widths. A render track in rig world units is carried by the retarget's own scale (rig units per
  // reference px); one in picture px by the torso (each side's median mid_hip → mid_shoulder), as the retarget scales the rig.
  const ra = c.reference;
  const rb = c.render;
  let strokeRender: number;
  let carried: string;
  if (!Object.hasOwn(ra, 'unit') || ra.unit !== 'picture px') {
    throw new Refusal([{ code: 'COMPARE_CLOTH_UNITS', text: `the reference cloth track ${ra.where} states its hip width in ${ra.unit}; the reference is the video, measured in picture px` }]);
  }
  if (!Object.hasOwn(rb, 'unit') || (rb.unit !== 'rig world units' && rb.unit !== 'picture px')) {
    throw new Refusal([{ code: 'COMPARE_CLOTH_UNITS', text: `the render cloth track ${rb.where} has unit ${Object.hasOwn(rb, 'unit') ? rb.unit : 'missing'}, expected picture px or rig world units` }]);
  }
  for (const side of [ra, rb]) {
    if (!Object.hasOwn(side, 'hipWidth') || !Number.isFinite(side.hipWidth) || side.hipWidth <= 0) {
      throw new Refusal([{ code: 'COMPARE_CLOTH_SCALE', text: `${side.where} hip width is ${side.hipWidth}, expected a positive finite width for the stroke threshold` }]);
    }
  }
  if (rb.unit === 'rig world units') {
    if (retargetScale === null) {
      throw new Refusal([{ code: 'COMPARE_CLOTH_SCALE', text: `the render cloth track ${rb.where} is in rig world units (hip width ${rb.hipWidth}), and the reference's in picture px; the stroke threshold is carried between them by the retarget's scale, so --retarget-report (with its scale) is needed` }]);
    }
    strokeRender = (CLOTH.stroke * ra.hipWidth * retargetScale) / rb.hipWidth;
    carried = `0.2 × ${ra.hipWidth} px × ${retargetScale.toFixed(5)} rig units/px (the retarget's scale) ÷ ${rb.hipWidth} rig units`;
  } else {
    if (torso.reference === null || torso.render === null) {
      return { measures: [], result: null, why: `mid_hip → mid_shoulder has no length on ${torso.reference === null ? 'the reference' : 'the render'}, and the stroke threshold is carried between the sides by it (CRITERIA Revision 1)` };
    }
    strokeRender = (CLOTH.stroke * (ra.hipWidth / torso.reference)) / (rb.hipWidth / torso.render);
    carried = `0.2 × (${ra.hipWidth} ÷ ${torso.reference.toFixed(2)} px torso) ÷ (${rb.hipWidth} ÷ ${torso.render.toFixed(2)} px torso)`;
  }
  if (!Number.isFinite(strokeRender) || strokeRender <= 0) {
    throw new Refusal([{ code: 'COMPARE_CLOTH_SCALE', text: `the render cloth track ${rb.where} has stroke threshold ${strokeRender} (${carried}), expected a positive finite number of hip widths` }]);
  }
  const ranges = clothWindows(times, c.windows);
  for (const side of [ra, rb]) {
    for (const field of ['hip', 'hem'] as const) {
      const series = side[field];
      if (!Object.hasOwn(side, field) || !Array.isArray(series) || series.length !== n) {
        throw new Refusal([{ code: 'COMPARE_CLOTH_FRAMES', text: `${side.where} ${field} needs one value for each of ${n} frames, found ${series?.length ?? 'no'} values` }]);
      }
      checkSeries(series, `${side.where} ${field}`);
    }
  }
  const mk = (measure: 'lag' | 'swingRatio' | 'overshoot', label: string, bar: string): MeasureResult => ({ measure, label, subjects: c.windows.map((w) => `window ${w.name}`), overBar: 0, findings: [], notMeasured: null, bar, source: null });
  const measures = [
    mk('lag', 'lag', `outside the reference's ± ${BARS.clothLag} frame`),
    mk('swingRatio', 'swing ratio', `outside the reference's ± ${BARS.clothSwing * 100}%`),
    mk('overshoot', 'overshoot', `outside the reference's ± ${BARS.clothOvershoot}, floored at 0`),
  ];
  const windows: ClothWindowResult[] = [];
  for (const { w, f0, f1 } of ranges) {
    const figures = (track: ClothTrack, stroke: number) => {
      try {
        return clothFigures(track.hip, track.hem, f0, f1, stroke);
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        throw new Refusal(e.problems.map((p) => ({ ...p, text: `${track.where}, window ${w.name}: ${p.text}` })));
      }
    };
    const fa = figures(ra, CLOTH.stroke);
    const fb = figures(rb, strokeRender);
    const band: ClothWindowResult['band'] = {
      lag: [fa.lag - BARS.clothLag, fa.lag + BARS.clothLag],
      swingRatio: fa.swingRatio === null ? null : [Math.min(fa.swingRatio * (1 - BARS.clothSwing), fa.swingRatio * (1 + BARS.clothSwing)), Math.max(fa.swingRatio * (1 - BARS.clothSwing), fa.swingRatio * (1 + BARS.clothSwing))],
      overshoot: fa.overshoot === null ? null : [Math.max(0, fa.overshoot - BARS.clothOvershoot), fa.overshoot + BARS.clothOvershoot],
    };
    if (band.swingRatio !== null) {
      for (const edge of band.swingRatio) finiteFigure(edge, `window ${w.name} swing ratio band`);
    }
    windows.push({ name: w.name, t: [w.from, w.to], frames: [f0, f1 - 1], reference: fa, render: fb, band });
    const frames: [number, number] = [f0, f1 - 1];
    const check = (m: MeasureResult, ref: number | null, ren: number | null, b: [number, number] | null, unit: Finding['figureUnit'], barText: string) => {
      if (ref === null || b === null) {
        m.notMeasured = [m.notMeasured, `window ${w.name}: no hip stroke ≥ ${CLOTH.stroke} hip widths on the reference`].filter((x) => x !== null).join('; ');
        return;
      }
      if (ren === null) {
        m.notMeasured = [m.notMeasured, `window ${w.name}: no hip stroke ≥ ${strokeRender.toFixed(4)} of its hip widths on the render`].filter((x) => x !== null).join('; ');
        return;
      }
      if (ren >= b[0] - 1e-12 && ren <= b[1] + 1e-12) return;
      m.overBar++;
      m.findings.push({
        unit: 'cloth', measure: m.measure, subject: `window ${w.name}`, points: ['hem', 'hip'], chain: null, frames, seconds: finiteFigure(secondsOf(frames), `window ${w.name} duration`), over: f1 - f0,
        worst: { frame: f0, t: times[f0]!, figure: finiteFigure(Math.abs(ren - ref), `window ${w.name} ${m.measure} difference`), reference: ref, render: ren },
        figureUnit: unit, bar: `${barText}: [${b[0].toFixed(3)}, ${b[1].toFixed(3)}]`, fix: 'rig', fixWhy: 'the cloth is the rig\'s physics',
      });
    };
    check(measures[0]!, fa.lag, fb.lag, band.lag, 'frames', `reference ± ${BARS.clothLag} frame`);
    check(measures[1]!, fa.swingRatio, fb.swingRatio, band.swingRatio, 'ratio', `reference ± ${BARS.clothSwing * 100}%`);
    check(measures[2]!, fa.overshoot, fb.overshoot, band.overshoot, 'fraction of the hip stroke', `reference ± ${BARS.clothOvershoot}, floored at 0`);
  }
  for (const m of measures) m.findings.sort((a, b) => b.worst.figure - a.worst.figure || a.frames[0] - b.frames[0]);
  return { measures, result: { windows, stroke: { reference: CLOTH.stroke, render: strokeRender, carried } }, why: null };
}
