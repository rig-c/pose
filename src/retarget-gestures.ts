import { type Chain, rigPoint } from './map.ts';
import { Refusal } from './problems.ts';
import type { Alternates } from './retarget-alternates.ts';
import { DEG } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { NOD_RESIDUAL_HEAD_GAIN, type Nod } from './retarget-nod.ts';
import { type Anchor, headOf, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import { overflow, RANGE_SLACK } from './switch.ts';
import { headAnchorSolver } from './retarget-head-anchor.ts';
import { aimForearm, balanceElbows, headFrame } from './retarget-gestures-symmetric.ts';
import { symmetricArmSetup, symmetricRefusal } from './retarget-gestures-setup.ts';
import { keySupportChain, supportActiveAngles } from './retarget-gestures-support.ts';

/**
 * Reference frame for sets declaring `anchor` (`rig-c/pose#191`): `'head-local'`
 * rotates the set's drawn hand-tip-to-head offset by the head bone's posed world
 * turn on each frame; `'world-fixed'` holds the unrotated setup world offset;
 * `'off'` disables head-anchored end-effector solving.
 */
export const HEAD_ANCHOR_FRAME: 'head-local' | 'world-fixed' | 'off' = 'head-local';

export function gestureSolvers(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, alternates: Alternates, nod: Nod,
) {
  const { head, hips, map, rest, keyTimes } = input;
  const { targets, restOf } = direct;
  const { posedOrigin, posedPoint, mappedAbove, turnAbove, turn } = world;
  const { rawTargets, covered } = alternates;
  const { headNodTrack, headNodReading } = nod;
  const headOk: Anchor | null = head !== null && !('problem' in head) ? { kind: 'head', joints: head.joints, points: head.points } : null;
  const hipsOk: Anchor | null = hips !== null && !('problem' in hips) ? { kind: 'hip', joints: hips.joints, points: hips.points } : null;
  const fallbackHead = headOf(map);
  const gestureHead: Anchor | null = headOk ?? (!('problem' in fallbackHead) ? { kind: 'head', joints: fallbackHead.joints, points: fallbackHead.points } : null);
  /**
   * #191: Posed origin and final world rotation (degrees, including #190's nod-residual coupling
   * and `headNodTrack` translation) of the head bone `hb` on frame `i`.
   */
  const finalHeadPose = (hb: string, i: number): { origin: Pt; rotDeg: number } => {
    let origin = posedOrigin(hb, i);
    if (headNodTrack !== null && headNodTrack.bone === hb) {
      const k = headNodTrack.keys.find((x) => Math.abs(x.t - keyTimes[i]!) < 1e-5);
      if (k !== undefined && Array.isArray(k.v)) {
        const pName = rest.get(hb)?.parent ?? null;
        const pRest = pName !== null ? rest.get(pName) : undefined;
        if (pName !== null && pRest !== undefined) {
          const pTurn = turnAbove(pName, i);
          const rad = pTurn / DEG;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          const pa = c * pRest.a - s * pRest.c;
          const pb = c * pRest.b - s * pRest.d;
          const pc = s * pRest.a + c * pRest.c;
          const pd = s * pRest.b + c * pRest.d;
          const [lx, ly] = k.v;
          origin = [origin[0] + pa * lx + pb * ly, origin[1] + pc * lx + pd * ly];
        }
      }
    }
    let rotDeg = targets.get(hb)?.[i] ?? restOf.get(hb) ?? 0;
    if (headNodReading !== null && headNodReading.bone === hb && headNodReading.residual.some((r) => r !== 0)) {
      const nodY = headNodReading.clampedY[i] ?? 0;
      if (nodY !== 0) {
        const above = mappedAbove(hb);
        const hc = map.chains.find((c) => c.bones.includes(hb));
        const limits = hc?.range[hb];
        const cov = hc !== undefined ? covered.get(hc.name) : undefined;
        let next = wrap(rotDeg + NOD_RESIDUAL_HEAD_GAIN * nodY);
        if (limits !== undefined && cov?.[i] !== true) {
          const key = wrap((next - restOf.get(hb)!) - (above === null ? 0 : turn(above, i)));
          if (overflow(key, limits) > RANGE_SLACK) {
            next = wrap(next + Math.min(Math.max(key, limits[0]), limits[1]) - key);
          }
        }
        rotDeg = next;
      }
    }
    return { origin, rotDeg };
  };
  const solveHeadAnchor = headAnchorSolver(input, direct, world, HEAD_ANCHOR_FRAME, finalHeadPose);
  const solveHeadAnchorFrame = (set: (typeof map.alternates)[number], c: Chain, i: number) => {
    const solved = solveHeadAnchor(set, c, i);
    if (solved !== null && (!Number.isFinite(solved.a0) || !Number.isFinite(solved.a1))) {
      throw new Refusal([{
        code: 'MAP_ALT_ANCHOR',
        text: `set "${set.name}", chain "${c.name}", frame ${i}: head anchor target (${solved.targetTip}) gives bones "${c.bones[0]}" and "${c.bones[1]}" angles ${solved.a0}° and ${solved.a1}°; both must be finite`,
      }]);
    }
    return solved;
  };
  /**
   * #188: For an active raised chain in a set that declares a `support` arm, compute the
   * outward-cleared world angles `[a0, a1]` on frame `i` from the scan's 2D shoulder→wrist
   * direction and the head/bun clearance.
   */
  const solveSupportActiveFrame = (set: (typeof map.alternates)[number], c: Chain, i: number): [number, number] | null => {
    if (c.bones.length < 2 || c.joints.length < 3) return null;
    return supportActiveAngles(set, c, i, input, gestureHead);
  };
  /**
   * #188: For a support chain in `set.support`, anchor its bones on frame `i` to `set.drawn`
   * within a ±2.5° (≤ ±3°) breathing tolerance from the pose's delta relative to the set's
   * reference pose.
   */
  const solveSupportChainFrame = (set: (typeof map.alternates)[number], c: Chain, i: number): void => {
    keySupportChain(set, c, i, targets, rawTargets);
  };
  /**
   * #188 / #207: For a `set.symmetric === true` gesture set, solve its two two-bone arm chains
   * on frame `i` in the chest-local frame so the diamond is symmetric about the torso axis and
   * torso lean carries the whole diamond without collapsing one arm into the ±20° turn clamp.
   */
  const solveSymmetricFrame = (set: (typeof map.alternates)[number], i: number): { cR: Chain; cL: Chain; wR: Pt; wL: Pt; hc: Pt; ed: number } | null => {
    if (set.chains.length !== 2) return null;
    const c0 = map.chains.find((x) => x.name === set.chains[0]!);
    const c1 = map.chains.find((x) => x.name === set.chains[1]!);
    if (c0 === undefined || c1 === undefined || c0.bones.length !== 2 || c1.bones.length !== 2) return null;
    const S0_0 = rigPoint(rest, c0.bones[0]!);
    const S0_1 = rigPoint(rest, c1.bones[0]!);
    if (S0_0 === null || S0_1 === null) return null;
    const [cR, cL] = S0_0[0] <= S0_1[0] ? [c0, c1] : [c1, c0];
    const { b0: bR0, b1: bR1, shoulder: SR0, l0: lR0, l1: lR1, d0: dR0, d1: dR1 } = symmetricArmSetup(set, cR, i, rest, restOf);
    const { b0: bL0, b1: bL1, shoulder: SL0, l0: lL0, l1: lL1, d0: dL0, d1: dL1 } = symmetricArmSetup(set, cL, i, rest, restOf);
    const sr = posedOrigin(bR0, i);
    const sl = posedOrigin(bL0, i);
    const { hc, ed } = headFrame(sr, sl,
      gestureHead && posedPoint(gestureHead.points[0], i), gestureHead && posedPoint(gestureHead.points[1], i));
    const { hc: hc0, ed: ed0 } = headFrame(SR0, SL0,
      gestureHead && rigPoint(rest, gestureHead.points[0]), gestureHead && rigPoint(rest, gestureHead.points[1]));
    const above0 = mappedAbove(bR0);
    const chestTurn = above0 === null ? 0 : turn(above0, i);
    const drawnR0 = set.drawn[bR0]!;
    const drawnR1 = set.drawn[bR1]!;
    const drawnL0 = set.drawn[bL0]!;
    const drawnL1 = set.drawn[bL1]!;
    const turnR0 = set.turn[bR0] ?? [-20, 20];
    const turnR1 = set.turn[bR1] ?? [-20, 20];
    const turnL0 = set.turn[bL0] ?? [-20, 20];
    const turnL1 = set.turn[bL1] ?? [-20, 20];
    if (!Number.isFinite(drawnR0 + drawnL0 - 180)) {
      throw symmetricRefusal(set, i, `upper bones "${bR0}" and "${bL0}" draw at ${drawnR0}° and ${drawnL0}°; their combined angle must be finite`);
    }
    const erDrawnX = SR0[0] + lR0 * Math.cos((drawnR0 + dR0) / DEG);
    const elDrawnX = SL0[0] + lL0 * Math.cos((drawnL0 + dL0) / DEG);
    let aR0_c: number;
    let aL0_c: number;
    let aR1_c: number;
    let aL1_c: number;
    if (Math.abs(wrap(drawnR0 + drawnL0 - 180)) > 1 && (hc0[0] - erDrawnX > lR1 || elDrawnX - hc0[0] > lL1)) {
      const eyTarget = hc0[1] - 0.30 * ed0;
      const sR = Math.max(-1, Math.min(1, (eyTarget - SR0[1]) / Math.max(1e-6, lR0)));
      const sL = Math.max(-1, Math.min(1, (eyTarget - SL0[1]) / Math.max(1e-6, lL0)));
      const wantR0 = wrap(180 - Math.asin(sR) * DEG - dR0);
      const wantL0 = wrap(Math.asin(sL) * DEG - dL0);
      const offR0_c = Math.min(Math.max(wrap(wantR0 - drawnR0), turnR0[0]), turnR0[1]);
      const offL0_c = Math.min(Math.max(wrap(wantL0 - drawnL0), turnL0[0]), turnL0[1]);
      aR0_c = wrap(drawnR0 + offR0_c);
      aL0_c = wrap(drawnL0 + offL0_c);
      const offR1_c = Math.min(Math.max(-0.35 * offR0_c, turnR1[0]), turnR1[1]);
      const offL1_c = Math.min(Math.max(-0.35 * offL0_c, turnL1[0]), turnL1[1]);
      aR1_c = wrap(drawnR1 + offR1_c);
      aL1_c = wrap(drawnL1 + offL1_c);
    } else {
      const rawR0 = wrap((rawTargets.get(bR0)?.[i] ?? drawnR0) - chestTurn);
      const rawL0 = wrap((rawTargets.get(bL0)?.[i] ?? drawnL0) - chestTurn);
      const offR0 = wrap(rawR0 - drawnR0);
      const offL0 = wrap(rawL0 - drawnL0);
      const cOpen = Math.max(-4, Math.min(2, 0.15 * 0.5 * (offR0 - offL0)));
      const evalDiff = (deg: number) => {
        const dR = deg < 0 ? 0.25 * deg : deg;
        const dL = deg > 0 ? 0.25 * deg : deg;
        const ar = drawnR0 + Math.min(Math.max(cOpen + dR, turnR0[0]), turnR0[1]);
        const al = drawnL0 + Math.min(Math.max(-cOpen + dL, turnL0[0]), turnL0[1]);
        const eyr = SR0[1] + lR0 * Math.sin((ar + dR0) / DEG);
        const eyl = SL0[1] + lL0 * Math.sin((al + dL0) / DEG);
        return eyl - eyr;
      };
      const deg = balanceElbows(evalDiff);
      const dR = deg < 0 ? 0.25 * deg : deg;
      const dL = deg > 0 ? 0.25 * deg : deg;
      aR0_c = drawnR0 + Math.min(Math.max(cOpen + dR, turnR0[0]), turnR0[1]);
      aL0_c = drawnL0 + Math.min(Math.max(-cOpen + dL, turnL0[0]), turnL0[1]);
      const eyR0 = SR0[1] + lR0 * Math.sin((aR0_c + dR0) / DEG);
      const eyL0 = SL0[1] + lL0 * Math.sin((aL0_c + dL0) / DEG);
      if (Math.abs(eyL0 - eyR0) > 1e-4) {
        const sL = Math.max(-1, Math.min(1, (eyR0 - SL0[1]) / Math.max(1e-6, lL0)));
        const candL = wrap(Math.asin(sL) * DEG - dL0);
        const tL = wrap(candL - drawnL0);
        if (tL >= turnL0[0] && tL <= turnL0[1]) aL0_c = candL;
      }
      aR0_c = wrap(aR0_c);
      aL0_c = wrap(aL0_c);
      const rR0_c = (aR0_c + dR0) / DEG;
      const rL0_c = (aL0_c + dL0) / DEG;
      const exR_c = SR0[0] + lR0 * Math.cos(rR0_c);
      const eyR_c = SR0[1] + lR0 * Math.sin(rR0_c);
      const exL_c = SL0[0] + lL0 * Math.cos(rL0_c);
      const eyL_c = SL0[1] + lL0 * Math.sin(rL0_c);
      aR1_c = aimForearm(exR_c, eyR_c, lR1, dR1, drawnR1, turnR1, hc0, ed0, hc0[0] - 0.20 * ed0, hc0[1] + 0.65 * ed0);
      aL1_c = aimForearm(exL_c, eyL_c, lL1, dL1, drawnL1, turnL1, hc0, ed0, hc0[0] + 0.20 * ed0, hc0[1] + 0.65 * ed0);
    }
    const carry = 0.35 * chestTurn;
    const aR0 = wrap(aR0_c + carry);
    const aR1 = wrap(aR1_c + carry);
    const aL0 = wrap(aL0_c + carry);
    const aL1 = wrap(aL1_c + carry);
    const rR0 = (aR0 + dR0) / DEG;
    const rR1 = (aR1 + dR1) / DEG;
    const rL0 = (aL0 + dL0) / DEG;
    const rL1 = (aL1 + dL1) / DEG;
    const wR: Pt = [sr[0] + lR0 * Math.cos(rR0) + lR1 * Math.cos(rR1), sr[1] + lR0 * Math.sin(rR0) + lR1 * Math.sin(rR1)];
    const wL: Pt = [sl[0] + lL0 * Math.cos(rL0) + lL1 * Math.cos(rL1), sl[1] + lL0 * Math.sin(rL0) + lL1 * Math.sin(rL1)];
    targets.get(bR0)![i] = aR0;
    targets.get(bR1)![i] = aR1;
    targets.get(bL0)![i] = aL0;
    targets.get(bL1)![i] = aL1;
    return { cR, cL, wR, wL, hc, ed };
  };
  return {
    headOk, hipsOk, gestureHead, solveHeadAnchorFrame, solveSupportActiveFrame, solveSupportChainFrame, solveSymmetricFrame,
  };
}

export type GestureSolvers = ReturnType<typeof gestureSolvers>;
