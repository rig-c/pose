import { expect, test } from 'bun:test';
import { closeLoop, figureScaleOf, legScaleOf, pathFrom, plantHip, posePath, stanceOf, stanceRangeOf, supportsOf, tipOf, type Feet, type Posing, type StancePosed } from '../src/legs.ts';
import type { Rest, RestBone } from '../src/map.ts';

type Pt = [number, number];
const seconds = ([a, b]: [number, number]) => (b - a + 1) / 24;
const same = (r: Pt[]) => ({ r, l: r });
const empty = () => null;

function oneSupport(length = 10): Feet {
  return { legLength: { r: 10, l: length }, support: ['r'], supports: [{ side: 'r', frames: [0, 0] }], jumps: [], steps: [], changes: [] };
}

function inheritedFrame<T>(samples: T[], frame: number): T[] {
  const value = samples[frame]!;
  delete samples[frame];
  Object.setPrototypeOf(samples, Object.create(Array.prototype, { [frame]: { value } }));
  return samples;
}

test('the support floor may only use recorded times and ankle samples', () => {
  const ankles = same([[0, 10], [0, 10]]);
  const hips = same([[0, 0], [0, 0]]);
  expect(supportsOf(ankles, hips, [0, 1], seconds).support).toEqual(['r', 'r']);
  expect(() => supportsOf(ankles, hips, inheritedFrame([0, 1], 1), seconds)).toThrow(/POSE_TIME: support frame 1.*own/);
  const r = inheritedFrame<Pt>([[0, 10], [0, 10]], 1);
  expect(() => supportsOf({ ...ankles, r }, hips, [0, 1], seconds)).toThrow(/LEGS_MAP: side "r".*ankle.*frame 1/);
  const hole = new Array<Pt>(2);
  hole[0] = [0, 10];
  expect(() => supportsOf({ ...ankles, r: hole }, hips, [0, 1], seconds)).toThrow(/LEGS_MAP: side "r".*ankle.*frame 1/);
  const malformed = [[0, 10], [0]] as unknown as Pt[];
  expect(() => supportsOf({ ...ankles, r: malformed }, hips, [0, 1], seconds)).toThrow(/LEGS_MAP: side "r".*ankle.*frame 1/);
  for (const t of [NaN, Infinity, -Infinity]) {
    expect(() => supportsOf(ankles, hips, [0, t], seconds)).toThrow(/POSE_TIME: support frame 1/);
  }
  for (const y of [NaN, Infinity, -Infinity]) {
    expect(() => supportsOf(same([[0, 10], [0, y]]), hips, [0, 1], seconds)).toThrow(/LEGS_MAP: side "r".*picture length.*frame 1/);
  }
});

test('horizontal step overflow cannot release a plant as measured movement', () => {
  const read = (x: number, inPlace = false) => supportsOf(
    same([[-x, 10], [x, 10]]), same([[-x, 0], [x, 0]]), [0, 1], seconds, inPlace,
  );
  expect(read(0).support).toEqual(['r', 'r']);
  expect(read(1e308, true).support).toEqual(['r', 'r']);
  expect(() => read(1e308)).toThrow(/LEGS_MAP: .*ankle speed.*"r".*frame 1.*Infinity/);
});

test('a vertical step still uses the existing ground diagnostic', () => {
  const read = (y: number) => supportsOf(
    { r: [[1, -y], [1, y]], l: [[1, y], [1, -y]] },
    { r: [[0, -y], [0, y]], l: [[0, y], [0, -y]] }, [0, 1], seconds,
  );
  expect(read(0).signal?.ground).toEqual({ r: 0, l: 0 });
  expect(() => read(1e308)).toThrow(/LEGS_MAP: ground step for side "r" into frame 1 is Infinitypx/);
});

test('a representable step cannot be classified from an overflowing leg-normalized speed', () => {
  const read = (length: number) => supportsOf(
    same([[0, length], [1, length]]), same([[0, 0], [1, 0]]), [0, 1], seconds,
  );
  expect(read(1).steps[0]).toMatchObject({ frames: [1, 1], side: 'r' });
  expect(() => read(Number.MIN_VALUE)).toThrow(/LEGS_MAP: .*ankle speed.*"r".*frame 1.*Infinity/);
});

test('a real end-on scale keeps signed zero while a positive length cannot underflow to a zero ratio', () => {
  const limits: [number, number] = [0.5, 1];
  const scale = legScaleOf([-0, 1], limits, 1);
  expect(Object.is(scale.picture[0], -0)).toBe(true);
  expect(scale.scale).toEqual([0.5, 1]);
  expect(() => legScaleOf([Number.MIN_VALUE, 1], limits, 2)).toThrow(/LEGS_MAP: .*frame 0.*underflow/);
});

test('the projection requires measured heights, even if a hole has an inherited value', () => {
  expect(figureScaleOf([2, 2])).toEqual([1, 1]);
  expect(() => figureScaleOf(inheritedFrame([2, 2], 1))).toThrow(/LEGS_MAP: .*figure.*frame 1.*own/);
});

const posed = (root: number, ankle: number): StancePosed => ({
  root: { r: [0, root], l: [1, root] },
  ankle: { r: [0, 0], l: [1, ankle] },
});

test('stance keeps a coincident floor solve as an unavailable stretch', () => {
  const result = stanceOf(oneSupport(), same([[0, 10]]), 0.07, () => posed(1, 1), seconds);
  expect(result.runs).toEqual([{ side: 'l', state: 'both', frames: [0, 0], maxHeight: 0, k: { min: 1, max: 1 } }]);
  expect(result.over).toEqual([{ side: 'l', frames: [0, 0], needed: null, left: 1 }]);
  expect(result.stretch).toEqual([null]);
});

test('stance refuses a non-finite picture quotient before comparing it to the tolerance', () => {
  const ankles = { r: [[0, 10]] as Pt[], l: [[0, 9]] as Pt[] };
  expect(stanceOf(oneSupport(20), ankles, 0.07, () => posed(10, 0), seconds).runs[0]?.maxHeight).toBeCloseTo(0.05);
  for (const length of [0, -0, Number.MIN_VALUE]) {
    expect(() => stanceOf(oneSupport(length), ankles, 0.07, () => posed(10, 0), seconds))
      .toThrow(/LEGS_STRETCH: .*"l".*frame 0.*Infinity/);
  }
});

test('stance refuses non-finite posed geometry before a cap or unavailable stretch can hide it', () => {
  const read = (root: number, ankle: number) => stanceOf(oneSupport(), same([[0, 10]]), 0.07, () => posed(root, ankle), seconds);
  expect(read(10, 0.5).stretch[0]?.k).toBeCloseTo(10 / 9.5, 12);
  for (const y of [NaN, Infinity, -Infinity, -1e308]) {
    expect(() => read(1e308, y)).toThrow(/LEGS_STRETCH: .*"l".*frame 0.*(?:NaN|Infinity)/);
  }
});

test('stance refuses an overflowing stretch or leftover distance even with finite drops', () => {
  const read = (root: number, ankle: number, floor: number) => stanceOf(oneSupport(), same([[0, 10]]), 0.07, () => ({
    root: { r: [0, root], l: [1, root] },
    ankle: { r: [0, floor], l: [1, ankle] },
  }), seconds);
  expect(read(0, -1, 1).over[0]).toMatchObject({ needed: null, left: 2 });
  expect(() => read(2e-9, 0, -1e308)).toThrow(/LEGS_STRETCH: .*"l".*frame 0.*stretch Infinity/);
  expect(() => read(0, -1e308, 1e308)).toThrow(/LEGS_STRETCH: .*"l".*frame 0.*Infinity world units/);
});

function bone(name: string, parent: string | null, fields: Partial<RestBone> = {}): RestBone {
  return { name, parent, active: true, a: 1, b: 0, c: 0, d: 1, worldX: 0, worldY: 0,
    rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 3, ...fields };
}

const top = '__proto__';
const child = 'constructor';
const path = [top, child];
const aim = (target: number): Posing => ({ target, turn: target, aimX: true });

test('a noScale child cannot return a collapsed frame when its carried direction overflows in normalization', () => {
  const rest: Rest = new Map([[top, bone(top, null)], [child, bone(child, top, { inherit: 'noScale' })]]);
  const read = (scale: number) => posePath(rest, path, empty, b => b === top ? scale : null);
  const control = read(2);
  if (typeof control === 'string') throw new Error(control);
  expect(control.m.get(child)).toEqual([1, 0, 0, 1]);
  expect(pathFrom(rest, top, [child])).toEqual(path);
  expect(read(1e200)).toMatch(/bone "constructor".*collapsed posed x axis.*"__proto__"/);
  expect(posePath(new Map(), path, empty, empty)).toContain('bone "__proto__"');
});

test('scaled-parent IK distinguishes an intentional zero key from a positive scale that loses its axis', () => {
  const rest: Rest = new Map([[top, bone(top, null)], [child, bone(child, top, { a: 0.5 })]]);
  const read = (scale: number) => posePath(rest, path, b => b === child ? aim(0) : null, b => b === top ? 0.5 : scale);
  const control = read(2);
  if (typeof control === 'string') throw new Error(control);
  expect(control.solved.get(child)?.scale).toBeCloseTo(4, 12);
  expect(tipOf(rest, control, child)[0]).toBeCloseTo(3, 12);
  const endOn = read(-0);
  if (typeof endOn === 'string') throw new Error(endOn);
  expect(endOn.solved.get(child)?.scale).toBe(0);
  expect(tipOf(rest, endOn, child)).toEqual(endOn.origin.get(child)!);
  expect(read(Number.MIN_VALUE)).toMatch(/bone "constructor".*collapsed posed x axis.*"__proto__"/);
});

test('legacy empty paths and tracks retain their empty meanings', () => {
  expect(figureScaleOf([])).toEqual([]);
  expect(stanceRangeOf(same([]), same([]))).toEqual({ r: [], l: [] });
  expect(closeLoop([])).toEqual({ frames: 0, drift: 0 });
  expect(posePath(new Map(), [], empty, empty)).toEqual({ origin: new Map(), m: new Map(), solved: new Map() });
  const feet = { ...oneSupport(), support: [], supports: [] };
  expect(plantHip(feet, () => [0, 0], () => [0, 0], [0, 0])).toEqual({ hip: [], floor: null, blends: [], closure: null });
});
