import type { Chain } from './map.ts';
import { Refusal } from './problems.ts';
import { wrap } from './retarget-angles.ts';

function finiteAngle(bone: string, i: number, value: number): number {
  if (!Number.isFinite(value)) {
    throw new Refusal([{ code: 'POSE_LANDS', text: `bone "${bone}" frame ${i} bridge angle is ${value}; expected finite degrees` }]);
  }
  return value;
}

/** Interpolate the local turn along the short arc, leaving both endpoints intact. */
export function bridgeAngle(bone: string, tg: number[], parentTg: number[] | undefined, i0: number, i1: number): number {
  const steps = i1 - i0;
  const local = (i: number) => finiteAngle(bone, i, parentTg !== undefined ? wrap(tg[i]! - parentTg[i]!) : tg[i]!);
  const startA = local(i0);
  const total = wrap(local(i1) - startA);
  for (let k = i0 + 1; k < i1; k++) {
    const localA = wrap(startA + ((k - i0) / steps) * total);
    tg[k] = finiteAngle(bone, k, parentTg !== undefined ? wrap(parentTg[k]! + localA) : localA);
  }
  return total / steps;
}

/** Solve parents first so a child uses the newly interpolated parent at each frame. */
export function bridgeChain(targets: Map<string, number[]>, chain: Chain, i0: number, i1: number): void {
  chain.bones.forEach((bone, index) => {
    const parent = index > 0 ? targets.get(chain.bones[index - 1]!) : undefined;
    bridgeAngle(bone, targets.get(bone)!, parent, i0, i1);
  });
}
