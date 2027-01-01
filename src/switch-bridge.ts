import type { AlternateSet, JointMap } from './map.ts';
import type { Switch, SwitchOptions } from './switch-types.ts';
import { wrap } from './switch-angles.ts';
import { keyHandOffset } from './switch-groups.ts';

type ChainPicks = Map<string, Array<AlternateSet | null>>;

interface GestureGap {
  set0: AlternateSet;
  set1: AlternateSet;
  g0: number;
  g1: number;
  chains: readonly string[];
  heldSetFor: (cn: string) => AlternateSet | null;
  cClamp: ChainPicks;
}

interface BridgeInput {
  map: JointMap;
  targets: ReadonlyMap<string, readonly number[]>;
  times: readonly number[];
  opts: SwitchOptions;
  byChain: ReadonlyMap<string, ReadonlyMap<string, readonly number[]>>;
  distances: ReadonlyMap<string, readonly number[]>;
  hyst: number;
  n: number;
}

/** A missing drawing or slot is absent even when its name is inherited. */
export function ownValue<T>(record: Record<string, T>, name: string): T | undefined {
  return Object.hasOwn(record, name) ? record[name] : undefined;
}

/** Pick each chain's drawing across a gesture gap and extend its angle holds. */
export function bridgePicks(gesture: GestureGap, input: BridgeInput, sw0: Switch, sw1: Switch) {
  const { set0, set1, g0, g1, chains, heldSetFor, cClamp } = gesture;
  const { map, targets, times, opts, byChain, hyst, n } = input;
  const rawChainMax = (a: AlternateSet, cn: string, i: number): number => {
    const c = map.chains.find((x) => x.name === cn);
    if (c === undefined) return Infinity;
    return Math.max(...c.bones.map((b) => (ownValue(a.drawn, b) !== undefined ? Math.abs(wrap(targets.get(b)![i]! - a.drawn[b]!)) : 0)));
  };
  const isTightSet = (a: AlternateSet, cn: string): boolean => {
    const c = map.chains.find((x) => x.name === cn);
    return c !== undefined && c.bones.some((b) => Object.hasOwn(a.turn, b) && a.turn[b] !== undefined && a.turn[b]![1] - a.turn[b]![0] <= 10);
  };
  const cPick = new Map<string, Array<AlternateSet | null>>();
  for (const cn of chains) {
    const heldSet = heldSetFor(cn);
    const arr: Array<AlternateSet | null> = Array.from({ length: n }, () => null);
    for (let i = sw0.frames[0]; i <= sw0.frames[1]; i++) arr[i] = heldSet ?? set0;
    for (let i = sw1.frames[0]; i <= sw1.frames[1]; i++) arr[i] = heldSet ?? set1;
    if (heldSet !== null) {
      for (let i = g0; i <= g1; i++) {
        arr[i] = heldSet;
        cClamp.get(cn)![i] = heldSet;
      }
      cPick.set(cn, arr);
      continue;
    }
    const d0s = byChain.get(set0.name)?.get(cn);
    const d1s = byChain.get(set1.name)?.get(cn);
    for (let i = g0; i <= g1; i++) {
      const d0 = d0s?.[i] ?? Infinity;
      const d1 = d1s?.[i] ?? Infinity;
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
        cClamp.get(cn)![i] = set0;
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
      for (let i = enter1; i <= g1; i++) cClamp.get(cn)![i] = set1;
    }
    if (!tight0 && !tight1) {
      for (let i = g0; i <= g1; i++) {
        if (arr[i] !== null) cClamp.get(cn)![i] = arr[i]!;
      }
    }
    cPick.set(cn, arr);
  }
  return { cPick, isTightSet };
}

/** Find the shared crossing after the targets have been unwrapped in joint space. */
export function bridgeFrame(gesture: GestureGap, input: BridgeInput, switchingChains: readonly string[]): number {
  const { set0, set1, g0, g1, cClamp } = gesture;
  const { map, targets, opts, distances } = input;
  let tSwitch = g1 + 1;
  let clampEnd0 = g0 - 1;
  while (clampEnd0 + 1 <= g1 && switchingChains.every((cn) => cClamp.get(cn)![clampEnd0 + 1] === set0)) {
    clampEnd0++;
  }
  const effAngle = (b: string, i: number): number => {
    const raw = targets.get(b)![i]!;
    if (clampEnd0 >= g0 && i > clampEnd0) {
      const frac = opts.shortInfo?.fractions.get(b)?.[i] ?? 1;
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
  const measureBones = measureChains.flatMap((cn) => map.chains.find((c) => c.name === cn)?.bones ?? []);
  const rootBones = measureChains
    .map((cn) => map.chains.find((c) => c.name === cn)?.bones[0])
    .filter((b): b is string => b !== undefined && ownValue(set0.drawn, b) !== undefined && ownValue(set1.drawn, b) !== undefined);
  const pairs = measureBones.filter((b) => ownValue(set0.drawn, b) !== undefined && ownValue(set1.drawn, b) !== undefined);
  const span = pairs.length > 0
    ? pairs.reduce((s, b) => s + Math.abs(wrap(set1.drawn[b]! - set0.drawn[b]!)), 0) / pairs.length
    : 0;
  for (let i = Math.max(g0, clampEnd0 + 1); i <= g1; i++) {
    const d0 = pairs.length > 0
      ? pairs.reduce((s, b) => s + Math.abs(wrap(effAngle(b, i) - set0.drawn[b]!)), 0) / pairs.length
      : (distances.get(set0.name)?.[i] ?? Infinity);
    const d1 = pairs.length > 0
      ? pairs.reduce((s, b) => s + Math.abs(wrap(effAngle(b, i) - set1.drawn[b]!)), 0) / pairs.length
      : (distances.get(set1.name)?.[i] ?? Infinity);
    const rootsCrossed =
      switchingChains.length === 1 ||
      rootBones.length === 0 ||
      rootBones.every((b) => Math.abs(wrap(effAngle(b, i) - set1.drawn[b]!)) <= Math.abs(wrap(effAngle(b, i) - set0.drawn[b]!)));
    if ((d1 <= d0 || (span > 1e-6 && d0 >= 0.5 * span)) && rootsCrossed) {
      tSwitch = i;
      break;
    }
  }
  return tSwitch;
}

/** Fill unclaimed frames by the nearer pose, then absorb short runs. */
export function fillBridgeGaps(gesture: GestureGap, input: BridgeInput, cPick: ChainPicks, group: readonly AlternateSet[], layer: { isFront: (a: AlternateSet) => boolean }): void {
  const { set0, set1, g0, g1, chains, heldSetFor } = gesture;
  const { map, times, opts, byChain } = input;
  const nearerOf = (cn: string, i: number, d0: number, d1: number): AlternateSet => {
    if (set0 !== set1) {
      const ref = opts.handOffsets?.get(cn)?.[i];
      const k0 = keyHandOffset(set0, map, cn);
      const k1 = keyHandOffset(set1, map, cn);
      if (ref !== undefined && k0 !== null && k1 !== null) {
        const h0 = Math.hypot(ref[0] - k0[0], ref[1] - k0[1]);
        const h1 = Math.hypot(ref[0] - k1[0], ref[1] - k1[1]);
        return h0 <= h1 ? set0 : set1;
      }
    }
    return d0 <= d1 ? set0 : set1;
  };
  for (const cn of chains) {
    if (heldSetFor(cn) !== null) continue;
    const arr = cPick.get(cn)!;
    const frontSets = group.filter((a) => layer.isFront(a) && a.chains.includes(cn) && a !== set0 && a !== set1);
    const d0s = byChain.get(set0.name)?.get(cn);
    const d1s = byChain.get(set1.name)?.get(cn);
    for (let i = g0; i <= g1; i++) {
      if (arr[i] !== null) continue;
      const claimedFront = frontSets.some((f) => (byChain.get(f.name)?.get(cn)?.[i] ?? Infinity) <= opts.switchTolerance);
      if (!claimedFront) {
        const d0 = d0s?.[i] ?? Infinity;
        const d1 = d1s?.[i] ?? Infinity;
        arr[i] = nearerOf(cn, i, d0, d1);
      }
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
          for (let k = i; k <= j; k++) {
            const d0 = d0s?.[k] ?? Infinity;
            const d1 = d1s?.[k] ?? Infinity;
            arr[k] = nearerOf(cn, k, d0, d1);
          }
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
