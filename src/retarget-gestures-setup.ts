import { type AlternateSet, type Chain, type Rest, rigPoint } from './map.ts';
import { Refusal } from './problems.ts';
import { DEG } from './retarget-geometry.ts';
import { wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';

export function symmetricRefusal(set: AlternateSet, i: number, detail: string): Refusal {
  return new Refusal([{ code: 'MAP_ALT_SYMMETRIC', text: `set "${set.name}", frame ${i}: ${detail}` }]);
}

/** The symmetric solve uses the setup vectors from shoulder to elbow and elbow to wrist. */
export function symmetricArmSetup(
  set: AlternateSet, c: Chain, i: number, rest: Rest, restOf: DirectTargets['restOf'],
) {
  const [b0, b1] = c.bones as [string, string];
  const aim = c.aim[1]!;
  const wristSpec = aim === 'x' ? `${b1}:tip` : aim;
  const shoulder = rigPoint(rest, b0)!;
  const elbow = rigPoint(rest, b1)!;
  const wrist = rigPoint(rest, wristSpec);
  if (wrist === null) {
    throw symmetricRefusal(set, i, `chain "${c.name}", bone "${b1}" aims "${aim}"; the symmetric solve requires "x" or a single resolved wrist point`);
  }
  const l0 = Math.hypot(elbow[0] - shoulder[0], elbow[1] - shoulder[1]);
  const l1 = Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]);
  if (!(l0 > 0 && l1 > 0) || !Number.isFinite(l0) || !Number.isFinite(l1)) {
    throw symmetricRefusal(set, i, `chain "${c.name}", bones "${b0}" and "${b1}" have setup link lengths ${l0} and ${l1}; each must be positive and finite`);
  }
  const d0 = wrap(Math.atan2(elbow[1] - shoulder[1], elbow[0] - shoulder[0]) * DEG - restOf.get(b0)!);
  const d1 = wrap(Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]) * DEG - restOf.get(b1)!);
  return { b0, b1, shoulder, l0, l1, d0, d1 };
}
