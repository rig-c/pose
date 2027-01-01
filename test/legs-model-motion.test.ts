import { expect, test } from 'bun:test';
import { poseRawSetup, type CompiledDocument, type RawBone } from '@rig-c/core/core';
import { contactKeysOf } from '../src/contacts.ts';
import { percentile, type Feet } from '../src/legs-model.ts';
import type { Body18 } from '../src/joints.ts';
import type { JointMap } from '../src/map.ts';
import type { Joint } from '../src/pose.ts';
import type { Retarget } from '../src/retarget.ts';
import { posedFeetLines, summaryLines } from '../src/run-summary.ts';
import { jitterLine, measureFeet, measureJitter, measureShear } from '../src/verify-motion.ts';

const max = Number.MAX_VALUE;
test('percentiles keep finite samples, ignore holes and report unknown without a valid quantile', () => {
  const xs = new Array<number>(5);
  xs[0] = 8;
  xs[2] = NaN;
  xs[3] = -4;
  expect(percentile(xs, 0.25)).toBe(-1);
  expect(percentile([Infinity, -Infinity], 0.5)).toBeNaN();
  for (const q of [-1, 2, Infinity, NaN]) expect(percentile([8], q)).toBeNaN();
});

test('opposite finite extremes interpolate even when their difference overflows', () => {
  expect([0, 0.5, 1].map(q => percentile([max, -max], q))).toEqual([-max, 0, max]);
  expect(percentile([-max, max], 0.75) / max).toBeCloseTo(0.5);
});

const root = '__proto__', child = 'constructor';
const doc: CompiledDocument = {
  spec: 'rigc-compiled/1', skin: 'all', referenceScale: 1,
  bones: [{ name: root }, { name: child, parent: root }],
  slots: [], skins: [], constraints: [], animations: [],
  spine: { sha256: '0'.repeat(64) }, pages: null, stated: null,
};
const [base, tip] = poseRawSetup(doc).bones;
function frame(change: Partial<RawBone> = {}, parent: Partial<RawBone> = {}) {
  return new Map([[root, { ...base!, ...parent }], [child, { ...tip!, ...change }]]);
}
const poses = [frame(), frame({ worldY: 4, a: 2 }), frame()];
const sparse = new Array<Map<string, RawBone>>(3);
sparse[0] = sparse[2] = frame();

test('shear follows scaled parents, including literal prototype names', () => {
  const rows = measureShear(doc, poses, [root]);
  expect(rows.map(x => x.bone)).toEqual([root, child]);
  expect(rows[1]?.x).toEqual([1, 2]);
  expect(measureShear(doc, poses, [])).toEqual([]);
});

test('shear requires the named scale and an axis on every frame', () => {
  const shear = (p: typeof poses, bone = child) => measureShear(doc, p, [bone]);
  expect(() => shear(poses, 'absent')).toThrow(/POSE_LANDS: .*absent/);
  expect(() => shear([])).toThrow(/POSE_LANDS/);
  expect(() => shear(sparse)).toThrow(/POSE_LANDS: .*1/);
  expect(() => shear([new Map()])).toThrow(/POSE_LANDS: .*constructor/);
  for (const change of [{ c: NaN }, { d: Infinity }, { a: max, c: max }]) {
    expect(() => shear([frame(), frame(change)])).toThrow(/POSE_LANDS: .*constructor.*1/);
  }
  const flat = { ...doc, bones: [{ name: root }, { name: child, parent: root, scaleX: 0 }] };
  expect(() => measureShear(flat, poses, [child])).toThrow(/POSE_LANDS: .*constructor.*setup/);
});

const legs = { r: { root, ankle: child }, l: { root, ankle: root } };
const lengths = new Map([[child, 3], [root, 4]]);
const feet: Feet = {
  legLength: { r: 3, l: 4 }, support: ['r', 'r', null], supports: [{ side: 'r', frames: [0, 1] }],
  jumps: [[2, 2]], steps: [], changes: [],
};
function readFeet(p = poses, changes: Partial<Feet> = {}, lens = lengths) {
  return measureFeet(p, lens, { feet: { ...feet, ...changes }, times: [0, 1, 2] } as Retarget, legs);
}

test('feet keep the measured tip, support and jump domains distinct', () => {
  expect(readFeet()).toEqual({
    legLength: { r: 3, l: 4 }, lowest: { range: 0, legs: 0, frames: 2 },
    plants: [{ side: 'r', frames: [0, 1], vertical: 4, horizontal: 3, verticalLegs: 4 / 3, horizontalLegs: 1 }],
  });
  expect(measureFeet([], lengths, { feet: null } as Retarget, legs)).toBeNull();
  const hand = (side: 'none' | 'l') => contactKeysOf(feet, { keys: [{ frame: 0, side }], key: [side, side, side], unreached: [] });
  const flight = readFeet(poses, hand('none'))!;
  expect(flight.plants).toEqual([]);
  expect(posedFeetLines(flight)[0]).toContain('over 2 frames');
  expect(summaryLines({ gate: '', feet: flight, jitter: [], landings: [], times: [], stance: null })[1]).toContain('over no support span');
  expect(readFeet(poses, hand('l'))?.plants[0]?.frames).toEqual([0, 2]);
  const atOrigin = poses.map(() => frame({ worldX: 2 }));
  expect(readFeet(atOrigin, {}, new Map([[child, 0], [root, 4]]))?.legLength.r).toBe(2);
});

test('feet refuse missing samples, empty domains and broken spans before walking them', () => {
  for (const p of [[], sparse, [frame(), new Map(), frame()]]) expect(() => readFeet(p)).toThrow(/POSE_LANDS/);
  expect(() => readFeet(poses, { supports: [], support: [null, null, null], jumps: [[0, 2]] })).toThrow(/POSE_LANDS: .*outside jumps/);
  for (const jumps of [[[1, 0]], [[0, 3]], [[0.5, 1]], new Array<[number, number]>(1)] as Feet['jumps'][]) {
    expect(() => readFeet(poses, { jumps })).toThrow(/POSE_LANDS/);
  }
  expect(() => readFeet(poses, { supports: new Array<Feet['supports'][number]>(1) })).toThrow(/POSE_LANDS/);
  expect(() => readFeet(poses, { support: new Array<Feet['support'][number]>(3) })).toThrow(/POSE_LANDS/);
  expect(() => readFeet(poses, { supports: [] })).toThrow(/POSE_LANDS/);
  expect(() => readFeet(poses, { supports: [{ side: 'l', frames: [1, 0] }] })).toThrow(/POSE_LANDS/);
});

test('feet refuse unmeasured tips, zero divisors, range and ratio overflow', () => {
  expect(() => readFeet(poses, {}, new Map([[root, 4]]))).toThrow(/POSE_LANDS: .*constructor/);
  for (const length of [0, NaN, max, Number.MIN_VALUE]) {
    expect(() => readFeet(poses, {}, new Map([[child, length], [root, 4]]))).toThrow(/POSE_LANDS/);
  }
  expect(() => readFeet([frame({ worldY: -max }), frame({ worldY: max }), frame()])).toThrow(/POSE_LANDS/);
});

const map: JointMap = {
  chains: [{ name: 'arm', bones: [root, child], joints: ['neck', 'nose', 'r_eye'], aim: ['x', 'x'], bend: 'free', reach: false, range: {} }],
  translate: null, alternates: [],
};
const animation: Retarget['animation'] = { duration: 2, tracks: [root, child].map(bone => ({ bone, property: 'rotate' as const, keys: [] })) };
const motion = { animation, times: [0, 1, 2] } as Retarget;
type Picture = Partial<Record<Body18, Joint>>;
const joint = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });
const pic: Picture = { neck: joint(0, 0), nose: joint(1, 0), r_eye: joint(2, 0) };
const pictures = [pic, { ...pic, r_eye: joint(1, -1) }, pic];
const jitter = (p = poses, f = pictures, m = map) => measureJitter(p, m, motion, f, 0.5);

test('a posed leaf may shrink to zero without becoming a setup divisor or a parent inverse', () => {
  const flat = [frame(), frame({ a: 0, c: 0 }), frame()];
  expect(measureShear(doc, flat, [child])[0]?.x).toEqual([0, 1]);
  expect(jitter(flat)[1]?.rig).toBe(0);
  expect(readFeet(flat)?.legLength.r).toBe(3);
});

test('jitter compares the same triples and excludes missing, coincident, inherited and low-score joints', () => {
  const turned = [frame(), frame({ a: 0, c: 1 }), frame()];
  expect(jitter(turned)[1]).toMatchObject({ against: root, rig: 180, pair: 180, triples: 1, ratio: 1 });
  const inherited: Picture = Object.create(pic);
  for (const middle of [{}, inherited, { ...pic, r_eye: pic.nose }, { ...pic, r_eye: { ...joint(1, 2), score: 0 } }]) {
    const row = jitter(turned, [pic, middle, pic])[1]!;
    expect(row).toMatchObject({ rig: null, pair: null, triples: 0, ratio: null });
    expect(jitterLine(row)).toContain('not measured');
  }
});

test('jitter cannot truncate a frame series, skip a sparse chain or accept a prototype as a point', () => {
  expect(() => jitter(poses.slice(1))).toThrow(/POSE_LANDS/);
  expect(() => jitter([], [])).toThrow(/POSE_LANDS/);
  expect(() => jitter(sparse)).toThrow(/POSE_LANDS/);
  expect(() => jitter(poses, new Array<Picture>(3))).toThrow(/POSE_LANDS/);
  for (const joints of [['neck', 'nose', '__proto__'], ['neck', 'nose', 'constructor'], ['neck', 'nose'], new Array<string>(3)]) {
    expect(() => jitter(poses, pictures, { ...map, chains: [{ ...map.chains[0]!, joints }] })).toThrow(/POSE_LANDS/);
  }
});

test('jitter refuses missing parents and undefined or overflowing local rotations', () => {
  expect(() => jitter([frame({}, { parent: child }), frame(), frame()])).toThrow(/POSE_LANDS: .*acyclic/);
  expect(() => jitter([frame({ parent: 'absent' }), frame(), frame()])).toThrow(/POSE_LANDS: .*absent/);
  for (const bad of [
    frame({ parent: 'absent' }), frame({ a: NaN }),
    frame({}, { d: 0, b: 0 }), frame({}, { a: max, d: max }),
  ]) expect(() => jitter([frame(), bad, frame()])).toThrow(/POSE_LANDS: .*1/);
});

test('jitter cannot count a nonfinite observation or an overflowing picture direction as a good frame', () => {
  for (const middle of [
    { ...pic, nose: joint(NaN, 0) }, { ...pic, nose: { ...joint(1, 0), score: NaN } },
    { ...pic, neck: joint(-max, 0), nose: joint(max, 0) },
  ]) expect(() => jitter(poses, [pic, middle, pic])).toThrow(/POSE_LANDS: .*1/);
});
