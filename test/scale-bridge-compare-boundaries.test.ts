import { expect, test } from 'bun:test';
import { compare } from '../src/compare-analysis.ts';
import { TIME_TOLERANCE, type Side } from '../src/compare-model.ts';
import { readMap } from '../src/map.ts';
import type { Joint } from '../src/pose.ts';
import { bridgeGestures } from '../src/retarget-bridges.ts';
import { scalePairWarning } from '../src/scalepair.ts';

const names = ['constructor', '__proto__', 'toString'];
const point = (x: number, score = 1): Joint => ({ state: 'observed', at: [x, 0], score });
const mapFor = (bone: string) => readMap(JSON.stringify({
  spec: 'rig-pose-map/1',
  chains: [{ name: 'arm', bones: [bone], joints: ['r_shoulder', 'r_elbow'] }],
  translate: { bone: 'hip', joint: 'mid_hip', scale: { pose: ['r_shoulder', 'r_elbow'], rig: ['hip', bone] } },
}), 'arm');

function warning(length: number, score = 1, missing = false) {
  return scalePairWarning(new Map(), mapFor('constructor'), [
    { r_shoulder: point(0), r_elbow: point(100) },
    { r_shoulder: point(0), ...(missing ? {} : { r_elbow: point(length, score) }) },
  ], 0.3);
}

test('scale uses the unrounded gain at the adjacent representable length', () => {
  expect(warning(115)).toBeNull();
  expect(warning(115 + 64 * Number.EPSILON)).toContain('rig hip → constructor');
});

test('scale needs a second observed segment at or above the score floor', () => {
  expect(warning(120, 0.3)).toContain('2/2 good frames');
  expect(warning(120, 0.3 - Number.EPSILON)).toBeNull();
  expect(warning(120, 1, true)).toBeNull();
});

function gap(bone: string, frames: [number, number], end = 120, both = false) {
  type Args = Parameters<typeof bridgeGestures>;
  const angles = [0, ...Array<number>(11).fill(-1), end];
  const covered = angles.map((_, i) => i === 0 || (both && i === frames[1] + 1));
  const input = { n: angles.length, opts: { short: 0.3 }, map: mapFor(bone) };
  const direct = { targets: new Map([[bone, angles]]), short: [{ chain: 'arm', bone, frames, step: 0 }] };
  const alternates = { covered: new Map([['arm', covered]]), sw: { switches: [] } };
  bridgeGestures(input as Args[0], direct as Args[1], {} as Args[2], alternates as unknown as Args[3], {} as Args[4]);
  return angles;
}

test('two covered neighbours protect ten short frames but allow eleven', () => {
  for (const name of names) {
    expect(gap(name, [1, 10], 120, true)[6]).toBe(-1);
    expect(gap(name, [1, 11], 120, true)[6]).toBe(60);
  }
});

test('the bridge requires both endpoints inside the track', () => {
  expect(gap('arm', [1, 11])[6]).toBe(60);
  expect(gap('arm', [0, 11])[6]).toBe(-1);
  expect(gap('arm', [1, 12])[6]).toBe(-1);
});

test('non-finite bridge endpoints name the bone and frame', () => {
  expect(gap('__proto__', [1, 11], -120)[6]).toBe(-60);
  for (const end of [NaN, Infinity, -Infinity]) {
    expect(() => gap('__proto__', [1, 11], end)).toThrow(/POSE_LANDS.*__proto__.*frame 12/);
  }
});

function side(times: number[]): Side {
  return { where: 'track', times, frames: times.map(() => ({ r_shoulder: point(0), r_elbow: point(10) })) };
}

function measure(reference: Side, render: Side, bone = 'arm') {
  return compare({ reference, render, map: mapFor(bone), spans: null, retargetScale: null, hands: null, cloth: null });
}

test('time tolerance includes the boundary but excludes a larger offset', () => {
  expect(measure(side([0]), side([TIME_TOLERANCE])).frames).toBe(1);
  expect(() => measure(side([0]), side([TIME_TOLERANCE + 2e-12]))).toThrow('COMPARE_TIMES');
});

test('a single frame has zero duration and empty tracks are refused', () => {
  expect(measure(side([0]), side([0])).duration).toBe(0);
  expect(() => measure(side([]), side([]))).toThrow('COMPARE_FRAMES');
});

test('each frame needs one finite time on both sides', () => {
  const good = side([0, 1]);
  expect(measure(good, good).duration).toBe(2);
  for (const times of [[0], [0, NaN], [0, Infinity], [0, 0]]) {
    expect(() => measure(good, { ...good, times })).toThrow('COMPARE_TIMES');
    expect(() => measure({ ...good, times }, good)).toThrow('COMPARE_TIMES');
  }
});

test('prototype names label mapped segments and their missing-joint refusals', () => {
  const good = side([0]);
  for (const name of names) {
    const arms = measure(good, good, name).units.find(u => u.unit === 'arms')!;
    expect(arms.measures[0]!.subjects).toEqual([`arm/${name}`]);
    expect(() => measure(good, { ...good, frames: [{}] }, name)).toThrow(`bone "${name}"`);
  }
});

test('only a matching own slot extends the symmetric span to the preceding frame', () => {
  type Args = Parameters<typeof bridgeGestures>;
  function solved(slot: string, previous: string) {
    const set = { name: 'pair', slots: { [slot]: 'raised' }, symmetric: true, chains: [] };
    const input = { n: 2, opts: { short: 'off' }, map: { alternates: [set] } };
    const sw = { switches: [{ set: set.name, frames: [1, 1] }], shown: new Map([[slot, [previous, 'raised']]]) };
    const frames: number[] = [];
    const solveSymmetricFrame = (_set: unknown, i: number) => { frames.push(i); return null; };
    bridgeGestures(input as unknown as Args[0], {} as Args[1], {} as Args[2],
      { sw } as unknown as Args[3], { solveSymmetricFrame } as Args[4]);
    return frames;
  }
  for (const slot of names) {
    expect(solved(slot, 'raised')).toEqual([0, 1]);
    expect(solved(slot, 'lowered')).toEqual([1]);
  }
});
