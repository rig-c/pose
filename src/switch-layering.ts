import type { AlternateSet, JointMap, RigSlots } from './map.ts';

/**
 * How a competing group's slots sit against the torso in the rig's draw order
 * (`slots` is in draw order, back to front, #136): which slot is the never-hidden
 * torso slot (when the group touches or sits beside one), which sets draw their
 * limb slots behind it vs in front of it, whether the base setup slots sit in
 * front of it, and which chain owns each non-torso slot.
 */
export function slotLayout(group: readonly AlternateSet[], map: JointMap, slots: RigSlots) {
  const rank = new Map([...slots.keys()].map((s, i) => [s, i]));
  const touched = [...new Set(group.flatMap((a) => [...Object.keys(a.slots), ...a.hides]))].filter((s) => rank.has(s));
  const hiddenSetup = touched.filter((s) => slots.get(s)!.setup !== null && group.some((a) => a.hides.includes(s)));
  const extra = touched.filter((s) => slots.get(s)!.setup === null);
  const torsoSlot = touched.find((s) => slots.get(s)!.setup !== null && !group.some((a) => a.hides.includes(s))) ?? null;
  let torsoRank: number | null = torsoSlot !== null ? rank.get(torsoSlot)! : null;
  if (torsoRank === null && hiddenSetup.length > 0 && extra.length > 0) {
    const minFront = Math.min(...hiddenSetup.map((s) => rank.get(s)!));
    const maxBack = Math.max(...extra.filter((s) => rank.get(s)! < minFront).map((s) => rank.get(s)!));
    if (Number.isFinite(maxBack)) {
      const between = [...slots.keys()].find((s) => !touched.includes(s) && slots.get(s)!.setup !== null && rank.get(s)! > maxBack && rank.get(s)! < minFront);
      torsoRank = between !== undefined ? rank.get(between)! : minFront - 0.5;
    }
  }
  const limbSlotsOf = (a: AlternateSet) => Object.keys(a.slots).filter((s) => s !== torsoSlot && rank.has(s));
  const isBehind = (a: AlternateSet): boolean => {
    if (torsoRank === null) return false;
    const ls = limbSlotsOf(a);
    return ls.length > 0 && ls.every((s) => rank.get(s)! < torsoRank) && a.hides.some((h) => (rank.get(h) ?? -1) > torsoRank);
  };
  const isFront = (a: AlternateSet): boolean => {
    if (torsoRank === null) return false;
    const ls = limbSlotsOf(a);
    return ls.length > 0 && ls.every((s) => rank.get(s)! > torsoRank);
  };
  const baseInFront = torsoRank !== null && hiddenSetup.length > 0 && hiddenSetup.every((s) => rank.get(s)! > torsoRank);
  const groupChains = [...new Set(group.flatMap((a) => a.chains))];
  const boneOwner = new Map<string, string>();
  for (const cn of groupChains) for (const b of map.chains.find((c) => c.name === cn)!.bones) boneOwner.set(b, cn);
  const slotChain = new Map<string, string>();
  for (const s of touched) {
    if (s === torsoSlot) continue;
    const b = slots.get(s)?.bone;
    if (b !== undefined && boneOwner.has(b)) {
      slotChain.set(s, boneOwner.get(b)!);
      continue;
    }
    const side = /(?:^|_)([rl])(?:_|$)/.exec(s)?.[1];
    const bySide = side === undefined ? undefined : groupChains.find((c) => new RegExp(`(?:^|_)${side}(?:_|$)`).test(c));
    if (bySide !== undefined) slotChain.set(s, bySide);
    else if (groupChains.length === 1) slotChain.set(s, groupChains[0]!);
  }
  return { rank, hiddenSetup, boneOwner, torsoSlot, torsoRank, touched, isBehind, isFront, baseInFront, slotChain };
}

/**
 * Layering query for a competing group, including `isChainBehindBase` (#136/#187)
 * with setup-slot metadata cached per chain so hot loops avoid repeated filtering.
 */
export function groupLayering(group: readonly AlternateSet[], map: JointMap, slots: RigSlots) {
  const { rank, hiddenSetup, boneOwner, torsoSlot, torsoRank, touched, isBehind, isFront, baseInFront, slotChain } = slotLayout(group, map, slots);
  const setupByChain = new Map<string, { setupSlots: string[]; minRefRank: number }>();
  for (const s of hiddenSetup) {
    if (slots.get(s)?.bone === torsoSlot) continue;
    const cn = slotChain.get(s);
    if (cn === undefined) continue;
    let entry = setupByChain.get(cn);
    if (entry === undefined) {
      entry = { setupSlots: [], minRefRank: Infinity };
      setupByChain.set(cn, entry);
    }
    entry.setupSlots.push(s);
  }
  for (const entry of setupByChain.values()) {
    const boneSetup = entry.setupSlots.filter((s) => boneOwner.has(slots.get(s)?.bone ?? ''));
    const refSetup = boneSetup.length > 0 ? boneSetup : entry.setupSlots;
    entry.minRefRank = Math.min(...refSetup.map((s) => rank.get(s)!));
  }
  const setChainMaxRank = new WeakMap<AlternateSet, Map<string, number>>();
  const maxRankFor = (a: AlternateSet, cn: string): number => {
    let byChain = setChainMaxRank.get(a);
    if (byChain === undefined) {
      byChain = new Map<string, number>();
      for (const s of Object.keys(a.slots)) {
        const sc = slotChain.get(s);
        const r = rank.get(s);
        if (sc === undefined || r === undefined) continue;
        const prev = byChain.get(sc);
        if (prev === undefined || r > prev) byChain.set(sc, r);
      }
      setChainMaxRank.set(a, byChain);
    }
    return byChain.get(cn) ?? -Infinity;
  };
  const isChainBehindBase = (a: AlternateSet, cn: string): boolean => {
    if (!a.chains.includes(cn)) return false;
    if (isBehind(a)) return true;
    const entry = setupByChain.get(cn);
    if (entry === undefined) return false;
    const { setupSlots, minRefRank } = entry;
    const maxSetRank = maxRankFor(a, cn);
    if (setupSlots.length === 0 || maxSetRank === -Infinity) return false;
    if (setupSlots.every((s) => Object.hasOwn(a.slots, s))) {
      if (setupSlots.every((s) => a.slots[s] !== undefined && a.slots[s] !== slots.get(s)?.setup)) return true;
    }
    return setupSlots.every((s) => a.hides.includes(s)) && maxSetRank < minRefRank;
  };
  return { torsoSlot, torsoRank, touched, isBehind, isFront, isChainBehindBase, baseInFront, slotChain };
}
