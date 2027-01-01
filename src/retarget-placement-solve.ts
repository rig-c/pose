import { DEG } from './retarget-geometry.ts';
import type { WristSpan } from './retarget-placement-span.ts';
import { wrap } from './retarget-readings.ts';
import type { Pt } from './retarget-types.ts';
import { type Placement, overflow, RANGE_SLACK, twoBone } from './switch.ts';

/** Solve the wrist on the pose's bend side, re-aiming from the elbow when the art holds the upper arm. */
export function solveWristTurn(
  arm: WristSpan, i: number, shoulder: Pt, place: Placement, prevUpperClampSign: -1 | 0 | 1,
) {
  const { set, b0, b1, l0, l1, d0, d1, t0, t1, turn0, turn1 } = arm;
  const P = place.point;
  // The pose's bend side, read on the vectors the two bones carry.
  const side: 1 | -1 = wrap(t1[i]! + d1 - (t0[i]! + d0)) >= 0 ? 1 : -1;
  const sol = twoBone(shoulder, P, l0, l1, side);
  if (sol.upper === null) return null;
  let a0 = wrap(sol.upper - d0);
  let a1 = wrap(sol.fore - d1);
  // The set's turn holds the upper arm; the forearm is then re-aimed at the placed wrist from where the held upper arm puts the elbow.
  let held = false;
  let tt = turn0 === undefined ? 0 : wrap(a0 - set.drawn[b0]!);
  if (turn0 !== undefined) {
    let cl = Math.min(Math.max(tt, turn0[0]), turn0[1]);
    if (Math.abs(cl - tt) > RANGE_SLACK) {
      const sign: 1 | -1 = cl < tt ? 1 : -1;
      if (place.how === 'in' && prevUpperClampSign !== 0 && sign !== prevUpperClampSign) {
        cl = prevUpperClampSign > 0 ? turn0[1] : turn0[0];
        tt += prevUpperClampSign * 360;
      }
      held = true;
      prevUpperClampSign = cl < tt ? 1 : -1;
      a0 = wrap(set.drawn[b0]! + cl);
      const r = (a0 + d0) / DEG;
      const E: Pt = [shoulder[0] + l0 * Math.cos(r), shoulder[1] + l0 * Math.sin(r)];
      a1 = wrap(Math.atan2(P[1] - E[1], P[0] - E[0]) * DEG - d1);
    } else {
      prevUpperClampSign = 0;
    }
  }
  const upperOverflow = turn0 === undefined ? 0 : overflow(tt, turn0);
  // A forearm the turn still holds: the re-aim failed within the art's range — ART-RANGE.
  const asked = turn1 === undefined ? 0 : wrap(a1 - set.drawn[b1]!);
  const over = turn1 === undefined ? 0 : overflow(asked, turn1);
  if (turn1 !== undefined && over > RANGE_SLACK) a1 = wrap(set.drawn[b1]! + Math.min(Math.max(asked, turn1[0]), turn1[1]));
  return { a0, a1, held, upperAsked: tt, upperOver: upperOverflow, foreAsked: asked, foreOver: over, prevUpperClampSign };
}
