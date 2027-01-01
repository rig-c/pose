import { expect, test } from 'bun:test';
import { ankleDriftLine, type AnkleDrift } from '../src/run-tolerances.ts';

const drift: AnkleDrift = {
  bone: 'shin:tip', side: 'r', plant: 0.25, reduce: 2.75, units: 3, legLengths: 0.03,
  support: { reduce: 0.75, units: 1, legLengths: 0.01 },
};

test('ankle drift reports the landing allowances and their doubles on and off support', () => {
  expect(ankleDriftLine(drift)).toBe(
    'ankle drift allowed: bone "shin:tip" 3.00 units = 0.0300 leg lengths on any one frame (plant 0.250 + reduce 2.75); ' +
    'between two frames up to 6.00 units = 0.0600 leg lengths off its support frames; ' +
    'on them, kept dense (--reduce-keep-planted), 1.00 units = 0.0100 leg lengths (plant 0.250 + hip 0.750), ' +
    'between two frames of a support span up to 2.00 units = 0.0200 leg lengths',
  );
});

test('large finite ankle drift keeps all four leg-length readings finite', () => {
  const line = ankleDriftLine({
    ...drift, reduce: 1e160, units: 1e160, legLengths: 1e158,
    support: { reduce: 5e159, units: 5e159, legLengths: 5e157 },
  });
  expect(line.match(/\S+ units = \S+ leg lengths/g)).toEqual([
    '1.00e+160 units = 1.00e+158 leg lengths', '2.00e+160 units = 2.00e+158 leg lengths',
    '5.00e+159 units = 5.00e+157 leg lengths', '1.00e+160 units = 1.00e+158 leg lengths',
  ]);
});

test('zero drift keeps zero leg lengths distinct from an unavailable leg length', () => {
  const zero = { ...drift, plant: 0, reduce: 0, units: 0, legLengths: 0, support: null };
  expect(ankleDriftLine(zero).match(/0\.00 units = 0\.00 leg lengths/g)).toHaveLength(2);
  expect(ankleDriftLine({ ...zero, legLengths: null })).not.toContain('leg lengths');
});

test('rounding the largest finite two-frame allowance must keep it representable', () => {
  const max = Number.MAX_VALUE;
  const edge = { ...drift, reduce: max / 2, units: max / 2, legLengths: null };
  expect(ankleDriftLine(edge)).toContain(`between two frames up to ${max} units`);
});

test('unrepresentable two-frame drift names the bone, quantity and one-frame value', () => {
  const max = Number.MAX_VALUE;
  expect(() => ankleDriftLine({ ...drift, reduce: max, units: max, legLengths: null }))
    .toThrow(/POSE_REDUCE: bone "shin:tip".*units.*1\.7976931348623157e\+308.*finite/);
  expect(() => ankleDriftLine({ ...drift, support: { reduce: 0.75, units: 1, legLengths: max } }))
    .toThrow(/POSE_REDUCE: bone "shin:tip".*support.*leg lengths.*1\.7976931348623157e\+308.*finite/);
});
