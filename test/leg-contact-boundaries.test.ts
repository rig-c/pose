import { expect, test } from 'bun:test';
import { contactKeysOf, CONTACT_KEYS_SPEC, readContactKeys } from '../src/contacts.ts';
import { legScaleOf, supportsOf } from '../src/legs.ts';
import type { Pt } from '../src/legs-model.ts';

const row = (y: number): Pt[] => [0, 1, 2, 3].map(() => [0, y]);
const feet = (right: number) => supportsOf(
  { r: row(right), l: row(90) }, { r: row(0), l: row(0) },
  [0, 0.04, 0.08, 0.12], ([a, b]) => (b - a + 1) * 0.04,
);

test('zero hip-to-ankle length names the side before support divides by it', () => {
  expect(() => feet(0)).toThrow(/LEGS_MAP: side "r" has median hip-to-ankle picture length 0px/);
  expect(feet(100).legLength).toEqual({ r: 100, l: 90 });
});

test('a collapsed frame and an extreme extension clamp separately around unit scale', () => {
  const result = legScaleOf([0, 100, 1e12], [0.5, 2], 100);
  expect(result.scale).toEqual([0.5, 1, 2]);
  expect(result.low).toEqual([[0, 0]]);
  expect(result.high).toEqual([[2, 2]]);
  expect(result.ratio.max).toBe(1e10);
});

test('missing contacts are refused while a fractional side flip and flight override the reading', () => {
  const read = (keys: unknown) => readContactKeys(JSON.stringify({ spec: CONTACT_KEYS_SPEC, keys }), 'contacts', 4);
  expect(() => read([])).toThrow(/CONTACT_KEYS/);
  expect(() => read([{ frame: 1 }])).toThrow(/CONTACT_KEYS: .*"side"/);
  const before = feet(100);
  const keys = read([{ frame: 0.5, side: 'l' }, { frame: 2, side: 'r' }, { frame: 3, side: 'none' }]);
  expect(contactKeysOf(before, keys).support).toEqual(['r', 'l', 'r', null]);
  expect(before.support).toEqual(['r', 'r', 'r', 'r']);
});
