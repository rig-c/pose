import { afterEach, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { seqDoc, seqOf } from './clean-fixture.ts';
import { HOLD, runClean, spansOf } from './clean-hold-fixture.ts';
import { makeSeq, run } from './compare-fixture.ts';
import { linesOf, made, retarget, setup, SLOW } from './retarget-fixture.ts';
import { chestAt, reachTrunk } from './retarget-pelvis-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

test('hold includes exactly half a second at 30 fps', () => {
  const still = (n: number) => runClean(seqDoc(n, () => [0, 0]), HOLD);
  expect(still(14).holds).toEqual([]);
  expect(spansOf(still(15)).r_wrist).toEqual([[0, 14]]);
});

test('hold speed is strict even when reach admits the entire path', () => {
  const moving = (step: number) => runClean(seqDoc(20, (_, i) => [step * i, 0]), { speed: 0.015, reach: 0.5 });
  expect(moving(1.5).holds).toEqual([]);
  expect(spansOf(moving(1.25)).r_wrist).toEqual([[0, 19]]);
});

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`a joint named ${name} is an own entry and is refused before cleaning`, () => {
    const input = (key: string) => seqDoc(15, () => [0, 0], (i, joints) => {
      if (i === 0) Object.defineProperties(joints, { [key]: { value: joints.r_wrist, enumerable: true } });
    });
    expect(() => runClean(input(name), HOLD)).toThrow(new RegExp(`POSE_JOINT_NAME: .*names joint "${name}"`));
    expect(spansOf(runClean(input('r_wrist'), HOLD)).r_wrist).toEqual([[0, 14]]);
  });
}

test('pelvis tilt accepts the positive half turn only', () => {
  const track = (pelvisTilt: number) => seqOf({
    ...makeSeq(2), spec: 'rig-pose-sequence/1.1', pelvisSource: 'keys',
    frames: makeSeq(2).frames.map((frame) => ({ ...frame, pelvisTilt })),
  });
  expect(() => track(-180)).toThrow('POSE_PELVIS');
  expect(track(180).frames[0]!.pelvisTilt).toBe(180);
});

test('reach warns one reported step beyond a fifth of the hip-to-neck segment', () => {
  const warnings = (offset: number) => {
    const result = retarget(setup({ rig: { bones: chestAt(offset) }, map: reachTrunk() }));
    expect(result.status).toBe(0);
    expect(linesOf(result, 'REACH-ORIGIN')).toHaveLength(1);
    return linesOf(result, 'WARN');
  };
  expect(warnings(30)).toEqual([]);
  expect(warnings(30.15)[0]).toContain('REACH_ORIGIN');
}, SLOW);

test('compare allows one millisecond but refuses another microsecond', () => {
  const shifted = (dt: number) => run(makeSeq(48, undefined, true, dt));
  expect(shifted(0.001).findings).toEqual([]);
  expect(() => shifted(0.001001)).toThrow('COMPARE_TIMES');
});

test('compare refuses a missing final frame even with a matching prefix', () => {
  expect(() => run(makeSeq(47))).toThrow('COMPARE_FRAMES');
  expect(run(makeSeq(48)).findings).toEqual([]);
});
