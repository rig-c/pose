import type { Feet, Pt, Side } from './legs-model.ts';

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
 * cycles closed (rig-c/pose#285). A span's planted height is chained from the
 * span before it through the hand-over frame, and support passes only to a foot
 * already lower than the other, so every hand-over steps the chain the same way:
 * over identical cycles the heights descend as a staircase while the picture's
 * floor stays where it is. As `closeLoop` closes the hip's x, the drift between
 * matching phases — the first and the last span of the side with more spans not
 * starting on frame 0, a whole number of cycles apart — is taken out linearly by
 * each span's first frame, so span k and the span a cycle later have one height
 * and what stays is the within-cycle difference between the two feet. Fewer than
 * two such spans: nothing to close, the heights as read.
 */
export function closeHeights(heights: readonly number[], supports: Feet['supports']): number[] {
  const bySide: Record<Side, number[]> = { r: [], l: [] };
  supports.forEach((sp, k) => {
    if (sp.frames[0] > 0) bySide[sp.side].push(k);
  });
  const ks = bySide.r.length >= bySide.l.length ? bySide.r : bySide.l;
  if (ks.length < 2) return [...heights];
  const a = ks[0]!;
  const b = ks[ks.length - 1]!;
  const perFrame = (heights[b]! - heights[a]!) / (supports[b]!.frames[0] - supports[a]!.frames[0]);
  return heights.map((h, k) => h - perFrame * supports[k]!.frames[0]);
}
