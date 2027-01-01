import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bodyLine, faceLine, mapFaceAxis, readBody, readBodyYaw, readFace, readFaceAngles, selectYawSets } from '../src/face.ts';
import type { FaceAxis, YawSet } from '../src/map.ts';
import {
  CLEAN_SPEC, DEPTH_GAITS, DEPTH_SEGMENT_NAMES, DEPTH_SEGMENTS, DEPTH_SOURCES, PELVIS_SOURCES,
  POSE_MINOR, POSE_SPACE, POSE_SPEC, POSE_SPEC_DEPTH, POSE_SPEC_FRAMES0, POSE_SPEC_PELVIS, STATES,
  TRAVEL_IN_PLACE,
} from '../src/pose-model.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';

type Point = [number, number];

const nose: Point[] = [[1, 1], [9, 8]];
const right: Point[] = [[-1, 0], [0, 0]];
const left: Point[] = [[1, 0], [0, 0]];
const face = { sets: [{ set: 'constructor', above: 10 }] };
const dial: FaceAxis = { bone: 'dial', range: [-15, 15] };
const timeDial: FaceAxis = { ...dial, slider: '__proto__', sliderTrack: '__proto__', sliderWindow: [0, 2] };

function inheritSecond<T>(first: T, second: T): T[] {
  const values = [first];
  values.length = 2;
  Object.setPrototypeOf(values, Object.assign(Object.create(Array.prototype), { 1: second }));
  return values;
}

test('a collapsed chord holds its last projection and a zero-width torso stays finite', () => {
  expect(readFaceAngles(nose, right, left, null, null)).toEqual({ ears: false, yaw: [-45, -45], pitch: [0, 0] });
  for (const [rEar, lEar] of [[right, null], [null, left]] as const) {
    expect(readFaceAngles(nose, right, left, rEar, lEar)).toEqual(readFaceAngles(nose, right, left, null, null));
  }
  const rHip: Point[] = [[-600, 200], [-600, 200]];
  const lHip: Point[] = [[600, 200], [600, 200]];
  for (const [r, l] of [[rHip, null], [null, lHip]] as const) {
    expect(readBodyYaw(right, left, r, l, null, null, null)).toEqual(readBodyYaw(right, left, null, null, null, null, null));
  }
  expect(readBodyYaw([[0, 0]], [[0, 0]], null, null, null, null, null)).toEqual({
    standing: { shoulder: 0, hip: 0 }, yaw: [90],
  });
  expect(mapFaceAxis([-20, 0, 20], timeDial).keys).toEqual([0, 1, 2]);
});

test('finite giant inputs retain their readings and projection overflows keep the named errors', () => {
  const giantDial: FaceAxis = { ...timeDial, range: [-1e308, 1e308] };
  expect(mapFaceAxis([0], giantDial)).toMatchObject({ keys: [1], knee: [-0.8 * 1e308, 0.8 * 1e308] });
  const largeTorso = (x: number) => readBodyYaw([[-x, 0], [-x, 0]], [[x, 0], [x, 0]], null, null, null, null, null);
  expect(largeTorso(5e307)).toEqual({ standing: { shoulder: 1e308, hip: 0 }, yaw: [0, 0] });
  expect(() => largeTorso(1e308)).toThrow(/FACE_AXIS.*frame 0.*shoulder width is Infinity/);
  expect(() => readBodyYaw([[-1, 0]], [[1, 0]], [[-1e308, 1]], [[1e308, 1]], null, null, null))
    .toThrow(/FACE_AXIS.*frame 0.*hip width is Infinity/);
  expect(() => readFace(face, [[0, 1]], [[-1e308, 0]], [[1e308, 0]], null, null))
    .toThrow(/FACE_AXIS.*frame 0.*yaw NaN/);
  expect(() => mapFaceAxis(new Array<number>(1), dial))
    .toThrow(new Error('FACE_AXIS: bone "dial" frame 0 angle is undefined, expected finite degrees'));
});

test('named face input failures distinguish malformed points from a collapsed chord', () => {
  expect(() => readFaceAngles(nose, right, [[1, 0], [NaN, 0]], null, null))
    .toThrow(/FACE_AXIS.*l_eye.*frame 1.*NaN.*finite/);
});

test('named face input failures distinguish missing and inherited frame indices', () => {
  expect(() => readFaceAngles(nose, right.slice(0, 1), left, null, null))
    .toThrow(/FACE_AXIS.*r_eye.*1.*2 frames/);
});

test('a partial declared ear pair cannot silently fall back to an eyes-only reading', () => {
  expect(() => readFaceAngles(nose, right, left, right, left.slice(0, 1)))
    .toThrow(/FACE_AXIS.*l_ear.*1.*2 frames/);
});

test('an inherited point cannot fill a hole in a face track', () => {
  expect(() => readFaceAngles(inheritSecond(nose[0]!, nose[1]!), right, left, null, null))
    .toThrow(/FACE_AXIS.*nose.*frame 1.*own/);
});

test('a sets-only face refuses an empty report', () => {
  expect(() => readFace(face, [], [], [], null, null)).toThrow(/FACE_AXIS.*no frames/);
});

test('sets-only pitch still requires a finite nod contribution', () => {
  expect(() => readFace(face, nose, right, left, null, null, [0, Number.MAX_VALUE], 2))
    .toThrow(/FACE_AXIS.*frame 1.*coupled pitch.*Infinity/);
  expect(readFace(face, nose, right, left, null, null, [0, 2], 2).read.rawPitch).toEqual([0, 4]);
});

test('torso evidence refuses a nonfinite camera scale instead of zeroing the width', () => {
  expect(() => readBodyYaw(right, left, null, null, null, [1, Infinity], null))
    .toThrow(/FACE_AXIS.*scale.*frame 1.*Infinity/);
});

test('an empty torso cannot produce a standing width', () => {
  expect(() => readBodyYaw([], [], null, null, null, null, null)).toThrow(/FACE_AXIS.*no frames/);
});

test('resolved dial limits must be finite own endpoints', () => {
  expect(() => mapFaceAxis([0], { ...dial, range: [-15, Infinity] }))
    .toThrow(/FACE_AXIS.*dial.*range.*Infinity/);
});

test('the mapped dial never emits an infinite rounded slider key', () => {
  expect(() => mapFaceAxis([0], { ...timeDial, sliderWindow: [0, 1e308] }))
    .toThrow(/FACE_AXIS.*__proto__.*frame 0.*mapped key.*Infinity/);
});

test('a rounded axis span must be finite even when the keys are finite', () => {
  expect(() => mapFaceAxis([-1e305, 1e305], dial))
    .toThrow(/FACE_AXIS.*dial.*read.*range.*Infinity/);
});

test('an inherited angle is not a dial reading', () => {
  expect(() => mapFaceAxis(inheritSecond(-10, 10), dial)).toThrow(/FACE_AXIS.*frame 1.*own/);
});

test('yaw selection preserves exact minimum duration and treats prototype-like names as strings', () => {
  expect(selectYawSets([10, 0, -1], face.sets, [0, 1, 2], 1))
    .toEqual([{ set: 'constructor', above: 10, leave: 0, spans: [[0, 1]], swaps: 2, hidesKeyed: [] }]);
  expect(selectYawSets([], face.sets, [], 0)).toEqual([]);
  expect(selectYawSets([0], [{ set: '__proto__', above: 1e308 }], [0], 0)[0]!.leave).toBe(1e308);
});

test('a missing time cannot silently suppress a yaw set', () => {
  expect(() => selectYawSets([10, 10], face.sets, [0], 0)).toThrow(/POSE_TIME.*1.*2 frames/);
});

test('yaw selection refuses sparse times and non-increasing times', () => {
  expect(() => selectYawSets([10, 10], face.sets, inheritSecond(0, 1), 0))
    .toThrow(/POSE_TIME.*frame 1.*own/);
  expect(() => selectYawSets([10, 10], face.sets, [0, 0], 0))
    .toThrow(/POSE_TIME.*frame 1.*increase/);
});

test('invalid minimum hold times cannot silently suppress or enter a yaw set', () => {
  for (const duration of [NaN, Infinity, -1]) {
    expect(() => selectYawSets([10], face.sets, [0], duration))
      .toThrow(/POSE_TIME.*minimum.*finite.*≥ 0/);
  }
});

test('a nonfinite yaw cannot silently keep a set active', () => {
  expect(() => selectYawSets([10, NaN], face.sets, [0, 1], 0)).toThrow(/FACE_AXIS.*frame 1.*NaN/);
});

test('a nonrepresentable last-frame endpoint cannot satisfy every yaw minimum', () => {
  expect(() => selectYawSets([0, 10], face.sets, [0, Number.MAX_VALUE], 1))
    .toThrow(/POSE_TIME.*frame 1.*end.*Infinity/);
});

test('yaw span arithmetic preserves a representable final interval even when doubling the time overflows', () => {
  expect(selectYawSets([0, 10], face.sets, [9e307, 1e308], 2e307)[0]!.spans).toEqual([]);
});

test('an inherited threshold cannot select a yaw set', () => {
  const decl: YawSet = Object.assign(Object.create({ above: 10 }), { set: 'constructor' });
  expect(() => selectYawSets([10], [decl], [0], 0)).toThrow(/MAP_SET_ABOVE.*constructor.*own/);
});

test('pose vocabulary preserves wire literals and ordered, own limb segments', () => {
  expect([POSE_SPEC_FRAMES0, POSE_SPEC, POSE_SPEC_PELVIS, POSE_SPEC_DEPTH, POSE_MINOR, TRAVEL_IN_PLACE, CLEAN_SPEC])
    .toEqual(['rig-c-pose-frames/0', 'rig-pose-sequence/1', 'rig-pose-sequence/1.1', 'rig-pose-sequence/1.2', 2, 'in-place', 'rig-pose-clean/1']);
  expect(POSE_SPACE).toEqual({ units: 'picture-px', origin: 'top-left', y: 'down' });
  expect(STATES).toEqual(['observed', 'occluded', 'missing', 'inferred']);
  expect(PELVIS_SOURCES).toEqual(['silhouette', 'waistband', 'below-cover', 'keys']);
  expect(DEPTH_SOURCES).toEqual(['derived', 'measured']);
  expect(DEPTH_GAITS).toEqual(['walk', 'run']);
  expect(DEPTH_SEGMENT_NAMES).toEqual(['r_upper_arm', 'r_forearm', 'r_thigh', 'r_shin', 'l_upper_arm', 'l_forearm', 'l_thigh', 'l_shin']);
  expect(Object.values(DEPTH_SEGMENTS)).toEqual([
    ['r_shoulder', 'r_elbow'], ['r_elbow', 'r_wrist'], ['r_hip', 'r_knee'], ['r_knee', 'r_ankle'],
    ['l_shoulder', 'l_elbow'], ['l_elbow', 'l_wrist'], ['l_hip', 'l_knee'], ['l_knee', 'l_ankle'],
  ]);
  for (const name of ['__proto__', 'constructor', 'toString']) {
    expect(Object.hasOwn(DEPTH_SEGMENTS, name)).toBe(false);
  }
});

test('pose wire controls preserve minor, field order and named refusals', () => {
  const raw = '{"spec":"rig-pose-sequence/1.2","space":{"units":"picture-px","origin":"top-left","y":"down"},"width":2,"height":2,"source":"control","pelvisSource":"keys","frames":[{"t":0,"pelvisTilt":null,"depth":{"l_shin":{"ratio":0.5,"sign":-1,"source":"measured"},"r_thigh":{"ratio":1,"sign":0,"source":"measured"}},"people":[{"id":"constructor","joints":{}}]}]}';
  const out = writePoseSequence(readPoseSequence(raw, 'pose'));
  expect(out).toContain('"spec": "rig-pose-sequence/1.2"');
  const written = JSON.parse(out) as { frames: Array<{ depth: object }> };
  expect(Object.keys(written.frames[0]!.depth)).toEqual(['r_thigh', 'l_shin']);
  expect(writePoseSequence(readPoseSequence(out, 'pose'))).toBe(out);
  expect(createHash('sha256').update(out).digest('hex')).toBe('3f19fb5d04770f98380e9e6a526f57acf30d299380d5963a0871b3be52f044d3');
  for (const name of ['__proto__', 'constructor', 'toString']) {
    expect(() => readPoseSequence(raw.replace('"l_shin"', JSON.stringify(name)), 'pose')).toThrow(/POSE_DEPTH/);
  }
  expect(() => readPoseSequence(raw.replace('"ratio":0.5', '"ratio":1e999'), 'pose')).toThrow(/POSE_DEPTH.*finite/);
  expect(() => readPoseSequence(raw.replace('"ratio":0.5', '"ratio":-1'), 'pose')).toThrow(/POSE_DEPTH.*≥ 0/);
  expect(() => readPoseSequence(raw.replace('"frames":[{', '"frames":[null,{'), 'pose')).toThrow(/POSE_FRAME/);
});

test('valid face and body readings, selector spans and diagnostic lines keep their baseline bytes', () => {
  const rEye: Point[] = [[-10, 0], [-10, 0], [-7, 0], [-10, 0], [-10, 0]];
  const lEye: Point[] = [[10, 0], [10, 0], [7, 0], [10, 0], [10, 0]];
  const rEar: Point[] = [[-15, 0], [-15, 0], [-8, 0], [-15, 0], [-15, 0]];
  const lEar: Point[] = [[15, 0], [15, 0], [22, 0], [15, 0], [15, 0]];
  const points: Point[] = [[0, 1], [-2, 2], [-1, 3], [-2, 1], [0, 1]];
  const times = [0, 0.1, 0.2, 0.3, 0.4];
  const f = readFace({ yaw: dial, pitch: timeDial }, points, rEye, lEye, rEar, lEar, [0, 5, 20, 3, 0], 2.8);
  f.sets = selectYawSets(f.read.rawYaw, face.sets, times, 0.1);
  const b = readBody({ yaw: dial }, rEye, lEye, null, null, null, [1, 1, 1, 1.1, 1], f.read.rawYaw);
  b.sets = selectYawSets(b.read.rawYaw, face.sets, times, 0.1);
  const bytes = JSON.stringify([f, faceLine(f), b, bodyLine(b)]);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe('080d9babfbf8be4281e52f85aaa7b4a41ba5408b3aae0d0c64dfe3bbc6519499');
});

test('raw-source mutant anchors remain unique except for the two hysteresis transitions', () => {
  const source = readFileSync(new URL('../src/face.ts', import.meta.url), 'utf8');
  for (const anchor of [
    'export const FACE_KNEE = 0.8;',
    'const degs = raw.map((x) => (x < 0 ? -mapKneeSide(-x, limNeg, peakNeg) : mapKneeSide(x, limPos, peakPos)));',
    'Math.abs(xea[i]!) > EAR_CHORD_K_MIN;',
    'export const EAR_CHORD_K_RATIO = 1.8;',
    'export const EAR_CHORD_K_LO = 0.8;',
    'const mag = Math.acos(w) * DEG;',
  ]) expect(source.split(anchor)).toHaveLength(2);
  expect(source.split('if (spanSec(i, j) >= switchMin - 1e-9) {')).toHaveLength(3);
});
