/** Two-bone placement and the raised-wrist and reach readings. */
import type { P2 } from './switch-ik-reach.ts';
import { wrap } from './switch-angles.ts';

/**
 * A set's arm is raised (rig-c/pose#62) when its `drawn` world angle on the
 * chain's first bone (the upper arm) is within this many degrees of straight up.
 */
export const RAISED_WITHIN = 30;

/**
 * --raised-by-head (#179): a chain is placed by the head when its key skeleton's
 * wrist lies within this many eye distances of the head centre.
 */
export const RAISED_WRIST_EYES = 2;

/** Whether a drawn world angle, Spine degrees, is within `RAISED_WITHIN` of straight up (90°). */
export const isRaised = (drawn: number): boolean => Math.abs(wrap(drawn) - 90) <= RAISED_WITHIN;

export { reachLimit, type Placement } from './switch-ik-reach.ts';
export { raisedLine, reachLine, type ByHip, type Raised, type ReachShort } from './switch-ik-lines.ts';

/**
 * A two-bone solve in the world (y up): the directions, degrees, of the vector
 * from the shoulder to the elbow (`upper`) and from the elbow to the wrist
 * (`fore`) that put the wrist on `target`, for bones of lengths `l0` and `l1`.
 * `side` is the elbow's bend: +1 when the forearm turns counter-clockwise from
 * the upper arm, −1 clockwise. Out of reach (farther than l0 + l1, nearer than
 * |l0 − l1|, beyond a relative 1e-6) both point straight at the target and
 * `reached` is false; on the shoulder, where there is no direction, `upper` is
 * null. A link with no positive finite length likewise has no direction.
 * `reachLimit` puts a target inside first, so the raised solve always reaches.
 */
export function twoBone(shoulder: P2, target: P2, l0: number, l1: number, side: 1 | -1): { upper: number; fore: number; reached: boolean } | { upper: null; reached: false } {
  if (!Number.isFinite(l0) || !Number.isFinite(l1) || l0 <= 0 || l1 <= 0) return { upper: null, reached: false };
  const dx = target[0] - shoulder[0];
  const dy = target[1] - shoulder[1];
  const d = Math.hypot(dx, dy);
  if (!Number.isFinite(d) || d < 1e-9) return { upper: null, reached: false };
  const theta = Math.atan2(dy, dx) * (180 / Math.PI);
  // Keep ordinary solves at their original precision. For very large links
  // work in shoulder-relative units before adding lengths or squaring them.
  const largest = Math.max(l0, l1, d);
  const scale = largest > Math.sqrt(Number.MAX_VALUE / 2) ? largest : 1;
  const a = l0 / scale;
  const b = l1 / scale;
  const t = d / scale;
  const eps = 1e-6 * Math.max(1 / scale, a + b);
  if (t > a + b + eps || t < Math.abs(a - b) - eps) return { upper: theta, fore: theta, reached: false };
  const ratio = a === b ? t / (2 * a) : (a * a + t * t - b * b) / (2 * a * t);
  if (!Number.isFinite(ratio)) return { upper: null, reached: false };
  const cos = Math.min(1, Math.max(-1, ratio));
  const upper = theta - side * Math.acos(cos) * (180 / Math.PI);
  const r = upper * (Math.PI / 180);
  const fx = dx / scale - a * Math.cos(r);
  const fy = dy / scale - a * Math.sin(r);
  return { upper: wrap(upper), fore: Math.atan2(fy, fx) * (180 / Math.PI), reached: true };
}
