import type { Feet, Pt, Side } from './legs-model.ts';
import { Refusal } from './problems.ts';

/** Read horizontal drift between matching support phases when a cycle repeats. */
export function cycleDrift(hip: readonly Pt[], supports: Feet['supports'], n: number, perFrame: number): number {
  const bySide: Record<Side, number[]> = { r: [], l: [] };
  for (const sp of supports) {
    if (sp.frames[0] > 0) bySide[sp.side].push(sp.frames[0]);
  }
  const starts = bySide.r.length >= bySide.l.length ? bySide.r : bySide.l;
  if (starts.length >= 2) {
    const period = Math.round((starts[starts.length - 1]! - starts[0]!) / (starts.length - 1));
    const cycles = period > 0 ? Math.floor((n - 1) / period) : 0;
    if (cycles >= 1 && cycles * period < n) {
      const span = cycles * period;
      perFrame = (hip[span]![0] - hip[0]![0]) / span;
    }
  }
  return perFrame;
}

/**
 * The planted heights of an in-place loop's support spans, their drift over the
 * cycles closed (rig-c/pose#285).
 */
export function closeHeights(heights: readonly number[], supports: Feet['supports']): number[] {
  if (heights.length !== supports.length) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `closeHeights received ${heights.length} heights for ${supports.length} supports; counts must match` }]);
  }
  const bySide: Record<Side, number[]> = { r: [], l: [] };
  supports.forEach((sp, k) => {
    if (sp.frames[0] > 0) bySide[sp.side].push(k);
  });
  const ks = bySide.r.length >= bySide.l.length ? bySide.r : bySide.l;
  if (ks.length < 2) return [...heights];
  const a = ks[0]!;
  const b = ks[ks.length - 1]!;
  const span = supports[b]!.frames[0] - supports[a]!.frames[0];
  if (!Number.isFinite(span) || span <= 0) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `support start frames ${supports[a]!.frames[0]} and ${supports[b]!.frames[0]} do not advance; height drift closure needs strictly increasing starts` }]);
  }
  const diff = heights[b]! - heights[a]!;
  const perFrame = diff / span;
  if (!Number.isFinite(perFrame)) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `height drift ${diff} over ${span} frames; height drift closure needs a finite slope` }]);
  }
  const out = heights.map((h, k) => {
    const next = h - perFrame * supports[k]!.frames[0];
    if (!Number.isFinite(next)) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `closed height ${next} on support ${k}; height drift closure needs finite heights` }]);
    }
    return next;
  });
  return out;
}
