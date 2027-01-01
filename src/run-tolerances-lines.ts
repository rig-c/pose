import { Refusal } from './problems.ts';
import { SCALE_REDUCE, type Reduced, type ReduceRow } from './reduce.ts';
import type { retarget } from './retarget.ts';
import type { AnkleDrift } from './run-tolerances-ankle.ts';
import type { ReduceHeld } from './run-tolerances-chains.ts';
import type { RetargetArgs } from './run-types.ts';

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
