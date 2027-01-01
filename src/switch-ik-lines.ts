/** Raised and hip-relative wrist readings and their report lines. */
import { Refusal } from './problems.ts';
import { median, runsOf, spanOf } from './switch-report.ts';
import type { P2 } from './switch-ik-reach.ts';

/** A run of frames whose target was out of reach, one way. */
export interface ReachShort {
  frames: [number, number];
  how: 'far' | 'near' | 'missed';
  /** |target − placed| in the rig's eye distances: the most, and the median, over the run. */
  shortfall: { max: number; median: number };
}

/** One span of a raised set on one chain: its wrist placed against the head (rig-c/pose#62). */
export interface Raised {
  set: string;
  chain: string;
  frames: [number, number];
  seconds: number;
  /** The unit: the eye distance's median over the span, the rig's in world units, the reference's in picture px. */
  eyes: { rig: number; reference: number };
  /**
   * Per frame of the span, the wrist's offset from the head centre in eye
   * distances (x right, y up): the reference's; where the wrist was placed (the
   * target, or the reach limit); the rig's on the pose's angles; the rig's as
   * keyed.
   */
  reference: P2[];
  placed: P2[];
  before: P2[];
  after: P2[];
  /** The largest |rig − reference| over the span, x and y, before and after; and the largest |after − placed|, eye distances. */
  worst: { before: P2; after: P2; placed: number };
  /** The runs of frames out of the arm's reach (the REACH line). */
  short: ReachShort[];
  /** The frames whose upper arm the set's `turn` held: the forearm re-aimed at the placed wrist. */
  upperHeld: number[];
  /** For a head-anchored chain (`anchor`, rig-c/pose#191): each frame where the set's `turn` clamp saturated and left a non-zero wrist residual, in rig world units. */
  saturated?: Array<{ frame: number; residual: number }>;
  /** The arm's reach (from |l0 − l1| to l0 + l1, world units from the shoulder) and the farthest target from the shoulder over the span. */
  reach: { min: number; max: number; farthest: number };
}

/**
 * One span of a `place: "by-hip"` set on one of its placed chains: its wrist
 * placed against the hip (rig-c/pose#93), as `Raised` against the head, in hip
 * widths. `reference`, `placed`, `before` and `after` are the wrist's offset
 * from the mid-hip, x right and y up; `short` is in hip widths.
 */
export interface ByHip extends Omit<Raised, 'eyes'> {
  /** The unit: the hip width's median over the span, the rig's in world units, the reference's in picture px. */
  hips: { rig: number; reference: number };
}

const xy = (v: P2) => `(${v[0].toFixed(2)}, ${v[1].toFixed(2)})`;
const framesText = (fs: readonly number[]): string => {
  const flag: boolean[] = [];
  for (const f of fs) flag[f] = true;
  return runsOf(Array.from({ length: flag.length }, (_, i) => flag[i] === true), 0).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
};

/** The words a placement's lines use: what the wrist is placed against, its centre, and the unit. */
const ANCHOR = {
  head: { against: 'the head', centre: 'head centre', unit: 'eye distances', unitOne: 'eye distance', relative: 'head-relative' },
  hip: { against: 'the hip', centre: 'mid-hip', unit: 'hip widths', unitOne: 'hip width', relative: 'hip-relative' },
} as const;
const byHip = (e: Raised | ByHip): e is ByHip => Object.hasOwn(e, 'hips');

/** Check the indices before spanOf dereferences them or a sparse array skips a sample. */
function checkSpan(e: Raised | ByHip, times: readonly number[]): void {
  const where = `set "${e.set}" chain "${e.chain}"`;
  const fail = (text: string): never => {
    throw new Refusal([{ code: byHip(e) ? 'PLACE_CHAIN' : 'RAISED_CHAIN', text: `${where}: ${text}` }]);
  };
  const [first, last] = e.frames;
  const inside = (i: number) => Number.isSafeInteger(i) && first <= i && i <= last;
  if (!inside(first) || !inside(last) || first < 0 || last >= times.length) {
    fail(`frames ${first}–${last} must name a nonempty span within ${times.length} frames`);
  }
  for (let i = first; i <= last; i++) {
    if (!Object.hasOwn(times, i) || !Number.isFinite(times[i])) {
      throw new Refusal([{ code: 'POSE_TIME', text: `${where}, frame ${i}: time ${times[i]} must be finite` }]);
    }
  }
  for (const [i, held] of e.upperHeld.entries()) {
    if (!Object.hasOwn(e.upperHeld, i) || !inside(held)) fail(`upperHeld[${i}] frame ${held} must lie in ${first}–${last}`);
  }
  if (e.saturated !== undefined) {
    for (const [i, row] of e.saturated.entries()) {
      if (!Object.hasOwn(e.saturated, i) || !row || !inside(row.frame) || !Number.isFinite(row.residual)) {
        fail(`saturated[${i}] frame ${row?.frame} needs a finite residual within ${first}–${last}, found ${row?.residual}`);
      }
    }
  }
  const unit = byHip(e) ? e.hips : e.eyes;
  if (![unit.rig, unit.reference, e.reach.min, e.reach.max, e.reach.farthest].every(Number.isFinite)) {
    fail(`units (${unit.rig}, ${unit.reference}) and reach (${e.reach.min}, ${e.reach.max}, ${e.reach.farthest}) must be finite`);
  }
  if (![...e.worst.before, ...e.worst.after, e.worst.placed].every(Number.isFinite)) {
    fail(`worst offsets (${e.worst.before}), (${e.worst.after}) and placed distance ${e.worst.placed} must be finite`);
  }
  for (const [i, run] of e.short.entries()) {
    if (!Object.hasOwn(e.short, i) || !run || !inside(run.frames[0]) || !inside(run.frames[1]) || run.frames[1] < run.frames[0]) {
      fail(`short[${i}] must name frames within ${first}–${last}`);
    }
    if (!['far', 'near', 'missed'].includes(run.how)) fail(`short[${i}] mode "${run.how}" must be far, near or missed`);
    if (!Number.isFinite(run.shortfall.max) || !Number.isFinite(run.shortfall.median)) fail(`short[${i}] requires finite maximum and median shortfalls`);
  }
  for (const name of ['reference', 'placed', 'before', 'after'] as const) {
    const samples = e[name];
    if (samples.length !== last - first + 1) fail(`${name} has ${samples.length} offsets, required one per frame over ${first}–${last}`);
    for (const [i, v] of samples.entries()) {
      if (!Object.hasOwn(samples, i) || !Number.isFinite(v?.[0]) || !Number.isFinite(v?.[1])) {
        fail(`${name} frame ${first + i}: offset (${v}) must have two finite coordinates`);
      }
    }
  }
}

export function raisedLine(e: Raised | ByHip, times: readonly number[]): string {
  checkSpan(e, times);
  const w = byHip(e) ? ANCHOR.hip : ANCHOR.head;
  const units = byHip(e) ? e.hips : e.eyes;
  const middle = (xs: number[]): number => {
    // The sum of the two middle samples can overflow before division by two.
    const m = median(xs);
    return Number.isFinite(m) ? m : 2 * median(xs.map(x => x / 2));
  };
  const med = (vs: readonly P2[]): P2 => [middle(vs.map(v => v[0])), middle(vs.map(v => v[1]))];
  const satText = e.saturated !== undefined && e.saturated.length > 0 ? `; residual ${e.saturated.map((s) => `f${s.frame} ${s.residual.toFixed(2)}u`).join(', ')}` : '';
  const held = e.upperHeld.length === 0 ? 'the upper arm within its turn on every frame' : `the upper arm held by the set's turn on ${e.upperHeld.length} frame(s) (${framesText(e.upperHeld)}${satText}), the forearm re-aimed`;
  const out = e.short.length === 0 ? 'every target in reach' : `out of reach on ${e.short.reduce((k, s) => k + s.frames[1] - s.frames[0] + 1, 0)} frame(s) (REACH)`;
  return `set "${e.set}" chain "${e.chain}" ${spanOf(e.frames, times)}: the wrist placed against ${w.against}; ${w.unitOne} (median) rig ${units.rig.toFixed(2)} units, reference ${units.reference.toFixed(2)} px; wrist − ${w.centre} in ${w.unit} (x right, y up), median reference ${xy(med(e.reference))}, placed ${xy(med(e.placed))}, before ${xy(med(e.before))}, after ${xy(med(e.after))}; worst |rig − reference| before ${xy(e.worst.before)}, after ${xy(e.worst.after)}; worst |after − placed| ${e.worst.placed.toFixed(2)}; ${held}; ${out}`;
}

/** The REACH line: a placed span (raised, or by the hip) whose target was out of the arm's reach on some frames — the proportions, not the art's range, were the limit. */
export function reachLine(e: Raised | ByHip, times: readonly number[]): string {
  checkSpan(e, times);
  const w = byHip(e) ? ANCHOR.hip : ANCHOR.head;
  const why = { far: `farther than l0 + l1 = ${e.reach.max.toFixed(1)}`, near: `nearer than |l0 − l1| = ${e.reach.min.toFixed(1)}`, missed: `and the ray from the ${w.centre} never enters the reach; placed at the reach's point nearest it` } as const;
  const runs = e.short.map((s) => `${spanOf(s.frames, times)} ${s.how === 'missed' ? 'out of reach' : why[s.how]}${s.how === 'missed' ? `, ${why.missed}` : ''}: up to ${s.shortfall.max.toFixed(2)} ${w.unit} short (median ${s.shortfall.median.toFixed(2)})`);
  return `set "${e.set}" chain "${e.chain}": the target out of the arm's reach from the shoulder — ${runs.join('; ')}; the wrist placed at the reach limit along the ${w.relative} direction (the farthest target ${e.reach.farthest.toFixed(1)} units from the shoulder). Not ART-RANGE: the rig's proportions, not the art's range, were the limit`;
}
