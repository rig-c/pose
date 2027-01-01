import type { AlternateSet } from './map.ts';
import type { Switch } from './switch-types.ts';
import { wrap } from './switch-angles.ts';
import { keyHandOffset } from './switch-groups.ts';
import {
  type ChainPicks, type GestureGap, type BridgeInput, ownValue, checkGap, chainRow, bridgeChain,
  finite, sample, distance, refuseBridge,
} from './switch-bridge-input.ts';

export { ownValue };
export { bridgeFrame } from './switch-bridge-frame.ts';

/** Pick each chain's drawing across a gesture gap and extend its angle holds. */
export function bridgePicks(gesture: GestureGap, input: BridgeInput, sw0: Switch, sw1: Switch) {
  const { set0, set1, g0, g1, chains, heldSetFor, cClamp } = gesture;
  const { map, targets, times, opts, hyst, n } = input;
  checkGap(gesture, input);
  const [start, left] = sw0.frames, [right, end] = sw1.frames;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end >= n ||
      start > left || right > end || left !== g0 - 1 || right !== g1 + 1) {
    refuseBridge(`switch frames ${start}–${left} and ${right}–${end} must border gap ${g0}–${g1} within ${n} frames`, 'POSE_TIME');
  }
  const rawChainMax = (a: AlternateSet, cn: string, i: number): number => {
    let max = 0;
    for (const b of bridgeChain(map, cn).bones) {
      const drawn = ownValue(a.drawn, b);
      if (drawn === undefined) continue;
      const target = sample(targets.get(b), i, `bone "${b}" target`);
      const delta = finite(target - drawn, `bone "${b}" frame ${i} angle from "${a.name}"`);
      max = Math.max(max, Math.abs(wrap(delta)));
    }
    return max;
  };
  const isTightSet = (a: AlternateSet, cn: string): boolean =>
    bridgeChain(map, cn).bones.some(b => {
      const turn = ownValue(a.turn, b);
      return turn !== undefined && finite(turn[1] - turn[0], `set "${a.name}" bone "${b}" turn width`) <= 10;
    });
  const cPick = new Map<string, Array<AlternateSet | null>>();
  for (const cn of chains) {
    const clamp = chainRow(cClamp, cn, g0, g1);
    const heldSet = heldSetFor(cn);
    const arr: Array<AlternateSet | null> = Array.from({ length: n }, () => null);
    for (let i = sw0.frames[0]; i <= sw0.frames[1]; i++) arr[i] = heldSet ?? set0;
    for (let i = sw1.frames[0]; i <= sw1.frames[1]; i++) arr[i] = heldSet ?? set1;
    if (heldSet !== null) {
      for (let i = g0; i <= g1; i++) {
        arr[i] = heldSet;
        clamp[i] = heldSet;
      }
      cPick.set(cn, arr);
      continue;
    }
    for (let i = g0; i <= g1; i++) {
      const d0 = distance(input, set0, cn, i);
      const d1 = distance(input, set1, cn, i);
      if (Math.min(d0, d1) <= opts.switchTolerance) arr[i] = d0 <= d1 ? set0 : set1;
    }
    for (let i = g0; i <= g1;) {
      const a = arr[i];
      let j = i;
      while (j + 1 <= g1 && arr[j + 1] === a) j++;
      const before = arr[i - 1] ?? null;
      const after = arr[j + 1] ?? null;
      if (before !== null && before === after && a !== before) {
        const gap = times[j + 1]! - times[i]!;
        if (gap < opts.switchMin - 1e-9) for (let k = i; k <= j; k++) arr[k] = before;
      }
      i = j + 1;
    }
    for (let i = g0; i <= g1;) {
      const a = arr[i];
      let j = i;
      while (j + 1 <= g1 && arr[j + 1] === a) j++;
      if (a !== null && i > g0 && j < g1 && times[j + 1]! - times[i]! < opts.switchMin - 1e-9) {
        for (let k = i; k <= j; k++) arr[k] = null;
      }
      i = j + 1;
    }
    const tight0 = isTightSet(set0, cn);
    const tight1 = isTightSet(set1, cn);
    if (tight0 && set0 !== set1 && g1 - g0 + 1 <= 10) {
      let i = g0;
      while (i <= g1 && rawChainMax(set0, cn, i) <= opts.switchTolerance + hyst) {
        clamp[i] = set0;
        i++;
      }
    }
    if (tight1 && set0 !== set1 && g1 - g0 + 1 <= 10) {
      let enter1 = g1 + 1;
      for (let i = g0; i <= g1; i++) {
        if (rawChainMax(set1, cn, i) <= opts.switchTolerance) {
          enter1 = i;
          break;
        }
      }
      for (let i = enter1; i <= g1; i++) clamp[i] = set1;
    }
    if (!tight0 && !tight1) {
      for (let i = g0; i <= g1; i++) {
        if (arr[i] !== null) clamp[i] = arr[i]!;
      }
    }
    cPick.set(cn, arr);
  }
  return { cPick, isTightSet };
}

/** Fill unclaimed frames by the nearer pose, then absorb short runs. */
export function fillBridgeGaps(gesture: GestureGap, input: BridgeInput, cPick: ChainPicks, group: readonly AlternateSet[], layer: { isFront: (a: AlternateSet) => boolean }): void {
  const { set0, set1, g0, g1, chains, heldSetFor } = gesture;
  const { map, times, opts } = input;
  checkGap(gesture, input);
  const nearerOf = (cn: string, i: number): AlternateSet => {
    const offsets = opts.handOffsets?.get(cn);
    if (set0 !== set1 && offsets !== undefined) {
      const ref = offsets[i];
      const label = `chain "${cn}" frame ${i} hand offset`;
      if (!Object.hasOwn(offsets, i) || !ref) refuseBridge(`${label} is missing; expected a point`);
      const k0 = keyHandOffset(set0, map, cn);
      const k1 = keyHandOffset(set1, map, cn);
      if (k0 !== null && k1 !== null) {
        const h0 = finite(Math.hypot(ref[0] - k0[0], ref[1] - k0[1]), `${label} distance to "${set0.name}"`);
        const h1 = finite(Math.hypot(ref[0] - k1[0], ref[1] - k1[1]), `${label} distance to "${set1.name}"`);
        return h0 <= h1 ? set0 : set1;
      }
    }
    return distance(input, set0, cn, i) <= distance(input, set1, cn, i) ? set0 : set1;
  };
  for (const cn of chains) {
    if (heldSetFor(cn) !== null) continue;
    const arr = chainRow(cPick, cn, g0, g1);
    const frontSets = group.filter((a) => layer.isFront(a) && a.chains.includes(cn) && a !== set0 && a !== set1);
    for (let i = g0; i <= g1; i++) {
      if (arr[i] !== null) continue;
      const claimedFront = frontSets.some(f => distance(input, f, cn, i) <= opts.switchTolerance);
      if (!claimedFront) arr[i] = nearerOf(cn, i);
    }
    for (let i = g0; i <= g1;) {
      const a = arr[i];
      let j = i;
      while (j + 1 <= g1 && arr[j + 1] === a) j++;
      const before = arr[i - 1] ?? null;
      const after = arr[j + 1] ?? null;
      const span = times[j + 1]! - times[i]!;
      if (span < opts.switchMin - 1e-9) {
        if (a === null && before !== null && after !== null) {
          for (let k = i; k <= j; k++) arr[k] = nearerOf(cn, k);
        } else if (before !== null && before === after && a !== before) {
          for (let k = i; k <= j; k++) arr[k] = before;
        }
      }
      i = j + 1;
    }
    for (let i = g0; i <= g1;) {
      const a = arr[i];
      let j = i;
      while (j + 1 <= g1 && arr[j + 1] === a) j++;
      const before = arr[i - 1] ?? null;
      const after = arr[j + 1] ?? null;
      if (before !== null && before === after && a !== before && times[j + 1]! - times[i]! < opts.switchMin - 1e-9) {
        for (let k = i; k <= j; k++) arr[k] = before;
      } else if (a !== null && i > g0 && j < g1 && times[j + 1]! - times[i]! < opts.switchMin - 1e-9) {
        const fill = before ?? after ?? null;
        for (let k = i; k <= j; k++) arr[k] = fill;
      }
      i = j + 1;
    }
  }
}
