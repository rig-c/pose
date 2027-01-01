import type { CompareInput, Comparison, Side } from './compare-model.ts';
import { dist, medianLength, positionOf } from './compare-points.ts';
import { isObject, Problems, Refusal } from './problems.ts';

// A hole is not a missing joint, nor a declared null hand. Array iterators
// such as some and forEach skip holes and can also pick up inherited entries.
export function checkSamples(input: CompareInput): void {
  const p = new Problems();
  const dense = (xs: readonly unknown[], where: string, code: string) => {
    for (let i = 0; i < xs.length; i++) {
      if (!Object.hasOwn(xs, i)) p.add(code, `${where} frame ${i} is absent, expected an explicit sample`);
    }
  };
  const values = (xs: readonly (number | null)[], times: readonly number[], where: string, code: string, nullable: boolean) => {
    if (xs.length !== times.length) p.add(code, `${where} has ${xs.length} samples for ${times.length} times, expected one per frame`);
    for (let i = 0; i < xs.length; i++) {
      const v = xs[i];
      if (!Object.hasOwn(xs, i) || (!(nullable && v === null) && !Number.isFinite(v))) {
        p.add(code, `${where} frame ${i} is ${v}, expected a finite number${nullable ? ' or null' : ''}`);
      }
    }
  };
  for (const side of [input.reference, input.render]) {
    dense(side.times, side.where, 'COMPARE_TIMES');
    for (let i = 0; i < side.frames.length; i++) {
      if (!Object.hasOwn(side.frames, i) || !isObject(side.frames[i])) {
        p.add('COMPARE_FRAMES', `${side.where} frame ${i} is missing its joint record`);
      }
    }
  }
  if (input.hands) {
    for (const h of [input.hands.reference, input.hands.render]) {
      dense(h.times, h.where, 'COMPARE_HANDS_TIMES');
      for (const key of ['r', 'l'] as const) values(h[key], h.times, `${h.where} hand_${key}`, 'COMPARE_HANDS_FRAMES', true);
    }
  }
  if (input.cloth) {
    for (const c of [input.cloth.reference, input.cloth.render]) {
      dense(c.times, c.where, 'COMPARE_CLOTH_TIMES');
      for (const key of ['hip', 'hem'] as const) values(c[key], c.times, `${c.where} ${key}`, 'COMPARE_CLOTH_FRAMES', false);
    }
    dense(input.cloth.windows, 'cloth windows', 'COMPARE_CLOTH_WINDOW');
  }
  if (input.spans) dense(input.spans, 'report spans', 'COMPARE_REPORT');
  p.throwIfAny();
}

export function finite(value: number, where: string, code = 'COMPARE_NUMBER'): number {
  if (!Number.isFinite(value)) throw new Refusal([{ code, text: `${where} is ${value}, expected a finite value` }]);
  return value;
}

export function scaleOf(side: Side, from: string, to: string): number | null {
  // Check before taking the median. A NaN midpoint can otherwise disappear
  // into a missing-length result or be masked by other, healthy samples.
  for (const [i, frame] of side.frames.entries()) {
    const a = positionOf(frame, from);
    const b = positionOf(frame, to);
    if (a && b) finite(dist(a, b), `${side.where} frame ${i} ${from} → ${to} length`);
  }
  const length = medianLength(side.frames, from, to);
  return length === null ? null : finite(length, `${side.where} median ${from} → ${to} length`);
}

// The report writer would turn a failed calculation into a JSON null. Only
// explicit nulls (such as a window with no stroke) may mean unmeasured.
export function checkCloth(result: Comparison['cloth']): void {
  if (!result) return;
  const stroke = finite(result.stroke.render, 'render cloth stroke', 'COMPARE_CLOTH_SCALE');
  if (stroke <= 0) throw new Refusal([{ code: 'COMPARE_CLOTH_SCALE', text: `render cloth stroke is ${stroke}, expected a positive threshold` }]);
  for (const w of result.windows) {
    for (const side of ['reference', 'render'] as const) {
      for (const [key, value] of Object.entries(w[side])) {
        if (value !== null) finite(value, `window ${w.name} ${side} ${key}`, 'COMPARE_CLOTH');
      }
    }
    for (const [key, band] of Object.entries(w.band)) {
      if (band) for (const edge of band) finite(edge, `window ${w.name} ${key} band`, 'COMPARE_CLOTH');
    }
  }
}
