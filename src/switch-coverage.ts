import type { Switch, ArtRange, Uncovered } from './switch-types.ts';
import type { JointMap, RigSlots, Rest } from './map.ts';
import { descends } from './map.ts';
import { heldBySet } from './switch-selection.ts';
import { wrap } from './switch-angles.ts';
import { r3, r6 } from './switch-timing.ts';
import { median, runsOf } from './switch-report.ts';
import type { MeshFolds } from './rigc.ts';

/** Per chain, the frames on which a switch of a set depicting it shows: its art was painted for that pose. */
export function coveredChains(switches: readonly Switch[], n: number, chainHolds?: ReadonlyArray<{ set: string; chain: string; frames: [number, number] }>): Map<string, boolean[]> {
  const out = new Map<string, boolean[]>();
  const held = heldBySet(chainHolds);
  for (const sw of switches) {
    for (const c of sw.chains) {
      if (held.get(sw.set)?.has(c)) continue;
      if (!out.has(c)) out.set(c, Array.from({ length: n }, () => false));
      const row = out.get(c)!;
      for (let i = sw.frames[0]; i <= sw.frames[1]; i++) row[i] = true;
    }
  }
  for (const h of chainHolds ?? []) {
    if (!out.has(h.chain)) out.set(h.chain, Array.from({ length: n }, () => false));
    const row = out.get(h.chain)!;
    for (let i = h.frames[0]; i <= h.frames[1]; i++) row[i] = true;
  }
  return out;
}

/**
 * Degrees past a range that do not count: the writer rounds a rotate key to
 * 0.001°, and the rest angles come from rig-c's float32 model (≈ 1e-5° here),
 * so a key the pose puts exactly on a limit can read a hair past it.
 */
export const RANGE_SLACK = 0.001;

/** How far a value is past [min, max], degrees; 0 inside. */
export const overflow = (v: number, [min, max]: readonly [number, number]): number => (v > max ? v - max : v < min ? min - v : 0);

/**
 * The art turn of each switch, in place (`artTurn`), and the art-range demand:
 * inside a span, per bone with a `drawn` angle in the set and limits — the
 * set's `turn` for it, else its chain's `range` — every frame whose signed art
 * turn wrap(target − drawn) falls outside them, in runs merged across a gap of
 * `gap` frames. Measured on the targets as the pose asks them, before
 * `clampArt` holds the set's `turn` limits.
 */
export function measureArt(switches: Switch[], map: JointMap, targets: ReadonlyMap<string, readonly number[]>, endOf: (i: number) => number, times: readonly number[], gap: number): ArtRange[] {
  const out: ArtRange[] = [];
  for (const sw of switches) {
    const set = map.alternates.find((a) => a.name === sw.set)!;
    for (const [bone, drawn] of Object.entries(set.drawn)) {
      const target = targets.get(bone)!;
      const turns: number[] = [];
      for (let i = sw.frames[0]; i <= sw.frames[1]; i++) turns.push(wrap(target[i]! - drawn));
      const abs = turns.map(Math.abs);
      // A bone named "__proto__" must serialize like every other reading.
      Object.defineProperty(sw.artTurn, bone, {
        value: { max: r3(Math.max(...abs)), median: r3(median(abs)) },
        enumerable: true, configurable: true, writable: true,
      });
      const chain = map.chains.find((c) => c.bones.includes(bone))!;
      const clamped = Object.hasOwn(set.turn, bone);
      const limits = clamped ? set.turn[bone] : Object.hasOwn(chain.range, bone) ? chain.range[bone] : undefined;
      if (limits === undefined) continue;
      const flag = turns.map((t) => overflow(t, limits) > RANGE_SLACK);
      for (const [a, b] of runsOf(flag, gap)) {
        let worst = a;
        for (let k = a; k <= b; k++) if (overflow(turns[k]!, limits) > overflow(turns[worst]!, limits)) worst = k;
        const first = sw.frames[0] + a;
        const last = sw.frames[0] + b;
        out.push({ set: sw.set, chain: chain.name, bone, frames: [first, last], seconds: r6(endOf(last) - times[first]!), maxOverflow: r3(overflow(turns[worst]!, limits)), turn: r3(turns[worst]!), limits, clamped });
      }
    }
  }
  return out;
}

/** The frame nearest a time: the one whose half-frame-either-side window holds it, as the switch keys are placed. */
function nearestFrame(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid + 1]! <= t) lo = mid + 1;
    else if (times[mid]! >= t) hi = mid;
    else return t - times[mid]! < times[mid + 1]! - t ? mid : mid + 1;
  }
  return lo;
}

/**
 * The folds no switch covers: every fold time on which the slot still shows
 * the folding attachment. A fold of a slot's base mesh while a set (or
 * nothing) shows there is covered; a fold of the set's own mesh while it
 * shows is not.
 */
export function uncoveredFolds(meshes: readonly MeshFolds[], shown: ReadonlyMap<string, ReadonlyArray<string | null>>, times: readonly number[], slots: RigSlots, chainsOf: (slot: string, attachment: string) => string[]): Uncovered[] {
  const out: Uncovered[] = [];
  for (const m of meshes) {
    const row = shown.get(m.slot);
    const left = m.times.filter((t) => (row === undefined ? slots.get(m.slot)?.setup ?? null : row[nearestFrame(times, t)]) === m.attachment);
    if (left.length > 0) out.push({ slot: m.slot, attachment: m.attachment, chains: chainsOf(m.slot, m.attachment), times: left });
  }
  return out;
}

/**
 * The map's chains that move a set of bones: for each bone, the chain owning
 * it or its nearest mapped ancestor, keeping only the deepest (a chain another
 * listed chain hangs from is dropped — the arm, not the trunk it hangs from).
 */
export function chainsMoving(bones: readonly string[], rest: Rest, map: JointMap): string[] {
  const owner = new Map<string, string>();
  for (const c of map.chains) for (const b of c.bones) owner.set(b, c.name);
  const found = new Set<string>();
  for (const bone of bones) {
    for (let b: string | null = bone; b !== null; b = rest.get(b)?.parent ?? null) {
      const c = owner.get(b);
      if (c !== undefined) {
        found.add(c);
        break;
      }
    }
  }
  const chainOf = (name: string) => map.chains.find((c) => c.name === name)!;
  return map.chains
    .map((c) => c.name)
    .filter((x) => found.has(x))
    .filter((x) => ![...found].some((y) => y !== x && chainOf(x).bones.some((b) => descends(rest, chainOf(y).bones[0]!, b))));
}
