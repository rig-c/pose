import { expect, test } from 'bun:test';
import { bodyLine, faceLine, mapFaceAxis, readBody, readFace, readFaceAngles, selectYawSets } from '../src/face.ts';
import type { FaceAxis, FaceMap } from '../src/map.ts';

type Point = [number, number];

const dial: FaceAxis = { bone: 'constructor', range: [-15, 15] };
const timeDial: FaceAxis = { ...dial, sliderTrack: '__proto__', sliderWindow: [0, 2] };
const nose: Point[] = [[1, 1], [0, 1]];
const right: Point[] = [[-1, 0], [-1, 0]];
const left: Point[] = [[1, 0], [1, 0]];

function inheritSecond<T>(first: T, second: T): T[] {
  const values = [first];
  values.length = 2;
  Object.setPrototypeOf(values, Object.assign(Object.create(Array.prototype), { 1: second }));
  return values;
}

test('knee compression keeps an interior key when only the intermediate product overflows', () => {
  for (const factor of [1, 1e200]) {
    const reading = mapFaceAxis([9 * factor, 20 * factor], { ...dial, range: [0, 10 * factor] });
    expect(reading.keys[0]! / factor).toBeCloseTo(8 + 2 / 12, 3);
    expect(reading.keys[1]! / factor).toBeCloseTo(10, 10);
  }
});

test('a finite even eye-span median preserves the ear-chord weight', () => {
  for (const factor of [1, 1e306]) {
    const widths = [81, 100, 100, 100].map(x => x * factor);
    const noses: Point[] = widths.map(() => [0, 0]);
    const rEyes: Point[] = widths.map(w => [-w / 2, 0]);
    const lEyes: Point[] = widths.map(w => [w / 2, 0]);
    const rEars: Point[] = [[0, 0], ...rEyes.slice(1)];
    const lEars: Point[] = [[widths[0]!, 0], ...lEyes.slice(1)];
    const reading = readFaceAngles(noses, rEyes, lEyes, rEars, lEars);
    const raw = Math.atan(0.25) * 180 / Math.PI;
    expect(reading.yaw[0]).toBeCloseTo(0.8 * 45 + 0.2 * raw, 8);
    expect(reading.pitch).toEqual([0, 0, 0, 0]);
  }
});

test('an even pitch baseline with finite projections does not saturate from median overflow', () => {
  const eyesR: Point[] = [[-0.5, 0], [-0.5, 0]];
  const eyesL: Point[] = [[0.5, 0], [0.5, 0]];
  for (const y of [2, 1e308, -1e308]) {
    const reading = readFaceAngles([[0, y], [0, y]], eyesR, eyesL, null, null);
    expect(reading.pitch).toEqual([0, 0]);
  }
});

test('a saturated angle cannot disguise an infinite normalized face projection', () => {
  expect(readFaceAngles([[1, 0]], [[-0.05, 0]], [[0.05, 0]], null, null).yaw[0]).toBeCloseTo(-87.137595, 5);
  expect(() => readFaceAngles([[1e308, 0]], [[-0.05, 0]], [[0.05, 0]], null, null))
    .toThrow(/FACE_AXIS.*frame 0.*nose horizontal projection.*-Infinity/);
});

test('resolved time sliders require ordered own finite window endpoints and allow zero duration', () => {
  expect(mapFaceAxis([-20, -0, 20], timeDial).keys).toEqual([0, 1, 2]);
  expect(mapFaceAxis([5], { ...timeDial, sliderWindow: [0, 0] }).keys).toEqual([0]);
  const inherited: [number, number] = [0, 2];
  Object.setPrototypeOf(inherited, Object.assign(Object.create(Array.prototype), { 1: 2 }));
  Reflect.deleteProperty(inherited, 1);
  const windows: Array<[number, number]> = [[2, 0], [-1, 2], inherited, [0, NaN], [0, Infinity]];
  for (const sliderWindow of windows) {
    expect(() => mapFaceAxis([0], { ...timeDial, sliderWindow }))
      .toThrow(/FACE_AXIS.*__proto__.*window.*own finite/);
  }
});

test('only own map axes generate keys and prototype-like target names stay literal', () => {
  const own = { yaw: dial, ['__proto__']: 'literal' };
  const inherited: FaceMap = Object.assign(Object.create({ pitch: timeDial }), own);
  const reading = readFace(inherited, nose, right, left, null, null);
  expect(reading.yaw?.bone).toBe('constructor');
  expect(reading.pitch).toBeUndefined();
  expect(readFace({ pitch: timeDial }, nose, right, left, null, null).pitch?.sliderTrack).toBe('__proto__');
  const body: FaceMap = Object.create({ yaw: dial });
  expect(readBody(body, right, left, null, null, null, null, null).yaw).toBeUndefined();
  expect(readBody(own, right, left, null, null, null, null, null).yaw?.bone).toBe('constructor');
});

test('active nod requires aligned samples and a finite gain even on zero residuals', () => {
  const read = (residual: number[], gain: number) => readFace({ pitch: dial }, nose, right, left, null, null, residual, gain);
  expect(read([-0, 2], 2).pitch?.keys).toEqual([0, 4]);
  expect(() => read([-0], 2)).toThrow(/FACE_AXIS.*nod residual.*1.*2 frames/);
  for (const gain of [NaN, Infinity, -Infinity]) {
    expect(() => read([-0, 0], gain)).toThrow(/FACE_AXIS.*nod gain.*finite/);
  }
});

test('fractional yaw hysteresis compares exact degrees and rounds the report', () => {
  const sets = [{ set: '__proto__', above: 20.0004 }];
  const leave = sets[0]!.above - 10;
  const times = [0, 1, 2, 3];
  const reading = selectYawSets([21, leave, 10.0002, 0], sets, times, 0);
  expect(reading).toEqual([{ set: '__proto__', above: 20.0004, leave: 10, spans: [[0, 1]], swaps: 2, hidesKeyed: [] }]);
});

test('sparse or inherited samples still refuse and signed-zero output keys serialize as zero', () => {
  expect(() => mapFaceAxis(inheritSecond(0, 1), dial)).toThrow(/FACE_AXIS.*frame 1.*own/);
  expect(() => readFaceAngles(nose, new Array<Point>(2), left, null, null)).toThrow(/FACE_AXIS.*r_eye.*frame 0.*own/);
  expect(() => selectYawSets([20, 20], [{ set: 'toString', above: 20 }], inheritSecond(0, 1), 0))
    .toThrow(/POSE_TIME.*frame 1.*own/);
  const key = mapFaceAxis([-0], dial).keys[0];
  expect(Object.is(key, 0)).toBe(true);
});

test('ordinary rounded keys and diagnostic lines provide a byte control', () => {
  const face = readFace({ yaw: dial, pitch: timeDial }, nose, right, left, null, null, [-0, 2], 2);
  const body = readBody({ yaw: dial }, right, left, null, null, null, null, face.read.rawYaw);
  const bytes = JSON.stringify([face.yaw?.keys, face.pitch?.keys, body.yaw?.keys, faceLine(face), bodyLine(body)]);
  expect(bytes).toBe(JSON.stringify([
    [-15, 0], [1, 1.267], [0, 0],
    'nose against r_eye + l_eye (ears absent): read yaw −45.0° … +0.0° (45.0°), pitch +0.0° … +4.0° (4.0°); '
      + 'mapped yaw → bone "constructor" [-15, 15]° (knee [-12, 12]°): −15.0° … +0.0° (scale 0.333/1.000, r=1.000), '
      + 'pitch → bone "constructor" [-15, 15]° (knee [-12, 12]°): +1.0° … +1.3° (scale 1.000/1.000, r=1.000)',
    'r_shoulder + l_shoulder, r_hip + l_hip (standing shoulder 2.0px, hip 0.0px): read yaw +0.0° … +0.0° (0.0°), '
      + 'opening (frames 0–1) +0.0° … +0.0° (max |yaw| 0.0°); ≥ 45°: none; '
      + 'mapped yaw → bone "constructor" [-15, 15]° (knee [-12, 12]°): +0.0° … +0.0° (scale 1.000/1.000, r=1.000)',
  ]));
});
