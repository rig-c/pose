import { expect, test } from 'bun:test';
import { clean, savitzkyGolay, type Series } from '../src/clean.ts';
import { readPoseSequence } from '../src/pose.ts';
import { fillLeading, headOf, hipOf, meanSecondDiff, wrap } from '../src/retarget-readings.ts';
import { seqDoc, seqOf } from './clean-fixture.ts';

const params = { loop: false, legs: 5, rest: 5 };

test('clean input refuses empty, duplicate and non-finite times and accepts a single frame', () => {
  expect(() => seqOf(seqDoc(0))).toThrow('POSE_FRAMES');
  const doc = seqDoc(2);
  const frames = doc.frames as Array<{ t: number }>;
  frames[1]!.t = 0;
  expect(() => seqOf(doc)).toThrow('times must strictly increase');
  const overflow = JSON.stringify(doc).replace('"t":0', '"t":1e999');
  expect(() => readPoseSequence(overflow, 'mem')).toThrow('finite number of seconds');
  const one = seqOf(seqDoc(1));
  expect(clean(one, params, undefined, 'mem').seq.frames).toEqual(one.frames);
  expect(() => clean(one, { ...params, loop: true }, undefined, 'mem')).toThrow('CLEAN_LOOP');
});

test('CLEAN_TRUNK refuses a collapsed median but tolerates a single collapsed sample', () => {
  const run = (count: number) => clean(seqOf(seqDoc(5, () => [0, 0], (i, joints) => {
    if (i < count) joints.neck!.at = [500, 600];
  })), params, undefined, 'mem');
  expect(() => run(3)).toThrow(/CLEAN_TRUNK: mem person "a".*is 0px/);
  expect(run(1).trunk.length).toBe(100);
});

test('wide odd windows truncate at the clip ends without signed integer wrap', () => {
  const xs: Series = [[3, 4], null, [5, 7], [9, 12], [1, 0]];
  expect(savitzkyGolay([[3, 4]], 2 ** 31 + 1, false)).toEqual([[3, 4]]);
  expect(savitzkyGolay(xs, 2 ** 32 + 1, false)).toEqual(savitzkyGolay(xs, 9, false));
  expect(savitzkyGolay(xs, 9, false)).not.toEqual(xs);
});

test('angle readings preserve half-turns and signed zero and require a real direction', () => {
  expect([-540, -180, 180, 540, 360 * 1e10 + 1].map(wrap)).toEqual([180, 180, 180, 180, 1]);
  expect(Object.is(wrap(-360), -0)).toBe(true);
  expect(meanSecondDiff([[179, -180, -179]])).toEqual({ value: 0, triples: 1 });
  expect(meanSecondDiff([[1], []])).toEqual({ value: null, triples: 0 });
  const none = () => { throw Error('no direction'); };
  expect(() => fillLeading([NaN], none)).toThrow('no direction');
  const angles = [NaN, -0];
  fillLeading(angles, none);
  expect(Object.is(angles[0], -0)).toBe(true);
});

test('missing anchor landmarks identify the unreadable eye and hip pairs', () => {
  const map = { chains: [], translate: null, alternates: [] };
  expect(headOf(map)).toMatchObject({ problem: expect.stringContaining('no chain of the map carries the eye line') });
  expect(hipOf(map)).toMatchObject({ problem: expect.stringContaining('no chain starts at r_hip or l_hip') });
});
