import { expect, test } from 'bun:test';
import type { CompiledDocument, RawBone } from '@rig-c/core/core';
import { readMap } from '../src/map.ts';
import type { Joint, Person } from '../src/pose.ts';
import { Refusal } from '../src/problems.ts';
import { retarget } from '../src/retarget.ts';
import { restOf } from '../src/rigc.ts';
import { landed, measureLanding, measurePosture, measureShoulderLanding, poseFrames, postureLines } from '../src/verify.ts';

const hip = '__proto__', tip = 'constructor';
const doc: CompiledDocument = {
  spec: 'rigc-compiled/1', skin: 'all', referenceScale: 1,
  bones: [{ name: hip, length: 2 }, { name: tip, parent: hip, x: 2 }],
  slots: [], skins: [], constraints: [], spine: { sha256: '0'.repeat(64) }, pages: null, stated: null,
  animations: [{
    name: 'still', slots: [], deforms: [],
    constraints: { ik: [], transform: [], path: [], physics: 0, slider: [] },
    timelines: { declared: 1, duration: 1, bones: [], slots: [], later: [], attachments: [], drawOrder: [], events: [] },
  }],
};
const map = readMap(JSON.stringify({
  spec: 'rig-pose-map/1',
  chains: [{ name: 'pelvis', bones: [hip], joints: ['r_hip', 'l_hip'], bend: 'free' }],
  translate: { bone: hip, joint: 'r_hip', scale: { pose: ['r_hip', 'neck'], rig: [hip, tip] } },
}), 'landing control');
const point = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });
const frame = { r_hip: point(0, 0), l_hip: point(2, 0), neck: point(0, -2) };
const times = [0, 1];
const result = retarget(restOf(doc), map, [frame, frame], times, {
  minScore: 0.3, bends: 'refuse', bendTolerance: 0, flip: 'off', short: 'off',
  switchTolerance: 25, switchMin: 0.25, switchAt: 'first',
});
const poses = poseFrames(doc, 'still', times);
const lengths = new Map([[hip, 2], [tip, 0]]);
function changed(name: string, fields: Partial<RawBone>) {
  const pose = new Map(poses[1]!);
  pose.set(name, { ...pose.get(name)!, ...fields });
  return [poses[0]!, pose];
}
function angle(posed: typeof poses, aim = 'x') {
  const chains = [{ ...map.chains[0]!, aim: [aim] }];
  return measureLanding(doc, 'still', { ...map, chains }, result, posed)[0]!;
}

test('literal prototype names land on the axis, a descendant and the shoulder point', () => {
  for (const aim of ['x', tip]) expect(landed(angle(poses, aim))).toBe(true);
  const shoulder = (x: number) => measureShoulderLanding(doc, 'still', times, [{ point: tip, at: [[2, 0], [x, 0]] }]);
  expect(shoulder(2).worst).toBe(0);
  expect(shoulder(Infinity)).toMatchObject({ bone: tip, frame: 1, worst: Infinity });
});

test('atan2 must not turn a non-finite or collapsed axis into a landed zero', () => {
  for (const a of [Infinity, 0, NaN]) {
    const row = angle(changed(hip, { a }));
    expect(row).toMatchObject({ bone: hip, frame: 1, worst: Infinity });
    expect(landed(row)).toBe(false);
  }
});

test('a coincident or overflowing pair of aim points has no direction', () => {
  for (const worldX of [0, Infinity]) expect(landed(angle(changed(tip, { worldX }), tip))).toBe(false);
  const pose = new Map(poses[1]!);
  pose.set(hip, { ...pose.get(hip)!, worldX: -Number.MAX_VALUE });
  pose.set(tip, { ...pose.get(tip)!, worldX: Number.MAX_VALUE });
  expect(landed(angle([poses[0]!, pose], hip + '>' + tip))).toBe(false);
});

test('a hole in a supplied pose array cannot skip the last landing', () => {
  const sparse = new Array<Map<string, RawBone>>(2);
  sparse[0] = poses[0]!;
  expect(() => angle(sparse)).toThrow(/POSE_LANDS.*still.*frame 1/);
});

test('a missing origin target is a named miss at its own frame', () => {
  const origin = { bone: hip, at: new Array<[number, number]>(2) };
  origin.at[0] = [0, 0];
  const rows = measureLanding(doc, 'still', map, { ...result, origin }, poses);
  expect(rows.find(r => r.kind === 'origin')).toMatchObject({ bone: hip, frame: 1, worst: Infinity });
});

test('invalid landing input reaches the CLI as a refusal', () => {
  expect(() => poseFrames(doc, 'still', [])).toThrow(Refusal);
  expect(() => measureShoulderLanding(doc, 'still', times, [])).toThrow(Refusal);
  expect(() => measureLanding(doc, 'still', map, { ...result, targets: new Map() }, poses)).toThrow(Refusal);
});

test('a time step must remain finite after subtraction', () => {
  expect(() => poseFrames(doc, 'still', [-Number.MAX_VALUE, Number.MAX_VALUE])).toThrow(/POSE_LANDS.*still.*frame 1/);
});

const posture = (frames: Person['joints'][], posed = poses) => measurePosture(posed, lengths, map, result, frames, 0.3)!;

test('posture reads observed hips and keeps the existing inferred-hip explanation', () => {
  const tilted = { ...frame, l_hip: point(2, -2) };
  expect(posture([frame, tilted]).tilt?.reference.range).toBeCloseTo(45);
  const inferred = { ...frame, l_hip: { ...frame.l_hip, state: 'inferred' as const } };
  expect(posture([inferred, inferred]).tiltWhy).toBe('hips inferred (source not stated)');
});

test('disjoint hip observations cannot produce an infinite tilt range', () => {
  const reading = posture([{ r_hip: frame.r_hip }, { l_hip: frame.l_hip }]);
  expect(reading.frames.tilt).toBe(0);
  expect(reading.tilt).toBeNull();
  expect(postureLines(reading)[0]).toMatch(/hip tilt not read: .*both hips/);
});

test('an inherited hip cannot stand in for an observed joint', () => {
  const inherited: Person['joints'] = Object.create(frame);
  expect(posture([inherited, inherited]).frames.tilt).toBe(0);
});

test('invalid posed tilt is not silently dropped from the rig range', () => {
  const reading = posture([frame, { ...frame, l_hip: point(2, -2) }], changed(hip, { a: NaN }));
  expect(reading.tilt).toBeNull();
  expect(reading.tiltWhy).toMatch(/__proto__.*frame 1/);
});

test('finite shoulder and hip midpoints survive overflowing sums', () => {
  const x = 1e308;
  const large = { r_hip: point(x, 0), l_hip: point(x, 2), r_shoulder: point(x, 0), l_shoulder: point(x, 2) };
  expect(posture([large, large]).sway?.reference).toMatchObject({ min: 0, max: 0, range: 0, shoulderWidth: 2 });
});

test('an ankle hole fails only its own support partition', () => {
  const full: [number, number][] = [[2, 0], [2, 0]];
  const at = { r: full.slice(0, 1), l: full };
  const ankles = { bones: { r: hip, l: tip }, at };
  const support = { r: new Set([1]), l: new Set([0, 1]) };
  const feet = measureLanding(doc, 'still', map, { ...result, ankles }, poses, support).filter(row => row.kind === 'foot');
  expect(feet.map(landed)).toEqual([false, true, true]);
  expect(feet[0]).toMatchObject({ bone: hip + ':tip', on: 'support', frame: 1 });
});

test('a bad tilt sample cannot masquerade as a track decline', () => {
  const source = 'keys';
  const pelvis = { ...result.pelvis!, source, trackSource: source, track: 1, hipLine: 1 };
  const read = (tilt: (number | null)[]) => measurePosture(poses, lengths, map, { ...result, pelvis }, [frame, frame], 0.3, undefined, null, { source, tilt })!;
  expect(read([15, null]).tiltTrack).toEqual({ source, frames: 1, declined: [[1, 1]] });
  expect(read([15, null]).tilt?.reference.range).toBe(15);
  const sparse = new Array<number | null>(2);
  sparse[0] = 15;
  expect(read(sparse).tilt).toBeNull();
  expect(read([15, NaN]).tilt).toBeNull();
  expect(read([15, NaN]).tiltWhy).toMatch(/keys.*frame 1/);
});

test('a coincident pair of hips supplies no direction', () => {
  const same = { ...frame, l_hip: frame.r_hip };
  expect(posture([same, same]).tilt).toBeNull();
});
