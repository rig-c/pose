import { STANCE_BOUNDS, type FreeAnkleShift, type LegScale, type LegSegmentRatio, type Side, type SupportScaleRun } from './legs.ts';
import { Refusal } from './problems.ts';

/** The units the STANCE lines print against (rig-c/pose#237): FEET's leg length, the straight leg, and the rig's leg at setup. */
export interface StanceUnit {
  /** FEET's: each side's median picture length hip → ankle, px. */
  legLength: Record<Side, number>;
  /** Each side's 95th-percentile picture length hip → ankle, px. */
  straight: Record<Side, number>;
  /** Each side's rig leg at setup, thigh origin → ankle, world units. */
  rigLeg: Record<Side, number> | null;
}

/** `v` leg lengths in each side's px: `r 10.5 / l 10.6 px`. */
export function pxPair(v: number, legLength: Record<Side, number>): string {
  return `r ${(v * legLength.r).toFixed(1)} / l ${(v * legLength.l).toFixed(1)} px`;
}

/** The STANCE unit line (rig-c/pose#237): --stance in FEET's leg length, in px and as a share of the straight leg LEG-SCALE's percentile reads. */
export function stanceUnitLine(tolerance: number, u: StanceUnit): string {
  const share = (s: Side) => (tolerance * u.legLength[s]) / u.straight[s];
  return `unit: --stance ${tolerance} is in FEET's leg length (each side's median picture length hip → ankle, r ${u.legLength.r.toFixed(1)} / l ${u.legLength.l.toFixed(1)} px), not a straight length (a 95th percentile, as LEG-SCALE reads a segment's: the straight leg hip → ankle r ${u.straight.r.toFixed(1)} / l ${u.straight.l.toFixed(1)} px): ${tolerance} leg lengths = ${pxPair(tolerance, u.legLength)} = r ${share('r').toFixed(4)} / l ${share('l').toFixed(4)} of the straight leg`;
}

/** A free ankle's shift by the clamps, in its rig leg and in FEET's px: `up to 0.1500 leg lengths (22.6 px) above, up to … below`. */
export function shiftText(m: FreeAnkleShift, unit: { legLength: Record<Side, number> | null; rigLeg: Record<Side, number> | null } | undefined, against: string): string {
  const one = (x: { legLengths: number }, way: string) => `up to ${x.legLengths.toFixed(4)} leg lengths${unit?.legLength == null ? '' : ` (${(x.legLengths * unit.legLength[m.side]).toFixed(1)} px of FEET's)`} ${way}`;
  const parts = [...(m.above === null ? [] : [one(m.above, `above ${against}`)]), ...(m.below === null ? [] : [one(m.below, `below ${against}`)])];
  const leg = unit?.rigLeg == null ? '' : ` (leg lengths: the rig's ${m.side} leg at setup, thigh origin → ankle, ${unit.rigLeg[m.side].toFixed(1)} units)`;
  return `${parts.length === 0 ? `by 0 leg lengths, at ${against}` : parts.join(' and ')}${leg}`;
}

/** The FEET segment line (rig-c/pose#237): a mapped leg segment's picture length ÷ straight, read with or without --leg-scale. */
export function segmentLine(sg: LegSegmentRatio): string {
  const head = `segment chain "${sg.chain}" bone "${sg.bone}" (${sg.joints[0]} → ${sg.joints[1]})`;
  if (sg.straight === null || sg.ratio === null) return `${head}: picture length ÷ straight not measured — ${sg.why ?? 'no straight length'}`;
  return `${head}: picture length ÷ straight length (${sg.straight.toFixed(1)}px, the one --leg-scale scales against) min ${sg.ratio.min.toFixed(4)} · median ${sg.ratio.median.toFixed(4)} · max ${sg.ratio.max.toFixed(4)} — the scale --leg-scale asks before its clamp, read with or without it`;
}

/** A bound as the lines print it: the default's figures as written, a derived lower bound to 4 places (#95). */
export function boundText(b: readonly [number, number]): string {
  return `[${b[0] === STANCE_BOUNDS[0] ? `${b[0]}` : b[0].toFixed(4)}, ${b[1]}]`;
}

/** The #95 line: where the picture folds a leg below the default lower bound, that fold is the frame's lower bound. */
export function legRangeLine(which: 'free' | 'supporting', range: Partial<Record<'r' | 'l', number>>, bounds: readonly [number, number]): string {
  const sides = (['r', 'l'] as const).filter((s) => Object.hasOwn(range, s) && range[s] !== undefined).map((s) => `${s} ${range[s]!.toFixed(4)}`);
  return `bound from the leg's own range: on a frame where the picture folds the ${which} leg below ${bounds[0]} of its straight length (hip → ankle, its 95th percentile), the lower bound is that fold — lowest ${sides.join(', ')}; the upper stays ${bounds[1]}`;
}

/** A LEG-SCALE line: the segment, its straight length, its ratio's spread, and the frames clamped (with the asked value, #225). */
export function legScaleLine(l: LegScale, times: readonly number[], legLength: Record<Side, number> | null = null, rigLeg: Record<Side, number> | null = null): string {
  const span = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
  const count = (rs: Array<[number, number]>) => rs.reduce((k, x) => k + x[1] - x[0] + 1, 0);
  const val = (r: { min: number; max: number }) => (r.min.toFixed(3) === r.max.toFixed(3) ? r.min.toFixed(3) : `${r.min.toFixed(3)}–${r.max.toFixed(3)}`);
  // Runs are disjoint. Index once instead of scanning all runs for each line.
  const runs = new Map(l.clamped?.map((run) => [run.frames[0], run] as const));
  const askedOf = ([first, last]: [number, number], kind: 'low' | 'high'): string => {
    const c = runs.get(first);
    if (c?.limit === kind && c.frames[1] === last) return `asked ${val(c.asked)}`;
    // Without cached runs, picture is the unclamped reading. asked is already capped.
    let min = Infinity;
    let max = -Infinity;
    for (let i = first; i <= last; i++) {
      const ratio = l.picture[i]!;
      if (!Number.isFinite(ratio)) throw new Refusal([{ code: 'LEGS_MAP', text: `bone "${l.bone}" frame ${i} has picture ratio ${ratio}; a clamp needs a finite reading` }]);
      min = Math.min(min, ratio);
      max = Math.max(max, ratio);
    }
    return `asked ${val({ min, max })}`;
  };
  const clamp = (rs: Array<[number, number]>, frames: number, at: number, how: string, kind: 'low' | 'high') => {
    if (rs.length === 0) return `none ${how} ${at}`;
    const detail = rs.length === 1 ? ` (${askedOf(rs[0]!, kind)})` : ` (${rs.map((x) => `${span(x)}: ${askedOf(x, kind)}`).join(', ')})`;
    return `${frames} frame(s) ${how} ${at}, clamped (frames ${rs.map(span).join(', ')})${detail}`;
  };
  // #237: the straight length against FEET's leg length, the limits in px, and what the clamps did to a free ankle.
  const side: Side = l.joints[0].startsWith('r_') ? 'r' : 'l';
  const share = legLength === null ? '' : ` = ${(l.straight / legLength[side]).toFixed(3)} of FEET's leg length (median hip → ankle, ${side} ${legLength[side].toFixed(1)}px)`;
  const limitsPx = l.limits.map((limit) => {
    const px = limit * l.straight;
    if (!Number.isFinite(px)) throw new Refusal([{ code: 'LEGS_MAP', text: `bone "${l.bone}" scale limit ${limit} times straight length ${l.straight}px gives ${px}px; expected a finite length` }]);
    return px.toFixed(1);
  }).join('–') + 'px';
  const low = count(l.low);
  const high = count(l.high);
  const clampedFrames = low + high;
  const free = l.free !== undefined
    ? `; its leg free (the other foot supporting) on ${l.free.count} of its ${clampedFrames} clamped frame(s) (frames ${l.free.frames.map(span).join(', ')}): the clamps on that leg left the free ankle ${shiftText(l.free, { legLength, rigLeg }, "the picture's (the leg at picture length ÷ straight)")}`
    : clampedFrames > 0 && legLength !== null ? `; its leg free on none of its ${clampedFrames} clamped frame(s)` : '';
  return `chain "${l.chain}" bone "${l.bone}" (${l.joints[0]} → ${l.joints[1]}): straight length ${l.straight.toFixed(1)}px (larger 95th percentile of ${times.length} frames, both legs)${share}; picture length ÷ straight ${l.ratio.min.toFixed(3)} … ${l.ratio.max.toFixed(3)} (median ${l.ratio.median.toFixed(3)}); scalex keyed in [${l.limits[0]}, ${l.limits[1]}] of the straight length (${limitsPx}): ${clamp(l.low, low, l.limits[0], 'under', 'low')}; ${clamp(l.high, high, l.limits[1], 'over', 'high')}${free}`;
}

/**
 * rig-c/pose#287: when `--leg-scale`'s range clamps no frame on any leg segment
 * (no run under the floor, none over the ceiling, no supporting frame scaled past
 * the floor), the clause naming the range and the picture's own spread across
 * every segment, so a reader learns the range never bound and what floor would.
 * Null when any frame was clamped, or with no segment scaled.
 */
export function legScaleNoClamp(ls: readonly LegScale[]): string | null {
  if (ls.length === 0) return null;
  const [floor, ceiling] = ls[0]!.limits;
  let min = Infinity;
  let max = -Infinity;
  for (const l of ls) {
    if (l.low.length > 0 || l.high.length > 0 || (l.support?.length ?? 0) > 0) return null;
    min = Math.min(min, l.ratio.min);
    max = Math.max(max, l.ratio.max);
  }
  return `no frame clamped on any leg segment: the range [${floor}, ${ceiling}] holds the picture's whole spread, picture length ÷ straight ${min.toFixed(3)} … ${max.toFixed(3)} over the ${ls.length} segment(s), so each segment is scaled to the picture on every frame; a floor above ${min.toFixed(3)} would clamp`;
}

/** A LEG-SCALE past the floor (support) line (rig-c/pose#133): the supporting leg segment scaled below `--leg-scale`'s floor down to #95's bound. */
export function supportScaleLine(l: LegScale, s: SupportScaleRun, times: readonly number[]): string {
  const span = (x: [number, number]) => (x[0] === x[1] ? `frame ${x[0]} (t=${times[x[0]]!.toFixed(3)}s)` : `frames ${x[0]}–${x[1]} (t=${times[x[0]]!.toFixed(3)}–${times[x[1]]!.toFixed(3)}s)`);
  const val = (r: { min: number; max: number }) => (r.min === r.max ? r.min.toFixed(4) : `${r.min.toFixed(4)}–${r.max.toFixed(4)}`);
  if (s.clamped !== undefined) {
    return `past the floor (support): chain "${l.chain}" bone "${l.bone}" (supporting foot ${s.side}) ${span(s.frames)} — asked ${val(s.asked)} under ${l.limits[0]}, clamped at the leg's own range ${s.clamped.bound.toFixed(4)} (#95), used ${val(s.used)}; hip rose by up to +${s.clamped.hipRise.toFixed(2)} units (never sinks)`;
  }
  return `past the floor (support): chain "${l.chain}" bone "${l.bone}" (supporting foot ${s.side}) ${span(s.frames)} — asked ${val(s.asked)} under ${l.limits[0]}, used ${val(s.used)} (within the leg's own range, #95; ankle stays on the floor)`;
}
