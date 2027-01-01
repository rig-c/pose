/**
 * The seam reading's projection (rig-c/pose#216): which neighbour pairs a rig
 * declares, and what `rigc render --seam` found between them, as report rows.
 * Pure — the render itself is `src/rigc.ts`'s.
 *
 * **Where the pairs come from.** A rig spec does not carry them: `rig.json`
 * holds bones, slots and skins, and @rig-c/parts records a limb's segments in
 * `parts.json` beside the rig directory (each part's `limb`: `name`,
 * `segment`, and below a joint `joint`). So the pairs are read from the
 * `parts.json` the run is given (`--parts`), the way @rig-c/parts' own
 * `check` reads them (rig-c/parts#503): each limb's consecutive segments, the
 * upper and the one below, a pair named twice counting once in either order.
 * Each part is drawn by the slot of its name.
 *
 * **The floor** is @rig-c/parts' (#503), so the two tools agree on what a seam
 * opening is: a frame's gap or ghost counts when it holds more cells than its
 * box is long (its longer side, in cells) — thicker than one cell. rigc counts
 * a cell drawn when its centre is painted at half opacity, so an outline that
 * moves by less than a cell flips the cells along it: a line one cell deep
 * holds at most as many cells as its box is long, and a hole of any area more.
 * The rule types no number; it reads rigc's own `px`, `cell` and `box`.
 *
 * A reading, never a gate: nothing here refuses a run for what it finds.
 */
import type { SeamPair } from './seams-parts.ts';
import {
  badSeam, checkSeamRows, frameIndex, overFloor, SEAM_KINDS,
  type SeamDocPair, type SeamHit, type SeamKind,
} from './seams-reader.ts';

export { partsPath, readSeamPairs, type SeamPair } from './seams-parts.ts';
export { overFloor, readSeamDoc, SEAM_KINDS, type SeamKind } from './seams-reader.ts';

/** One `report.json` `seams` row: one consecutive span of one kind over the floor (#216). */
export interface SeamSpan {
  pair: string;
  kind: SeamKind;
  /** Inclusive render frame indices, rigc's `f<index>.png`. */
  frames: [number, number];
  /** Those frames' times in seconds, rigc's. */
  times: [number, number];
  /** The most cells of this kind on any frame of the span. */
  maxPx: number;
}

/** One `report.json` `seamPairs` row: what the reading said of one declared pair. */
export interface SeamPairReading {
  pair: string;
  declared: string[];
  /** `read`: rigc read a band; `skip`: rigc read none (the two drawings share no cell at rest); `unread`: not rendered, `reason` says why. */
  status: 'read' | 'skip' | 'unread';
  /** Frames over the floor, of either kind, ascending. */
  opens: number[];
  /** The most cells over the floor on any frame; 0 when none opens. */
  maxPx: number;
  /** Frames rigc named open whose every opening is one cell thick — under the floor, not in `seams`. */
  underFloor: number[];
  reason?: string;
}

/** Runs of consecutive frame indices among `hits` (ascending), each with its first and last time and its most cells. */
function runsOf(hits: readonly SeamHit[]): Array<{ frames: [number, number]; times: [number, number]; maxPx: number }> {
  const out: Array<{ frames: [number, number]; times: [number, number]; maxPx: number }> = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (last !== undefined && h.index === last.frames[1] + 1) {
      last.frames[1] = h.index;
      last.times[1] = h.time;
      last.maxPx = Math.max(last.maxPx, h.px);
    } else out.push({ frames: [h.index, h.index], times: [h.time, h.time], maxPx: h.px });
  }
  return out;
}

/**
 * The report's rows from one `seam.json`: per declared pair its reading, and
 * per pair and kind one row per consecutive span of frames over the floor —
 * in the pairs' order, gap before ghost, spans in frame order.
 */
export function projectSeams(pairs: readonly SeamPair[], doc: readonly SeamDocPair[], unread: ReadonlyMap<string, string>): { seams: SeamSpan[]; seamPairs: SeamPairReading[] } {
  const seams: SeamSpan[] = [];
  const seamPairs: SeamPairReading[] = [];
  checkSeamRows(doc, 'seam projection');
  for (const [i, p] of pairs.entries()) {
    if (!Object.hasOwn(pairs, i) || !p) badSeam(`declared pair [${i}] is absent`);
    const why = unread.get(p.pair);
    const d = doc.find((x) => x.a === p.a && x.b === p.b);
    if (why !== undefined || d === undefined) {
      seamPairs.push({ pair: p.pair, declared: p.declared, status: 'unread', opens: [], maxPx: 0, underFloor: [], reason: why ?? 'seam.json holds no row for it' });
      continue;
    }
    const opens = new Set<number>();
    let maxPx = 0;
    for (const k of SEAM_KINDS) {
      const over = d[k].frames.filter(overFloor);
      for (const h of over) {
        opens.add(h.index);
        maxPx = Math.max(maxPx, h.px);
      }
      for (const r of runsOf(over)) seams.push({ pair: p.pair, kind: k, frames: r.frames, times: r.times, maxPx: r.maxPx });
    }
    const sorted = [...opens].sort((x, y) => x - y);
    seamPairs.push({ pair: p.pair, declared: p.declared, status: d.status, opens: sorted, maxPx, underFloor: d.opens.filter((f) => !opens.has(f)) });
  }
  return { seams, seamPairs };
}

/** Frame indices as runs, `[0-6, 8, 13]`, the form rigc prints a frame list in. */
export function frameRuns(frames: readonly number[]): string {
  for (const [i, index] of frames.entries()) {
    if (!Object.hasOwn(frames, i) || !frameIndex(index) || (i && index <= frames[i - 1]!)) badSeam(`frames[${i}] is ${index}; expected increasing nonnegative frame indices`);
  }
  const runs: string[] = [];
  for (let i = 0; i < frames.length; ) {
    let j = i;
    while (j + 1 < frames.length && frames[j + 1] === frames[j]! + 1) j++;
    runs.push(i === j ? String(frames[i]) : `${frames[i]}-${frames[j]}`);
    i = j + 1;
  }
  return `[${runs.join(', ')}]`;
}

/** The run's `SEAM` lines: one per span, one per pair not read or skipped, and the count. */
export function seamLines(r: { seams: readonly SeamSpan[]; seamPairs: readonly SeamPairReading[] }, fps: number): string[] {
  const out: string[] = [];
  if (!Number.isFinite(fps) || fps <= 0) badSeam(`fps is ${fps}; expected a positive finite rate`);
  for (const [i, s] of r.seams.entries()) {
    if (!s || !frameIndex(s.frames[0]) || !frameIndex(s.frames[1]) || s.frames[1] < s.frames[0] ||
        !Number.isFinite(s.times[0]) || !Number.isFinite(s.times[1]) || s.times[0] < 0 || s.times[1] < s.times[0] ||
        !Number.isSafeInteger(s.maxPx) || s.maxPx <= 0) {
      badSeam(`seams[${i}] for "${s?.pair}" requires ordered frame indices and finite nonnegative times, maxPx > 0`);
    }
    out.push(`pair "${s.pair}" ${s.kind} on frame(s) ${s.frames[0]}-${s.frames[1]} (t=${s.times[0].toFixed(3)}–${s.times[1].toFixed(3)}s) at ${fps} fps, max ${s.maxPx} px — over the one-cell floor; a reading, not a gate`);
  }
  for (const [i, p] of r.seamPairs.entries()) {
    if (!p || (p.status === 'unread' && !p.reason)) badSeam(`seamPairs[${i}] requires a reading or an unread reason`);
    if (p.status === 'unread') out.push(`pair "${p.pair}": not read — ${p.reason}`);
    else if (p.status === 'skip') out.push(`pair "${p.pair}": SKIP — rigc read no band (the two drawings share no cell at the setup pose), so nothing was measured`);
    else if (p.underFloor.length > 0) out.push(`pair "${p.pair}": ${p.underFloor.length} frame(s) ${frameRuns(p.underFloor)} open one cell thick, under the floor — not reported`);
  }
  const read = r.seamPairs.filter((p) => p.status === 'read').length;
  const pairsOpen = new Set(r.seams.map((s) => s.pair)).size;
  out.push(`${r.seams.length} span(s) over ${pairsOpen} pair(s) at ${fps} fps — ${read} of ${r.seamPairs.length} declared pair(s) read; a reading, not a gate`);
  return out;
}
