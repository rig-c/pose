import type { Body18 } from './joints.ts';
import { HOLD_BLEND, type Pt, type Series } from './clean-model.ts';
import type { holdMeasurements, holdSpans } from './clean-hold-spans.ts';

/** Apply span medians and the winning blend on either side, including excursions. */
export function blendHolds(
  name: Body18, xs: Series, spans: ReturnType<typeof holdSpans>,
  spanOf: ReturnType<typeof holdMeasurements>['spanOf'],
) {
  const n = xs.length;
  const out: Series = xs.map((p) => (p === null ? null : [p[0], p[1]] as Pt));
  const inHold = (i: number) => spans.some(({ a, b, exc }) => i >= a && i <= b && (exc === null || i < exc[0] || i > exc[1]));
  // The blends: on each frame outside a hold, the largest weight any hold of this joint gives it (the earlier hold on a tie).
  const blend = new Map<number, { w: number; at: Pt }>();
  const found: Array<{ a: number; b: number; exc: [number, number] | null; at: Pt; in: number[]; out: number[] }> = [];
  for (const { a, b, exc } of spans) {
    const { at } = spanOf(name, a, b)!;
    const ins: number[] = [];
    const outs: number[] = [];
    for (let k = 1; k < HOLD_BLEND; k++) {
      const w = (HOLD_BLEND - k) / HOLD_BLEND;
      for (const [i, list] of [[a - k, ins], [b + k, outs]] as const) {
        if (i < 0 || i >= n || inHold(i)) continue;
        list.push(i);
        const was = blend.get(i);
        if (was === undefined || w > was.w) blend.set(i, { w, at });
      }
    }
    if (exc !== null) {
      const [e0, e1] = exc;
      for (let k = 1; k < HOLD_BLEND; k++) {
        const w = (HOLD_BLEND - k) / HOLD_BLEND;
        for (const i of [e0 - 1 + k, e1 + 1 - k]) {
          if (i < e0 || i > e1) continue;
          const was = blend.get(i);
          if (was === undefined || w > was.w) blend.set(i, { w, at });
        }
      }
    }
    found.push({ a, b, exc, at, in: ins, out: outs });
  }
  for (const { a, b, exc, at } of found) {
    for (let i = a; i <= b; i++) {
      if (exc !== null && i >= exc[0] && i <= exc[1]) continue;
      if (out[i] !== null) out[i] = [at[0], at[1]];
    }
  }
  for (const [i, { w, at }] of blend) {
    const p = xs[i];
    if (p === null || p === undefined) continue;
    out[i] = [p[0] + w * (at[0] - p[0]), p[1] + w * (at[1] - p[1])];
  }
  return { out, found };
}
