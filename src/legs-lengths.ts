import { type ClampedScaleRun, type LegScale, type Pt, type Side, SIDES } from './legs-model.ts';
import { runs } from './legs-floor.ts';
import { sortedMedian } from './measurement-math.ts';
import { projectFigureScale } from './legs-figure-scale.ts';
import { Problems, Refusal } from './problems.ts';

/** Keep the unclamped readings finite, including on runs the clamp hides. */
export function scaleRatios(lengths: readonly number[], limits: [number, number], straight: number): number[] {
  const problems = new Problems();
  if (lengths.length === 0) problems.add('LEGS_MAP', 'segment has 0 frames; scale needs at least one picture length');
  if (!Number.isFinite(straight) || straight <= 0) problems.add('LEGS_MAP', `segment has straight length ${straight}px; scale needs a finite positive length`);
  const invalid = lengths.findIndex((l) => !Number.isFinite(l) || l < 0);
  if (invalid >= 0) problems.add('LEGS_MAP', `segment has length ${lengths[invalid]}px on frame ${invalid}; scale needs finite nonnegative lengths`);
  if (!Number.isFinite(limits[0]) || !Number.isFinite(limits[1]) || !(0 < limits[0] && limits[0] <= 1 && limits[1] >= 1)) {
    problems.add('LEGS_MAP', `segment has scale limits [${limits}]; scale needs finite limits with 0 < min ≤ 1 ≤ max`);
  }
  problems.throwIfAny();
  const ratio = lengths.map((l) => l / straight);
  const overflow = ratio.findIndex((r) => !Number.isFinite(r));
  if (overflow >= 0) {
    problems.add('LEGS_MAP', `segment length ${lengths[overflow]}px divided by ${straight}px on frame ${overflow} gives ${ratio[overflow]}; scale needs a finite ratio`);
    problems.throwIfAny();
  }
  return ratio;
}

export function scaleReading(ratio: number[], straight: number, limits: [number, number], scale: number[]): Omit<LegScale, 'chain' | 'bone' | 'joints'> {
  const asked = ratio.map((r) => Math.min(r, limits[1]));
  const sorted = [...ratio].sort((a, b) => a - b);
  const median = sortedMedian(sorted);
  const low = runs(ratio.map((r) => r < limits[0]));
  const high = runs(ratio.map((r) => r > limits[1]));
  const spanAsked = ([a, b]: [number, number]): { min: number; max: number } => {
    let min = ratio[a]!;
    let max = min;
    for (let i = a + 1; i <= b; i++) {
      min = Math.min(min, ratio[i]!);
      max = Math.max(max, ratio[i]!);
    }
    return { min, max };
  };
  const clamped: ClampedScaleRun[] = [
    ...low.map((frames) => ({ frames, limit: 'low' as const, asked: spanAsked(frames) })),
    ...high.map((frames) => ({ frames, limit: 'high' as const, asked: spanAsked(frames) })),
  ];
  return {
    straight,
    ratio: { min: sorted[0]!, median, max: sorted[sorted.length - 1]! },
    limits,
    low,
    high,
    ...(clamped.length > 0 ? { clamped } : {}),
    scale,
    asked,
    picture: ratio,
  };
}

export function figureProjection(raw: readonly number[], maxStep: number): number[] {
  const bad = raw.findIndex(x => !Number.isFinite(x));
  if (bad >= 0) throw new Refusal([{ code: 'LEGS_MAP', text: `figure height ${raw[bad]}px on frame ${bad}; projection needs finite heights` }]);
  const scale = projectFigureScale(raw, maxStep);
  const invalid = scale.findIndex(x => !Number.isFinite(x) || x <= 0);
  if (invalid >= 0) throw new Refusal([{ code: 'LEGS_MAP', text: `figure scale ${scale[invalid]} on frame ${invalid}; projection needs a finite positive scale` }]);
  return scale;
}

/** Measure each leg once, including when the taller leg also drives figure scale. */
export function stanceLengths(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>) {
  const raw = { r: [] as number[], l: [] as number[] };
  const n = ankle.r.length;
  const problems = new Problems();
  for (const s of SIDES) {
    if (ankle[s].length !== n || hip[s].length !== n) {
      problems.add('LEGS_MAP', `side "${s}" has ${ankle[s].length} ankle and ${hip[s].length} hip samples; stance needs ${n} of each`);
      continue;
    }
    for (let i = 0; i < n; i++) {
      const a = ankle[s][i];
      const h = hip[s][i];
      const length = a === undefined || h === undefined ? NaN : Math.hypot(a[0] - h[0], a[1] - h[1]);
      if (!Number.isFinite(length)) {
        problems.add('LEGS_MAP', `side "${s}" has hip-to-ankle length ${length}px on frame ${i}; stance needs finite lengths`);
        break;
      }
      raw[s].push(length);
    }
  }
  problems.throwIfAny();
  return raw;
}
