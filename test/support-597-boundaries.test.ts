import { expect, test } from 'bun:test';
import { bandTilt, drawFrame, variantCycle } from '../examples/walk/make-pelvis.ts';
import { walkDoc } from '../examples/walk/make-walk.ts';
import { CONTACT_KEYS_SPEC, contactKeysOf, readContactKeys } from '../src/contacts.ts';
import { supportsOf } from '../src/legs.ts';
import { notTheBand, toBandTop } from '../src/pelvis-band.ts';
import type { Frame, Pt, RGB } from '../src/pelvis-frame.ts';
import { readPelvis, withPelvis } from '../src/pelvis.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';

const cloth: RGB = [20, 40, 60];
const paper: RGB = [255, 255, 255];
const columns = (width: number, row: number): Pt[] => Array.from({ length: width }, (_, x) => [x, row]);

function strip(width: number, masked: Frame['masked'] = () => false): Frame {
  return {
    w: width, h: 20, bg: paper, masked,
    rgb: (x, y) => y >= (x < width / 2 ? 7 : x === width - 1 ? 13 : 12) ? cloth : paper,
  };
}

test('band-top refinement drops a column whose raw cloth is behind a mask', () => {
  const visible = strip(10);
  const control = columns(10, 12);
  expect(toBandTop(visible, control, cloth, 0, visible.rgb)).toBe(6);
  expect(control).toEqual([...columns(5, 7), [5, 12], [6, 12], [7, 12], [8, 12], [9, 13]]);

  const occluded = strip(10, (x, y) => x === 9 && y === 13);
  const tops = columns(10, 12);
  expect(toBandTop(occluded, tops, cloth, 0, occluded.rgb)).toBe(5);
  expect(tops).toEqual(control.slice(0, -1));
});

test('band-top refinement accepts a wide, shallow frame without passing its width as function arguments', () => {
  const width = 160_000;
  const frame = strip(width);
  const tops = columns(width, 12);
  expect(toBandTop(frame, tops, cloth, 0, frame.rgb)).toBe(width / 2 + 1);
  expect(tops).toHaveLength(width);
  expect(tops[width / 2 - 1]).toEqual([width / 2 - 1, 7]);
  expect(tops[width / 2]).toEqual([width / 2, 12]);
  expect(tops[width - 1]).toEqual([width - 1, 13]);
}, 60_000);

const badTops: Array<[string, Pt[]]> = [
  ['a sparse sample', new Array<Pt>(1)],
  ['an inherited sample', [Object.create({ 0: 0, 1: 12 }) as Pt]],
  ['an out-of-frame sample', [[10, 12]]],
  ['a non-finite sample', [[0, NaN]]],
];

test.each(badTops)('band-top refinement refuses %s by column', (_, tops) => {
  const frame = strip(10);
  expect(() => toBandTop(frame, tops, cloth, 0, frame.rgb)).toThrow(/PELVIS_FRAME: waistband top 0/);
});

test('fold reading declines a non-finite edge or projected thickness with a named reason', () => {
  const frame: Frame = { ...strip(10), rgb: (_, y) => y >= 6 ? cloth : paper };
  const tops = columns(10, 12);
  for (const fit of [{ m: NaN, q: 12 }, { m: Number.MAX_VALUE, q: 12 }]) {
    const result = notTheBand(frame, fit, tops, 0, frame.rgb);
    expect(result).toMatchObject({ kind: 'no line', why: expect.stringContaining('finite') });
  }
  expect(notTheBand(frame, { m: 0, q: 12 }, tops, 0, frame.rgb)).toBeNull();
  expect(notTheBand(frame, { m: 1, q: 12 }, tops, 0, frame.rgb)).toMatchObject({ kind: 'edge leaves the band' });
  expect(notTheBand(frame, { m: 0, q: 12 }, [[1, 12], [1, 12], [1, 12]], 0, frame.rgb)).toBeNull();
});

test('the waistband caller preserves the drawn strip, named fold decline, and rounded track', () => {
  for (const variant of ['dithered-fold', 'dithered-strip'] as const) {
    const cycle = variantCycle(variant);
    const seq = readPoseSequence(JSON.stringify(walkDoc(cycle)), 'drawn walk');
    const readings = cycle.map((frame, i) => readPelvis(drawFrame(frame, variant), seq.frames[i]!.people[0]!.joints, 'waistband'));
    const declines = readings.flatMap((r, i) => 'tilt' in r ? [] : [[i, r.kind]]);
    if (variant === 'dithered-fold') expect(declines).toEqual([[18, 'edge leaves the band']]);
    else {
      expect(readings.filter((r) => 'tilt' in r && r.raised !== undefined).length).toBeGreaterThanOrEqual(10);
      for (const [, kind] of declines) expect(kind).toBe('waistband edge too short');
    }
    const tilts = readings.map((r, i) => {
      if (!('tilt' in r)) return null;
      expect(Math.abs(r.tilt - bandTilt(cycle[i]!.phi))).toBeLessThan(3);
      return r.tilt;
    });
    const written = writePoseSequence(withPelvis(seq, 'a', tilts, 'waistband'));
    const track = readPoseSequence(written, variant);
    expect(track.pelvisSource).toBe('waistband');
    expect(track.frames.map(f => f.t)).toEqual(seq.frames.map(f => f.t));
    expect(track.frames.map(f => f.pelvisTilt)).toEqual(tilts.map(t => t === null ? null : Number(t.toFixed(3))));
    expect(writePoseSequence(track)).toBe(written);
  }
}, 60_000);

const row = (y: number): Pt[] => columns(4, y);
const times = [0, 0.04, 0.08, 0.12];
const support = (right: readonly Pt[], frameTimes: readonly number[] = times, left = row(90)) => supportsOf(
  { r: right, l: left }, { r: row(0), l: row(0) }, frameTimes, ([a, b]) => (b - a + 1) * 0.04,
);

test('support readings keep their span and contact overrides on the normal caller path', () => {
  const before = support(row(100));
  expect(before.legLength).toEqual({ r: 100, l: 90 });
  expect(before.supports).toEqual([{ side: 'r', frames: [0, 3] }]);
  expect(before.signal?.contact).toEqual(['both', 'both', 'both', 'both']);
  const keys = readContactKeys(`{"spec":"${CONTACT_KEYS_SPEC}","keys":[{"frame":0.5,"side":"l"},{"frame":2,"side":"r"},{"frame":3,"side":"none"}]}`, 'contact control', 4);
  const override = contactKeysOf(before, keys);
  expect(override.support).toEqual(['r', 'l', 'r', null]);
  expect(override.contactKeys?.before).toEqual(['r', 'r', 'r', 'r']);
  expect(before.support).toEqual(['r', 'r', 'r', 'r']);
});

test('the support caller names non-finite, overflowed, sparse-time, and degenerate inputs', () => {
  expect(() => support(row(Infinity))).toThrow(/LEGS_MAP: side "r" has hip-to-ankle picture length Infinitypx on frame 0/);
  expect(() => support(row(Number.MAX_VALUE), times, row(Number.MAX_VALUE))).toThrow(/LEGS_MAP: mean leg length Infinitypx/);
  expect(() => support(row(0))).toThrow(/LEGS_MAP: side "r" has median hip-to-ankle picture length 0px/);
  const sparse = [0, , 0.08, 0.12] as number[];
  expect(() => support(row(100), sparse)).toThrow(/POSE_TIME: support frame 1 has time undefined/);
});

test('the contact reader refuses prototype keys and malformed contact values', () => {
  const read = (keys: string) => readContactKeys(`{"spec":"${CONTACT_KEYS_SPEC}","keys":${keys}}`, 'planted contact', 4);
  for (const key of ['__proto__', 'constructor', 'toString']) {
    expect(() => read(`[{"frame":0,"side":"r","${key}":1}]`)).toThrow(`keys[0] has a key this reader does not know: "${key}"`);
  }
  expect(() => read('[{"frame":0,"side":"constructor"}]')).toThrow(/CONTACT_KEYS: .*"side"/);
  expect(() => read('[{"frame":1e999,"side":"r"}]')).toThrow(/CONTACT_KEYS: .*"frame" is number Infinity/);
  expect(() => read('[null]')).toThrow(/CONTACT_KEYS: .*keys\[0\] is null/);
});
