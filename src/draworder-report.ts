import type { Limb } from './depth.ts';
import { roundMeasurement, sortedMedian } from './measurement-math.ts';
import { betweenWhy, type DrawOrderKey, type DrawOrderPair } from './draworder-pair.ts';

/** The DRAWORDER line's cap, characters (the span list is cut to it; the report carries every span). */
export const DRAW_ORDER_LINE_MAX = 260;

/** One pair's leg depth gap against its tie (#324): the figures that say why a pair keyed little or nothing. */
export interface DrawOrderGap {
  a: string;
  b: string;
  /** |depth a − depth b| over the frames both limbs read, px: the median and the largest (at the pair's joint, when it has one). */
  median: number | null;
  max: number | null;
  /** The same as a fraction of the leg (upper + lower rest length of the limb the tie is read from); null where a rest length is unread. */
  medianLegs: number | null;
  maxLegs: number | null;
  /** The pair's tie, px and as a fraction of the leg. */
  tie: number | null;
  tieLegs: number | null;
  /** Frames whose gap passed the tie (decided an order), of the frames both limbs read. */
  passed: number;
  frames: number;
}
export interface DrawOrderSpan {
  /** The chain drawn behind, and the one in front. */
  behind: string;
  front: string;
  frames: [number, number];
  /** False where the setup order already draws it so (no key needed). */
  keyed: boolean;
}
export interface DrawOrderReading {
  pairs: DrawOrderPair[];
  /** The `drawOrder` timeline as written, with the frame each key first shows on. */
  keys: Array<DrawOrderKey & { frame: number }>;
  /** Every span of one decided order, setup or keyed, in frame order per pair. */
  spans: DrawOrderSpan[];
  /** Per pair, the leg depth gap against the tie (#324); keyed or not. */
  gaps?: DrawOrderGap[];
}

/** One pair's leg depth gap against its tie over the frames (the rule's own test: unequal and at least the tie). */
export function gapOf(pair: DrawOrderPair, zs: ReadonlyArray<Partial<Record<Limb, number>>>, leg: number | null): DrawOrderGap {
  const tie = pair.tie ?? 0;
  const gaps: number[] = [];
  let passed = 0;
  for (const z of zs) {
    const za = z[pair.limbs[0]];
    const zb = z[pair.limbs[1]];
    if (za === undefined || zb === undefined || !Number.isFinite(za - zb)) continue;
    gaps.push(Math.abs(za - zb));
    if (za !== zb && Math.abs(za - zb) >= tie) passed++;
  }
  gaps.sort((x, y) => x - y);
  const median = gaps.length === 0 ? null : sortedMedian(gaps);
  const max = gaps.length === 0 ? null : gaps[gaps.length - 1]!;
  const legs = (x: number | null): number | null => {
    if (x === null || leg === null || !(leg > 0)) return null;
    const ratio = x / leg;
    return Number.isFinite(ratio) ? roundMeasurement(ratio, 3) : null;
  };
  return { a: pair.a, b: pair.b, median: median === null ? null : roundMeasurement(median, 2), max: max === null ? null : roundMeasurement(max, 2), medianLegs: legs(median), maxLegs: legs(max), tie: pair.tie, tieLegs: legs(pair.tie), passed, frames: gaps.length };
}

/** Frame runs as text: "3–12". */
const span = (f: [number, number]): string => (f[0] === f[1] ? `${f[0]}` : `${f[0]}–${f[1]}`);

/**
 * The DRAWORDER lines (rig-c/pose#304): the keys and the spans they key, per
 * "behind" relation, cut to `DRAW_ORDER_LINE_MAX` characters; then one line per
 * pair not keyed, saying why.
 */
export function drawOrderLines(d: DrawOrderReading, prefix = 'DRAWORDER '): string[] {
  const keyed = d.spans.filter((s) => s.keyed);
  // #336: a keyed pair ordered by a joint names it and its joint-scaled tie.
  const joint = d.pairs.find((p) => p.by !== undefined && p.keyed);
  const head = `${prefix}from depth${joint === undefined ? '' : ` by the ${joint.by} (${joint.by === 'ankle' ? 'walk' : 'run'}; tie ${joint.tie === null ? 'none' : `${joint.tie} px`})`}, ${d.keys.length} key(s) over ${keyed.length} span(s)`;
  const groups = new Map<string, string[]>();
  for (const s of keyed) {
    const g = `${s.behind} behind ${s.front}`;
    groups.set(g, [...(groups.get(g) ?? []), span(s.frames)]);
  }
  // The spans as text, grouped by relation, cut where the next one would pass the cap with its "more" tail.
  const text = (n: number): string => {
    const parts: string[] = [];
    let left = n;
    for (const [g, list] of groups) {
      if (left === 0) break;
      parts.push(`${g} ${list.slice(0, left).join(', ')}`);
      left -= Math.min(left, list.length);
    }
    const more = keyed.length - n;
    return `${head} (${parts.join('; ')}${more > 0 ? ` … +${more} more in the report's drawOrder` : ''})`;
  };
  let n = keyed.length;
  while (n > 1 && text(n).length > DRAW_ORDER_LINE_MAX) n--;
  const why = d.pairs.every((p) => !p.keyed) ? 'no pair keyed' : 'the setup order holds on every frame';
  const lines = [keyed.length === 0 ? `${head} (${why})` : text(n)];
  for (const p of d.pairs) {
    if (p.keyed) continue;
    const line = (why: string | undefined): string => `${prefix}${p.a} / ${p.b} not keyed: ${why}`;
    // Slots between the pair: the count first, the list cut until the line fits (#324).
    let shown = p.between?.length ?? 0;
    while (p.between !== undefined && shown > 0 && line(betweenWhy(p.between, shown)).length > DRAW_ORDER_LINE_MAX) shown--;
    lines.push(line(p.between === undefined ? p.why : betweenWhy(p.between, shown)).slice(0, DRAW_ORDER_LINE_MAX));
  }
  return lines;
}

/** px with its fraction of the leg: "12.3 px (0.084 leg)". */
const pxLeg = (px: number | null, legs: number | null): string => (px === null ? 'unread' : `${px} px${legs === null ? '' : ` (${legs} leg)`}`);

/** " at the knee" / " at the ankle" for a pair ordered by a joint (#336), else nothing. */
const gapAt = (d: DrawOrderReading, g: DrawOrderGap): string => {
  const j = d.pairs.find((p) => p.a === g.a && p.b === g.b)?.by;
  return j === undefined ? '' : ` at the ${j}`;
};

/**
 * The DRAWGAP lines (rig-c/pose#324): one per pair, keyed or not — the leg depth gap's median and
 * max against the tie, and how many frames passed it. Cut to `DRAW_ORDER_LINE_MAX` characters.
 */
export function drawGapLines(d: DrawOrderReading, prefix = 'DRAWGAP '): string[] {
  return (d.gaps ?? []).map((g) =>
    `${prefix}${g.a} / ${g.b}: leg depth gap${gapAt(d, g)} median ${pxLeg(g.median, g.medianLegs)}, max ${pxLeg(g.max, g.maxLegs)}, against the tie of ${g.tie === null ? 'none (a rest length is unread; equal depths only)' : pxLeg(g.tie, g.tieLegs)}; ${g.passed} of ${g.frames} frame(s) passed it`.slice(0, DRAW_ORDER_LINE_MAX),
  );
}
