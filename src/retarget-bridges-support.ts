import { type AlternateSet, type Chain, type Rest, rigPoint } from './map.ts';
import { wrap } from './retarget-angles.ts';
import { bridgeAngle } from './retarget-bridge-angles.ts';
import { DEG } from './retarget-geometry.ts';
import type { GestureSolvers } from './retarget-gestures.ts';
import { ownValue } from './switch-bridge.ts';
import { isRaised } from './switch-ik.ts';

/** Apply outward clearance to the raised arm beside a support arm. */
export function bridgeActiveArm(
  rest: Rest, targets: Map<string, number[]>, solvers: GestureSolvers, set: AlternateSet, c: Chain,
  first: number, loShow: number, hiShow: number, loGap: number,
): void {
  const { gestureHead, solveSupportActiveFrame } = solvers;
  const [b0, b1] = c.bones as [string, string];
  const drawn0 = ownValue(set.drawn, b0);
  if (drawn0 === undefined || !isRaised(drawn0) || !Object.hasOwn(set.drawn, b1)) return;
  const S0 = rigPoint(rest, b0);
  const E0 = rigPoint(rest, b1);
  if (S0 === null || E0 === null) return;
  let headX0 = 0;
  if (gestureHead !== null) {
    const ha0 = rigPoint(rest, gestureHead.points[0]);
    const hb0 = rigPoint(rest, gestureHead.points[1]);
    if (ha0 !== null && hb0 !== null) headX0 = (ha0[0] + hb0[0]) / 2;
  }
  const l0 = Math.hypot(E0[0] - S0[0], E0[1] - S0[1]);
  const outSign: 1 | -1 = S0[0] + l0 * Math.cos(drawn0 / DEG) <= headX0 ? 1 : -1;
  const t0 = targets.get(b0)!;
  const t1 = targets.get(b1)!;
  // A declined solve supplies no endpoint for the incoming interpolation.
  let solvedEntry = false;
  for (let i = loShow; i <= hiShow; i++) {
    const pair = solveSupportActiveFrame(set, c, i);
    if (pair === null) continue;
    if (i === loShow + 1) solvedEntry = true;
    if (i >= first || outSign * wrap(t0[i]! - pair[0]) < 0) t0[i] = pair[0];
    if (i >= first || outSign * wrap(t1[i]! - pair[1]) < 0) t1[i] = pair[1];
  }
  if (solvedEntry && loGap <= loShow && loGap >= 1) {
    bridgeAngle(b1, t1, t0, loGap - 1, loShow + 1);
  }
}
