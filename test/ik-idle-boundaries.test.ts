import { expect, test } from 'bun:test';
import { readIdle, type RigcKey, type RigcTrack } from '../src/idle.ts';
import { isRaised, raisedLine, reachLimit, reachLine, twoBone, type Raised } from '../src/switch-ik.ts';

type Point = [number, number];
const origin: Point = [0, 0];

test('twoBone declines a coincident or non-finite direction and keeps a straight miss', () => {
  expect(twoBone(origin, [6, 0], 2, 3, 1)).toEqual({ upper: 0, fore: 0, reached: false });
  for (const x of [0, NaN, Infinity]) {
    expect(twoBone(origin, [x, 0], 3, 3, 1)).toEqual({ upper: null, reached: false });
  }
});

test('a scaled equilateral solve retains both bend sides beyond the square overflow limit', () => {
  for (const s of [1, 1e200, Number.MAX_VALUE]) for (const side of [1, -1] as const) {
    const solve = twoBone(origin, [s, 0], s, s, side);
    expect(solve.reached).toBe(true);
    if (solve.upper === null) throw new Error('missing direction');
    expect(solve.upper).toBeCloseTo(-60 * side, 9);
    expect(solve.fore).toBeCloseTo(60 * side, 9);
  }
});

test('reachLimit preserves a ray intersection and a radial miss at large scales', () => {
  for (const s of [1, 1e200]) {
    const onRay = reachLimit([0, 3 * s], [9 * s, 3 * s], origin, 3 * s, 2 * s);
    expect(onRay.how).toBe('far');
    expect(onRay.point[0] / s).toBeCloseTo(4, 10);
    expect(onRay.point[1] / s).toBeCloseTo(3, 10);
    const missed = reachLimit([6 * s, 0], [7 * s, 0], origin, 3 * s, 2 * s);
    expect(missed.how).toBe('missed');
    expect(missed.point[0] / s).toBeCloseTo(5, 10);
  }
});

test('a ray starting on the inner boundary includes its origin when tied', () => {
  expect(reachLimit([-2, 0], origin, origin, 3, 1)).toEqual({ how: 'near', point: [-2, 0] });
  expect(reachLimit([0, 0], [1, 0], origin, 3, 1)).toEqual({ how: 'near', point: [2, 0] });
});

test('coincident points need no direction in reach, but cannot invent a nearest point outside it', () => {
  expect(reachLimit(origin, origin, origin, 2, 2)).toEqual({ how: 'in', point: origin });
  expect(() => reachLimit(origin, origin, origin, 3, 1)).toThrow(/PLACE_CHAIN:.*direction/);
  expect(() => reachLimit(origin, [Infinity, 0], origin, 2, 2)).toThrow(/PLACE_CHAIN:.*finite/);
});

const offsets: Point[] = [origin, origin, origin];
const event: Raised = {
  set: 'up', chain: 'arm', frames: [0, 2], seconds: 1, eyes: { rig: 2, reference: 3 },
  reference: offsets, placed: offsets, before: offsets, after: offsets,
  worst: { before: origin, after: origin, placed: 0 }, reach: { min: 1, max: 5, farthest: 6 },
  upperHeld: [0, 1], short: [{ frames: [0, 2], how: 'far', shortfall: { max: 1, median: 0.5 } }],
};
const times = [0, 0.5, 1];

test('placement lines reject sparse times and samples instead of printing a partial span', () => {
  expect(raisedLine(event, times)).toContain('2 frame(s) (0–1)');
  expect(reachLine(event, times)).toContain('farther than');
  const sparse = [...times];
  delete sparse[1];
  for (const line of [raisedLine, reachLine]) expect(() => line(event, sparse)).toThrow(/POSE_TIME:.*frame 1/);
  for (const after of [[], new Array<Point>(3), [origin, [Infinity, 0] as Point, origin]]) {
    expect(() => raisedLine({ ...event, after }, times)).toThrow(/RAISED_CHAIN:.*after/);
  }
});

test('a head reading ignores an inherited hip unit', () => {
  const head = Object.assign(Object.create({ hips: event.eyes }) as Raised, event);
  expect(raisedLine(head, times)).toContain('against the head');
  expect(reachLine(head, times)).toContain('head-relative');
});

const arm: RigcTrack = { bone: 'arm', property: 'rotate', keys: [{ t: 0, v: [0] }] };
const idle = (tracks: RigcTrack[], own: RigcTrack[] = [], groups: Record<string, string[]> = {}, duration = 1) =>
  readIdle('idle', 'dance', { duration, tracks }, own, 0.5, { groups, easings: {} }, () => undefined, true);

test('idle accepts empty track lists and names holes in either input and in key lists', () => {
  expect(idle([]).tracks).toBe(0);
  expect(idle([{ ...arm, keys: [] }]).dropped[0]!.notCarried).toContain('no keys');
  const hole = new Array<RigcTrack>(1);
  expect(() => idle(hole)).toThrow(/MOTION_SPEC:.*idle.*tracks\[0\]/);
  expect(() => idle([], hole)).toThrow(/MOTION_SPEC:.*dance.*tracks\[0\]/);
  expect(() => idle([{ ...arm, keys: new Array<RigcKey>(1) }])).toThrow(/MOTION_SPEC:.*keys\[0\]/);
});

test('idle requires one own target and a finite duration, even for an empty animation', () => {
  expect(idle([arm]).carriedTracks).toHaveLength(1);
  const inherited = Object.assign(Object.create({ bone: 'arm' }) as RigcTrack, { property: 'rotate', keys: arm.keys });
  for (const tr of [inherited, { ...arm, slot: 'face' }, { property: 'rotate', keys: arm.keys }]) {
    expect(() => idle([tr])).toThrow(/MOTION_SPEC:.*tracks\[0\].*target/);
  }
  expect(() => idle([], [], {}, Infinity)).toThrow(/MOTION_SPEC:.*duration/);
});

test('only own timelines and group members enter the idle reading', () => {
  const doc = Object.assign(Object.create({ events: [] }) as Record<string, unknown>, { duration: 1, tracks: [], ik: [] });
  expect(readIdle('idle', 'dance', doc, [], 1, { groups: {}, easings: {} }, () => undefined, false).notTracks).toEqual(['ik']);
  for (const group of ['__proto__', 'constructor']) {
    const tr = { group, property: 'rotate', keys: arm.keys };
    expect(idle([tr], [arm], { [group]: ['arm'] }).keptOut).toHaveLength(1);
    expect(() => idle([tr], [arm], Object.create({ [group]: ['arm'] }) as Record<string, string[]>)).toThrow(/MOTION_SPEC:.*group/);
  }
});

test('a failed cut keeps its reason and a finite-input overflow is never carried', () => {
  const cut = (x: number, ease?: string) => idle([{ ...arm, keys: [{ t: 0, v: [x], ease }, { t: 1, v: [-x] }] }]);
  expect(cut(10).carriedTracks[0]!.keys.at(-1)!.v).toEqual([0]);
  expect(cut(10, 'constructor').dropped[0]!.notCarried).toContain('easing "constructor"');
  const overflow = cut(Number.MAX_VALUE);
  expect(overflow.carriedTracks).toEqual([]);
  expect(overflow.dropped[0]!.notCarried).toContain('finite');
});

test('two-colour carry absorbs only a successful slot fold and never duplicates grouped RGB', () => {
  const shade = { property: 'rgb', keys: [{ t: 0, v: [0.1, 0.2, 0.3] }] };
  const colour = { slot: '__proto__', property: 'rgb2', keys: [{ t: 0, v: [1, 1, 1, 0, 0, 0] }] };
  const slot = idle([colour], [{ ...shade, slot: colour.slot }]);
  expect(slot.ownTracks).toEqual([]);
  expect(slot.carriedTracks[0]!.keys[0]!.v).toEqual([0.1, 0.2, 0.3, 0, 0, 0]);
  const group = { ...shade, group: 'constructor' };
  const grouped = idle([colour], [group], { constructor: [colour.slot, 'other'] });
  expect(grouped.ownTracks).toEqual([group]);
  expect(grouped.carriedTracks).toEqual([]);
  expect(grouped.dropped[0]!.notCarried).toContain('group');
});

test('an unknown setup stays uncarried and a setup reader error reaches the caller', () => {
  const late = { ...arm, keys: [{ t: 0.25, v: [1] }] };
  expect(idle([late]).dropped[0]!.notCarried).toContain('setup value');
  expect(() => readIdle('idle', 'dance', { duration: 1, tracks: [late] }, [], 1, { groups: {}, easings: {} },
    () => { throw new Error('setup unavailable'); }, true)).toThrow('setup unavailable');
});

test('unrepresentable cycle counts and sub-precision seams stop before key expansion', () => {
  expect(idle([arm], [], {}, 0.25).carriedTracks[0]!.keys).toHaveLength(3);
  expect(idle([arm], [], {}, Number.MIN_VALUE).dropped[0]!.notCarried).toContain('array');
  expect(idle([arm], [], {}, 1e-7).dropped[0]!.notCarried).toContain('rounds to zero');
});

test('empty or incomplete RGB cannot absorb an own track', () => {
  const colour = { slot: 'face', property: 'rgb2', keys: [{ t: 0, v: [1, 1, 1, 0, 0, 0] }] };
  for (const keys of [[], [{ t: 0, v: [1, 1] }], [{ t: 0, v: [0, NaN, 1] }]]) {
    const shade = { slot: colour.slot, property: 'rgb', keys };
    const result = idle([colour], [shade]);
    expect(result.ownTracks).toEqual([shade]);
    expect(result.carriedTracks).toEqual([]);
    expect(result.dropped[0]!.notCarried).toContain('rgb');
  }
});

test('the hip report names a sparse residual and a non-finite worst distance', () => {
  const { eyes, ...body } = event;
  const hip = { ...body, hips: eyes };
  expect(raisedLine(hip, times)).toContain('against the hip');
  expect(() => raisedLine({ ...hip, saturated: new Array<{ frame: number; residual: number }>(1) }, times)).toThrow(/PLACE_CHAIN:.*saturated/);
  expect(() => raisedLine({ ...hip, worst: { ...hip.worst, placed: Infinity } }, times)).toThrow(/PLACE_CHAIN:.*worst/);
});

test('full turns do not lose the raised-angle offset, and even medians stay finite', () => {
  expect([59, 60, 120, 121, 360 * 2 ** 60].map(isRaised)).toEqual([false, true, true, false, false]);
  const pairs: Point[] = [[1e308, 0], [1e308, 0]];
  const line = raisedLine({ ...event, frames: [0, 1], reference: pairs, placed: pairs, before: pairs, after: pairs, short: [] }, times);
  expect(line).toContain('median reference (1e+308, 0.00)');
  expect(line).not.toContain('Infinity');
});
