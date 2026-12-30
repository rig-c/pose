import { expect, test } from 'bun:test';
import { clean } from '../src/clean.ts';
import { CLOTH_SPEC, parseWindows, positionOf, readCloth, readHands, readSpans } from '../src/compare.ts';
import { COCO_SPEC, convertCoco17, readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { seqDoc, seqOf } from './clean-fixture.ts';

const params = { loop: false, legs: 5, rest: 5 };

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`"${name}" is a valid person id, never a joint or metadata field`, () => {
    const seq = seqOf(seqDoc(5));
    for (const f of seq.frames) f.people[0]!.id = name;
    const result = clean(readPoseSequence(writePoseSequence(seq), 'pose'), params, name, 'pose');
    expect(result.seq.frames[0]!.people[0]!.id).toBe(name);
    expect(() => seqOf(seqDoc(1, undefined, (_, joints) => {
      Object.defineProperty(joints, name, { value: joints.neck, enumerable: true });
    }))).toThrow(`names joint "${name}"`);
    expect(positionOf({}, name)).toBeNull();
    expect(() => readHands(JSON.stringify({ frames: [{ t: 0, points: null, [name]: 1 }] }), 'hands')).toThrow('COMPARE_HANDS');
  });
}

test('compare only measures own points', () => {
  const joints = seqOf(seqDoc(1)).frames[0]!.people[0]!.joints;
  expect(positionOf(joints, 'mid_hip')).not.toBeNull();
  expect(positionOf(Object.create(joints), 'mid_hip')).toBeNull();
});

test('COCO conversion enforces the pose time base even for absent people', () => {
  const convert = (...times: number[]) => convertCoco17(JSON.stringify({
    format: COCO_SPEC, width: 1, height: 1, source: 'test', frames: times.map(t => ({ t, keypoints: null })),
  }), 'coco');
  expect(convert(0, 1).frames).toHaveLength(2);
  for (const times of [[-1], [0, 0], [2, 1], [NaN]]) expect(() => convert(...times)).toThrow('COCO_TIME');
});

test('clean rejects hold thresholds that cannot be read back', () => {
  const run = (speed: number, reach: number) => clean(seqOf(seqDoc(5)), { ...params, hold: { speed, reach } }, undefined, 'pose');
  expect(readPoseSequence(writePoseSequence(run(0.01, 0.03).seq), 'pose').cleaned).toBeDefined();
  expect(() => run(Infinity, 1)).toThrow('CLEAN_HOLD');
  expect(() => run(1, 0)).toThrow('--hold-reach');
  expect(() => clean(seqOf(seqDoc(1)), { ...params, legs: NaN }, undefined, 'pose')).toThrow('CLEAN_WINDOW');
});

test('cleaned record distinguishes joints and refuses duplicate rows and wrong versions', () => {
  const seq = clean(seqOf(seqDoc(5)), params, undefined, 'pose').seq;
  const read = (names: string[], untested = [0], spec = seq.cleaned!.spec as string) =>
    seqOf({ ...seq, cleaned: { ...seq.cleaned, spec, spikes: { found: names.map(joint => ({ frame: 2, joint })), untested } } });
  expect(read(['neck', 'nose']).cleaned!.spikes.found).toHaveLength(2);
  expect(() => read(['neck', 'neck'])).toThrow('repeats joint');
  expect(() => read([], [0, 0])).toThrow('repeats frame');
  expect(() => read([], [], 'unknown')).toThrow('POSE_CLEANED');
  const frame = seq.frames[0]!;
  expect(() => seqOf({ ...seqDoc(1), frames: [{ t: 0, people: [...frame.people, ...frame.people] }] })).toThrow('POSE_PERSON_ID');
  expect(() => seqOf({ ...seqDoc(1), spec: 'rig-pose-sequence/2' })).toThrow('POSE_SPEC');
});

test('hands and cloth require distinct increasing samples, known versions and finite values', () => {
  const hands = (times: number[]) => readHands(JSON.stringify({ frames: times.map(t => ({ t, points: null })) }), 'hands');
  const cloth = (times: number[], spec: string = CLOTH_SPEC) => readCloth(JSON.stringify({
    spec, hipWidth: { median: 1, unit: 'picture px' }, frames: times.map(t => ({ t, hip_x: 0, hem_mid: 0 })),
  }), 'cloth');
  expect(hands([0, 1]).times).toEqual([0, 1]);
  expect(cloth([0, 1]).times).toEqual([0, 1]);
  for (const times of [[], [1, 1], [1, 0]]) {
    expect(() => hands(times)).toThrow('COMPARE_HANDS');
    expect(() => cloth(times)).toThrow('COMPARE_CLOTH');
  }
  expect(() => cloth([0], 'unknown')).toThrow('COMPARE_CLOTH');
  expect(() => readHands('{"frames":[{"t":1e999,"points":null}]}', 'hands')).toThrow('COMPARE_HANDS');
  expect(() => readHands('{"frames":[{"t":0}]}', 'hands')).toThrow('COMPARE_HANDS');
  expect(parseWindows('0-1')).toHaveLength(1);
  expect(parseWindows('0-' + '9'.repeat(400))).toContain('finite endpoints');
});

test('switch spans are inclusive and bounded by their own report', () => {
  const spans = (frames: number[]) => readSpans(JSON.stringify({
    spec: 'rig-pose-report/1', frames: 2, switches: [{ set: '__proto__', chains: ['constructor'], frames }],
  }), 'report');
  expect(spans([0, 1]).spans[0]!.set).toBe('__proto__');
  for (const pair of [[-1, 0], [0, 2], [1, 0]]) expect(() => spans(pair)).toThrow('COMPARE_REPORT');
});
