import type { JointMap, Rest } from './map.ts';
import { Refusal } from './problems.ts';
import { SCALE_REDUCE, type Reduced, type ReduceRow } from './reduce.ts';
import type { retarget } from './retarget.ts';
import type { RetargetArgs } from './run-types.ts';

/**
 * How far `--reduce` may move an ankle (the tip of `ankle`), world units (#94):
 * the hip's tolerance when its translate is reduced, plus every segment from
 * the legs' top down to the ankle — each bone's setup offset from its parent,
 * and the ankle bone's length — times the largest scale asked of any bone, each
 * turned by at most the angle tolerance (a vector of length ℓ turned by θ moves
 * its end ≤ ℓ·θ) and lengthened by at most `SCALE_REDUCE`. Every reduced bone's
 * world aim is within the angle tolerance of its dense one, top-down, so the
 * segments' errors are each bounded and the sum bounds the ankle's.
 */
export function footReduce(rest: Rest, r: ReturnType<typeof retarget>, ankle: string, tolerance: number, hipTolerance: number | undefined, tolOf?: (bone: string) => number): number {
  const top = r.origin?.bone ?? null;
  let sMax = 1;
  for (const s of r.scales.values()) for (const v of s) sMax = Math.max(sMax, v);
  const a = rest.get(ankle)!;
  let lever = a.length * Math.hypot(a.a, a.c);
  for (let b: string | null = ankle; b !== null && b !== top; b = rest.get(b)!.parent) {
    const x = rest.get(b)!;
    const p = x.parent === null ? null : rest.get(x.parent)!;
    if (p === null) break;
    lever += Math.hypot(x.worldX - p.worldX, x.worldY - p.worldY);
  }
  const deg = tolOf === undefined ? tolerance : legTolerance(rest, r, ankle, tolOf);
  return (hipTolerance ?? 0) + lever * sMax * ((deg * Math.PI) / 180 + SCALE_REDUCE);
}

/** rig-c/pose#240: how far --reduce may leave one ankle off the dense run's, as the landing check applies it. */
export interface AnkleDrift {
  /** The ankle point, as its LAND line names it (`<bone>:tip`). */
  bone: string;
  side: 'r' | 'l' | null;
  /** The plant's own tolerance (without --reduce). */
  plant: number;
  /** `footReduce`: the most the reduced bones above it may move it. */
  reduce: number;
  /** plant + reduce, world units — the LAND line's tolerance. */
  units: number;
  /** `units` in that side's rig leg at setup (thigh origin → ankle); null without both legs. */
  legLengths: number | null;
  /**
   * With --reduce-keep-planted (#251): the allowance on the frames its side supports, kept dense —
   * the plant's plus the hip's --reduce-hip (`reduce`, 0 without it); null when its side never supports.
   * Absent without the flag.
   */
  support?: { reduce: number; units: number; legLengths: number | null } | null;
  /** rig-c/pose#283: under a per-chain --reduce, the largest tolerance a bone from the hip down to it was reduced within (degrees). */
  legTolerance?: number;
}

/** #251: each side's support frames, from the spans --plant-feet read. */
export function supportFrames(supports: ReadonlyArray<{ side: 'r' | 'l'; frames: [number, number] }>): Record<'r' | 'l', Set<number>> {
  const out = { r: new Set<number>(), l: new Set<number>() };
  for (const s of supports) for (let i = s.frames[0]; i <= s.frames[1]; i++) out[s.side].add(i);
  return out;
}

/** The drift line: the allowance on one frame, and what it lets a planted ankle slide between two. */
export function ankleDriftLine(d: AnkleDrift): string {
  function finite(value: number, field: string, frames: 1 | 2 = 1): number {
    const total = value * frames;
    if (!Number.isFinite(total)) {
      const found = frames === 2 ? `between two frames would be twice ${value}` : `is ${value}`;
      throw new Refusal([{ code: 'POSE_REDUCE', text: `bone "${d.bone}" — ankle drift ${field} ${found}; --reduce requires a finite allowance` }]);
    }
    return total;
  }
  function figure(input: number, field: string, frames: 1 | 2 = 1): string {
    const value = finite(input, field, frames);
    const rounded = value.toPrecision(3);
    // At the upper limit even rounding a finite value can produce 1.80e+308.
    return Number.isFinite(Number(rounded)) ? rounded : String(value);
  }
  function allowance(row: Pick<AnkleDrift, 'units' | 'legLengths'>, frames: 1 | 2): string {
    // Both readings already cover one frame. Scaling by units and dividing back can overflow or divide by zero.
    const prefix = row === d.support ? 'on support in ' : 'in ';
    const units = figure(row.units, prefix + 'units', frames);
    const legs = row.legLengths === null ? '' : ` = ${figure(row.legLengths, prefix + 'leg lengths', frames)} leg lengths`;
    return `${units} units${legs}`;
  }
  const chainDeg = d.legTolerance === undefined ? undefined : finite(d.legTolerance, 'leg tolerance in degrees');
  const plant = figure(d.plant, 'plant tolerance');
  const line = `ankle drift allowed: bone "${d.bone}" ${allowance(d, 1)} on any one frame (plant ${plant} + reduce ${figure(d.reduce, 'reduction allowance')}); between two frames up to ${allowance(d, 2)}`;
  if (d.support === undefined) return `${line} — ${chainDeg === undefined ? 'a tighter slide bar needs a smaller --reduce' : `its leg reduced within ${chainDeg}° (--reduce <deg>,<chain>=<deg>); a tighter slide bar needs a smaller one on its chain`}`;
  if (d.support === null) return `${line}; its side never supports, so --reduce-keep-planted keeps no frame of it`;
  const s = d.support;
  return `${line} off its support frames; on them, kept dense (--reduce-keep-planted), ${allowance(s, 1)} (plant ${plant} + hip ${figure(s.reduce, 'support hip allowance')}), between two frames of a support span up to ${allowance(s, 2)}`;
}

/** rig-c/pose#283: the largest tolerance any bone from `ankle` up to the legs' top was reduced within. */
export function legTolerance(rest: Rest, r: ReturnType<typeof retarget>, ankle: string, tolOf: (bone: string) => number): number {
  const top = r.origin?.bone ?? null;
  let deg = tolOf(ankle);
  for (let b: string | null = rest.get(ankle)!.parent; b !== null && b !== top; b = rest.get(b)!.parent) deg = Math.max(deg, tolOf(b));
  return deg;
}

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
  return held;
}

/** rig-c/pose#320: the REDUCE line naming a held bone, the chains it was held for, and why. */
export function heldLine(h: ReduceHeld): string {
  const below = h.for.map((c) => `chain "${c.chain}" (${c.by === 'ankle' ? 'a planted ankle' : 'aimed'}; L = ${c.lever} units to bone "${c.bone}")`).join(', ');
  const why = [
    ...(h.for.some((c) => c.by === 'ankle') ? ['the ankle allowance counts L at the leg\'s own degrees'] : []),
    ...(h.for.some((c) => c.by === 'aim') ? ['an aimed chain refits against its parent\'s error within its own'] : []),
  ].join(' and ');
  return `held: bone "${h.bone}"${h.chain === null ? '' : ` (chain "${h.chain}")`} reduced within ${h.to}°, not ${h.from}° — for ${below} below it, reduced within ${h.to}°: a turn error θ on bone "${h.bone}" moves a chain below it by θ·L and turns it by θ, and ${why}, so θ ≤ ${h.to}°`;
}

/** rig-c/pose#320: the REDUCE line for a trunk smoothing (#116) not kept. */
export function unsmoothedLine(u: { root: string; bone: string; worst: number; tolerance: number }): string {
  return `smoothing (rig-c/pose#116) from bone "${u.root}" down not kept: it left bone "${u.bone}" at ${u.worst.toPrecision(3)}°, past its ${u.tolerance}°; the fitted keys stand, each within its tolerance`;
}

/** rig-c/pose#283: the per-chain tolerances as the run and REDUCE lines print them; empty without. */
export function chainsText(chains: Record<string, number> | undefined): string {
  if (chains === undefined) return '';
  return ` (${Object.entries(chains).map(([c, t]) => `chain "${c}" ${t}°`).join(', ')})`;
}

export function describeReduction(
  a: RetargetArgs, r: ReturnType<typeof retarget>, reduced: Reduced,
  held: readonly ReduceHeld[], reduceOf: (bone: string) => number, say: (line: string) => void,
) {
  for (const row of reduced.rows) {
    const [who, track, what, unit] = row.kind === 'angle' ? ['bone', 'rotate', 'aim', '°'] : row.kind === 'origin' ? ['hip', 'translate', 'origin', ' units'] : ['bone', 'scalex', 'scale', ' of its setup length'];
    const hold = held.find((h) => h.bone === row.bone && row.kind === 'angle');
    const own = row.kind === 'angle' && reduceOf(row.bone) !== a.reduce ? (hold === undefined ? ` — within its chain's ${reduceOf(row.bone)}°` : ` — held to ${hold.to}° for ${hold.for.map((c) => `chain "${c.chain}"`).join(', ')} below it`) : '';
    say(`  REDUCE ${who} "${row.bone}" ${track}: ${row.before} → ${row.after} key(s); worst ${what} error ${row.worst.toPrecision(3)}${unit} at frame ${row.frame} (t=${r.times[row.frame]!.toFixed(3)}s)${own}`);
  }
  for (const u of reduced.unsmoothed ?? []) say(`  REDUCE ${unsmoothedLine(u)}`);
  const sum = (kind: ReduceRow['kind'], k: 'before' | 'after') => reduced.rows.filter((x) => x.kind === kind).reduce((t, x) => t + x[k], 0);
  const scales = reduced.rows.some((x) => x.kind === 'scale') ? `; scalex keys ${sum('scale', 'before')} → ${sum('scale', 'after')} within ${SCALE_REDUCE} of the setup length` : '';
  say(`  REDUCE rotate keys ${sum('angle', 'before')} → ${sum('angle', 'after')} (${(sum('angle', 'before') / sum('angle', 'after')).toFixed(2)}×) within ${a.reduce}°${chainsText(a.reduceChains)}${scales}${a.reduceHip === undefined ? '; the hip stays dense (no --reduce-hip)' : ''}`);
}
