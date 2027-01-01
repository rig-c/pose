import { type Feet, type Leg, type Side, type Stance, freeAnkleShiftOf, percentile, shiftOver, SIDES, STRAIGHT_PERCENTILE } from './legs.ts';
import { sideRuns, trackedSides } from './legs-support-runs.ts';
import { Refusal } from './problems.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { LegMeasurements } from './retarget-legs.ts';
import type { Pt } from './retarget-types.ts';

export function legProblem(text: string): never {
  throw new Refusal([{ code: 'LEGS_MAP', text }]);
}

export function worldPoint(origin: Pt, offset: Pt, bone: string, frame: number): Pt {
  const x = origin?.[0] + offset?.[0], y = origin?.[1] + offset?.[1];
  if (!Number.isFinite(x) || !Number.isFinite(y)) legProblem(`bone "${bone}" frame ${frame} lands at [${x}, ${y}]; need a finite world position`);
  return [x, y];
}

/** Measure before planting: percentile deliberately filters nonfinite samples, but here every frame is required. */
export function legLengths({ rest, series, n }: RetargetInput, { legs, feet }: LegMeasurements) {
  const setup = ({ chain, ankleBone }: Leg): number => {
    const o = rest.get(chain.bones[0]!);
    const e = rest.get(ankleBone);
    if (!o || !e) legProblem(`chain "${chain.name}" needs "${chain.bones[0]}" and "${ankleBone}" in the rest pose`);
    const d = Math.hypot(e.worldX + e.a * e.length - o.worldX, e.worldY + e.c * e.length - o.worldY);
    if (!Number.isFinite(d)) legProblem(`bone "${ankleBone}" has setup leg length ${d}; need a finite length`);
    return d;
  };
  const straight = (s: Side): number => {
    const hip = series.get(`${s}_hip`), ankle = series.get(`${s}_ankle`);
    const lengths: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = ankle?.[i], h = hip?.[i];
      const d = a && h ? Math.hypot(a[0] - h[0], a[1] - h[1]) : undefined;
      if (d === undefined || !Number.isFinite(d)) legProblem(`side "${s}" frame ${i} hip-to-ankle length is ${d}; need a finite length`);
      lengths.push(d);
    }
    return percentile(lengths, STRAIGHT_PERCENTILE);
  };
  return {
    rigLeg: legs !== null && 'legs' in legs ? { r: setup(legs.legs.r), l: setup(legs.legs.l) } : null,
    legStraight: feet === null ? null : { r: straight('r'), l: straight('l') },
  };
}

/** A null support is a flight. A skipped frame has no such meaning. */
export function checkFeet({ feet, legScale, scales }: LegMeasurements, n: number): void {
  const checkScales = (bone: string, key: string, values: number[]) => {
    if (values.length !== n) legProblem(`bone "${bone}" ${key} has ${values.length} frames; need ${n}`);
    const i = values.findIndex((v, index) => !Object.hasOwn(values, index) || !Number.isFinite(v));
    if (i !== -1) legProblem(`bone "${bone}" ${key} frame ${i} is ${values[i]}; need a finite scale`);
  };
  for (const row of legScale) {
    if (!row || !scales.has(row.bone)) legProblem(`leg scale for "${row?.bone}" needs a keyed track`);
    for (const key of ['asked', 'picture', 'scale'] as const) checkScales(row.bone, key, row[key]);
  }
  for (const [bone, values] of scales) checkScales(bone, 'keyed scale', values);
  if (feet === null) return;
  if (feet.support.length !== n) legProblem(`support has ${feet.support.length} frames; need ${n}`);
  for (let i = 0; i < n; i++) {
    const s = feet.support[i];
    if (s !== null && !SIDES.includes(s)) legProblem(`support at frame ${i} is ${s}; need r, l or null`);
  }
  const expected = sideRuns(feet.support);
  for (let i = 0; i < Math.max(expected.length, feet.supports.length); i++) {
    const have = feet.supports[i], need = expected[i];
    if (!have || !need || have.side !== need.side || have.frames[0] !== need.frames[0] || have.frames[1] !== need.frames[1]) {
      const frame = have && need && have.side === need.side && have.frames[0] === need.frames[0]
        ? Math.min(have.frames[1], need.frames[1]) + 1 : need?.frames[0] ?? have?.frames[0];
      legProblem(`support span ${i} disagrees at frame ${frame}: found ${have?.side} [${have?.frames}], need ${need?.side} [${need?.frames}]`);
    }
  }
  for (const span of feet.tracked ?? []) {
    if (!span || !SIDES.includes(span.side)) legProblem(`tracked span has side ${span?.side}; need r or l`);
    const [f, l] = span.frames;
    if (!Number.isInteger(f) || !Number.isInteger(l) || f < 0 || f > l || l >= n) legProblem(`tracked frames ${f}–${l} must lie within 0–${n - 1}`);
  }
}

/** Compare each free leg as keyed and as pictured without changing either path. */
export function freeShifts(
  n: number, feet: Feet, legScale: LegMeasurements['legScale'],
  stance: Stance | null, legUnit: Record<Side, number>, tipY: Parameters<typeof freeAnkleShiftOf>[3],
): void {
  const trackedSide = trackedSides(feet, n);
  const freeOf = (i: number): Side | null => {
    const s = feet.support[i] ?? trackedSide[i] ?? null;
    return s === null ? null : s === 'r' ? 'l' : 'r';
  };
  const shift = freeAnkleShiftOf(n, legScale, freeOf, tipY);
  for (const ls of legScale) {
    const side: Side = ls.joints[0].startsWith('r_') ? 'r' : 'l';
    const frames: number[] = [];
    for (let i = 0; i < n; i++) if (ls.scale[i] !== ls.picture[i] && freeOf(i) === side) frames.push(i);
    const free = shiftOver(side, frames, shift, legUnit[side]);
    if (free !== null) ls.free = free;
  }
  for (const run of stance?.runs ?? []) {
    if (run.state === 'both' || run.absorbed === true) continue;
    const frames = Array.from({ length: run.frames[1] - run.frames[0] + 1 }, (_, k) => run.frames[0] + k);
    const moved = shiftOver(run.side, frames, shift, legUnit[run.side]);
    if (moved !== null) run.moved = moved;
  }
}
