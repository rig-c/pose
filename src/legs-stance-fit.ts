import { STANCE_BOUNDS, type Side, type Stance, type StanceLower, type StanceOver, type StancePosed, type StanceRun, type StanceState } from './legs-model.ts';
import { Refusal } from './problems.ts';
import { lowerOf, rangeUsed } from './legs-blend.ts';

export type StanceReading = { state: StanceState; side: Side; height: number };

/** Fit the free leg to the supporting ankle and collect stretches and capped runs. */
export function fitStance(read: readonly (StanceReading | null)[], posed: (i: number, free?: Side) => StancePosed, lower: StanceLower | undefined, absorbed: StanceRun[]) {
  const n = read.length;
  const stretch: Stance['stretch'] = new Array(n).fill(null);
  type Row = { state: StanceState; side: Side; height: number; k: number | null; needed: number | null; over: boolean; left: number; lo: number };
  const rows: Array<Row | null> = new Array<Row | null>(n).fill(null);
  for (let i = 0; i < n; i++) {
    const r = read[i];
    if (r === null || r === undefined) continue;
    const s: Side = r.side === 'r' ? 'l' : 'r';
    const f = r.side;
    const height = r.height;
    const lo = lowerOf(lower, f, i);
    if (r.state !== 'both') {
      rows[i] = { state: r.state, side: f, height, k: null, needed: null, over: false, left: 0, lo };
      continue;
    }
    const p = posed(i, f);
    const floor = p.ankle[s][1];
    const root = p.root[f][1];
    const ankle = p.ankle[f][1];
    const source = root - ankle;
    const target = root - floor;
    if (!Number.isFinite(source) || !Number.isFinite(target)) {
      throw new Refusal([{ code: 'LEGS_STRETCH', text: `free side "${f}" on frame ${i} has posed ankle drop ${source} and floor drop ${target} (root ${root}, ankle ${ankle}, floor ${floor}); stance needs finite drops` }]);
    }
    const needed = source > 1e-9 && target > 1e-9 ? target / source : null;
    if (needed !== null && !Number.isFinite(needed)) {
      throw new Refusal([{ code: 'LEGS_STRETCH', text: `free side "${f}" on frame ${i} needs stretch ${needed} from ankle drop ${source} to floor drop ${target}; stance needs a finite factor` }]);
    }
    const k = needed === null ? 1 : Math.min(Math.max(needed, lo), STANCE_BOUNDS[1]);
    const over = needed === null || needed < lo || needed > STANCE_BOUNDS[1];
    const left = Math.abs(root - k * source - floor);
    if (!Number.isFinite(left)) {
      throw new Refusal([{ code: 'LEGS_STRETCH', text: `free side "${f}" on frame ${i} has ${left} world units left to the floor; stance needs a finite remainder` }]);
    }
    rows[i] = { state: 'both', side: f, height, k, needed, over, left, lo };
    if (k !== 1) stretch[i] = { side: f, k };
  }
  const boundOf = (lo: number): { bound?: [number, number] } => (lo < STANCE_BOUNDS[0] ? { bound: [lo, STANCE_BOUNDS[1]] } : {});
  const runs: StanceRun[] = [];
  const over: StanceOver[] = [];
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    if (r === null) continue;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.frames[1] === i - 1 && last.state === r.state && last.side === r.side) {
      last.frames[1] = i;
      last.maxHeight = Math.max(last.maxHeight, r.height);
      if (last.maxDepth !== undefined) last.maxDepth = Math.max(last.maxDepth, -r.height);
      if (last.k !== null && r.k !== null) last.k = { min: Math.min(last.k.min, r.k), max: Math.max(last.k.max, r.k) };
    } else runs.push({ state: r.state, side: r.side, frames: [i, i], maxHeight: r.height, ...(r.state === 'below' ? { maxDepth: -r.height } : {}), k: r.k === null ? null : { min: r.k, max: r.k } });
    if (!r.over) continue;
    const o = over[over.length - 1];
    if (o !== undefined && o.frames[1] === i - 1 && o.side === r.side) {
      o.frames[1] = i;
      const takes = o.needed !== null && (r.needed === null || Math.abs(r.needed - 1) > Math.abs(o.needed - 1));
      o.needed = o.needed === null || r.needed === null ? null : takes ? r.needed : o.needed;
      if (takes) {
        delete o.bound;
        Object.assign(o, boundOf(r.lo));
      }
      o.left = Math.max(o.left, r.left);
    } else over.push({ side: r.side, frames: [i, i], needed: r.needed, left: r.left, ...boundOf(r.lo) });
  }
  for (const x of absorbed) runs.push(x);
  runs.sort((a, b) => a.frames[0] - b.frames[0] || (a.absorbed === true ? 1 : 0) - (b.absorbed === true ? 1 : 0));
  const range = rangeUsed(lower, rows.flatMap((r, i) => (r !== null && r.state === 'both' ? [{ side: r.side, frame: i }] : [])));
  return { range, runs, over, stretch };
}
