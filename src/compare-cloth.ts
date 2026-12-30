import {
  CLOTH,
  type ClothFigures,
  type CompareInput,
  type Comparison,
  type MeasureResult,
  BARS,
  type ClothWindowResult,
  type Finding,
} from './compare-model.ts';
import { median } from './compare-points.ts';
import { Refusal, Problems } from './problems.ts';

// --- cloth (#34's three figures) -------------------------------------------

/** HQ's `smooth`: a Gaussian of σ = 1 frame over ±4 frames, the ends padded with the edge value. */
export function gaussSmooth(a: readonly number[]): number[] {
  const K = CLOTH.kernel;
  const g: number[] = [];
  for (let k = -K; k <= K; k++) g.push(Math.exp(-(k * k) / (2 * CLOTH.sigma * CLOTH.sigma)));
  const sum = g.reduce((s, v) => s + v, 0);
  const at = (i: number) => a[Math.min(a.length - 1, Math.max(0, i))]!;
  return a.map((_, i) => {
    let s = 0;
    for (let k = -K; k <= K; k++) s += (g[k + K]! / sum) * at(i + k);
    return s;
  });
}

/** numpy's `gradient`: central differences inside, one-sided at the ends. */
export function gradient(a: readonly number[]): number[] {
  const n = a.length;
  if (n < 2) return a.map(() => 0);
  return a.map((_, i) => (i === 0 ? a[1]! - a[0]! : i === n - 1 ? a[n - 1]! - a[n - 2]! : (a[i + 1]! - a[i - 1]!) / 2));
}

/** The lag (frames, the hem after the hip positive) at the peak of the normalised cross-correlation, refined by a parabola. `sign = -1` is the planted sign-flip mutant (`Y[i - L]`). */
export function xcorrLag(x: readonly number[], y: readonly number[], lo: number = CLOTH.lagFrom, hi: number = CLOTH.lagTo, sign: 1 | -1 = 1): { lag: number; peak: number } {
  const z = (v: readonly number[]) => {
    const m = v.reduce((s, q) => s + q, 0) / v.length;
    const sd = Math.sqrt(v.reduce((s, q) => s + (q - m) * (q - m), 0) / v.length);
    return v.map((q) => (q - m) / (sd + 1e-12));
  };
  const X = z(x);
  const Y = z(y);
  const cs = new Map<number, number>();
  for (let L = lo; L <= hi; L++) {
    const shift = sign * L;
    let s = 0;
    let k = 0;
    for (let i = Math.max(0, -shift); i < X.length && i + shift < Y.length; i++) {
      s += X[i]! * Y[i + shift]!;
      k++;
    }
    cs.set(L, k > 0 ? s / k : NaN);
  }
  let best = lo;
  for (let L = lo; L <= hi; L++) if (cs.get(L)! > cs.get(best)!) best = L;
  let off = 0;
  if (lo < best && best < hi) {
    const c0 = cs.get(best - 1)!;
    const c1 = cs.get(best)!;
    const c2 = cs.get(best + 1)!;
    const d = c0 - 2 * c1 + c2;
    off = d !== 0 ? (0.5 * (c0 - c2)) / d : 0;
  }
  return { lag: best + off, peak: cs.get(best)! };
}

/** HQ's `reversals`: hip-velocity zero crossings in [f0, f1); a wiggle (two adjacent turns closer than `minexc`) is dropped as a pair. */
export function reversals(hip: readonly number[], f0: number, f1: number, minexc: number): number[] {
  const v = gradient(hip);
  const idx: number[] = [];
  for (let i = f0 + 1; i < f1; i++) {
    if (v[i - 1] === 0 || Math.sign(v[i]!) !== Math.sign(v[i - 1]!)) idx.push(Math.abs(v[i]!) < Math.abs(v[i - 1]!) ? i : i - 1);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (let k = 0; k < idx.length - 1; k++) {
      if (Math.abs(hip[idx[k + 1]!]! - hip[idx[k]!]!) < minexc) {
        if (k > 0 && k + 2 < idx.length) idx.splice(k, 2);
        else idx.splice(k === 0 ? k + 1 : k, 1);
        changed = true;
        break;
      }
    }
  }
  return idx;
}

/** Python's `round`: half to even. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/**
 * #34's three figures over one window [f0, f1) of a hip-x and hem-x series (in hip widths): the lag, the median
 * swing ratio and the median overshoot over the window's hip strokes of at least `minexc`. HQ's `analyse`.
 */
export function clothFigures(hipRaw: readonly number[], hemRaw: readonly number[], f0: number, f1: number, minexc: number, lagSign: 1 | -1 = 1): ClothFigures {
  const hip = gaussSmooth(hipRaw);
  const hem = gaussSmooth(hemRaw);
  const n = hem.length;
  const dh = gradient(hip).slice(f0, f1);
  const de = gradient(hem).slice(f0, f1);
  const { lag, peak } = xcorrLag(dh, de, CLOTH.lagFrom, CLOTH.lagTo, lagSign);
  const rev = reversals(hip, f0, f1, minexc);
  const Lr = roundHalfEven(lag);
  const clamp = (i: number) => Math.min(n - 1, Math.max(0, i));
  const ratios: number[] = [];
  const carries: number[] = [];
  for (let k = 0; k < rev.length - 1; k++) {
    const r0 = rev[k]!;
    const r1 = rev[k + 1]!;
    const dH = hip[r1]! - hip[r0]!;
    if (Math.abs(dH) < minexc) continue;
    const s = Math.sign(dH);
    ratios.push((hem[clamp(r1 + Lr)]! - hem[clamp(r0 + Lr)]!) / dH);
    const nxt = k + 2 < rev.length ? rev[k + 2]! : Math.min(n - 1, r1 + CLOTH.carryLookahead);
    const end = Math.min(n, r1 + Math.max(2, Math.floor((nxt - r1) / 2)) + 1);
    let carry = -Infinity;
    for (let i = r1; i < end; i++) carry = Math.max(carry, s * (hem[i]! - hem[r1]!));
    carries.push(Math.max(0, carry) / Math.abs(dH));
  }
  return {
    lag,
    xcorrPeak: peak,
    swingRatio: ratios.length > 0 ? median(ratios) : null,
    overshoot: carries.length > 0 ? median(carries) : null,
    strokes: ratios.length,
  };
}

export function compareCloth(
  c: NonNullable<CompareInput['cloth']>,
  retargetScale: number | null,
  times: readonly number[],
  torso: Comparison['torso'],
  secondsOf: (run: [number, number]) => number,
): { measures: MeasureResult[]; result: Comparison['cloth']; why: string | null } {
  const n = times.length;
  const mk = (measure: 'lag' | 'swingRatio' | 'overshoot', label: string, bar: string): MeasureResult => ({ measure, label, subjects: c.windows.map((w) => `window ${w.name}`), overBar: 0, findings: [], notMeasured: null, bar, source: null });
  const measures = [
    mk('lag', 'lag', `outside the reference's ± ${BARS.clothLag} frame`),
    mk('swingRatio', 'swing ratio', `outside the reference's ± ${BARS.clothSwing * 100}%`),
    mk('overshoot', 'overshoot', `outside the reference's ± ${BARS.clothOvershoot}, floored at 0`),
  ];
  // The stroke threshold is one physical size, 0.2 reference hip widths (CRITERIA Revision 1), expressed in the
  // render's own hip widths. A render track in rig world units is carried by the retarget's own scale (rig units per
  // reference px); one in picture px by the torso (each side's median mid_hip → mid_shoulder), as the retarget scales the rig.
  const ra = c.reference;
  const rb = c.render;
  let strokeRender: number;
  let carried: string;
  if (ra.unit !== 'picture px') {
    throw new Refusal([{ code: 'COMPARE_CLOTH_UNITS', text: `the reference cloth track ${ra.where} states its hip width in ${ra.unit}; the reference is the video, measured in picture px` }]);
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
  const dts = times.slice(1).map((t, i) => t - times[i]!);
  const fps = dts.length === 0 ? 1 : 1 / median(dts);
  const frameOf = (t: number) => Math.min(n, Math.max(0, Math.round((t - times[0]!) * fps)));
  const windows: ClothWindowResult[] = [];
  const p = new Problems();
  for (const w of c.windows) {
    const f0 = frameOf(w.from);
    const f1 = frameOf(w.to);
    if (f1 - f0 <= CLOTH.lagTo) p.add('COMPARE_CLOTH_WINDOW', `window ${w.name} (${w.from}–${w.to} s) is frames ${f0}–${f1 - 1} of the ${n} compared, ${Math.max(0, f1 - f0)} frame(s); the lag search reaches ${CLOTH.lagTo} frames, so a window needs more than ${CLOTH.lagTo}`);
  }
  p.throwIfAny();
  for (const w of c.windows) {
    const f0 = frameOf(w.from);
    const f1 = frameOf(w.to);
    const fa = clothFigures(ra.hip, ra.hem, f0, f1, CLOTH.stroke);
    const fb = clothFigures(rb.hip, rb.hem, f0, f1, strokeRender);
    const band: ClothWindowResult['band'] = {
      lag: [fa.lag - BARS.clothLag, fa.lag + BARS.clothLag],
      swingRatio: fa.swingRatio === null ? null : [Math.min(fa.swingRatio * (1 - BARS.clothSwing), fa.swingRatio * (1 + BARS.clothSwing)), Math.max(fa.swingRatio * (1 - BARS.clothSwing), fa.swingRatio * (1 + BARS.clothSwing))],
      overshoot: fa.overshoot === null ? null : [Math.max(0, fa.overshoot - BARS.clothOvershoot), fa.overshoot + BARS.clothOvershoot],
    };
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
        unit: 'cloth', measure: m.measure, subject: `window ${w.name}`, points: ['hem', 'hip'], chain: null, frames, seconds: secondsOf(frames), over: f1 - f0,
        worst: { frame: f0, t: times[f0]!, figure: Math.abs(ren - ref), reference: ref, render: ren },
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
