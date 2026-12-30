import { expect, test } from 'bun:test';
import { parseRigSpec } from '@rig-c/core/rig';
import { holdBlend, pathFrom, posePath, rollingFloor, shiftOver, supportsOf, tipOf, type PathPose, type Posing } from '../src/legs.ts';
import type { RestBone } from '../src/map.ts';
import { POSE_SPACE, POSE_SPEC, readPoseSequence } from '../src/pose.ts';

function bone(name: string, parent: string | null, fields: Partial<RestBone> = {}): RestBone {
  return { name, parent, active: true, a: 1, b: 0, c: 0, d: 1, worldX: 0, worldY: 0,
    rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 3, ...fields };
}

function leg(parent: Partial<RestBone> = {}, child: Partial<RestBone> = {}) {
  return new Map([['thigh', bone('thigh', null, parent)], ['shin', bone('shin', 'thigh', { worldX: 2, ...child })]]);
}

const path = ['thigh', 'shin'];
const unmapped = () => null;
const aim = (turn: number, target = turn): Posing => ({ turn, target, aimX: true });
function posed(result: PathPose | string): PathPose {
  if (typeof result === 'string') throw new Error(result);
  return result;
}

test('zero-length tips land at their origins and a coincident vertical floor solve is reported', () => {
  const rest = leg({}, { worldX: -0, worldY: -0, length: -0 });
  const result = posed(posePath(rest, path, () => aim(-0), unmapped));
  expect(tipOf(rest, result, 'shin')).toEqual(result.origin.get('shin')!);

  const hold = holdBlend([{ frame: 0, side: 'r', y: 0 }], 1, () => ({
    root: { r: [0, 1], l: [2, 1] }, ankle: { r: [0, 1], l: [2, 0] },
  }));
  expect(hold.stretch).toEqual([null]);
  expect(hold.over).toEqual([{ side: 'r', frames: [0, 0], needed: null, left: 1 }]);
});

test('collinear reflected setup parent is refused and an invertible reflected parent lands a flipped aim', () => {
  const collapsed = leg({ a: 1, b: -1, c: 0, d: -0 });
  expect(posePath(collapsed, path, unmapped, unmapped)).toMatch(/bone "shin" has setup parent "thigh" with determinant 0/);

  const reflected = leg({ a: -1 }, { a: -1, worldX: -2 });
  const result = posed(posePath(reflected, path, (b) => b === 'shin' ? aim(0, 180) : null, (b) => b === 'thigh' ? 0.5 : null));
  expect(result.solved.get('shin')!.scale).toBeCloseTo(2, 12);
  const [x, y] = tipOf(reflected, result, 'shin');
  expect(x).toBeCloseTo(-4, 12);
  expect(y).toBeCloseTo(0, 12);
});

test('a signed-zero thigh scale cannot solve a mapped shin through its posed parent', () => {
  const rest = leg();
  const solving = (b: string) => b === 'shin' ? aim(90) : null;
  expect(posePath(rest, path, solving, (b) => b === 'thigh' ? -0 : null)).toMatch(/bone "shin" has posed parent "thigh" with determinant 0/);

  const result = posed(posePath(rest, path, solving, (b) => b === 'thigh' ? 0.5 : null));
  const [x, y] = tipOf(rest, result, 'shin');
  expect(x).toBeCloseTo(1, 12);
  expect(y).toBeCloseTo(3, 12);
});

test('non-finite coordinates, turns, targets and x scales name the affected bone', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    expect(posePath(leg({}, { worldX: value }), path, unmapped, unmapped)).toMatch(/bone "shin" has posed origin .*finite coordinates/);
    expect(posePath(leg(), path, () => aim(value, 0), unmapped)).toBe(`bone "thigh" has turn ${value}° and target 0°; the leg path needs finite angles`);
    expect(posePath(leg(), path, (b) => b === 'shin' ? aim(0, value) : null, (b) => b === 'thigh' ? 0.5 : null)).toBe(`bone "shin" has turn 0° and target ${value}°; the leg path needs finite angles`);
    expect(posePath(leg(), path, unmapped, () => value)).toBe(`bone "thigh" has x scale ${value}; the leg path needs a finite scale`);
  }
});

test('non-finite bone lengths and finite inputs that overflow an ankle tip are refused', () => {
  for (const length of [NaN, Infinity, -Infinity, Number.MAX_VALUE]) {
    const rest = leg({}, { a: 2, length });
    const result = posed(posePath(rest, path, unmapped, unmapped));
    expect(() => tipOf(rest, result, 'shin')).toThrow(/LEGS_MAP: bone "shin" has tip .* finite tip coordinates/);
  }
});

test('support refuses a zero median hip-to-ankle length or an overflowing picture length', () => {
  const hips: Record<'r' | 'l', [number, number][]> = { r: [[-0, 0], [0, 0], [0, 0]], l: [[2, 0], [2, 0], [2, 0]] };
  const times = [0, 0.1, 0.2];
  const seconds = ([first, last]: [number, number]) => (last - first + 1) / 10;
  const ankles: typeof hips = { r: [[0, 0], [0, 10], [0, 10]], l: [[2, 10], [2, 10], [2, 10]] };
  expect(supportsOf(ankles, hips, times, seconds).legLength).toEqual({ r: 10, l: 10 });

  ankles.r[1] = [0, 0];
  expect(() => supportsOf(ankles, hips, times, seconds)).toThrow(/LEGS_MAP: side "r" has median hip-to-ankle picture length 0px/);

  ankles.r[1] = [Number.MAX_VALUE, 0];
  hips.r[1] = [-Number.MAX_VALUE, 0];
  expect(() => supportsOf(ankles, hips, times, seconds)).toThrow(/LEGS_MAP: side "r" has hip-to-ankle picture length Infinitypx on frame 1/);
});

test('a displaced free ankle needs a nonzero setup leg length', () => {
  const shift = { r: [1, -2], l: [null, null] };
  expect(shiftOver('r', [0, 1], shift, 4)).toEqual({ side: 'r', frames: [[0, 1]], count: 2,
    above: { units: 1, legLengths: 0.25 }, below: { units: 2, legLengths: 0.5 } });
  expect(() => shiftOver('r', [0, 1], shift, -0)).toThrow(/LEGS_MAP: side "r" has a 1-unit ankle shift and a setup hip-to-ankle length of 0/);
  expect(shiftOver('r', [0], { r: [-0], l: [null] }, 0)).toEqual({ side: 'r', frames: [[0, 0]], count: 1, above: null, below: null });
});

test('disconnected leg ends have no path and repeated ends appear once', () => {
  const rest = leg();
  rest.set('detached', bone('detached', null));
  expect(pathFrom(rest, 'thigh', ['shin', 'shin'])).toEqual(path);
  expect(pathFrom(rest, 'thigh', ['shin', 'detached'])).toBeNull();
  expect(posePath(rest, ['thigh', 'detached'], unmapped, unmapped)).toBe('bone "detached" is on the path but its parent "null" is not');
});

test('rig reading refuses an orphan, a cycle and a repeated bone name before ancestry traversal', () => {
  const read = (bones: Array<{ name: string; parent?: string }>) => parseRigSpec({ spec: 'rigc-rig/1', name: 'leg', bones, slots: [] }, 'rig.json');
  expect(() => read([{ name: 'shin', parent: 'missing' }])).toThrow(/bone "shin" names parent "missing", which is not declared before it/);
  expect(() => read([{ name: 'thigh', parent: 'shin' }, { name: 'shin', parent: 'thigh' }])).toThrow(/bone "thigh" names parent "shin", which is not declared before it/);
  expect(() => read([{ name: 'thigh' }, { name: 'thigh' }])).toThrow(/two bones are called "thigh"/);
});

test('pose reading refuses zero and negative time steps and the rolling floor isolates a long gap', () => {
  const read = (times: number[]) => readPoseSequence(JSON.stringify({ spec: POSE_SPEC, space: POSE_SPACE, width: 10, height: 10,
    source: 'synthetic', frames: times.map((t) => ({ t, people: [] })) }), 'pose.json');
  expect(() => read([0, 0])).toThrow(/POSE_TIME: .*times must strictly increase/);
  expect(() => read([1, 0])).toThrow(/POSE_TIME: .*times must strictly increase/);
  const times = read([0, 0.5, 1e100]).frames.map((frame) => frame.t);
  const floor = rollingFloor([0, 20, 40], times);
  expect(floor).toEqual([19, 19, 40]);
});
