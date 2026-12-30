import { type Chain, rigPoint } from './map.ts';
import { DEG } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { wrap } from './retarget-angles.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import { RANGE_SLACK, reachLimit, twoBone } from './switch.ts';

export function headAnchorSolver(
  input: RetargetInput, direct: DirectTargets, world: WorldPose,
  frame: 'head-local' | 'world-fixed' | 'off',
  finalHeadPose: (hb: string, i: number) => { origin: Pt; rotDeg: number },
) {
  const { map, rest, headAnchorBone } = input;
  const { restOf } = direct;
  const { posedOrigin } = world;
  /**
   * #191: For a chain listed in `set.anchor`, compute the target hand-tip position from the set's
   * `drawn` hand-tip-to-head offset in the `head` bone's local frame (or fixed world offset when
   * `frame === 'world-fixed'`), and solve the two-bone arm inside `set.turn`.
   */
  const solveHeadAnchorFrame = (
    set: (typeof map.alternates)[number],
    c: Chain,
    i: number,
  ): {
    a0: number;
    a1: number;
    targetTip: Pt;
    placedTip: Pt;
    achievedTip: Pt;
    residual: number;
    saturated: boolean;
    upperHeld: boolean;
  } | null => {
    if (frame === 'off' || headAnchorBone === null || c.bones.length < 2) return null;
    const [b0, b1] = c.bones as [string, string];
    const drawn0 = set.drawn[b0];
    const drawn1 = set.drawn[b1];
    if (drawn0 === undefined || drawn1 === undefined) return null;
    const S0 = rigPoint(rest, b0);
    const E0 = rigPoint(rest, b1);
    const wSpec = c.aim[1] === 'x' ? `${b1}:tip` : c.aim[1]!;
    const W0 = rigPoint(rest, wSpec);
    const H0 = rigPoint(rest, headAnchorBone);
    const headRestRot = restOf.get(headAnchorBone);
    if (S0 === null || E0 === null || W0 === null || H0 === null || headRestRot === undefined) return null;
    const l0 = Math.hypot(E0[0] - S0[0], E0[1] - S0[1]);
    const l1 = Math.hypot(W0[0] - E0[0], W0[1] - E0[1]);
    const d0 = wrap(Math.atan2(E0[1] - S0[1], E0[0] - S0[0]) * DEG - restOf.get(b0)!);
    const d1 = wrap(Math.atan2(W0[1] - E0[1], W0[0] - E0[0]) * DEG - restOf.get(b1)!);
    const r0Drawn = (drawn0 + d0) / DEG;
    const r1Drawn = (drawn1 + d1) / DEG;
    const WDrawn: Pt = [
      S0[0] + l0 * Math.cos(r0Drawn) + l1 * Math.cos(r1Drawn),
      S0[1] + l0 * Math.sin(r0Drawn) + l1 * Math.sin(r1Drawn),
    ];
    const dWorld0: Pt = [WDrawn[0] - H0[0], WDrawn[1] - H0[1]];
    const drawnHeadRot = set.drawn[headAnchorBone] ?? headRestRot;
    const { origin: H, rotDeg: headRot } = finalHeadPose(headAnchorBone, i);
    const dRotRad = frame === 'world-fixed' ? 0 : wrap(headRot - drawnHeadRot) / DEG;
    const cosH = Math.cos(dRotRad);
    const sinH = Math.sin(dRotRad);
    const targetTip: Pt = [
      H[0] + dWorld0[0] * cosH - dWorld0[1] * sinH,
      H[1] + dWorld0[0] * sinH + dWorld0[1] * cosH,
    ];
    const shoulder = posedOrigin(b0, i);
    const place = reachLimit(H, targetTip, shoulder, l0, l1);
    const P = place.point;
    const side: 1 | -1 = wrap(drawn1 + d1 - (drawn0 + d0)) >= 0 ? 1 : -1;
    const sol = twoBone(shoulder, P, l0, l1, side);
    const turn0 = set.turn[b0];
    const turn1 = set.turn[b1];
    let a0 = sol.upper !== null ? wrap(sol.upper - d0) : drawn0;
    let a1 = sol.upper !== null ? wrap(sol.fore - d1) : drawn1;
    let upperHeld = false;
    let foreHeld = false;
    if (turn0 !== undefined) {
      const tt0 = wrap(a0 - drawn0);
      const cl0 = Math.min(Math.max(tt0, turn0[0]), turn0[1]);
      if (Math.abs(cl0 - tt0) > RANGE_SLACK) {
        upperHeld = true;
        a0 = wrap(drawn0 + cl0);
        const r0 = (a0 + d0) / DEG;
        const E: Pt = [shoulder[0] + l0 * Math.cos(r0), shoulder[1] + l0 * Math.sin(r0)];
        a1 = wrap(Math.atan2(P[1] - E[1], P[0] - E[0]) * DEG - d1);
      }
    }
    if (turn1 !== undefined) {
      const tt1 = wrap(a1 - drawn1);
      const cl1 = Math.min(Math.max(tt1, turn1[0]), turn1[1]);
      if (Math.abs(cl1 - tt1) > RANGE_SLACK) {
        foreHeld = true;
        a1 = wrap(drawn1 + cl1);
      }
    }
    const r0 = (a0 + d0) / DEG;
    const r1 = (a1 + d1) / DEG;
    const achievedTip: Pt = [
      shoulder[0] + l0 * Math.cos(r0) + l1 * Math.cos(r1),
      shoulder[1] + l0 * Math.sin(r0) + l1 * Math.sin(r1),
    ];
    const residual = Math.hypot(achievedTip[0] - targetTip[0], achievedTip[1] - targetTip[1]);
    const saturated = (place.how !== 'in' || upperHeld || foreHeld) && residual > 1e-3;
    return { a0, a1, targetTip, placedTip: P, achievedTip, residual, saturated, upperHeld };
  };
  return solveHeadAnchorFrame;
}
