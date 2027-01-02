import type { Pt, Side, Feet, StanceLower, StancePosed, Stance, StanceState, StanceRun } from './legs-model.ts';
import { percentile, STRAIGHT_PERCENTILE, SIDES, STANCE_BOUNDS } from './legs-model.ts';
import { Refusal } from './problems.ts';
import { stanceHeights } from './legs-support-runs.ts';
import { fitStance } from './legs-stance-fit.ts';
import { figureProjection, stanceLengths } from './legs-lengths.ts';

/** Maximum per-frame relative step of the continuous figure-scale curve (`rig-c/pose#163`). */
export const FIGURE_SCALE_STEP = 0.01;

export function figureScaleOf(raw: readonly number[], maxStep = FIGURE_SCALE_STEP): number[] {
  if (!Number.isFinite(maxStep) || maxStep < 0) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `figure scale maxStep ${maxStep}; projection needs a non-negative finite step` }]);
  }
  const hole = raw.findIndex((_, i) => !Object.hasOwn(raw, i));
  if (hole >= 0) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `figure height on frame ${hole} has no own sample; projection needs one height per frame` }]);
  }
  return figureProjection(raw, maxStep);
}

/**
 * The leg's own range (rig-c/pose#95). Per side, r(i) = the leg's picture
 * length hip → ankle on frame i ÷ its straight length, and the lower bound on
 * frame i is min(`STANCE_BOUNDS[0]`, r(i)).
 */
export function stanceRangeOf(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, inPlace = false, figureScale?: readonly number[]): StanceLower {
  const out = {} as Record<Side, number[]>;
  const n = ankle.r.length;
  const raw = stanceLengths(ankle, hip);
  const scale = !inPlace && n > 25
    ? (figureScale ?? figureScaleOf(raw.r.map((r, i) => Math.max(r, raw.l[i]!))))
    : null;
  if (scale !== null) {
    if (scale.length < n) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `figure scale has ${scale.length} frames for ${n} stance frames; stance needs one scale per frame` }]);
    }
    for (let i = 0; i < n; i++) {
      const factor = Object.hasOwn(scale, i) ? scale[i] : undefined;
      if (factor === undefined || !Number.isFinite(factor) || factor <= 0) {
        throw new Refusal([{ code: 'LEGS_MAP', text: `figure scale on frame ${i} is ${factor}; stance needs a positive finite scale` }]);
      }
    }
  }
  for (const s of SIDES) {
    const len = raw[s];
    if (scale !== null) {
      for (let i = 0; i < n; i++) {
        const factor = scale[i]!;
        if (factor > 1e-6) len[i] /= factor;
        if (!Number.isFinite(len[i])) {
          throw new Refusal([{ code: 'LEGS_MAP', text: `side "${s}" on frame ${i} has length ${len[i]}px at figure scale ${factor}; stance needs finite values` }]);
        }
      }
    }
    const straight = percentile(len, STRAIGHT_PERCENTILE);
    out[s] = len.map((l) => (straight > 1e-9 ? Math.min(STANCE_BOUNDS[0], l / straight) : STANCE_BOUNDS[0]));
  }
  return out;
}

/** A lifted free foot is planted again only when its height comes back under this fraction of the tolerance (#87): hysteresis, a stated factor, not tuned. */
export const STANCE_RELEASE = 0.8;

/** A run of one state shorter than this many seconds, between two runs of the other state, takes their state (#87): a foot cannot take a stance for one frame. */
export const STANCE_MIN_SECONDS = 0.1;

/**
 * Both feet planted when the free ankle is near the floor (rig-c/pose#60,
 * #87, #95, #114).
 */
export function stanceOf(feet: Feet, ankle: Record<Side, readonly Pt[]>, tolerance: number, posed: (i: number, free?: Side) => StancePosed, secondsOf: (run: [number, number]) => number, lower?: StanceLower): Stance {
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new Refusal([{ code: 'LEGS_STRETCH', text: `stance tolerance ${tolerance}; stance needs a non-negative finite tolerance` }]);
  }
  const n = feet.support.length;
  const read = stanceHeights(feet, ankle, n);
  read.forEach((r, i) => {
    if (r !== null && !Number.isFinite(r.height)) {
      throw new Refusal([{ code: 'LEGS_STRETCH', text: `free side "${r.side}" on frame ${i} has picture height ${r.height} leg lengths (leg length ${feet.legLength[r.side]}px); stance needs a finite height` }]);
    }
  });
  const away = (h: number): 'lifted' | 'below' => (h > 0 ? 'lifted' : 'below');
  const absorbed: StanceRun[] = [];
  for (let i = 0; i < n; ) {
    const r0 = read[i];
    if (r0 === null || r0 === undefined) {
      i++;
      continue;
    }
    let end = i;
    while (end + 1 < n && read[end + 1] !== null && read[end + 1]!.side === r0.side) end++;
    let planted = Math.abs(r0.height) <= tolerance;
    let j = i;
    while (j <= end) {
      const crosses = (k: number) => (planted ? Math.abs(read[k]!.height) > tolerance : Math.abs(read[k]!.height) <= STANCE_RELEASE * tolerance);
      if (!crosses(j)) {
        read[j]!.state = planted ? 'both' : away(read[j]!.height);
        j++;
        continue;
      }
      let k = j;
      while (k + 1 <= end && crosses(k + 1)) k++;
      if (k < end && secondsOf([j, k]) < STANCE_MIN_SECONDS) {
        let maxHeight = -Infinity;
        let far = 0;
        for (let x = j; x <= k; x++) {
          read[x]!.state = planted ? 'both' : read[x - 1]!.state;
          maxHeight = Math.max(maxHeight, read[x]!.height);
          if (Math.abs(read[x]!.height) > Math.abs(far)) far = read[x]!.height;
        }
        const other: StanceState = planted ? away(far) : 'both';
        absorbed.push({ state: other, side: r0.side, frames: [j, k], maxHeight, ...(other === 'below' ? { maxDepth: -far } : {}), k: null, absorbed: true });
      } else {
        planted = !planted;
        for (let x = j; x <= k; x++) read[x]!.state = planted ? 'both' : away(read[x]!.height);
      }
      j = k + 1;
    }
    i = end + 1;
  }
  const { range, runs, over, stretch } = fitStance(read, posed, lower, absorbed);
  return { tolerance, release: STANCE_RELEASE, minSeconds: STANCE_MIN_SECONDS, bounds: STANCE_BOUNDS, ...(range === null ? {} : { range }), runs, over, stretch };
}
