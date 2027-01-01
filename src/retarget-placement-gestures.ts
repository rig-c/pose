import { type AlternateSet, type Chain, type Rest, rigPoint } from './map.ts';
import { DEG, pictureAngle } from './retarget-geometry.ts';
import type { GestureSolvers } from './retarget-gestures.ts';
import type { Anchor } from './retarget-readings.ts';
import type { Pt } from './retarget-types.ts';
import type { WristJob } from './retarget-wrist-report.ts';
import { isRaised, RAISED_WRIST_EYES, type Switch } from './switch.ts';

/** Decide head placement from the declared anchor, the key skeleton or the drawn arm. */
export function headPlacementTest(headOk: Anchor | null, rest: Rest) {
  return (set: AlternateSet, c: Chain, drawn: number | undefined): boolean => {
    if (headOk === null) return false;
    if (set.anchor?.includes(c.name) === true) return true;
    const wJoint = c.joints[c.joints.length - 1];
    const ea = set.pose[headOk.joints[0]];
    const eb = set.pose[headOk.joints[1]];
    const wr = wJoint !== undefined ? set.pose[wJoint] : undefined;
    if (ea !== undefined && eb !== undefined && wr !== undefined) {
      const ed = Math.hypot(eb[0] - ea[0], eb[1] - ea[1]);
      if (ed > 1e-6) {
        const hc: Pt = [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2];
        return Math.hypot(wr[0] - hc[0], wr[1] - hc[1]) <= RAISED_WRIST_EYES * ed;
      }
    }
    if (c.bones.length === 2 && !c.reach && !c.aim.some((x) => x.includes('>')) && c.joints.length >= 3) {
      const ha0 = rigPoint(rest, headOk.points[0]);
      const hb0 = rigPoint(rest, headOk.points[1]);
      const S0 = rigPoint(rest, c.bones[0]!);
      const E0 = rigPoint(rest, c.bones[1]!);
      const wSpec = c.aim[1] === 'x' ? `${c.bones[1]!}:tip` : c.aim[1]!;
      const W0 = rigPoint(rest, wSpec);
      const p0 = set.pose[c.joints[0]!];
      const p1 = set.pose[c.joints[1]!];
      const p2 = set.pose[c.joints[2]!];
      if (ha0 !== null && hb0 !== null && S0 !== null && E0 !== null && W0 !== null && p0 !== undefined && p1 !== undefined && p2 !== undefined) {
        const rigEye0 = Math.hypot(hb0[0] - ha0[0], hb0[1] - ha0[1]);
        const l0 = Math.hypot(E0[0] - S0[0], E0[1] - S0[1]);
        const l1 = Math.hypot(W0[0] - E0[0], W0[1] - E0[1]);
        if (rigEye0 > 1e-6) {
          if (l0 / rigEye0 > 3.5) return drawn !== undefined && isRaised(drawn);
          const H0: Pt = [(ha0[0] + hb0[0]) / 2, (ha0[1] + hb0[1]) / 2];
          const k0 = pictureAngle(p0, p1) / DEG;
          const k1 = pictureAngle(p1, p2) / DEG;
          const Wx = S0[0] + l0 * Math.cos(k0) + l1 * Math.cos(k1);
          const Wy = S0[1] + l0 * Math.sin(k0) + l1 * Math.sin(k1);
          return (
            Math.hypot(Wx - H0[0], Wy - H0[1]) <= RAISED_WRIST_EYES * rigEye0 ||
            (Math.abs(Wy - H0[1]) <= RAISED_WRIST_EYES * rigEye0 && Math.hypot(Wx - S0[0], Wy - S0[1]) <= RAISED_WRIST_EYES * rigEye0)
          );
        }
      }
    }
    return drawn !== undefined && isRaised(drawn);
  };
}

/** Apply the symmetric solve to both wrists and update the placements for this switch. */
export function placeSymmetricWrists(
  set: AlternateSet, s: Switch, raisedJobs: readonly WristJob[], solveSymmetricFrame: GestureSolvers['solveSymmetricFrame'],
): void {
  for (let i = s.frames[0]; i <= s.frames[1]; i++) {
    const sym = solveSymmetricFrame(set, i);
    if (sym === null) continue;
    const k = i - s.frames[0];
    for (const job of raisedJobs) {
      if (job.sw !== s) continue;
      const w = job.chain.name === sym.cR.name ? sym.wR : job.chain.name === sym.cL.name ? sym.wL : null;
      if (w !== null && k >= 0 && k < job.placed.length) {
        job.placed[k] = [(w[0] - sym.hc[0]) / job.rigEye, (w[1] - sym.hc[1]) / job.rigEye];
        job.upperHeld = [];
        job.short = [];
      }
    }
  }
}
