import { afterEach, expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { measureRigCloth } from '../src/cloth.ts';
import { layersOf, segmentDepth } from '../src/depth.ts';
import { readMap } from '../src/map.ts';
import type { Joint, SegmentDepth } from '../src/pose.ts';
import { gate, readBuild } from '../src/rigc.ts';
import { FPS, made, makeSkirtRig, tempDir } from './cloth-fixture.ts';
import { check, scenarios, text, workflow, type Workflow } from './release-workflow-fixture.ts';

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const shadows = ['constructor', '__proto__', 'toString'];

test('cloth resolves only declared slot and animation names', () => {
  const dir = tempDir();
  const { rigPath, mapPath } = makeSkirtRig(dir);
  const motion = {
    spec: 'rigc-motion/1', archetype: 'wave', cut: 'wave', easings: {},
    animations: { dance: { duration: 2, tracks: [
      { bone: 'hip', property: 'translate', keys: [{ t: 0, v: [0, 0] }, { t: 2, v: [1, 0] }] },
    ] } },
  };
  const g = gate(rigPath, motion, join(dir, 'build'), 'spine');
  expect(g.green, g.fails.join('\n')).toBe(true);
  const doc = readBuild(g.build);
  const map = readMap(readFileSync(mapPath, 'utf8'), mapPath);
  const read = (slot: string, animation: string) => measureRigCloth(doc, map, mapPath, {
    rigWhere: g.build, animation, skirtSlots: [slot], fps: FPS,
  });
  expect(read('skirt', 'dance').doc).toBeDefined();
  for (const name of shadows) {
    expect(() => read(name, 'dance')).toThrow(`CLOTH_SLOT: --skirt-slots names "${name}"`);
    expect(() => read('skirt', name)).toThrow(`has no animation "${name}"`);
  }
}, 60_000);

const segment = (sign: SegmentDepth['sign'], ratio = 0.8): SegmentDepth => ({ ratio, sign, source: 'measured' });
const joint = (y: number): Joint => ({ state: 'observed', at: [0, y] });
const legs = {
  r_hip: joint(0), r_knee: joint(4), r_ankle: joint(8),
  l_hip: joint(0), l_knee: joint(4), l_ankle: joint(8),
};
const flat = segment(0, 1);
const pair = { r_thigh: flat, l_thigh: flat, r_shin: flat, l_shin: flat };

test('depth clamps overlong segments and rejects division by zero', () => {
  expect(segmentDepth(segment(1), 4)).toBeCloseTo(3);
  expect(segmentDepth(segment(-1), 4)).toBeCloseTo(-3);
  for (const ratio of [0, 1, 1.01]) expect(segmentDepth(segment(1, ratio), 4)).toBe(0);
});

test('a missing distal joint drops only its own leg from a tie', () => {
  expect(layersOf(legs, pair).order).toEqual([['r_leg', 'l_leg']]);
  expect(layersOf({ ...legs, r_ankle: { state: 'missing' } }, pair).order).toEqual([['l_leg']]);
});

test('shin sign breaks a tie in either direction regardless of unrelated own keys', () => {
  for (const key of shadows) {
    const depth = { ...pair, [key]: segment(1) };
    expect(Object.hasOwn(depth, key)).toBe(true);
    expect(layersOf(legs, depth).order).toEqual([['r_leg', 'l_leg']]);
    expect(layersOf(legs, { ...depth, r_shin: segment(1) }).order).toEqual([['r_leg'], ['l_leg']]);
    expect(layersOf(legs, { ...depth, r_shin: segment(-1) }).order).toEqual([['l_leg'], ['r_leg']]);
  }
});

for (const key of shadows) {
  test(`release YAML cannot substitute an own ${key} key for the target step id`, () => {
    const valid = workflow();
    check(valid, scenarios[0]);
    const at = valid.jobs.release.steps.findIndex((step) => step.id === 'target');
    const changed = Bun.YAML.parse(text.replace('        id: target', `        "${key}": target`)) as Workflow;
    const step = changed.jobs.release.steps[at];
    expect(Object.hasOwn(step, key)).toBe(true);
    expect(step.id).toBeUndefined();
    expect(() => check(changed, scenarios[0])).toThrow(/toBeGreaterThanOrEqual/);
  }, 15_000);
}

test('the release resolver cannot continue past a failed gate', () => {
  const wf = workflow();
  check(wf, scenarios[0]);
  wf.jobs.release.steps.find((step) => step.id === 'target')!['continue-on-error'] = true;
  expect(() => check(wf, scenarios[0])).toThrow(/toBeUndefined/);
}, 15_000);
