import { expect, test } from 'bun:test';
import { Plate } from '@rig-c/core/plate';
import { measureSkirtPlate, measureSkirtTriangles } from '../src/cloth-geometry.ts';
import type { Pt } from '../src/cloth-types.ts';
import { CLEAN_SPEC, type CleanHold, type CleanRecord, type HipsInferred } from '../src/pose-model.ts';
import { readCleaned } from '../src/pose-record.ts';
import { Problems } from '../src/problems.ts';

const params = { loop: false, legs: 1, rest: 5 };
const jitter = { before: null, after: 0 };
const base = { spec: CLEAN_SPEC, params, spikes: { found: [], untested: [] }, jitter } satisfies CleanRecord;
const hold = { speed: 0.01, reach: 0.02, minSeconds: 0.5, blend: 6 };
const held = { ...base, params: { ...params, hold }, holds: [], unheld: [], seams: [] };
const hips = { by: 'measured', method: 'line', read: [[0, 2]], held: [], interpolated: [], declined: [] } satisfies HipsInferred;

function read(input: unknown, frames: number | null = 3) {
  const problems = new Problems();
  const record = readCleaned(problems, 'clip', input, frames, true, ' (minor)', true);
  problems.throwIfAny();
  return record;
}

test('empty lists, a legacy record and a measured track round-trip in writer order', () => {
  expect(read(base)).toEqual(base);
  expect(read(held)).toEqual(held);
  const measured = { ...base, params: { ...params, hipsInferred: hips } };
  expect(read(measured)).toEqual(measured);
  const row = { joint: 'nose', frames: [0, 2], excursion: [1, 1], jitter };
  const record = { ...held, holds: [row] };
  expect(JSON.stringify(read(record))).toBe(JSON.stringify(record));
});

test('required fields cannot come from the prototype, including nested rows', () => {
  expect(() => read(Object.create(base))).toThrow(/POSE_CLEANED.*has no "spec"/);
  expect(() => read({ ...base, params: Object.create(params) })).toThrow(/POSE_CLEANED.*"loop"/);
  expect(() => read({ ...base, jitter: Object.create(jitter) })).toThrow(/POSE_CLEANED.*"before"/);
  expect(() => read({ ...held, seams: [Object.create({ frame: 1, joint: 'nose', gap: 0, step: 0 })] }))
    .toThrow(/POSE_CLEANED.*seams\[0\]/);
});

test('inherited optional fields are neither validated nor copied', () => {
  const inherited = Object.assign(Object.create({ hold: 'off', depth: { gait: 'run' } }), params);
  expect(read({ ...base, params: inherited })).toEqual(base);
  const row = { joint: 'nose', frames: [0, 2], jitter } satisfies CleanHold;
  const inheritedRow = Object.assign(Object.create({ excursion: [1, 1] }), row);
  expect(read({ ...held, holds: [inheritedRow] })?.holds).toEqual([row]);
});

test('own special keys keep the version note and bad figures accumulate', () => {
  const p = new Problems();
  const input = { ...base, ['__proto__']: 1, constructor: 2, jitter: { before: NaN, after: Infinity } };
  expect(readCleaned(p, 'clip', input, 3, true, ' (minor)', true)).toBeUndefined();
  expect(p.list.map(x => x.code)).toEqual(Array(4).fill('POSE_CLEANED'));
  expect(p.list[0]!.text).toMatch(/"__proto__".*\(minor\)$/);
  expect(p.list[1]!.text).toMatch(/"constructor".*\(minor\)$/);
  expect(p.list[2]!.text).toContain('NaN');
  expect(p.list[3]!.text).toContain('Infinity');
});

test('holes and inherited indices are not rows or frame endpoints', () => {
  const sparse = new Array<number>(1);
  const indices = Object.setPrototypeOf(new Array<number>(2), [0, 2]);
  const p = new Problems();
  const input = {
    ...held, spikes: { found: sparse, untested: sparse }, holds: sparse, unheld: sparse, seams: sparse,
  };
  expect(readCleaned(p, 'clip', input, 3, true, '', true)).toBeUndefined();
  expect(p.list.map(x => x.text.match(/\w+\[0\]/)?.[0])).toEqual(['found[0]', 'untested[0]', 'holds[0]', 'unheld[0]', 'seams[0]']);
  expect(() => read({ ...held, holds: [{ joint: 'nose', frames: indices, jitter }] })).toThrow(/POSE_CLEANED.*"frames"/);
});

test('the measured hips reader sees only own fields and dense runs', () => {
  const withHips = (hipsInferred: unknown) => ({ ...base, params: { ...params, hipsInferred } });
  expect(() => read(withHips(Object.create(hips)))).toThrow(/POSE_CLEANED.*"by"/);
  expect(() => read(withHips({ ...hips, held: new Array(1) }))).toThrow(/POSE_CLEANED.*held\[0\]/);
  expect(() => read(withHips({ ...hips, declined: new Array(1) }))).toThrow(/POSE_CLEANED.*declined\[0\]/);
  expect(() => read(withHips(hips), null)).toThrow(/POSE_CLEANED.*hipsInferred.*frame count/);
});

test('unsafe frame counts cannot pass as exact whole frames', () => {
  const blend = Number.MAX_SAFE_INTEGER + 1;
  expect(() => read({ ...held, params: { ...params, hold: { ...hold, blend } } })).toThrow(/POSE_CLEANED.*"blend"/);
  expect(() => read({ ...held, seams: [{ joint: 'nose', frame: 1, step: 1, gap: blend }] })).toThrow(/POSE_CLEANED.*"gap"/);
});

type Triangle = [Pt, Pt, Pt];
const tri: Triangle = [[-2, 0], [2, 0], [0, 4]];

test('clipping, reversed winding, flat geometry and empty input retain their readings', () => {
  expect(measureSkirtTriangles([], [])).toBeNull();
  expect(measureSkirtTriangles([tri], tri)).toMatchObject({ skirtCx: 0, hemL: -1, hemR: 1, hemLY: 2, hemRY: 2 });
  expect(measureSkirtTriangles([[tri[2], tri[1], tri[0]]], tri, 'upper')).toMatchObject({ hemL: -2, hemR: 2 });
  const flat: Triangle = [[-1, 2], [0, 2], [4, 2]];
  expect(measureSkirtTriangles([flat], flat)).toMatchObject({ skirtCx: 1, hemBandCx: 1.5 });
  expect(measureSkirtTriangles([], [[4, 5]])).toMatchObject({ skirtCx: 4, hemBandCx: 4 });
});

test('sparse vertices, triangles and corners name their source instead of throwing a TypeError', () => {
  expect(() => measureSkirtTriangles([], new Array<Pt>(1), 'lower', 'slot')).toThrow(/CLOTH_GEOMETRY.*slot.*vertex 0/);
  expect(() => measureSkirtTriangles(new Array<Triangle>(1), tri)).toThrow(/CLOTH_GEOMETRY.*triangle 0/);
  const inherited = Object.setPrototypeOf(new Array<Pt>(3), tri) as Triangle;
  expect(() => measureSkirtTriangles([inherited], tri)).toThrow(/CLOTH_GEOMETRY.*triangle 0/);
});

test('triangle coordinates are checked independently of the envelope', () => {
  expect(() => measureSkirtTriangles([[[NaN, 1], tri[1], tri[2]]], tri)).toThrow(/CLOTH_GEOMETRY.*triangle 0.*NaN/);
  const inherited = Object.setPrototypeOf(new Array<number>(2), [0, 1]) as Pt;
  expect(() => measureSkirtTriangles([], [inherited])).toThrow(/CLOTH_GEOMETRY.*vertex 0/);
});

test('finite endpoints with an overflowing edge must not move the clipped hem', () => {
  const edge: Triangle = [[0, 0], [-0.1, -1e308], [0, 1e308]];
  expect(() => measureSkirtTriangles([edge], edge, 'lower', 'frame 7')).toThrow(/CLOTH_GEOMETRY.*frame 7.*edge.*Infinity/);
});

test('midpoint and moment overflow still name the measurement', () => {
  const huge: Triangle = [[0, 0], [1e155, 0], [0, 1e155]];
  expect(() => measureSkirtTriangles([huge], huge)).toThrow(/CLOTH_GEOMETRY.*totalArea2 is Infinity/);
  expect(() => measureSkirtTriangles([], [[1, Number.MAX_VALUE]])).toThrow(/CLOTH_GEOMETRY.*yMid is Infinity/);
});

test('blank and opaque plates, threshold equality and both bands', () => {
  const plate = new Plate(5, 5);
  expect(measureSkirtPlate(plate, 16)).toBeNull();
  plate.data.set([0, 0, 0, 16], 4 * 6);
  plate.data.set([0, 0, 0, 16], 4 * 18);
  expect(measureSkirtPlate(plate, 16)).toMatchObject({ skirtCx: 2, hemBandCx: 3 });
  expect(measureSkirtPlate(plate, 16, 'upper')).toMatchObject({ skirtCx: 2, hemBandCx: 1 });
  plate.data.fill(255);
  expect(measureSkirtPlate(plate, 16)).toBeNull();
  plate.data[4 * 12] = 239;
  expect(measureSkirtPlate(plate, 16)).toMatchObject({ skirtCx: 2, hemBandCx: 2 });
});

test('invalid alpha thresholds cannot masquerade as empty or visible plates', () => {
  for (const threshold of [NaN, Infinity, 0, 1.5, 256]) {
    expect(() => measureSkirtPlate(new Plate(2, 2), threshold)).toThrow(/CLOTH_GEOMETRY.*alpha/);
  }
});

test('plate dimensions and own RGBA bytes are checked before sampling', () => {
  const plate = new Plate(2, 2);
  expect(() => measureSkirtPlate(new Plate(1.5, 2), 16)).toThrow(/CLOTH_GEOMETRY.*1.5/);
  expect(() => measureSkirtPlate(Object.assign(plate, { data: new Uint8Array(15) }), 16)).toThrow(/CLOTH_GEOMETRY.*15.*16/);
  expect(() => measureSkirtPlate(Object.create(new Plate(2, 2)), 16)).toThrow(/CLOTH_GEOMETRY.*plate/);
});
