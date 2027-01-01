import type { Feet, Lowered, Pt, Side } from './legs-model.ts';
import type { StanceReading } from './legs-stance-fit.ts';

/** Where the lower-ankle rule changed the supporting side. */
export function loweredRuns(feet: Feet, before: Feet['support'], released: readonly number[]): Lowered[] {
  const lowered: Lowered[] = [];
  feet.support.forEach((now, i) => {
    const was = before[i] ?? null;
    if (was === now) return;
    const last = lowered[lowered.length - 1];
    if (last !== undefined && last.frames[1] === i - 1 && last.was === was && last.now === now) last.frames[1] = i;
    else lowered.push({ frames: [i, i], was, now, ...(now === null ? { cause: released.includes(i) ? ('released' as const) : ('higher' as const) } : {}) });
  });
  return lowered;
}

/** Collect consecutive frames of one supporting or tracked side. */
export function sideRuns(support: readonly (Side | null)[]): Feet['supports'] {
  const n = support.length;
  const supports: Feet['supports'] = [];
  for (let i = 0; i < n; i++) {
    const s = support[i];
    if (s === null || s === undefined) continue;
    const last = supports[supports.length - 1];
    if (last !== undefined && last.side === s && last.frames[1] === i - 1) last.frames[1] = i;
    else supports.push({ side: s, frames: [i, i] });
  }
  return supports;
}

/** Expand tracked spans for hip placement and the stance reading. */
export function trackedSides(feet: Feet, n: number): Array<Side | null> {
  const tracked = new Array<Side | null>(n).fill(null);
  for (const t of feet.tracked ?? []) for (let i = t.frames[0]; i <= t.frames[1]; i++) tracked[i] = t.side;
  return tracked;
}

/** Measure the free ankle against the planted or tracked foot on each frame. */
export function stanceHeights(feet: Feet, ankle: Record<Side, readonly Pt[]>, n: number): Array<StanceReading | null> {
  const tracked = trackedSides(feet, n);
  const read: Array<StanceReading | null> = new Array<StanceReading | null>(n).fill(null);
  for (let i = 0; i < n; i++) {
    const s = feet.support[i] ?? tracked[i] ?? null;
    if (s === null) continue;
    const f: Side = s === 'r' ? 'l' : 'r';
    read[i] = { state: 'both', side: f, height: (ankle[s][i]![1] - ankle[f][i]![1]) / feet.legLength[f] };
  }
  return read;
}
