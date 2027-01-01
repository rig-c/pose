import { CLOTH, type ClothWindow } from './compare-model.ts';
import { median } from './compare-points.ts';
import { Problems, Refusal } from './problems.ts';

export function clothWindows(times: readonly number[], ranges: readonly ClothWindow[]) {
  const n = times.length;
  const dts: number[] = [];
  if (!n) throw new Refusal([{ code: 'COMPARE_CLOTH_TIMES', text: 'cloth has 0 times, expected at least one frame' }]);
  for (let i = 0; i < n; i++) {
    const t = times[i]!;
    const dt = i > 0 ? t - times[i - 1]! : 0;
    if (!Object.hasOwn(times, i) || !Number.isFinite(t) || (i > 0 && (!Number.isFinite(dt) || dt <= 0))) {
      throw new Refusal([{ code: 'COMPARE_CLOTH_TIMES', text: `frame ${i} time is ${t}s, expected finite times with positive finite intervals` }]);
    }
    if (i > 0) dts.push(dt);
  }
  const fps = dts.length === 0 ? 1 : 1 / median(dts);
  if (!Number.isFinite(fps) || fps <= 0) throw new Refusal([{ code: 'COMPARE_CLOTH_TIMES', text: `cloth frame times give ${fps} fps, expected a positive finite frame rate` }]);
  const frameOf = (t: number) => Math.min(n, Math.max(0, Math.round((t - times[0]!) * fps)));
  const p = new Problems();
  const windows: { w: ClothWindow; f0: number; f1: number }[] = [];
  for (let i = 0; i < ranges.length; i++) {
    const w = ranges[i];
    if (!Object.hasOwn(ranges, i) || !w || !Object.hasOwn(w, 'name') || typeof w.name !== 'string') {
      p.add('COMPARE_CLOTH_WINDOW', `window at index ${i} is missing or unnamed, expected a named window`);
      continue;
    }
    if (!Object.hasOwn(w, 'from') || !Object.hasOwn(w, 'to') || !Number.isFinite(w.from) || !Number.isFinite(w.to) || w.from < 0 || w.to <= w.from) {
      p.add('COMPARE_CLOTH_WINDOW', `window ${w.name} (${w.from}–${w.to} s) requires finite endpoints with 0 ≤ from < to`);
      continue;
    }
    const f0 = frameOf(w.from);
    const f1 = frameOf(w.to);
    if (f1 - f0 <= CLOTH.lagTo) p.add('COMPARE_CLOTH_WINDOW', `window ${w.name} (${w.from}–${w.to} s) is frames ${f0}–${f1 - 1} of the ${n} compared, ${Math.max(0, f1 - f0)} frame(s); the lag search reaches ${CLOTH.lagTo} frames, so a window needs more than ${CLOTH.lagTo}`);
    windows.push({ w, f0, f1 });
  }
  p.throwIfAny();
  return windows;
}
