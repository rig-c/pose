import { expect, test } from 'bun:test';
import { drawFrame, tiltedCycle } from '../examples/walk/make-pelvis.ts';
import { mapFaceAxis, readFaceAngles, selectYawSets } from '../src/face.ts';
import { readBelowCover, readPelvis, withPelvis } from '../src/pelvis.ts';
import { POSE_SPACE, POSE_SPEC, type Joint, type PoseSequence } from '../src/pose.ts';
import { postureLines, type Posture } from '../src/verify.ts';

const axis = { bone: 'turn', range: [-10, 10] as [number, number] };
const seq: PoseSequence = {
  spec: POSE_SPEC, space: POSE_SPACE, width: 32, height: 32, source: 'fixture',
  frames: [0, 1].map(t => ({ t, people: [{ id: 'a', joints: {} }] })),
};

for (const value of [NaN, Infinity, -Infinity]) {
  test(`axis rejects ${value} before compression`, () => {
    expect(mapFaceAxis([-20, 20], axis).keys).toEqual([-10, 10]);
    expect(() => mapFaceAxis([-20, value], axis)).toThrow(new Error(`FACE_AXIS: bone "turn" frame 1 angle is ${value}, expected finite degrees`));
  });

  test(`pelvis rejects ${value} and preserves signed tilt`, () => {
    const result = withPelvis(seq, 'a', [-0, -5], 'keys');
    expect(Object.is(result.frames[0]!.pelvisTilt, -0)).toBe(true);
    expect(result.frames[1]!.pelvisTilt).toBe(-5);
    expect(() => withPelvis(seq, 'a', [null, value], 'keys')).toThrow(new Error(`PELVIS_TRACK: frame 1 tilt is ${value}, expected finite degrees or null`));
  });
}

test('empty and sparse axes differ from a neutral reading', () => {
  expect(mapFaceAxis([0], axis).keys).toEqual([0]);
  expect(() => mapFaceAxis([], axis)).toThrow(new Error('FACE_AXIS: bone "turn" has no readings, expected at least one frame'));
  expect(() => mapFaceAxis(new Array<number>(1), axis)).toThrow(new Error('FACE_AXIS: bone "turn" frame 0 angle is undefined, expected finite degrees'));
  expect(selectYawSets([], [{ set: 'left', above: 10 }], [], 0)).toEqual([]);
});

test('pelvis holes and missing frames differ from explicit declines', () => {
  expect(withPelvis(seq, 'a', [null, null], 'keys').frames.map(f => f.pelvisTilt)).toEqual([null, null]);
  expect(() => withPelvis(seq, 'a', [], 'keys')).toThrow(new Error('PELVIS_TRACK: got 0 tilts for 2 frames'));
  expect(() => withPelvis(seq, 'a', new Array<number>(2), 'keys')).toThrow(new Error('PELVIS_TRACK: frame 0 tilt is undefined, expected finite degrees or null'));
});

test('collapsed eye chord holds the last projection', () => {
  const angles = readFaceAngles([[1, 1], [9, 8]], [[-1, 0], [0, 0]], [[1, 0], [0, 0]], null, null);
  expect(angles.yaw[0]).toBe(-45);
  expect(Object.is(angles.yaw[1], angles.yaw[0])).toBe(true);
});

const hip = (x: number): Joint => ({ state: 'observed', at: [x, 10] });
test('side-on and negative off-frame hip spans decline without cues', () => {
  const plate = drawFrame(tiltedCycle()[0]!, 'drawn');
  const side = { r_hip: hip(3), l_hip: hip(3) };
  const reading = { kind: 'hips side-on', why: 'the hips are 0.0 px apart (1 column(s)); a line across them needs ≥ 6 (a figure seen side-on)' };
  expect(readBelowCover(plate, side)).toEqual({ reading, detail: null });
  expect(readPelvis(plate, { ...side, r_hip: hip(-9) }, 'silhouette')).toEqual({
    kind: 'hips outside the frame', why: `the hips (-3.0, 10.0) lie outside the ${plate.width}×${plate.height} frame`,
  });
});

for (const name of ['__proto__', 'constructor']) {
  test(`only own hip positions count beside ${name}`, () => {
    const plate = drawFrame(tiltedCycle()[0]!, 'drawn');
    const joints = { [name]: hip(1), l_hip: hip(2) };
    Object.setPrototypeOf(joints, { r_hip: hip(2) });
    expect(Object.hasOwn(joints, name)).toBe(true);
    expect(readPelvis(plate, joints, 'waistband')).toEqual({ kind: 'no hips', why: 'r_hip has no position on the frame; the hips place the reading' });
    expect(readPelvis(plate, { ...joints, r_hip: hip(2) }, 'waistband')).toHaveProperty('kind', 'hips side-on');
  });
}

test('posture distinguishes a declined track span from complete coverage', () => {
  const range = { min: -2, max: 3, range: 5 };
  const q: Posture = {
    pelvis: 'hips', rigHip: 'hip', rigShoulder: null, frames: { tilt: 3, sway: 0, of: 3 },
    tilt: { reference: range, rig: range, ratio: 1 }, sway: null,
    tiltTrack: { source: 'keys', frames: 3, declined: [] },
  };
  expect(postureLines(q)[0]).toContain('all 3 frames from the track');
  q.tiltTrack = { source: 'keys', frames: 1, declined: [[1, 2]] };
  expect(postureLines(q)[0]).toContain('1 of 3 frames from the track, the hip line on the 2 it declined (frames 1–2)');
});
