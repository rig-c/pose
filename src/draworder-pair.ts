import { LIMBS, type Limb } from './depth.ts';
import { knownSetsOf, type JointMap, type Rest, type RigSets } from './map.ts';
import { DEPTH_SEGMENTS } from './pose.ts';

export type LegJoint = 'knee' | 'ankle';

export interface DrawOrderOffset {
  slot: string;
  offset: number;
}
/** One key as written into the animation (`t` half a frame before the frame it shows on, 0 on frame 0: rig-c/pose#325). */
export interface DrawOrderKey {
  t: number;
  offsets?: DrawOrderOffset[];
}
export interface DrawOrderPair {
  /** The map chain names standing for the two limbs (the first chain of each). */
  a: string;
  b: string;
  limbs: [Limb, Limb];
  /** Each limb's slots, in setup order. */
  slots: { a: string[]; b: string[] };
  keyed: boolean;
  /** #281's tie for the pair, px: depths closer than this hold the order before (null where a rest length is unread: no tie, equal depths only). */
  tie: number | null;
  /** #336: the joint the pair is ordered by, from the gait clean recorded (the tie then the joint's); absent, the limb mean (#304). */
  by?: LegJoint;
  /** Why the pair is not keyed. */
  why?: string;
  /** The slots of anything else drawn between the pair's slots, in setup order (#324: the line counts them first and cuts this list). */
  between?: string[];
}

interface Resolved {
  pair: DrawOrderPair;
  /** Setup index of every slot of the pair's run. */
  lo: number;
  hi: number;
  /** Offsets with `a` behind, and with `b` behind; empty = the setup order. */
  aBehind: DrawOrderOffset[];
  bBehind: DrawOrderOffset[];
}

/** The joints of a limb that name its chains: the middle and the end. */
function limbJoints(limb: Limb): string[] {
  const [upper, lower] = LIMBS[limb];
  return [DEPTH_SEGMENTS[upper][1], DEPTH_SEGMENTS[lower][1]];
}

/** The pair's run with `behind`'s slots first: each moved slot's offset from its setup index. */
function arrangement(order: readonly string[], lo: number, behind: readonly string[], front: readonly string[]): DrawOrderOffset[] {
  const placed = [...behind, ...front];
  const out: DrawOrderOffset[] = [];
  placed.forEach((slot, k) => {
    const offset = lo + k - order.indexOf(slot);
    if (offset !== 0) out.push({ slot, offset });
  });
  return out.sort((x, y) => order.indexOf(x.slot) - order.indexOf(y.slot));
}

export function resolvePair(pairLimbs: readonly [Limb, Limb], map: JointMap, rest: Rest, order: ReadonlyArray<{ name: string; bone: string }>, sets: RigSets | undefined): Resolved {
  const names = order.map((s) => s.name);
  const chainsOf = (limb: Limb) => map.chains.filter((c) => limbJoints(limb).some((j) => (c.joints as readonly string[]).includes(j)));
  const mapped = new Map(map.chains.flatMap((c) => c.bones.map((b) => [b, c.name] as const)));
  const [ca, cb] = [chainsOf(pairLimbs[0]), chainsOf(pairLimbs[1])];
  const pair: DrawOrderPair = { a: ca[0]?.name ?? pairLimbs[0], b: cb[0]?.name ?? pairLimbs[1], limbs: [pairLimbs[0], pairLimbs[1]], slots: { a: [], b: [] }, keyed: false, tie: null };
  const none = (why: string): Resolved => ({ pair: { ...pair, why }, lo: 0, hi: -1, aBehind: [], bBehind: [] });
  for (const [limb, cs] of [[pairLimbs[0], ca], [pairLimbs[1], cb]] as const) {
    if (cs.length === 0) return none(`no chain of the map names ${limbJoints(limb).join(' or ')} (the ${limb.replace('_', ' ')})`);
  }
  // The limb's bones: its chains' and every bone under them that no other chain maps.
  const bonesOf = (cs: typeof ca): Set<string> => {
    const own = new Set(cs.flatMap((c) => c.bones));
    const chainNames = new Set(cs.map((c) => c.name));
    const out = new Set(own);
    for (const [b] of rest) {
      if (out.has(b)) continue;
      const m = mapped.get(b);
      if (m !== undefined && !chainNames.has(m)) continue;
      for (let p = rest.get(b)?.parent ?? null; p !== null; p = rest.get(p)?.parent ?? null) {
        if (own.has(p)) {
          out.add(b);
          break;
        }
        const pm = mapped.get(p);
        if (pm !== undefined && !chainNames.has(pm)) break;
      }
    }
    return out;
  };
  const [ba, bb] = [bonesOf(ca), bonesOf(cb)];
  const slotsA = new Set(order.filter((s) => ba.has(s.bone)).map((s) => s.name));
  const slotsB = new Set(order.filter((s) => bb.has(s.bone)).map((s) => s.name));
  // An alternate set's slot on neither limb's bones goes with the limb whose chain the set depicts (one of the two).
  const known = knownSetsOf(map, sets);
  const [na, nb] = [new Set(ca.map((c) => c.name)), new Set(cb.map((c) => c.name))];
  for (const alt of map.alternates) {
    const depictsA = alt.chains.some((c) => na.has(c));
    const depictsB = alt.chains.some((c) => nb.has(c));
    if (depictsA === depictsB) continue;
    for (const slot of Object.keys(known.get(alt.name)?.slots ?? alt.slots)) {
      if (!names.includes(slot) || slotsA.has(slot) || slotsB.has(slot)) continue;
      (depictsA ? slotsA : slotsB).add(slot);
    }
  }
  const a = names.filter((n) => slotsA.has(n));
  const b = names.filter((n) => slotsB.has(n));
  pair.slots = { a, b };
  if (a.length === 0 || b.length === 0) return none(`${a.length === 0 ? pair.a : pair.b} has no slot (no slot on its bones or on a set depicting it)`);
  const idx = [...a, ...b].map((n) => names.indexOf(n)).sort((x, y) => x - y);
  const lo = idx[0]!;
  const hi = idx[idx.length - 1]!;
  // Partition (a ∪ b) into maximal contiguous setup-order runs (rig-c/pose#424):
  // when every contiguous run carries both limbs' slots, each run swaps in place without touching non-leg slots between runs.
  const runs: Array<[number, number]> = [];
  for (const i of idx) {
    const last = runs[runs.length - 1];
    if (last !== undefined && i === last[1] + 1) last[1] = i;
    else runs.push([i, i]);
  }
  const ras = runs.map(([rLo, rHi]) => names.slice(rLo, rHi + 1).filter((n) => slotsA.has(n)));
  const rbs = runs.map(([rLo, rHi]) => names.slice(rLo, rHi + 1).filter((n) => slotsB.has(n)));
  const between = names.slice(lo, hi + 1).filter((n) => !slotsA.has(n) && !slotsB.has(n));
  if (runs.some((_, m) => ras[m]!.length === 0 || rbs[m]!.length === 0)) {
    return { ...none(betweenWhy(between, between.length)), pair: { ...pair, why: betweenWhy(between, between.length), between } };
  }
  const arrangeRuns = (first: readonly string[][], second: readonly string[][]): DrawOrderOffset[] =>
    runs
      .flatMap(([rLo], m) => arrangement(names, rLo, first[m]!, second[m]!))
      .sort((x, y) => names.indexOf(x.slot) - names.indexOf(y.slot));
  return { pair: { ...pair, keyed: true }, lo, hi, aBehind: arrangeRuns(ras, rbs), bBehind: arrangeRuns(rbs, ras) };
}

/** The not-keyed reason for slots drawn between the pair: the count first, then the first `shown` of the list (#324). */
export function betweenWhy(between: readonly string[], shown: number): string {
  const tail = 'the setup order is not changed here';
  if (between.length === 1) return shown > 0 ? `1 slot: "${between[0]}" is drawn between them, and a swap would re-layer it (${tail})` : `1 slot is drawn between them (… +1 more), and a swap would re-layer it (${tail})`;
  const more = between.length - shown;
  const list = `${between.slice(0, shown).map((n) => `"${n}"`).join(', ')}${more > 0 ? `${shown > 0 ? ', ' : ''}… +${more} more` : ''}`;
  return `${between.length} slots are drawn between them (${list}), and a swap would re-layer them (${tail})`;
}
