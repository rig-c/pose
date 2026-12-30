import type { StanceLower, Side, StancePosed, StanceOver, Feet, BlendFrame } from './legs-model.ts';
import { STANCE_BOUNDS } from './legs-model.ts';
import type { Chain } from './map.ts';

/** The lower bound on frame i for side s: the leg's own (#95), or the default. */
export function lowerOf(lower: StanceLower | undefined, s: Side, i: number): number {
  return lower?.[s][i] ?? STANCE_BOUNDS[0];
}

/** The lowest lower bound per side over `frames`, where any is below the default (#95); null where none is. */
export function rangeUsed(lower: StanceLower | undefined, frames: ReadonlyArray<{ side: Side; frame: number }>): Partial<Record<Side, number>> | null {
  const out: Partial<Record<Side, number>> = {};
  for (const { side, frame } of frames) {
    const lo = lowerOf(lower, side, frame);
    if (lo < STANCE_BOUNDS[0]) out[side] = Math.min(out[side] ?? Infinity, lo);
  }
  return Object.keys(out).length === 0 ? null : out;
}

/**
 * Under `--stance` and `--leg-scale` (rig-c/pose#137), a free foot read `both`
 * (planted beside the supporting one within `tolerance`) whose posed ankle sits
 * above the floor (`ankle[free][1] > ankle[support][1]`) while neither the
 * whole leg (`lo >= STANCE_BOUNDS[0]`) nor its thigh (`s0 >= STANCE_BOUNDS[0]`)
 * is folded below `STANCE_BOUNDS[0]`, yet its shin was shortened below it
 * (`s1 < STANCE_BOUNDS[0]`), owes that shin shortening to a low knee / high
 * ankle split along a straight stance leg in the picture. Keeping the shortened
 * shin scale makes `--stance` multiply both thigh and shin by `needed`,
 * over-stretching the thigh (pushing the knee down), leaving the shin and foot
 * squashed, and exceeding `STANCE_BOUNDS[1]` so the free ankle floats off #85's
 * floor. Lifting the shin's scale to `min(1, s0)` before `stanceOf` reads
 * `needed` restores the straight leg's shin proportion first so the chain is
 * stretched only by the remaining gap.
 */
export function unshortenStanceShin(
  scales: Map<string, number[]>,
  legs: Record<Side, { chain: Chain; ankleBone: string }>,
  posed: (i: number) => StancePosed,
  lower?: StanceLower,
): (i: number, free?: Side) => StancePosed {
  const copied = new Set<string>();
  const ensureCopy = (b: string): number[] => {
    const cur = scales.get(b)!;
    if (copied.has(b)) return cur;
    const copy = [...cur];
    scales.set(b, copy);
    copied.add(b);
    return copy;
  };
  return (i: number, free?: Side): StancePosed => {
    const p = posed(i);
    if (free === undefined) return p;
    if (lowerOf(lower, free, i) < STANCE_BOUNDS[0]) return p;
    const support: Side = free === 'r' ? 'l' : 'r';
    const floor = p.ankle[support][1];
    const root = p.root[free][1];
    const a = p.ankle[free][1];
    if (!(root - a > 1e-9 && a > floor + 1e-9)) return p;
    const bones = legs[free].chain.bones;
    if (bones.length < 2) return p;
    const b0 = bones[0]!;
    const b1 = bones[bones.length - 1]!;
    const arr0 = scales.get(b0);
    const arr1 = scales.get(b1);
    if (arr0 === undefined || arr1 === undefined) return p;
    const s0 = arr0[i]!;
    const s1 = arr1[i]!;
    if (!(s0 >= STANCE_BOUNDS[0] && s1 < STANCE_BOUNDS[0])) return p;
    ensureCopy(b1)[i] = Math.min(1, s0);
    return posed(i);
  };
}

/** A supporting ankle already within this many world units of its anchor on a blend frame is left as it is: the landing check's origin tolerance (`verify.ts` ORIGIN_TOLERANCE). */
export const BLEND_HOLD_WITHIN = 0.01;

/** A run of blend frames on one supporting side whose leg was stretched. */
export interface BlendRun {
  side: Side;
  frames: [number, number];
  /** The smallest and largest stretch keyed (bounded). */
  k: { min: number; max: number };
  /** #95: the lowest lower bound on the run's frames, where the leg's own range set it below the default. */
  lower?: number;
}

export interface BlendHold {
  bounds: readonly [number, number];
  /** #95: per side, the lowest lower bound the leg's own range set on a blend frame, where any is below `bounds[0]`. */
  range?: Partial<Record<Side, number>>;
  runs: BlendRun[];
  /** Runs whose stretch needed a factor past the bounds: held at the bound, the remainder left to the blend. */
  over: StanceOver[];
  /** Per frame: the supporting side and the stretch keyed on it, or null. */
  stretch: Array<{ side: Side; k: number } | null>;
}

/**
 * #425: with the source driving a walk's hip height, every supporting leg
 * must reach the floor. Use the blend hold's geometry and existing bounds,
 * but keep this solve separate from the report's blend-only reading.
 */
export function holdSupportingFloor(feet: Pick<Feet, 'support'>, floor: number, posed: (i: number) => StancePosed, lower?: StanceLower): Pick<BlendHold, 'stretch' | 'over'> {
  const frames: BlendFrame[] = [];
  feet.support.forEach((side, frame) => {
    if (side !== null) frames.push({ frame, side, y: floor });
  });
  const held = holdBlend(frames, feet.support.length, posed, lower);
  return { stretch: held.stretch, over: held.over };
}

/**
 * The supporting foot does not leave the floor during a blend (rig-c/pose#85).
 * On a blend frame the hip is between the old derivation and the new, so the
 * supporting ankle is off the y its plant holds. Its leg is stretched along its
 * chain about the chain's root, as `--stance` stretches a free leg (`stanceOf`):
 * k = (root y − anchor y) / (root y − ankle y) on the posed rig (`posed`, world,
 * y up), held within `STANCE_BOUNDS` — its lower bound on the frame the leg's own
 * (`lower`, #95) as `stanceOf`'s; a frame past them is listed in `over`, and
 * the remainder stays with the blend. An ankle within `BLEND_HOLD_WITHIN` of the
 * anchor is not stretched.
 */
export function holdBlend(blends: readonly BlendFrame[], n: number, posed: (i: number) => StancePosed, lower?: StanceLower): BlendHold {
  const stretch: BlendHold['stretch'] = new Array(n).fill(null);
  const runs: BlendRun[] = [];
  const over: StanceOver[] = [];
  const held: Array<{ side: Side; frame: number }> = [];
  for (const b of blends) {
    const p = posed(b.frame);
    const root = p.root[b.side][1];
    const a = p.ankle[b.side][1];
    if (Math.abs(a - b.y) <= BLEND_HOLD_WITHIN) continue;
    held.push({ side: b.side, frame: b.frame });
    const ok = root - a > 1e-9 && root - b.y > 1e-9;
    const needed = ok ? (root - b.y) / (root - a) : null;
    const lo = lowerOf(lower, b.side, b.frame);
    const k = needed === null ? 1 : Math.min(Math.max(needed, lo), STANCE_BOUNDS[1]);
    const left = Math.abs(root - k * (root - a) - b.y);
    const bound = lo < STANCE_BOUNDS[0] ? { bound: [lo, STANCE_BOUNDS[1]] as [number, number] } : {};
    if (k !== 1) {
      stretch[b.frame] = { side: b.side, k };
      const last = runs[runs.length - 1];
      if (last !== undefined && last.side === b.side && last.frames[1] === b.frame - 1) {
        last.frames[1] = b.frame;
        last.k = { min: Math.min(last.k.min, k), max: Math.max(last.k.max, k) };
        if (lo < STANCE_BOUNDS[0]) last.lower = Math.min(last.lower ?? Infinity, lo);
      } else runs.push({ side: b.side, frames: [b.frame, b.frame], k: { min: k, max: k }, ...(lo < STANCE_BOUNDS[0] ? { lower: lo } : {}) });
    }
    if (needed !== null && needed >= lo && needed <= STANCE_BOUNDS[1]) continue;
    const o = over[over.length - 1];
    if (o !== undefined && o.side === b.side && o.frames[1] === b.frame - 1) {
      o.frames[1] = b.frame;
      const takes = o.needed !== null && (needed === null || Math.abs(needed - 1) > Math.abs(o.needed - 1));
      o.needed = o.needed === null || needed === null ? null : takes ? needed : o.needed;
      if (takes) {
        delete o.bound;
        Object.assign(o, bound);
      }
      o.left = Math.max(o.left, left);
    } else over.push({ side: b.side, frames: [b.frame, b.frame], needed, left, ...bound });
  }
  const range = rangeUsed(lower, held);
  return { bounds: STANCE_BOUNDS, ...(range === null ? {} : { range }), runs, over, stretch };
}
