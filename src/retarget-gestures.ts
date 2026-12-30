import { type Chain, rigPoint } from './map.ts';
import type { Alternates } from './retarget-alternates.ts';
import { DEG, pictureAngle } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { NOD_RESIDUAL_HEAD_GAIN, type Nod } from './retarget-nod.ts';
import { type Anchor, headOf, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import { isRaised, overflow, RANGE_SLACK, reachLimit, twoBone } from './switch.ts';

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
  const { head, hips, headAnchorBone, map, rest, series, keyTimes } = input;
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
  /**
   * #191: For a chain listed in `set.anchor`, compute the target hand-tip position from the set's
   * `drawn` hand-tip-to-head offset in the `head` bone's local frame (or fixed world offset when
   * `HEAD_ANCHOR_FRAME === 'world-fixed'`), and solve the two-bone arm inside `set.turn`.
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
    if (HEAD_ANCHOR_FRAME === 'off' || headAnchorBone === null || c.bones.length < 2) return null;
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
    const dRotRad = HEAD_ANCHOR_FRAME === 'world-fixed' ? 0 : wrap(headRot - drawnHeadRot) / DEG;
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
  /**
   * #188: For an active raised chain in a set that declares a `support` arm, compute the
   * outward-cleared world angles `[a0, a1]` on frame `i` from the scan's 2D shoulder→wrist
   * direction and the head/bun clearance.
   */
  const solveSupportActiveFrame = (set: (typeof map.alternates)[number], c: Chain, i: number): [number, number] | null => {
    if (c.bones.length < 2 || c.joints.length < 3) return null;
    const [b0, b1] = c.bones as [string, string];
    const drawn0 = set.drawn[b0];
    const drawn1 = set.drawn[b1];
    if (drawn0 === undefined || drawn1 === undefined || !isRaised(drawn0)) return null;
    const S0 = rigPoint(rest, b0);
    const E0 = rigPoint(rest, b1);
    const wSpec = c.aim[1] === 'x' ? `${b1}:tip` : c.aim[1]!;
    const W0 = rigPoint(rest, wSpec);
    if (S0 === null || E0 === null || W0 === null) return null;
    const l0 = Math.hypot(E0[0] - S0[0], E0[1] - S0[1]);
    const l1 = Math.hypot(W0[0] - E0[0], W0[1] - E0[1]);
    let rigEye0 = 0.32 * l0;
    let headX0 = 0;
    if (gestureHead !== null) {
      const ha0 = rigPoint(rest, gestureHead.points[0]);
      const hb0 = rigPoint(rest, gestureHead.points[1]);
      if (ha0 !== null && hb0 !== null) {
        const d = Math.hypot(hb0[0] - ha0[0], hb0[1] - ha0[1]);
        if (d > 1e-6) {
          rigEye0 = d;
          headX0 = (ha0[0] + hb0[0]) / 2;
        }
      }
    }
    const Ex = S0[0] + l0 * Math.cos(drawn0 / DEG);
    const outSign: 1 | -1 = Ex <= headX0 ? 1 : -1;
    const clear0 = Math.asin(Math.min(1, (0.55 * rigEye0) / Math.max(1e-6, l0))) * DEG;
    const clear1 = Math.asin(Math.min(1, (0.90 * rigEye0) / Math.max(1e-6, l1))) * DEG;
    let swMod = 0;
    const j0 = c.joints[0]!;
    const jLast = c.joints[c.joints.length - 1]!;
    const kp0 = set.pose[j0];
    const kpLast = set.pose[jLast];
    const shS = series.get(j0);
    const wrS = series.get(jLast);
    if (kp0 !== undefined && kpLast !== undefined && shS !== undefined && wrS !== undefined) {
      const keySW = pictureAngle(kp0, kpLast);
      const scanSW = pictureAngle(shS[i]!, wrS[i]!);
      swMod = Math.max(0, Math.min(6, outSign * wrap(scanSW - keySW)));
    }
    const lim0 = set.turn[b0];
    const lim1 = set.turn[b1];
    const off0 = outSign * (clear0 + 0.5 * swMod);
    const off1 = outSign * (clear1 + 0.5 * swMod);
    const cl0 = lim0 !== undefined ? Math.min(Math.max(off0, lim0[0]), lim0[1]) : off0;
    const cl1 = lim1 !== undefined ? Math.min(Math.max(off1, lim1[0]), lim1[1]) : off1;
    return [wrap(drawn0 + cl0), wrap(drawn1 + cl1)];
  };
  /**
   * #188: For a support chain in `set.support`, anchor its bones on frame `i` to `set.drawn`
   * within a ±2.5° (≤ ±3°) breathing tolerance from the pose's delta relative to the set's
   * reference pose.
   */
  const solveSupportChainFrame = (set: (typeof map.alternates)[number], c: Chain, i: number): void => {
    for (let k = 0; k < c.bones.length; k++) {
      const b = c.bones[k]!;
      const dr = set.drawn[b];
      if (dr === undefined) continue;
      const kp0 = c.joints[k] !== undefined ? set.pose[c.joints[k]!] : undefined;
      const kp1 = c.joints[k + 1] !== undefined ? set.pose[c.joints[k + 1]!] : undefined;
      const keyAng = kp0 !== undefined && kp1 !== undefined ? pictureAngle(kp0, kp1) : dr;
      const raw = rawTargets.get(b)?.[i] ?? keyAng;
      const diff = Math.max(-2.5, Math.min(2.5, 0.1 * wrap(raw - keyAng)));
      targets.get(b)![i] = wrap(dr + diff);
    }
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
    const [bR0, bR1] = cR.bones as [string, string];
    const [bL0, bL1] = cL.bones as [string, string];
    const wSpecR = cR.aim[1] === 'x' ? `${bR1}:tip` : cR.aim[1]!;
    const wSpecL = cL.aim[1] === 'x' ? `${bL1}:tip` : cL.aim[1]!;
    const SR0 = rigPoint(rest, bR0)!;
    const ER0 = rigPoint(rest, bR1)!;
    const WR0 = rigPoint(rest, wSpecR)!;
    const SL0 = rigPoint(rest, bL0)!;
    const EL0 = rigPoint(rest, bL1)!;
    const WL0 = rigPoint(rest, wSpecL)!;
    const lR0 = Math.hypot(ER0[0] - SR0[0], ER0[1] - SR0[1]);
    const lR1 = Math.hypot(WR0[0] - ER0[0], WR0[1] - ER0[1]);
    const lL0 = Math.hypot(EL0[0] - SL0[0], EL0[1] - SL0[1]);
    const lL1 = Math.hypot(WL0[0] - EL0[0], WL0[1] - EL0[1]);
    const dR0 = wrap(Math.atan2(ER0[1] - SR0[1], ER0[0] - SR0[0]) * DEG - restOf.get(bR0)!);
    const dR1 = wrap(Math.atan2(WR0[1] - ER0[1], WR0[0] - ER0[0]) * DEG - restOf.get(bR1)!);
    const dL0 = wrap(Math.atan2(EL0[1] - SL0[1], EL0[0] - SL0[0]) * DEG - restOf.get(bL0)!);
    const dL1 = wrap(Math.atan2(WL0[1] - EL0[1], WL0[0] - EL0[0]) * DEG - restOf.get(bL1)!);
    const sr = posedOrigin(bR0, i);
    const sl = posedOrigin(bL0, i);
    let hc: Pt = [(sr[0] + sl[0]) / 2, (sr[1] + sl[1]) / 2 + 0.85 * Math.hypot(sl[0] - sr[0], sl[1] - sr[1])];
    let ed = Math.max(1e-3, 0.30 * Math.hypot(sl[0] - sr[0], sl[1] - sr[1]));
    if (gestureHead !== null) {
      const ha = posedPoint(gestureHead.points[0], i);
      const hb = posedPoint(gestureHead.points[1], i);
      const d = Math.hypot(hb[0] - ha[0], hb[1] - ha[1]);
      if (d > 1e-6) {
        hc = [(ha[0] + hb[0]) / 2, (ha[1] + hb[1]) / 2];
        ed = d;
      }
    }
    let hc0: Pt = [(SR0[0] + SL0[0]) / 2, (SR0[1] + SL0[1]) / 2 + 0.85 * Math.hypot(SL0[0] - SR0[0], SL0[1] - SR0[1])];
    let ed0 = Math.max(1e-3, 0.30 * Math.hypot(SL0[0] - SR0[0], SL0[1] - SR0[1]));
    if (gestureHead !== null) {
      const ha0 = rigPoint(rest, gestureHead.points[0]);
      const hb0 = rigPoint(rest, gestureHead.points[1]);
      if (ha0 !== null && hb0 !== null) {
        const d0 = Math.hypot(hb0[0] - ha0[0], hb0[1] - ha0[1]);
        if (d0 > 1e-6) {
          hc0 = [(ha0[0] + hb0[0]) / 2, (ha0[1] + hb0[1]) / 2];
          ed0 = d0;
        }
      }
    }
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
      let lo = -45;
      let hi = 45;
      let fLo = evalDiff(lo);
      const fHi = evalDiff(hi);
      let deg: number;
      if ((fLo <= 0 && fHi <= 0) || (fLo > 0 && fHi > 0)) {
        deg = Math.abs(fLo) <= Math.abs(fHi) ? lo : hi;
      } else {
        for (let it = 0; it < 36; it++) {
          const mid = 0.5 * (lo + hi);
          const fMid = evalDiff(mid);
          if ((fLo <= 0 && fMid <= 0) || (fLo > 0 && fMid > 0)) {
            lo = mid;
            fLo = fMid;
          } else {
            hi = mid;
          }
        }
        deg = 0.5 * (lo + hi);
      }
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
      const aimFore0 = (ex: number, ey: number, l1: number, d1: number, drawn1: number, turn1: readonly [number, number], tx: number, ty: number): number => {
        const want = wrap(Math.atan2(ty - ey, tx - ex) * DEG - d1);
        const off = Math.min(Math.max(wrap(want - drawn1), turn1[0]), turn1[1]);
        let a1 = wrap(drawn1 + off);
        const r1 = (a1 + d1) / DEG;
        const wx = ex + l1 * Math.cos(r1);
        const wy = ey + l1 * Math.sin(r1);
        const xMin = hc0[0] - 0.30 * ed0;
        const xMax = hc0[0] + 0.30 * ed0;
        const yMin = hc0[1] + 0.15 * ed0;
        const yMax = hc0[1] + 0.95 * ed0;
        if (wx < xMin || wx > xMax || wy < yMin || wy > yMax) {
          let bestA = a1;
          let bestErr = Infinity;
          for (let step = -200; step <= 200; step++) {
            const candOff = turn1[0] + ((turn1[1] - turn1[0]) * (step + 200)) / 400;
            const candA = wrap(drawn1 + candOff);
            const cr = (candA + d1) / DEG;
            const cwx = ex + l1 * Math.cos(cr);
            const cwy = ey + l1 * Math.sin(cr);
            const ox = cwx < xMin ? xMin - cwx : cwx > xMax ? cwx - xMax : 0;
            const oy = cwy < yMin ? yMin - cwy : cwy > yMax ? cwy - yMax : 0;
            const err = (ox + oy) * 1000 + Math.hypot(cwx - tx, cwy - ty);
            if (err < bestErr) {
              bestErr = err;
              bestA = candA;
            }
          }
          a1 = bestA;
        }
        return a1;
      };
      aR1_c = aimFore0(exR_c, eyR_c, lR1, dR1, drawnR1, turnR1, hc0[0] - 0.20 * ed0, hc0[1] + 0.65 * ed0);
      aL1_c = aimFore0(exL_c, eyL_c, lL1, dL1, drawnL1, turnL1, hc0[0] + 0.20 * ed0, hc0[1] + 0.65 * ed0);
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
