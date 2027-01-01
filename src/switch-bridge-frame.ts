import type { AlternateSet } from './map.ts';
import { wrap } from './switch-angles.ts';
import {
  type GestureGap, type BridgeInput, ownValue, checkGap, chainRow, bridgeChain, finite, sample, refuseBridge,
} from './switch-bridge-input.ts';

/** Find the shared crossing after the targets have been unwrapped in joint space. */
export function bridgeFrame(gesture: GestureGap, input: BridgeInput, switchingChains: readonly string[]): number {
  const { set0, set1, g0, g1, cClamp } = gesture;
  const { map, targets, opts, distances } = input;
  checkGap(gesture, input);
  if (!switchingChains.length) refuseBridge(`gap ${g0}–${g1} needs a switching chain`);
  const clamps = Array.from(switchingChains, cn => chainRow(cClamp, cn, g0, g1));
  let tSwitch = g1 + 1;
  let clampEnd0 = g0 - 1;
  while (clampEnd0 + 1 <= g1 && clamps.every(row => row[clampEnd0 + 1] === set0)) {
    clampEnd0++;
  }
  const effAngle = (b: string, i: number): number => {
    const raw = sample(targets.get(b), i, `bone "${b}" target`);
    if (clampEnd0 >= g0 && i > clampEnd0) {
      const fractions = opts.shortInfo?.fractions.get(b);
      const frac = fractions === undefined ? 1 : finite(Object.hasOwn(fractions, i) ? fractions[i] : undefined, `bone "${b}" frame ${i} fraction`);
      const d0 = ownValue(set0.drawn, b);
      const d1 = ownValue(set1.drawn, b);
      if (frac < 0.6 && d0 !== undefined && d1 !== undefined) {
        const steps = g1 + 1 - clampEnd0;
        return wrap(d0 + ((i - clampEnd0) / steps) * wrap(d1 - d0));
      }
    }
    return raw;
  };
  const activeSwChains = switchingChains.filter((cn) => !set1.support?.includes(cn) && !set0.support?.includes(cn));
  const measureChains = activeSwChains.length > 0 ? activeSwChains : switchingChains;
  const chains = measureChains.map(cn => bridgeChain(map, cn));
  const paired = (b: string) => ownValue(set0.drawn, b) !== undefined && ownValue(set1.drawn, b) !== undefined;
  const rootBones = chains.map(c => c.bones[0]!).filter(paired);
  const pairs = chains.flatMap(c => c.bones).filter(paired);
  const separation = (b: string) => {
    const delta = finite(set1.drawn[b]! - set0.drawn[b]!, `bone "${b}" angle between "${set0.name}" and "${set1.name}"`);
    return Math.abs(wrap(delta));
  };
  const span = pairs.length > 0 ? pairs.reduce((s, b) => s + separation(b), 0) / pairs.length : 0;
  for (let i = Math.max(g0, clampEnd0 + 1); i <= g1; i++) {
    const turn = (b: string, set: AlternateSet) =>
      Math.abs(wrap(finite(effAngle(b, i) - set.drawn[b]!, `bone "${b}" frame ${i} angle from "${set.name}"`)));
    const mean = (set: AlternateSet) => pairs.length > 0
      ? pairs.reduce((s, b) => s + turn(b, set), 0) / pairs.length
      : sample(distances.get(set.name), i, `set "${set.name}" distance`);
    const d0 = mean(set0), d1 = mean(set1);
    const rootsCrossed =
      switchingChains.length === 1 ||
      rootBones.length === 0 ||
      rootBones.every((b) => turn(b, set1) <= turn(b, set0));
    if ((d1 <= d0 || (span > 1e-6 && d0 >= 0.5 * span)) && rootsCrossed) {
      tSwitch = i;
      break;
    }
  }
  return tSwitch;
}
