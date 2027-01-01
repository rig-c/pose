import { DEG } from './retarget-geometry.ts';
import type { WristSpan } from './retarget-placement-span.ts';
import { wrap } from './retarget-readings.ts';
import type { Pt } from './retarget-types.ts';
import { overflow, RANGE_SLACK, reachLimit, twoBone } from './switch.ts';

/** Preview the arm at its turn limits to bound the target before the final two-bone solve. */
export function turnLimitedTarget(
  arm: WristSpan, i: number, centre: Pt, shoulder: Pt, target: Pt, prevUpperClampSign: -1 | 0 | 1,
): Pt {
  const { set, up, rigEye, b0, b1, l0, l1, d0, d1, t0, t1, turn0, turn1 } = arm;
  let solveTarget: Pt = target;
  if (up && l0 / rigEye <= 3.5 && (turn0 !== undefined || turn1 !== undefined)) {
    const side0: 1 | -1 = wrap(t1[i]! + d1 - (t0[i]! + d0)) >= 0 ? 1 : -1;
    const place0 = reachLimit(centre, solveTarget, shoulder, l0, l1);
    const sol0 = twoBone(shoulder, place0.point, l0, l1, side0);
    if (sol0.upper !== null) {
      let a0Cl = wrap(sol0.upper - d0);
      let a1Cl = wrap(sol0.fore - d1);
      if (turn0 !== undefined && set.drawn[b0] !== undefined) {
        const tt0 = wrap(a0Cl - set.drawn[b0]!);
        let cl0 = Math.min(Math.max(tt0, turn0[0]), turn0[1]);
        if (Math.abs(cl0 - tt0) > RANGE_SLACK) {
          const sign0: 1 | -1 = cl0 < tt0 ? 1 : -1;
          if (place0.how === 'in' && prevUpperClampSign !== 0 && sign0 !== prevUpperClampSign) {
            cl0 = prevUpperClampSign > 0 ? turn0[1] : turn0[0];
          }
          a0Cl = wrap(set.drawn[b0]! + cl0);
          const r0Cl = (a0Cl + d0) / DEG;
          const ECl: Pt = [shoulder[0] + l0 * Math.cos(r0Cl), shoulder[1] + l0 * Math.sin(r0Cl)];
          a1Cl = wrap(Math.atan2(place0.point[1] - ECl[1], place0.point[0] - ECl[0]) * DEG - d1);
        }
      }
      if (turn1 !== undefined && set.drawn[b1] !== undefined) {
        const asked1 = wrap(a1Cl - set.drawn[b1]!);
        if (overflow(asked1, turn1) > RANGE_SLACK) {
          a1Cl = wrap(set.drawn[b1]! + Math.min(Math.max(asked1, turn1[0]), turn1[1]));
        }
      }
      const r0Cl = (a0Cl + d0) / DEG;
      const r1Cl = (a1Cl + d1) / DEG;
      const WCl: Pt = [shoulder[0] + l0 * Math.cos(r0Cl) + l1 * Math.cos(r1Cl), shoulder[1] + l0 * Math.sin(r0Cl) + l1 * Math.sin(r1Cl)];
      const miss0 = Math.hypot(place0.point[0] - WCl[0], place0.point[1] - WCl[1]) / rigEye;
      if (miss0 > 0.86) {
        const k = (0.86 * rigEye) / Math.hypot(place0.point[0] - WCl[0], place0.point[1] - WCl[1]);
        solveTarget = [WCl[0] + (place0.point[0] - WCl[0]) * k, WCl[1] + (place0.point[1] - WCl[1]) * k];
      }
    }
  }
  return solveTarget;
}
