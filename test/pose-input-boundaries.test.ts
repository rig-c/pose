import { expect, test } from 'bun:test';
import { mapFaceAxis, readBodyYaw, readFace, selectYawSets } from '../src/face.ts';
import { MAP_SPEC, readMap, resolveMap, type RestBone, type RigSlider } from '../src/map.ts';
import { CLEAN_SPEC, measuredFrames, personTrack, POSE_SPACE, POSE_SPEC, readPoseSequence, type Joint } from '../src/pose.ts';
import { retarget } from '../src/retarget.ts';
import { Refusal } from '../src/problems.ts';

const chain = (name: string) => ({ name: 'arm', bones: [name], joints: ['r_shoulder', 'r_elbow'] });
const bone = (name: string): RestBone => ({
  name, parent: null, active: true, length: 1, rotationX: 0, rotationY: 90,
  scaleX: 1, scaleY: 1, worldX: 0, worldY: 0, a: 1, b: 0, c: 0, d: 1,
});
const point = (x: number): Joint => ({ state: 'observed', at: [x, 0] });
const json = (value: unknown) => JSON.stringify(value).replaceAll('"overflow"', '1e999');

test('a neutral angle stays at the slider midpoint even if the range width overflows', () => {
  const slider: RigSlider = {
    name: 'look', animation: 'look', duration: 2, bone: null, property: null,
    from: 0, to: 1, scale: 1, range: [-1, 1],
  };
  for (const limit of [15, 1e308]) {
    const face = { yaw: { slider: slider.name, range: [-limit, limit] } };
    const map = readMap(json({ spec: MAP_SPEC, chains: [chain('upper')], face }), 'slider');
    resolveMap(map, new Map([['upper', bone('upper')]]), 'slider', undefined, undefined, new Map([[slider.name, slider]]));
    const reading = mapFaceAxis([0], map.face!.yaw!);
    expect(reading.keys).toEqual([1]);
    expect(reading.knee).toEqual([-0.8 * limit, 0.8 * limit]);
  }
});

test('a sets-only face reports finite angles or names the overflowing frame', () => {
  const face = { sets: [{ set: 'turn', above: 10 }] };
  const read = (x: number) => readFace(face, [[0, 1]], [[-x, 0]], [[x, 0]], null, null);
  expect(read(1).read.rawYaw).toEqual([0]);
  expect(() => read(1e308)).toThrow(Refusal);
  expect(() => read(1e308)).toThrow(/FACE_AXIS.*frame 0.*yaw NaN/);
  const huge = selectYawSets([0], [{ set: 'turn', above: 1e308 }], [0], 0);
  expect(huge[0]).toMatchObject({ leave: 1e308, spans: [], swaps: 0 });
});

test('two equal widths keep their standing width and zero yaw until the projection itself overflows', () => {
  const body = (x: number) => readBodyYaw([[-x, 0], [-x, 0]], [[x, 0], [x, 0]], null, null, null, null, null);
  for (const x of [5, 5e307]) expect(body(x)).toEqual({ standing: { shoulder: 2 * x, hip: 0 }, yaw: [0, 0] });
  expect(() => body(1e308)).toThrow(Refusal);
  expect(() => body(1e308)).toThrow(/FACE_AXIS.*frame 0.*shoulder width is Infinity/);
  expect(() => readBodyYaw([[-1, 0]], [[1, 0]], [[-1e308, 1]], [[1e308, 1]], null, null, null))
    .toThrow(/FACE_AXIS.*frame 0.*hip width is Infinity/);
});

test('a hold at the yaw threshold needs a real frame and a finite axis reading', () => {
  const axis = { bone: 'dial', range: [-15, 15] as [number, number] };
  const sets = [{ set: 'constructor', above: 10 }];
  expect(selectYawSets([], sets, [], 0)).toEqual([]);
  expect(selectYawSets(mapFaceAxis([10, 0, -1], axis).keys, sets, [0, 1, 2], 0))
    .toMatchObject([{ set: 'constructor', spans: [[0, 1]], swaps: 2 }]);
  expect(() => mapFaceAxis([], axis)).toThrow(/FACE_AXIS.*no readings/);
  const sparse = new Array<number>(2);
  sparse[0] = 10;
  for (const raw of [sparse, [10, NaN], [10, Infinity], [10, -Infinity]]) {
    expect(() => mapFaceAxis(raw, axis)).toThrow(/FACE_AXIS.*frame 1.*expected finite/);
  }
});

for (const name of ['__proto__', 'constructor']) {
  test(`a support bone named ${name} needs its own finite drawn angle`, () => {
    const read = (drawn: object, support: string[] = ['arm']) => readMap(json({
      spec: MAP_SPEC, chains: [chain(name)],
      alternates: [{
        name: 'brace', slots: { hand: 'grip' }, chains: ['arm'], support, drawn, bind: [[0, 1]],
        pose: { r_shoulder: [0, 0], r_elbow: [1, 0] },
      }],
    }), 'gesture');
    const map = read({ [name]: 10 });
    const rest = new Map([[name, bone(name)]]);
    const slots = new Map([['hand', { setup: null, attachments: new Set(['grip']) }]]);
    resolveMap(map, rest, 'gesture', slots);
    const frames = [0, 1].map(() => ({ r_shoulder: point(0), r_elbow: point(1) }));
    const result = retarget(rest, map, frames, [0, 1], {
      minScore: 0.3, bends: 'refuse', bendTolerance: 0, flip: 'off', short: 'off',
      switchTolerance: 25, switchMin: 0, switchAt: 'first',
    }, slots);
    expect(result.targets.get(name)).toEqual([10, 10]);
    expect(() => read({})).toThrow('MAP_ALT_SUPPORT');
    expect(() => read({ [name]: 'overflow' })).toThrow('MAP_ALT_DRAWN');
    for (const support of [[], new Array<string>(1)]) {
      expect(() => read({ [name]: 10 }, support)).toThrow('MAP_ALT_SUPPORT');
    }
  });

  test(`a person named ${name} resolves by id but cannot add a joint by that name`, () => {
    const read = (joints: object) => readPoseSequence(json({
      spec: POSE_SPEC, source: 'test', space: POSE_SPACE, width: 2, height: 2,
      frames: [{ t: 0, people: [{ id: name, joints }] }],
    }), 'sequence');
    const seq = read({ nose: point(1) });
    expect(personTrack(seq, name, 'sequence')).toEqual([{ nose: point(1) }]);
    expect(() => read({ [name]: point(1) })).toThrow('POSE_JOINT_NAME');
  });
}

test('only validated, covered hip runs reach the measured frame set', () => {
  const read = (runs: unknown[]) => readPoseSequence(json({
    spec: POSE_SPEC, source: 'test', space: POSE_SPACE, width: 2, height: 2,
    frames: [{ t: 0, people: [] }],
    cleaned: {
      spec: CLEAN_SPEC, params: { loop: false, legs: 1, rest: 1, hipsInferred: {
        by: 'measured', method: 'line', read: runs, interpolated: [], held: [], declined: [],
      } },
      spikes: { found: [], untested: [] }, jitter: { before: null, after: null },
    },
  }), 'sequence');
  expect(measuredFrames(read([[0, 0]]).cleaned!.params.hipsInferred)).toEqual(new Set([0]));
  expect(measuredFrames({ by: 'declared' })).toBeNull();
  for (const runs of [[], new Array(1), [[0, 'overflow']], [[0, 1]]]) {
    expect(() => read(runs)).toThrow('POSE_CLEANED');
  }
});
