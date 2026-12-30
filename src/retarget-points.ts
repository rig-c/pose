/** Picture points, including virtual joints and the holds on unreliable frames. */
import { isBody18, VIRTUAL, type Body18 } from './joints.ts';
import type { JointMap } from './map.ts';
import type { Joint } from './pose.ts';
import type { Problems } from './problems.ts';

type Pt = [number, number];

export interface Hold {
  point: string;
  /** First and last frame index held. */
  from: number;
  to: number;
  /** The frame whose value was used. */
  source: number;
  why: string;
}

/** The value of a point on one frame, or why it is not good. */
export function pointOn(joints: Partial<Record<Body18, Joint>>, name: string, minScore: number): Pt | string {
  if (isBody18(name)) {
    const j = joints[name];
    if (j === undefined || j.state === 'missing') return 'missing';
    if (j.at === undefined) return `${j.state} without a position`;
    if (j.score !== undefined && j.score < minScore) return `score ${j.score.toFixed(3)} < ${minScore}`;
    return j.at;
  }
  const pair = VIRTUAL[name];
  if (pair === undefined) return 'not a point';
  const a = pointOn(joints, pair[0], minScore);
  const b = pointOn(joints, pair[1], minScore);
  if (typeof a === 'string') return `${pair[0]} ${a}`;
  if (typeof b === 'string') return `${pair[1]} ${b}`;
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/**
 * Required points contribute holds and refusals in name order. Optional
 * readings can ask for the same hold policy without adding report rows.
 */
export function readPoints(
  map: JointMap,
  frames: ReadonlyArray<Partial<Record<Body18, Joint>>>,
  minScore: number,
  p: Problems,
) {
  const n = frames.length;
  // Every point the map reads, held where it is not good.
  const needed = new Set<string>();
  for (const c of map.chains) c.joints.forEach((j) => needed.add(j));
  if (map.translate !== null) {
    needed.add(map.translate.joint);
    map.translate.scale.pose.forEach((j) => needed.add(j));
  }
  if (map.face !== undefined) {
    needed.add('nose');
    needed.add('r_eye');
    needed.add('l_eye');
  }
  if (map.body !== undefined) {
    needed.add('r_shoulder');
    needed.add('l_shoulder');
  }
  const series = new Map<string, Pt[]>();
  const good = new Map<string, boolean[]>();
  const holds: Hold[] = [];
  /** A point held where it is not good; or why it is good on no frame. */
  const heldOf = (name: string): { at: Pt[]; good: boolean[]; holds: Hold[] } | { never: string } => {
    const raw = frames.map((f) => pointOn(f, name, minScore));
    const firstGood = raw.findIndex((v) => typeof v !== 'string');
    if (firstGood < 0) return { never: [...new Set(raw as string[])].slice(0, 3).join('; ') };
    const out: Pt[] = [];
    const spans: Hold[] = [];
    let last = firstGood;
    let span: Hold | null = null;
    for (let i = 0; i < n; i++) {
      const v = raw[i]!;
      if (typeof v !== 'string') {
        out.push(v);
        last = i;
        span = null;
        continue;
      }
      out.push(raw[last]! as Pt);
      if (span !== null && span.source === last && span.why === v) span.to = i;
      else {
        span = { point: name, from: i, to: i, source: last, why: v };
        spans.push(span);
      }
    }
    return { at: out, good: raw.map((v) => typeof v !== 'string'), holds: spans };
  };
  for (const name of [...needed].sort()) {
    const h = heldOf(name);
    if ('never' in h) {
      p.add('POSE_POINT_NEVER_GOOD', `point "${name}" is good on none of the ${n} frames (${h.never}); the map needs it, and there is no value to hold`);
      continue;
    }
    holds.push(...h.holds);
    series.set(name, h.at);
    good.set(name, h.good);
  }
  p.throwIfAny();

  const heldPt = (name: string): Pt[] | null => {
    const known = series.get(name);
    if (known !== undefined) return known;
    const h = heldOf(name);
    return 'never' in h ? null : h.at;
  };
  return { series, good, holds, heldOf, heldPt };
}
