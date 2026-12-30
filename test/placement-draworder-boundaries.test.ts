import { expect, test } from 'bun:test';
import { parseMotionSpec } from '@rig-c/core/motion';
import { depthDoc, FIXTURES } from '../examples/walk/make-depth.ts';
import { readMap } from '../src/map.ts';
import { readPoseSequence } from '../src/pose.ts';
import { twoBone } from '../src/switch-ik.ts';

function arm(joint: string, range = '[-90,90]') {
  const chain = { name: 'arm', bones: ['upper', 'fore'], joints: ['r_shoulder', joint, 'r_wrist'], range: { upper: 'angles' } };
  return readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [chain] }).replace('"angles"', range), 'arm');
}

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`placement refuses inherited joint "${name}" (MAP_JOINT_NAME)`, () => {
    expect(arm('r_elbow').chains[0]!.joints[1]).toBe('r_elbow');
    expect(() => arm(name)).toThrow(`MAP_JOINT_NAME: chain "arm" names joint "${name}"`);
  });
}

test('MAP_RANGE refuses reversed and non-finite arm angles but accepts a locked angle', () => {
  expect(arm('r_elbow', '[0,0]').chains[0]!.range.upper).toEqual([0, 0]);
  for (const range of ['[1,-1]', '[0,1e999]']) expect(() => arm('r_elbow', range)).toThrow('MAP_RANGE:');
});

test('twoBone declines a directionless target or link even when the remaining link spans the distance', () => {
  const solve = (a: number, b: number, x = 5) => twoBone([0, 0], [x, 0], a, b, 1);
  expect(solve(2, 3)).toEqual({ upper: 0, fore: 0, reached: true });
  for (const result of [solve(0, 5), solve(5, 0), solve(0, 0), solve(3, 3, 0), solve(NaN, 5), solve(5, Infinity)]) {
    expect(result).toEqual({ upper: null, reached: false });
  }
});

const raw = depthDoc(FIXTURES.run().slice(0, 2), 'run');
const frames = raw.frames as { t: number; people: unknown[] }[];
const read = (second: object) => readPoseSequence(JSON.stringify({ ...raw, frames: [frames[0], second] }), 'run');

test('POSE_TIME refuses duplicate, missing and non-finite times before placement', () => {
  expect(read(frames[1]!).frames).toHaveLength(2);
  for (const t of [0, undefined]) expect(() => read({ ...frames[1], t })).toThrow('POSE_TIME:');
  const overflow = JSON.stringify({ ...raw, frames: [{ ...frames[0], t: 'overflow' }] }).replace('"overflow"', '1e999');
  expect(() => readPoseSequence(overflow, 'run')).toThrow('POSE_TIME:');
});

test('draw order uses validated depth and refuses injected layers (POSE_KEYS) or invalid signs (POSE_DEPTH)', () => {
  expect(() => read({ ...frames[1], layers: { depth: { r_leg: 'near' } } })).toThrow('POSE_KEYS:');
  const sequence = (sign: number) => readPoseSequence(JSON.stringify({
    ...raw, spec: 'rig-pose-sequence/1.2',
    frames: frames.map((f) => ({ ...f, depth: { r_thigh: { ratio: 0.8, sign, source: 'measured' } } })),
  }), 'run');
  expect(sequence(1).frames[0]!.depth!.r_thigh!.sign).toBe(1);
  expect(() => sequence(2)).toThrow('POSE_DEPTH:');
});

test('the core motion reader refuses malformed drawOrder offsets instead of restoring setup', () => {
  const motion = (offsets: unknown) => parseMotionSpec({
    spec: 'rigc-motion/1', archetype: 'figure', cut: 'legs', easings: {},
    animations: { run: { duration: 1, tracks: [], drawOrder: [{ t: 0, offsets }] } },
  }, 'motion');
  expect(() => motion([{ slot: 'leg', offset: 1 }])).not.toThrow();
  expect(() => motion({})).toThrow('drawOrder[0].offsets');
  expect(() => motion([{ slot: 'leg', offset: NaN }])).toThrow('offsets[0].offset');
});
