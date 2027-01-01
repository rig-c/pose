import type { RawBone } from '@rig-c/core/core';
import type { Feet } from './legs-support-model.ts';
import { pointAt } from './map-points.ts';
import type { Retarget } from './retarget-types.ts';
import { medianOf, rangeOf } from './verify-stats.ts';
import { boneAt, checkPoses, dense, refuse } from './verify-motion-checks.ts';

/**
 * The feet on the posed build (#43, #47), outside the jumps read off the
 * reference: the lowest ankle's vertical range, and per support span, the
 * supporting ankle's vertical range and horizontal drift — in world units and
 * in that side's leg length (the median, over the frames, of its thigh's origin
 * to its ankle).
 */
export interface FeetReading {
  legLength: { r: number; l: number };
  /** The lowest ankle's world y range over the frames outside jumps. */
  lowest: { range: number; legs: number; frames: number };
  /** Per support span: the supporting ankle's ranges outside jumps. */
  plants: Array<{ side: 'r' | 'l'; frames: [number, number]; vertical: number; horizontal: number; verticalLegs: number; horizontalLegs: number }>;
}

function checkSpan(span: [number, number], label: string, n: number): void {
  if (span?.length !== 2 || !Object.hasOwn(span, 0) || !Object.hasOwn(span, 1) ||
      !Number.isInteger(span[0]) || !Number.isInteger(span[1]) || span[0] < 0 || span[0] > span[1] || span[1] >= n) {
    refuse(`FEET ${label} has frames [${span}], expected an ordered pair in 0..${n - 1}`);
  }
}

/** Hand contacts can override support without changing the detected jumps. */
function jumpFrames(feet: Feet, n: number): Set<number> {
  dense(feet.jumps, 'FEET jumps');
  dense(feet.supports, 'FEET support spans');
  if (feet.support.length !== n) refuse(`FEET has ${feet.support.length} support samples for ${n} frames`);
  const jump = new Set<number>();
  for (const [k, span] of feet.jumps.entries()) {
    checkSpan(span, `jump ${k}`, n);
    for (let i = span[0]; i <= span[1]; i++) jump.add(i);
  }
  if (jump.size === n) refuse(`FEET has no frames outside jumps, expected at least one of ${n}`);
  const byFrame = new Array<'r' | 'l' | null>(n).fill(null);
  let next = 0;
  for (const [k, { side, frames }] of feet.supports.entries()) {
    checkSpan(frames, `support ${k}`, n);
    if (side !== 'r' && side !== 'l') refuse(`FEET support ${k} has side "${side}", expected r or l`);
    if (frames[0] < next) refuse(`FEET support ${k} starts at ${frames[0]}, expected frame ${next} or later`);
    next = frames[1] + 1;
    byFrame.fill(side, frames[0], next);
  }
  for (const [i, expected] of byFrame.entries()) {
    if (!Object.hasOwn(feet.support, i) || feet.support[i] !== expected) {
      refuse(`FEET frame ${i} has support ${feet.support[i]}, expected ${expected} from the spans`);
    }
  }
  return jump;
}

function spread(values: number[], unit: number, label: string) {
  const { range } = rangeOf(values);
  const legs = range / unit;
  if (!Number.isFinite(range) || !Number.isFinite(legs)) refuse(`FEET ${label} range ${range} over leg length ${unit} needs a finite range and ratio`);
  return { range, legs };
}

export function measureFeet(posed: Array<Map<string, RawBone>>, lengths: ReadonlyMap<string, number>, r: Retarget, legs: { r: { root: string; ankle: string }; l: { root: string; ankle: string } }): FeetReading | null {
  if (r.feet === null) return null;
  checkPoses(posed, 'FEET');
  const jump = jumpFrames(r.feet, posed.length);
  const read = (side: 'r' | 'l') => {
    const { root, ankle } = legs[side];
    const length = lengths.get(ankle);
    if (!Number.isFinite(length)) refuse(`FEET ankle "${ankle}" has length ${length}, expected a finite length`);
    const distances: number[] = [];
    const tips = posed.map((bones, i) => {
      const o = boneAt(bones, root, i);
      const a = pointAt(bones, lengths, `${ankle}:tip`);
      if (a === null) refuse(`FEET ankle "${ankle}" has no tip on frame ${i}, expected a posed bone`);
      const d = Math.hypot(a[0] - o.worldX, a[1] - o.worldY);
      if (!Number.isFinite(d)) refuse(`FEET "${root}" to "${ankle}:tip" frame ${i} has length ${d}, expected a finite distance`);
      distances.push(d);
      return a;
    });
    const median = medianOf(distances);
    if (!Number.isFinite(median) || median <= 0) refuse(`FEET side "${side}" has median leg length ${median}, expected a finite positive length`);
    return { tips, median };
  };
  const rLeg = read('r'), lLeg = read('l');
  const legLength = { r: rLeg.median, l: lLeg.median };
  const tips = { r: rLeg.tips, l: lLeg.tips };
  const ys: number[] = [];
  for (let i = 0; i < posed.length; i++) {
    if (!jump.has(i)) ys.push(Math.min(tips.r[i]![1], tips.l[i]![1]));
  }
  const sum = legLength.r + legLength.l;
  const mean = Number.isFinite(sum) ? sum / 2 : legLength.r / 2 + legLength.l / 2;
  const lowest = { ...spread(ys, mean, 'lowest ankle'), frames: ys.length };
  const plants = r.feet.supports.map(({ side, frames }) => {
    const span = tips[side].slice(frames[0], frames[1] + 1);
    const v = spread(span.map(a => a[1]), legLength[side], `side ${side} vertical [${frames}]`);
    const h = spread(span.map(a => a[0]), legLength[side], `side ${side} horizontal [${frames}]`);
    return { side, frames, vertical: v.range, horizontal: h.range, verticalLegs: v.legs, horizontalLegs: h.legs };
  });
  return { legLength, lowest, plants };
}
