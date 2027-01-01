import { type AlternateSet, type Chain, rigPoint } from './map.ts';
import { DEG, pictureAngle } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { type Anchor, wrap } from './retarget-readings.ts';
import type { Alternates } from './retarget-alternates.ts';
import type { DirectTargets } from './retarget-targets.ts';
import { isRaised } from './switch.ts';

/** Clear the active wrist outward from the head while the support arm holds. */
export function supportActiveAngles(
  set: AlternateSet, c: Chain, i: number, { rest, series }: RetargetInput, gestureHead: Anchor | null,
): [number, number] | null {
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
}

/** Apply the reference's small breathing adjustment to each drawn support bone. */
export function keySupportChain(
  set: AlternateSet, c: Chain, i: number, targets: DirectTargets['targets'], rawTargets: Alternates['rawTargets'],
): void {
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
}
