import { mergeProblems, readFragment } from '../src/idle.ts';
import {
  afterEach, BASE, existsSync, expect, fails, made, poseDoc, retarget, rmSync, setup, SLOW, test,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

const spec = 'rig-pose-tracks/1';
const track = (t: number) => ({ bone: 'head', property: 'rotate', keys: [{ t, v: [0] }] });
const problems = (...times: number[]) => {
  const tracks = readFragment({ spec, tracks: times.map(track) }, 'fragment');
  return mergeProblems(tracks, 'fragment', 'dance', [], 1, {}).map((p) => p.code);
};

test('fragment key times must be finite even before JSON serialization', () => {
  expect(problems(0.5)).toEqual([]);
  for (const t of [NaN, Infinity, -Infinity]) {
    expect(() => problems(t)).toThrow(/MERGE_SPEC: fragment tracks\[0\] keys\[0\] "t"/);
  }
});

test('a merge needs tracks and cannot key the same channel twice', () => {
  expect(() => readFragment({ spec }, 'fragment')).toThrow(/MERGE_SPEC: fragment/);
  expect(() => problems()).toThrow(/MERGE_SPEC: fragment: "tracks" is empty/);
  expect(problems(0)).toEqual([]);
  expect(problems(0, 1)).toEqual(['MERGE_CONFLICT']);
});

test('absolute fragment times include both endpoints and refuse either overrun', () => {
  expect(problems(-Number.EPSILON)).toEqual(['MERGE_TIME']);
  expect(problems(0)).toEqual([]);
  expect(problems(1)).toEqual([]);
  expect(problems(1 + Number.EPSILON)).toEqual(['MERGE_TIME']);
});

test('a permanently collapsed upper arm has no direction and emits no motion', () => {
  expect(retarget(setup()).status).toBe(0);
  const pose = poseDoc(BASE, (_, joints) => { joints.r_elbow!.at = joints.r_shoulder!.at; });
  const c = setup({ pose });
  const result = retarget(c);
  expect(result.status).toBe(1);
  expect(fails(result)).toContain('FAIL  POSE_SEGMENT_ZERO: chain "arm_r" — bone "sleeve_r0"\'s segment r_shoulder → r_elbow has zero length on every frame; it has no direction');
  expect(existsSync(c.out)).toBe(false);
}, SLOW);
