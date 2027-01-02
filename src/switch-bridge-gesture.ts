import type { AlternateSet, Chain, JointMap, RigSlots } from './map.ts';
import { Refusal } from './problems.ts';
import { appendHolds, behindHolds } from './switch-holds.ts';
import type { groupLayering } from './switch-layering.ts';
import { wrap } from './switch-angles.ts';
import { median } from './switch-report.ts';
import { bridgeFrame, bridgePicks, fillBridgeGaps, ownValue } from './switch-bridge.ts';
import type { Switch, SwitchOptions } from './switch-types.ts';

export interface GestureBridgeContext {
  map: JointMap;
  targets: ReadonlyMap<string, readonly number[]>;
  times: readonly number[];
  slots: RigSlots;
  opts: SwitchOptions;
  byChain: Map<string, Map<string, number[]>>;
  distances: Map<string, number[]>;
  hyst: number;
  n: number;
  shown: Map<string, Array<string | null>>;
  markSet: (slot: string, i: number, setName: string) => void;
  chainHolds: Array<{ set: string; chain: string; frames: [number, number] }>;
}

function unwrapBridgeGap(
  switchingChains: readonly string[],
  chainByName: ReadonlyMap<string, Chain>,
  targets: ReadonlyMap<string, readonly number[]>,
  set0: AlternateSet,
  set1: AlternateSet,
  sw0: Switch,
  sw1: Switch,
  g0: number,
  g1: number,
  blocked: readonly boolean[],
): void {
  for (const cn of switchingChains) {
    const ch = chainByName.get(cn);
    if (!ch) continue;
    for (let bIdx = 0; bIdx < ch.bones.length; bIdx++) {
      const b = ch.bones[bIdx]!;
      const parentBone = bIdx > 0 ? ch.bones[bIdx - 1] : undefined;
      const tg = targets.get(b) as number[] | undefined;
      const parentTg = parentBone !== undefined ? targets.get(parentBone) : undefined;
      const d0World = ownValue(set0.drawn, b);
      const d1World = ownValue(set1.drawn, b);
      if (tg === undefined || d0World === undefined || d1World === undefined) continue;
      const pd0 = parentBone !== undefined ? ownValue(set0.drawn, parentBone) : undefined;
      const pd1 = parentBone !== undefined ? ownValue(set1.drawn, parentBone) : undefined;
      if (!Number.isFinite(d0World) || !Number.isFinite(d1World)) continue;
      if (pd0 !== undefined && !Number.isFinite(pd0)) continue;
      if (pd1 !== undefined && !Number.isFinite(pd1)) continue;
      if (parentTg !== undefined && (pd0 === undefined || pd1 === undefined)) continue;
      const i0 = sw0.frames[1];
      const i1 = sw1.frames[0];
      if (!Number.isInteger(i0) || !Number.isInteger(i1) || i0 < 0 || i1 < i0 || i1 >= tg.length) continue;
      if (parentTg !== undefined && i1 >= parentTg.length) continue;
      const jointAngle = (i: number): number => {
        if (parentTg === undefined) {
          const val = tg[i];
          if (val === undefined || !Number.isFinite(val)) {
            throw new Refusal([{ code: 'POSE_TARGET', text: `bone "${b}" frame ${i} has non-finite target ${val} during gesture bridge unwrap` }]);
          }
          return val;
        }
        const diff = tg[i]! - parentTg[i]!;
        if (!Number.isFinite(diff)) {
          throw new Refusal([{ code: 'POSE_TARGET', text: `bone "${b}" frame ${i} has non-finite local angle diff ${tg[i]} - ${parentTg[i]} during gesture bridge unwrap` }]);
        }
        return wrap(diff);
      };
      const d0 = pd0 !== undefined ? wrap(d0World - pd0) : d0World;
      const d1 = pd1 !== undefined ? wrap(d1World - pd1) : d1World;
      const startA = jointAngle(i0);
      const endA = jointAngle(i1);
      const unwrapped: number[] = [startA];
      for (let i = i0 + 1; i <= i1; i++) {
        unwrapped.push(unwrapped[unwrapped.length - 1]! + wrap(jointAngle(i) - jointAngle(i - 1)));
      }
      const totalTurn = unwrapped[unwrapped.length - 1]! - startA;
      if (!Number.isFinite(totalTurn)) {
        throw new Refusal([{ code: 'POSE_TARGET', text: `bone "${b}" unwrap total turn ${totalTurn} is non-finite` }]);
      }
      const shortTurn = wrap(endA - startA);
      let invertsBetween = false;
      for (let i = g0; i <= g1; i++) {
        const angle = jointAngle(i);
        if (Math.abs(wrap(angle - d0)) > 90 && Math.abs(wrap(angle - d1)) > 90) {
          invertsBetween = true;
          break;
        }
      }
      if (Math.abs(totalTurn) > 180 && Math.abs(totalTurn - shortTurn) > 1e-6 && invertsBetween && Math.abs(shortTurn) <= 150) {
        for (let i = g0; i <= g1; i++) {
          if (blocked[i]) continue;
          const p = (unwrapped[i - i0]! - startA) / totalTurn;
          const localA = wrap(startA + p * shortTurn);
          const next = parentTg !== undefined ? wrap(parentTg[i]! + localA) : localA;
          if (!Number.isFinite(next)) {
            throw new Refusal([{ code: 'POSE_TARGET', text: `bone "${b}" frame ${i} unwrapped to non-finite angle ${next}` }]);
          }
          tg[i] = next;
        }
      }
    }
  }
}

/**
 * #136/#139/#162/#180/#187: between two gesture sets, switch both arms on one frame t_switch
 * where the measured path crosses halfway between their drawn poses without dropping to the base arm,
 * and in a one-sided gesture set keep an arm whose wrist stays behind the torso on its previous behind set.
 */
export function bridgeGestureGroup(
  group: readonly AlternateSet[],
  layer: ReturnType<typeof groupLayering>,
  switches: readonly Switch[],
  bound: ReadonlyMap<string, readonly boolean[]>,
  touching: (group: readonly AlternateSet[]) => readonly AlternateSet[],
  ctx: GestureBridgeContext,
): void {
  const { map, targets, times, slots, opts, byChain, distances, hyst, n, shown, markSet, chainHolds } = ctx;
  const setByName = new Map<string, AlternateSet>();
  for (const a of group) setByName.set(a.name, a);
  const chainByName = new Map<string, Chain>();
  for (const c of map.chains) chainByName.set(c.name, c);
  const gSwitches = switches.filter((s) => setByName.has(s.set));
  const blocked: boolean[] = new Array<boolean>(n).fill(false);
  for (const b of touching(group)) {
    const mask = bound.get(b.name)!;
    for (let i = 0; i < n; i++) if (mask[i]) blocked[i] = true;
  }
  const cClamp = behindHolds(group, gSwitches, layer.isBehind, n);
  for (const s of layer.touched) {
    if (!shown.has(s)) shown.set(s, new Array<string | null>(n).fill(slots.get(s)!.setup));
  }
  const slotsByChain = new Map<string, string[]>();
  for (const [s, sc] of layer.slotChain) {
    let list = slotsByChain.get(sc);
    if (list === undefined) {
      list = [];
      slotsByChain.set(sc, list);
    }
    list.push(s);
  }
  const bridgeInput = { map, targets, times, opts, byChain, distances, hyst, n };
  // #187 Rule 3: in a one-sided gesture set, an arm whose wrist the scan places behind the torso keeps its previous behind-the-torso set and angles.
  const heldBehindOnSwitch = new Map<number, Set<string>>();
  for (let idx = 1; idx < gSwitches.length; idx++) {
    const sw = gSwitches[idx]!;
    const prevSw = gSwitches[idx - 1]!;
    const set = setByName.get(sw.set)!;
    const prevSet = setByName.get(prevSw.set)!;
    if (!layer.isBehind(prevSet) || set === prevSet || set.chains.length < 2) continue;
    const hasUpChain = set.chains.some((cn) => {
      const c = chainByName.get(cn);
      return c !== undefined && c.bones.some((b) => (ownValue(set.drawn, b) ?? -180) > 0);
    });
    if (!hasUpChain) continue;
    for (const cn of set.chains) {
      if (set.support?.includes(cn) === true) continue;
      const c = chainByName.get(cn);
      if (c === undefined || c.bones.length === 0) continue;
      const allDown = c.bones.every((b) => (ownValue(set.drawn, b) ?? 0) < 0);
      if (!allDown) continue;
      const keyNearPrev =
        c.bones.every((b) => {
          const curA = ownValue(set.drawn, b);
          const prevA = ownValue(prevSet.drawn, b);
          return curA !== undefined && prevA !== undefined && Number.isFinite(curA) && Number.isFinite(prevA) && Number.isFinite(curA - prevA);
        }) &&
        c.bones.reduce((s, b) => s + Math.abs(wrap(set.drawn[b]! - prevSet.drawn[b]!)), 0) / c.bones.length <= opts.switchTolerance;
      if (!keyNearPrev) continue;
      const ho = opts.handOffsets?.get(cn);
      if (ho === undefined) continue;
      const [f0, f1] = sw.frames;
      if (!Number.isInteger(f0) || !Number.isInteger(f1) || f0 < 0 || f1 < f0 || f1 >= ho.length) {
        throw new Refusal([{ code: 'SWITCH_REPORT', text: `set "${sw.set}" chain "${cn}" frames [${f0}, ${f1}] outside handOffsets [0, ${ho.length - 1}]` }]);
      }
      const ys: number[] = [];
      const xs: number[] = [];
      for (let i = f0; i <= f1; i++) {
        const pt = Object.hasOwn(ho, i) ? ho[i] : undefined;
        if (pt === undefined || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
          throw new Refusal([{ code: 'SWITCH_REPORT', text: `set "${sw.set}" chain "${cn}" frame ${i} has invalid handOffset ${pt}` }]);
        }
        xs.push(pt[0]);
        ys.push(pt[1]);
      }
      const medDy = median(ys);
      const medDx = median(xs);
      const isRight = /(?:^|_)r(?:_|$)/.test(cn);
      const inward = isRight ? medDx >= -0.05 : medDx <= 0.05;
      if (!(medDy > 0.5 && inward)) continue;
      let setHeld = heldBehindOnSwitch.get(idx);
      if (setHeld === undefined) {
        setHeld = new Set();
        heldBehindOnSwitch.set(idx, setHeld);
      }
      setHeld.add(cn);
      const cArr = cClamp.get(cn)!;
      const chainSlots = slotsByChain.get(cn) ?? [];
      for (let i = f0; i <= f1; i++) {
        if (blocked[i]) continue;
        cArr[i] = prevSet;
        for (const s of chainSlots) {
          if (shown.has(s)) { shown.get(s)![i] = ownValue(prevSet.slots, s) ?? null; markSet(s, i, prevSet.name); }
        }
      }
    }
  }
  const frontOthersCache = new WeakMap<AlternateSet, WeakMap<AlternateSet, AlternateSet[]>>();
  const frontOthers = (set0: AlternateSet, set1: AlternateSet): AlternateSet[] => {
    let inner = frontOthersCache.get(set0);
    if (inner === undefined) {
      inner = new WeakMap();
      frontOthersCache.set(set0, inner);
    }
    let cached = inner.get(set1);
    if (cached === undefined) {
      cached = group.filter((a) => layer.isFront(a) && a !== set0 && a !== set1);
      inner.set(set1, cached);
    }
    return cached;
  };
  for (let m = 0; m + 1 < gSwitches.length; m++) {
    const sw0 = gSwitches[m]!;
    const sw1 = gSwitches[m + 1]!;
    const set0 = setByName.get(sw0.set)!;
    const set1 = setByName.get(sw1.set)!;
    if (!layer.isBehind(set0) && !layer.isBehind(set1)) continue;
    const g0 = sw0.frames[1] + 1;
    const g1 = sw1.frames[0] - 1;
    if (g0 > g1) continue;
    const chains = [...new Set([...set0.chains, ...set1.chains])].filter((cn) => layer.isChainBehindBase(set0, cn) && layer.isChainBehindBase(set1, cn));
    if (chains.length === 0) continue;
    const heldOn0 = heldBehindOnSwitch.get(m);
    const heldOn1 = heldBehindOnSwitch.get(m + 1);
    const heldSetFor = (cn: string): AlternateSet | null => {
      if (heldOn1?.has(cn)) return set0;
      if (heldOn0?.has(cn) && m > 0 && set1 === setByName.get(gSwitches[m - 1]!.set)) return set1;
      return null;
    };
    const switchingChains = chains.filter((cn) => heldSetFor(cn) === null);
    for (const cn of chains) {
      if (!layer.isBehind(set0)) for (let i = sw0.frames[0]; i <= sw0.frames[1]; i++) cClamp.get(cn)![i] = set0;
      if (!layer.isBehind(set1)) for (let i = sw1.frames[0]; i <= sw1.frames[1]; i++) cClamp.get(cn)![i] = set1;
    }
    const gap = { set0, set1, g0, g1, chains, heldSetFor, cClamp };
    const { cPick, isTightSet } = bridgePicks(gap, bridgeInput, sw0, sw1);
    const bridgeDirect = set0 !== set1 && g1 - g0 + 1 <= 10;
    let tSwitch = g1 + 1;
    if (bridgeDirect && switchingChains.length > 0) {
      unwrapBridgeGap(switchingChains, chainByName, targets, set0, set1, sw0, sw1, g0, g1, blocked);
      tSwitch = bridgeFrame(gap, bridgeInput, switchingChains);
    }
    const syncBridgeClamp = (cn: string, i: number, picked: AlternateSet) => {
      if (isTightSet(picked, cn)) cClamp.get(cn)![i] = picked;
    };
    const anyHeldBehind = switchingChains.some((cn) => {
      const arr = cPick.get(cn)!;
      for (let i = g0; i <= g1; i++) if (arr[i] === null) return false;
      return true;
    });
    if (!anyHeldBehind) {
      const frontNear = frontOthers(set0, set1).some((a) => {
        const ds = distances.get(a.name)!;
        for (let i = g0; i <= g1; i++) if (ds[i]! <= opts.switchTolerance) return true;
        return false;
      });
      if (bridgeDirect) {
        for (const cn of switchingChains) {
          const arr = cPick.get(cn)!;
          for (let i = g0; i <= g1; i++) {
            const picked = i < tSwitch ? set0 : set1;
            arr[i] = picked;
            syncBridgeClamp(cn, i, picked);
          }
        }
      } else if (!frontNear) for (const cn of chains) for (let i = g0; i <= g1; i++) cPick.get(cn)![i] = set0;
    } else {
      fillBridgeGaps(gap, bridgeInput, cPick, group, layer);
      if (bridgeDirect) {
        for (const cn of switchingChains) {
          const arr = cPick.get(cn)!;
          for (let i = g0; i <= g1; i++) {
            const picked = i < tSwitch ? set0 : set1;
            arr[i] = picked;
            syncBridgeClamp(cn, i, picked);
          }
        }
      }
    }
    for (let i = g0; i <= g1; i++) {
      if (blocked[i]) continue;
      for (const [s, cn] of layer.slotChain) {
        const a = cPick.get(cn)?.[i] ?? null;
        if (a !== null) { shown.get(s)![i] = ownValue(a.slots, s) ?? null; markSet(s, i, a.name); }
      }
      if (layer.torsoSlot !== null && shown.has(layer.torsoSlot)) {
        const picked = (switchingChains.length > 0 ? switchingChains : chains).map((cn) => cPick.get(cn)![i]);
        if (picked.every((a) => a !== null)) { shown.get(layer.torsoSlot)![i] = ownValue(picked[0]!.slots, layer.torsoSlot) ?? slots.get(layer.torsoSlot)!.setup; markSet(layer.torsoSlot, i, picked[0]!.name); }
      }
    }
  }
  appendHolds(chainHolds, cClamp, blocked);
}
