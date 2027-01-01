import { sortedMedian } from './measurement-math.ts';
import { Refusal } from './problems.ts';

export function invalid(text: string, code = 'SWITCH_REPORT'): never {
  throw new Refusal([{ code, text }]);
}

export function finite(value: number, where: string): number {
  if (!Number.isFinite(value)) invalid(`${where} is ${value}; need a finite number`);
  return value;
}

export function dense<T>(rows: readonly T[], where: string): readonly T[] {
  const i = rows.findIndex((row, index) => !Object.hasOwn(rows, index) || row == null);
  if (i !== -1) invalid(`${where} is missing item ${i}; need a dense list`);
  return rows;
}

export function isSpan(pair: [number, number]): boolean {
  return Array.isArray(pair) && pair.length === 2 && Number.isSafeInteger(pair[0]) && pair[0] >= 0
    && Number.isSafeInteger(pair[1]) && pair[1] >= pair[0] && pair[1] < Number.MAX_SAFE_INTEGER;
}

export function checkSpan(pair: [number, number], where: string, code?: string): void {
  if (!isSpan(pair)) invalid(`${where} has frames [${pair}]; need ordered nonnegative frame indices`, code);
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) invalid('switch median needs at least one sample; got 0');
  const bad = xs.findIndex((x, i) => !Object.hasOwn(xs, i) || !Number.isFinite(x));
  if (bad !== -1) invalid(`switch median sample ${bad} is ${xs[bad]}; need finite samples`);
  return sortedMedian([...xs].sort((a, b) => a - b));
}

/** Runs of flagged frames, merged across a gap of `gap` frames or fewer. */
export function runsOf(flag: readonly boolean[], gap: number): Array<[number, number]> {
  if (!Number.isSafeInteger(gap) || gap < 0) invalid(`switch run gap is ${gap}; need a nonnegative whole frame count`);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < flag.length; i++) {
    if (!Object.hasOwn(flag, i) || typeof flag[i] !== 'boolean') invalid(`switch flag at frame ${i} is ${flag[i]}; need a boolean`);
    if (!flag[i]) continue;
    const last = out[out.length - 1];
    if (last !== undefined && i - last[1] - 1 <= gap) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}
