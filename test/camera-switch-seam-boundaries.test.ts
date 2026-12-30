import { expect, test } from 'bun:test';
import { readMap, type AlternateSet, type JointMap, type RigSlots } from '../src/map.ts';
import { readPoseSequence } from '../src/pose.ts';
import { cameraLine } from '../src/run-camera.ts';
import { overFloor } from '../src/seams.ts';
import { artShows, selectSwitches, speeds } from '../src/switch.ts';
import { BASE, poseDoc } from './retarget-fixture.ts';

const still = { s: 1, tx: 0, ty: 0, inliers: 0 };
function read(camera: unknown[]) {
  return readPoseSequence(JSON.stringify({ ...poseDoc({ ...BASE, n: 2 }), camera }), 'two frames');
}

test('camera framing requires exactly one transform per frame', () => {
  expect(read([still, still]).camera).toEqual([still, still]);
  expect(() => read([still])).toThrow(/POSE_CAMERA: .*one per frame/);
  expect(() => read([still, still, still])).toThrow(/POSE_CAMERA: .*one per frame/);
});

test('camera accepts fractional zoom and zero inliers but rejects collapsed scale and fractional counts', () => {
  expect(read([still, { ...still, s: 0.5 }]).camera?.[1]?.s).toBe(0.5);
  expect(() => read([still, { ...still, s: 0 }])).toThrow(/POSE_CAMERA: .*"s"/);
  expect(() => read([still, { ...still, inliers: 0.5 }])).toThrow(/POSE_CAMERA: .*"inliers"/);
});

test('equal zoom changes rank the earlier frame first and a still has no transition', () => {
  const line = cameraLine([still, { ...still, s: 2 }, still], [0, 1, 2], 'tracked');
  expect(line).toMatch(/frame 0→1 .*frame 1→2/);
  expect(cameraLine([still], [0], 'tracked')).toContain('no frame (one frame only)');
});

test('turn speed crosses the angle seam on the short arc and vanishes for a single pose', () => {
  const turn = (angles: number[]) => speeds(['head'], new Map([['head', angles]]), angles.length);
  expect(turn([179, -179, -177])).toEqual([2, 2, 2]);
  expect(turn([179])).toEqual([0]);
});

test('a gesture needs distinct shoulder and wrist positions even at the frame boundary', () => {
  const gesture = (x: number) => readMap(JSON.stringify({
    spec: 'rig-pose-map/1',
    chains: [{ name: 'arm', bones: ['arm'], joints: ['r_shoulder', 'r_wrist'], bend: 'free' }],
    alternates: [{ name: 'wave', slots: { hand: 'open' }, chains: ['arm'], frames: [[0, 0]],
      pose: { r_shoulder: [0, 0], r_wrist: [x, 0] }, drawn: { arm: 0 } }],
  }), 'gesture');
  expect(gesture(1).alternates[0]?.frames).toEqual([[0, 0]]);
  expect(() => gesture(0)).toThrow(/MAP_ALT_POSE: .*same point/);
});

test('the seam floor excludes a one-cell line and accepts one extra occupied cell', () => {
  const hit = { cell: 2, box: [0, 0, 6, 4] };
  expect(overFloor({ ...hit, px: 3 })).toBe(false);
  expect(overFloor({ ...hit, px: 4 })).toBe(true);
});

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`a one-frame expression on slot ${name} replaces the gesture only between adjacent midpoints`, () => {
    const gesture: AlternateSet = {
      name: 'wave', chains: ['arm'], slots: { [name]: 'open' }, hides: [], offsets: {},
      pose: { r_shoulder: [0, 0], r_wrist: [1, 0] }, drawn: { [name]: 0 },
      turn: {}, frames: null, place: null,
    };
    const expression: AlternateSet = {
      ...gesture, name, slots: { [name]: 'closed' }, bind: { cycle: null, at: [[1, 1]] },
    };
    const slots: RigSlots = new Map([[name, { bone: name, setup: 'base', attachments: new Set(['open', 'closed']) }]]);
    const map: JointMap = {
      translate: null, alternates: [gesture, expression],
      chains: [{ name: 'arm', bones: [name], joints: ['r_shoulder', 'r_wrist'], aim: ['x'], bend: 'free', reach: false, range: {} }],
    };
    const targets = new Map([[name, [0, 0, 0]]]);
    const select = () => selectSwitches(map, targets, [0, 0.1, 0.3], 0.4, slots,
      { switchTolerance: 10, switchMin: 0.05, switchAt: 'first' });
    expect(select().slotTracks).toEqual([{ slot: name, property: 'attachment', keys: [
      { t: 0, v: 'open' }, { t: 0.05, v: 'closed' }, { t: 0.2, v: 'open' },
    ] }]);
    map.alternates = [gesture];
    expect(select().shown.get(name)).toEqual(['open', 'open', 'open']);
    const outside = new Map([[name, [11]]]);
    expect(artShows(gesture, outside, 0, 10)).toBe(false);
    expect(artShows({ ...gesture, turn: { [name]: [-10, 10] } }, outside, 0, 10)).toBe(true);
  });
}
