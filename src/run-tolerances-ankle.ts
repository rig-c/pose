import type { Rest } from './map.ts';
import { isObject, Refusal, typeName } from './problems.ts';
import { SCALE_REDUCE } from './reduce.ts';
import type { retarget } from './retarget.ts';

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
  if (!Array.isArray(supports)) throw new Refusal([{ code: 'POSE_REDUCE', text: `--reduce-keep-planted support spans are ${typeName(supports)}; expected an array of spans` }]);
  const out = { r: new Set<number>(), l: new Set<number>() };
  for (let i = 0; i < supports.length; i++) {
    const { side, first, last } = supportSpan(supports, i);
    for (let frame = first; frame <= last; frame++) out[side].add(frame);
  }
  return out;
}

function supportSpan(supports: readonly unknown[], i: number): { side: 'r' | 'l'; first: number; last: number } {
  const refuse = (text: string): never => {
    throw new Refusal([{ code: 'POSE_REDUCE', text: `--reduce-keep-planted support span ${i} ${text}` }]);
  };
  if (!Object.hasOwn(supports, i)) return refuse('is missing; expected a span at each index');
  const span = supports[i];
  if (!isObject(span) || !Object.hasOwn(span, 'side') || !Object.hasOwn(span, 'frames')) {
    return refuse(`is ${typeName(span)}; expected an object with own "side" and "frames" fields`);
  }
  const { side, frames } = span;
  if (side !== 'r' && side !== 'l') return refuse(`has side ${typeName(side)}; expected "r" or "l"`);
  if (!Array.isArray(frames)) return refuse(`has "frames" of ${typeName(frames)}; expected [first, last]`);
  if (frames.length !== 2) return refuse(`has ${frames.length} frame endpoints; expected [first, last]`);
  if (!Object.hasOwn(frames, 0) || !Object.hasOwn(frames, 1)) return refuse('is missing an own frame endpoint; expected [first, last]');
  const [first, last]: unknown[] = frames;
  if (typeof first !== 'number' || typeof last !== 'number' || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0 || last < 0) {
    return refuse(`has endpoints [${typeName(first)}, ${typeName(last)}]; expected nonnegative safe integers`);
  }
  if (first > last) return refuse(`has endpoints [${first}, ${last}]; expected start ≤ end`);
  return { side, first, last };
}

/** rig-c/pose#283: the largest tolerance any bone from `ankle` up to the legs' top was reduced within. */
export function legTolerance(rest: Rest, r: ReturnType<typeof retarget>, ankle: string, tolOf: (bone: string) => number): number {
  const top = r.origin?.bone ?? null;
  let deg = tolOf(ankle);
  for (let b: string | null = rest.get(ankle)!.parent; b !== null && b !== top; b = rest.get(b)!.parent) deg = Math.max(deg, tolOf(b));
  return deg;
}

export function requireFiniteTolerance(bone: string, value: number, detail: string): number {
  if (!Number.isFinite(value)) {
    throw new Refusal([{ code: 'REDUCE_TOLERANCE', text: `bone "${bone}" has non-finite landing tolerance ${detail}` }]);
  }
  return value;
}

export function ankleLegRatio(rigLeg: Readonly<Record<'r' | 'l', number>> | null, side: 'r' | 'l' | null, u: number): number | null {
  if (side === null || rigLeg === null || !Number.isFinite(u) || !Number.isFinite(rigLeg[side]) || rigLeg[side] <= 0) return null;
  const q = u / rigLeg[side];
  return Number.isFinite(q) ? q : null;
}
