import { CLOTH, type ClothFigures } from './compare-model.ts';
import { median } from './compare-points.ts';
import { Refusal } from './problems.ts';
import { finiteFigure, gaussSmooth, gradient, xcorrLag } from './compare-cloth-signal.ts';

function checkWindow(n: number, f0: number, f1: number, minexc: number): void {
  if (!Number.isInteger(f0) || !Number.isInteger(f1) || f0 < 0 || f1 > n || f0 >= f1) {
    throw new Refusal([{ code: 'COMPARE_CLOTH_WINDOW', text: `frames [${f0}, ${f1}) must be a nonempty integer interval inside [0, ${n})` }]);
  }
  if (!Number.isFinite(minexc) || minexc <= 0) {
    throw new Refusal([{ code: 'COMPARE_CLOTH_SCALE', text: `stroke threshold is ${minexc}, expected a positive finite number of hip widths` }]);
  }
}

/** HQ's `reversals`: hip-velocity zero crossings in [f0, f1); a wiggle (two adjacent turns closer than `minexc`) is dropped as a pair. */
export function reversals(hip: readonly number[], f0: number, f1: number, minexc: number): number[] {
  checkWindow(hip.length, f0, f1, minexc);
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
  if (hipRaw.length !== hemRaw.length) throw new Refusal([{ code: 'COMPARE_CLOTH_FRAMES', text: `hip has ${hipRaw.length} frames and hem ${hemRaw.length}, expected matching lengths` }]);
  checkWindow(hipRaw.length, f0, f1, minexc);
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
    const dH = finiteFigure(hip[r1]! - hip[r0]!, `hip stroke at frames ${r0}–${r1}`);
    if (Math.abs(dH) < minexc) continue;
    const s = Math.sign(dH);
    ratios.push(finiteFigure((hem[clamp(r1 + Lr)]! - hem[clamp(r0 + Lr)]!) / dH, `swing ratio at frames ${r0}–${r1}`));
    const nxt = k + 2 < rev.length ? rev[k + 2]! : Math.min(n - 1, r1 + CLOTH.carryLookahead);
    const end = Math.min(n, r1 + Math.max(2, Math.floor((nxt - r1) / 2)) + 1);
    let carry = -Infinity;
    for (let i = r1; i < end; i++) carry = Math.max(carry, s * (hem[i]! - hem[r1]!));
    carries.push(finiteFigure(Math.max(0, carry) / Math.abs(dH), `overshoot at frame ${r1}`));
  }
  return {
    lag,
    xcorrPeak: peak,
    swingRatio: ratios.length > 0 ? finiteFigure(median(ratios), 'median swing ratio') : null,
    overshoot: carries.length > 0 ? finiteFigure(median(carries), 'median overshoot') : null,
    strokes: ratios.length,
  };
}
