import { expect, test } from 'bun:test';
import { readModel } from '@rig-c/core/core';
import { Plate } from '@rig-c/core/plate';
import { PELVIS_KEYS_SPEC, readPelvis, readPelvisKeys, withPelvis, type PelvisMode } from '../src/pelvis.ts';
import { POSE_SPACE, POSE_SPEC, type PoseSequence } from '../src/pose.ts';
import { reduceKeys, reduceScale, reduceUnderScale, samplesOf, setupLocal, M2_IDENTITY } from '../src/reduce.ts';
import { landed, measureShoulderLanding, poseFrames, type Landing } from '../src/verify.ts';

const names = ['constructor', '__proto__', 'toString'];
const doc = readModel(JSON.stringify({
  spec: 'rigc-compiled/1', spine: { sha256: '0'.repeat(64) }, referenceScale: 1,
  images: [], pageGrids: [], droppedStates: [], absentParts: [], meshBones: [], meshes: [],
  physics: [], deformTransforms: [], trackDerivations: [], rig: {},
  bones: [{ name: 'root' }], constraints: [], animations: [], events: [], slots: [], skins: [],
}), 'landing control');

test('landing needs a finite distance and tolerance, even for prototype names', () => {
  for (const bone of names) {
    const row: Landing = { bone, worst: 1, tolerance: 1, frame: 0, kind: 'angle' };
    expect(landed(row)).toBe(true);
    for (const worst of [-1, NaN, Infinity, 2]) expect(landed({ ...row, worst })).toBe(false);
    expect(landed({ ...row, tolerance: Infinity })).toBe(false);
    expect(() => measureShoulderLanding(doc, 'a', [0], [{ point: bone, at: [] }])).toThrow(`"${bone}" has 0 targets`);
  }
  expect(() => measureShoulderLanding(doc, 'a', [0], [])).toThrow('shoulder track');
});

test('posing and fitting refuse empty, duplicate, reversed and non-finite frame times', () => {
  expect(samplesOf([0])).toEqual([0]);
  for (const times of [[], [0, 0], [1, 0], [NaN], [0, Infinity]]) {
    expect(() => poseFrames(doc, 'a', times)).toThrow('POSE_LANDS');
    expect(() => samplesOf(times)).toThrow(/no frames|frame .* time/);
  }
});

test('pelvis keys require own, ordered finite frames and degrees', () => {
  const key = { frame: 0, deg: 1 };
  const read = (keys: object[], n = 2) => readPelvisKeys(JSON.stringify({ spec: PELVIS_KEYS_SPEC, keys }), 'control', n);
  expect(read([key])).toEqual([1, 1]);
  for (const name of names) expect(() => read([{ ...key, [name]: 1 }])).toThrow(name);
  for (const keys of [[], [key, key], [{ deg: 1 }], [{ frame: 0 }]]) expect(() => read(keys)).toThrow('PELVIS_KEYS');
  expect(() => read([key], 1.5)).toThrow('positive integer');
  expect(() => readPelvisKeys(`{"spec":"${PELVIS_KEYS_SPEC}","keys":[{"frame":0,"deg":1e999}]}`, 'control', 2)).toThrow('deg');
});

test('pelvis ignores inherited hips and declines coincident hips', () => {
  const plate = new Plate(8, 8);
  const hip = { state: 'observed' as const, at: [1, 1] as [number, number] };
  const joints = { r_hip: hip, l_hip: hip };
  expect(readPelvis(plate, joints, 'silhouette')).toMatchObject({ kind: 'hips side-on' });
  expect(readPelvis(plate, Object.create(joints), 'silhouette')).toMatchObject({ kind: 'no hips' });
  expect(() => readPelvis(plate, joints, 'constructor' as PelvisMode)).toThrow('PELVIS_MODE');
});

test('a declined tilt must be explicit and the person name is literal', () => {
  const seq: PoseSequence = { spec: POSE_SPEC, space: POSE_SPACE, source: 'control', width: 8, height: 8,
    frames: [{ t: 0, people: names.map(id => ({ id, joints: {} })) }] };
  for (const name of names) {
    expect(withPelvis(seq, name, [null], 'keys').frames[0]!.people.map(p => p.id)).toEqual([name]);
    for (const tilt of [[], [1, 2], [NaN]]) expect(() => withPelvis(seq, name, tilt, 'keys')).toThrow('PELVIS_TRACK');
  }
});

const keep = new Set<number>();
test('reduction preserves prototype names and rejects duplicate, missing and non-finite tracks', () => {
  const bones = names.map(bone => ({ bone, above: null, dense: [1], keep }));
  expect([...reduceKeys([0], bones, 1, null).rotate.keys()]).toEqual(names);
  expect(() => reduceKeys([0], [...bones, ...bones], 1, null)).toThrow('given twice');
  const b = bones[0]!;
  expect(() => reduceKeys([0], [{ ...b, above: '__proto__' }], 1, null)).toThrow('not among');
  expect(() => reduceKeys([0], [{ ...b, dense: [] }], 1, null)).toThrow('dense key');
  expect(() => reduceKeys([0], [{ ...b, dense: [NaN] }], 1, null)).toThrow('dense at frame 0');
  expect(() => reduceKeys([0], [], 1, { ...b, dense: [[0, NaN]], parent: null, tolerance: 1 })).toThrow('two finite');
  expect(() => reduceScale([0], b.bone, [Infinity], keep, 1)).toThrow('scale at frame 0');
  for (const t of [0, -1, NaN, Infinity]) {
    expect(() => reduceKeys([0], bones, t, null)).toThrow('tolerance');
    expect(() => reduceScale([0], b.bone, [1], keep, t)).toThrow('tolerance');
    expect(() => reduceUnderScale([0], [], 1, t)).toThrow('scale tolerance');
  }
});

test('under-scale parents must have a complete track and a unique child name', () => {
  const rigid = { world0: M2_IDENTITY, turn: [0], scale: [1] };
  const b = { bone: '__proto__', parent: { via: M2_IDENTITY, rigid }, local: M2_IDENTITY, len0: 1, target: [0], asked: [1], dense: [0], keep };
  expect(reduceUnderScale([0], [b], 1, 1).rotate.has(b.bone)).toBe(true);
  expect(() => reduceUnderScale([0], [b, b], 1, 1)).toThrow('given twice');
  expect(() => reduceUnderScale([0], [{ ...b, len0: 0 }], 1, 1)).toThrow('setup length');
  expect(() => setupLocal([0, 0, 0, 1], M2_IDENTITY)).toThrow('determinant');
  rigid.turn = [];
  expect(() => reduceUnderScale([0], [b], 1, 1)).toThrow('parent turn');
});
