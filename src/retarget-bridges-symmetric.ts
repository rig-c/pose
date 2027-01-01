import { type AlternateSet, type Chain, rigPoint } from './map.ts';
import { Refusal } from './problems.ts';
import { wrap } from './retarget-angles.ts';
import { DEG } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { WorldPose } from './retarget-world.ts';
import { ownValue } from './switch-bridge.ts';

function forearm(set: AlternateSet, bone: string, frame: number, drawn: number, offset: number): number {
  const angle = drawn + offset;
  if (!Number.isFinite(angle)) {
    throw new Refusal([{ code: 'POSE_LANDS', text: `set "${set.name}" bone "${bone}" frame ${frame} bridge angle is ${angle} from ${drawn} + ${offset}; expected finite degrees` }]);
  }
  return wrap(angle);
}

/** Ease out of a symmetric switch while its slots remain visible. */
export function symmetricExit(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, set: AlternateSet,
  c0: Chain, c1: Chain, iEnd: number, hiShow: number,
) {
  const { rest, n } = input;
  const { targets, restOf } = direct;
  const { posedOrigin } = world;
  const S0_0 = rigPoint(rest, c0.bones[0]!)!;
  const S0_1 = rigPoint(rest, c1.bones[0]!)!;
  const [cR, cL] = S0_0[0] <= S0_1[0] ? [c0, c1] : [c1, c0];
  const bR0 = cR.bones[0]!;
  const bL0 = cL.bones[0]!;
  const bR1 = cR.bones[1]!;
  const bL1 = cL.bones[1]!;
  const SR0 = rigPoint(rest, bR0)!;
  const ER0 = rigPoint(rest, bR1)!;
  const SL0 = rigPoint(rest, bL0)!;
  const EL0 = rigPoint(rest, bL1)!;
  const lR0 = Math.hypot(ER0[0] - SR0[0], ER0[1] - SR0[1]);
  const lL0 = Math.hypot(EL0[0] - SL0[0], EL0[1] - SL0[1]);
  const dR0 = wrap(Math.atan2(ER0[1] - SR0[1], ER0[0] - SR0[0]) * DEG - restOf.get(bR0)!);
  const dL0 = wrap(Math.atan2(EL0[1] - SL0[1], EL0[0] - SL0[0]) * DEG - restOf.get(bL0)!);
  const iNext = Math.min(n - 1, hiShow + 1);
  const spanOut = Math.max(1, iNext - iEnd);
  const startR0 = targets.get(bR0)![iEnd]!;
  const startL0 = targets.get(bL0)![iEnd]!;
  const drawnR0 = ownValue(set.drawn, bR0) ?? startR0;
  const drawnL0 = ownValue(set.drawn, bL0) ?? startL0;
  const drawnR1 = ownValue(set.drawn, bR1) ?? targets.get(bR1)![iEnd]!;
  const drawnL1 = ownValue(set.drawn, bL1) ?? targets.get(bL1)![iEnd]!;
  const inR1 = forearm(set, bR1, iEnd + 1, drawnR1, ownValue(set.turn, bR1)?.[0] ?? 0);
  const inL1 = forearm(set, bL1, iEnd + 1, drawnL1, 0.6 * (ownValue(set.turn, bL1)?.[1] ?? 0));
  const endR0 = targets.get(bR0)![iNext]!;
  const endL0 = targets.get(bL0)![iNext]!;
  const upperAt = (i: number) => {
    const u = (i - iEnd) / spanOut;
    const w = 1 - u;
    const alpha = 0.25 * u + 0.75 * u * u;
    const sr = posedOrigin(bR0, i);
    const sl = posedOrigin(bL0, i);
    const baseR = wrap(startR0 + alpha * wrap(endR0 - startR0));
    const baseL = wrap(startL0 + alpha * wrap(endL0 - startL0));
    let lo = -30;
    let hi = 30;
    const dR = (deg: number) => (deg < 0 ? 0.25 * deg : deg);
    const dL = (deg: number) => (deg > 0 ? 0.25 * deg : deg);
    const evalD = (deg: number) => {
      const diff = 0.4 * w * (sl[1] - sr[1])
        + lL0 * Math.sin((baseL + dL(deg) + dL0) / DEG)
        - lR0 * Math.sin((baseR + dR(deg) + dR0) / DEG);
      if (!Number.isFinite(diff)) {
        throw new Refusal([{ code: 'POSE_LANDS', text: `set "${set.name}" frame ${i} elbow height difference is ${diff}; expected a finite difference` }]);
      }
      return diff;
    };
    let fLo = evalD(lo);
    for (let it = 0; it < 32; it++) {
      const mid = 0.5 * (lo + hi);
      const fMid = evalD(mid);
      if ((fLo <= 0 && fMid <= 0) || (fLo > 0 && fMid > 0)) {
        lo = mid;
        fLo = fMid;
      } else hi = mid;
    }
    const deg = 0.5 * (lo + hi);
    const aR0 = wrap(baseR + dR(deg));
    const aL0 = wrap(baseL + dL(deg));
    return { aR0, aL0 };
  };
  return { bR0, bL0, bR1, bL1, drawnR0, drawnL0, inR1, inL1, upperAt };
}
