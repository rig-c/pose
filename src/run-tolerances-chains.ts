import type { JointMap, Rest } from './map.ts';
import { Problems, Refusal } from './problems.ts';

/**
 * rig-c/pose#283: the reduction's tolerance per bone. Every bone takes `tolerance`
 * but a bone of a chain `chains` names, which takes that chain's (the smallest,
 * when two named chains list it). A name the map has no chain for is refused by
 * name, beside the chains it has.
 */
export function reduceTolerances(map: JointMap, tolerance: number, chains: Record<string, number> | undefined, mapPath: string): (bone: string) => number {
  if (chains === undefined) return () => tolerance;
  const names = map.chains.map((c) => c.name);
  const missing = Object.keys(chains).filter((c) => !names.includes(c));
  if (missing.length > 0) throw new Refusal(missing.map((c) => ({ code: 'POSE_REDUCE', text: `--reduce names chain "${c}", which ${mapPath} does not have; its chains are ${names.map((x) => `"${x}"`).join(', ')}` })));
  const by = new Map<string, number>();
  for (const c of map.chains) {
    const t = Object.hasOwn(chains, c.name) ? chains[c.name] : undefined;
    if (t === undefined) continue;
    for (const b of c.bones) by.set(b, Math.min(by.get(b) ?? t, t));
  }
  return (bone) => by.get(bone) ?? tolerance;
}

/** rig-c/pose#320: a mapped bone held to the tolerance of a planted or aimed chain below it. */
export interface ReduceHeld {
  /** The held bone, and the map chain it is a bone of (null for a mapped bone no chain lists). */
  bone: string;
  chain: string | null;
  /** Its tolerance as --reduce gave it (the run's, or its own chain's), degrees. */
  from: number;
  /** The tolerance it is held to: the tightest planted or aimed chain --reduce names below it, degrees. */
  to: number;
  /**
   * Each such chain below it reduced within `to`, in the map's order: its name, what holds it (`ankle`: it carries
   * a planted ankle's landing; `aim`: the map aims it), its first bone, and the lever — that bone's origin's setup
   * distance from the held bone's origin, rig units.
   */
  for: Array<{ chain: string; by: 'ankle' | 'aim'; bone: string; lever: number }>;
}

/**
 * rig-c/pose#320: every mapped bone above a planted or aimed chain `chains`
 * names, whose own tolerance (`tolOf`) is looser than that chain's, held to it
 * — to the tightest such chain when several hang below it. A chain is planted
 * when it carries an ankle the landing check holds (`ankles`), aimed when the
 * map gives it an `aim` other than "x".
 *
 * The lever. A turn error θ on a bone turns everything under it rigidly: a
 * chain below has its first bone moved by θ·L (L = `lever`) and its aim turned
 * by θ. The reduction refits the chain against the turn (`target = dense −
 * e_above`), so the aim is the chain's own error, but not the move: the ankle
 * allowance (`footReduce`) sums every segment from the legs' top down — the
 * held bone's lever among them — times the leg's own degrees. θ·L ≤ θ_leg·L is
 * θ ≤ θ_leg whatever L is. An aimed chain is refitted, and on the trunk
 * smoothed (#116), against its parent's error as it stands: held to the
 * chain's degrees, that error never asks the chain to absorb more than its own
 * tolerance. A bent chain (an arm, a leg with no ankle check) has only its aim
 * checked, which the refit holds, so it holds nothing above it. Only a
 * per-chain entry can be tighter than a bone above it: with none, nothing is held.
 */
export function holdParents(map: JointMap, rest: Rest, mapped: ReadonlySet<string>, chains: Record<string, number>, tolOf: (bone: string) => number, ankles: readonly string[]): ReduceHeld[] {
  const held: ReduceHeld[] = [];
  for (const c of map.chains) {
    const t = Object.hasOwn(chains, c.name) ? chains[c.name] : undefined;
    const top = c.bones[0];
    const by = c.bones.some((b) => ankles.includes(b)) ? ('ankle' as const) : c.aim.some((x) => x !== 'x') ? ('aim' as const) : null;
    if (t === undefined || top === undefined || by === null || !rest.has(top)) continue;
    const at = rest.get(top)!;
    for (let p = at.parent; p !== null; p = rest.get(p)?.parent ?? null) {
      if (!mapped.has(p) || c.bones.includes(p) || !(tolOf(p) > t)) continue;
      const was = held.findIndex((h) => h.bone === p);
      if (was >= 0 && held[was]!.to < t) continue;
      const x = rest.get(p)!;
      const child = { chain: c.name, by, bone: top, lever: Number(Math.hypot(at.worldX - x.worldX, at.worldY - x.worldY).toPrecision(6)) };
      if (was >= 0 && held[was]!.to === t) held[was]!.for.push(child);
      else if (was >= 0) held[was] = { ...held[was]!, to: t, for: [child] };
      else held.push({ bone: p, chain: map.chains.find((m) => m.bones.includes(p))?.name ?? null, from: tolOf(p), to: t, for: [child] });
    }
  }
  // Only the winning chains reach the report and need a representable lever.
  const p = new Problems();
  for (const h of held) {
    for (const c of h.for) {
      if (!Number.isFinite(c.lever)) p.add('POSE_REDUCE', `bone "${h.bone}" held for chain "${c.chain}" — setup lever to bone "${c.bone}" is ${c.lever} units; expected a finite distance between their origins`);
    }
  }
  p.throwIfAny();
  return held;
}
