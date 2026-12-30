import { expect, test } from 'bun:test';
import { CONTACT_KEYS_SPEC, readContactKeys } from '../src/contacts.ts';
import { figureScaleLines } from '../src/figurescale.ts';
import { reduceKeys } from '../src/reduce.ts';
import { smoothTrunk } from '../src/reduce-trunk.ts';
import { fixture, measure, steps } from './figurescale-fixtures.ts';

test('only an undeclared change strictly above the threshold warns, even at identical display precision', () => {
  const at = measure(fixture(steps(.9)));
  const over = measure(fixture(steps(.899999999)));
  expect(at.variation).toBe(at.threshold);
  expect(over.variation).toBeGreaterThan(over.threshold);
  expect(figureScaleLines(at, false)).toHaveLength(1);
  expect(figureScaleLines(over, false)[1]).toStartWith('CAMERA_UNDECLARED WARN:');
  expect(figureScaleLines(over, true)).toHaveLength(1);
});

test('a zero span supplies no ratio while a small positive plateau normalizes against the maximum', () => {
  const zero = measure(fixture(steps(0)));
  const small = measure(fixture(steps(.125)));
  expect(zero.scale[2]).toBeNull();
  expect(zero.variation).toBe(0);
  expect(small.scale[2]).toBe(.125);
  expect(small.scale[8]).toBe(1);
});

const key = { frame: 0, side: 'l' };
const sheet = { spec: CONTACT_KEYS_SPEC, keys: [key] };
const read = (doc: unknown) => readContactKeys(JSON.stringify(doc), 'contacts', 2);

test.each(['constructor', '__proto__', 'toString'])('contact keys reject own "%s" at both levels and as a side', (name) => {
  expect(read(sheet).key).toEqual(['l', 'l']);
  expect(() => read({ ...sheet, [name]: true })).toThrow(`contacts has a key this reader does not know: "${name}"`);
  expect(() => read({ ...sheet, keys: [{ ...key, [name]: true }] })).toThrow(`keys[0] has a key this reader does not know: "${name}"`);
  expect(() => read({ ...sheet, keys: [{ ...key, side: name }] })).toThrow('must be one of l, r, both, none');
});

test('contact frame endpoints include zero and one but exclude even the next representable value outside', () => {
  const pair = (a: number, b: number) => read({ ...sheet, keys: [{ frame: a, side: 'r' }, { frame: b, side: 'l' }] });
  expect(pair(0, 1).key).toEqual(['r', 'l']);
  expect(() => pair(-Number.MIN_VALUE, 1)).toThrow('keys[0] "frame"');
  expect(() => pair(0, 1 + Number.EPSILON)).toThrow('keys[1] "frame"');
  expect(() => pair(0, 0)).toThrow('frames strictly increase');
});

function trunk(n: number) {
  const times = Array.from({ length: n }, (_, i) => i / 24);
  const names = new Set(['constructor', '__proto__']);
  const bones = [...names].map((bone, j) => ({
    bone, above: j ? 'constructor' : null, keep: new Set([Math.floor(n / 2)]),
    dense: times.map((t) => 20 * Math.sin(7 * t + j)),
  }));
  const out = reduceKeys(times, bones, 1, null);
  const original = out.rotate.get('constructor')!;
  return { times, bones, out, original, run: () => smoothTrunk(times, bones, 1, out, names) };
}

test('three frames retain the fit while a curved trunk is smoothed within tolerance', () => {
  const short = trunk(3), full = trunk(24);
  short.run();
  expect(short.out.rotate.get('constructor')).toBe(short.original);
  expect(full.original.some((k) => k.curve !== undefined)).toBe(true);
  full.run();
  expect(full.out.rotate.get('constructor')).not.toBe(full.original);
  for (const errors of full.out.errors.values()) expect(Math.max(...errors.map(Math.abs))).toBeLessThanOrEqual(1);
});

test('a nonfinite dense target cannot silently pass the smoothing tolerance check', () => {
  const t = trunk(24);
  t.bones[0]!.dense[2] = NaN;
  expect(t.run).toThrow('bone "constructor" dense at frame 2 is NaN');
  expect(t.out.rotate.get('constructor')).toBe(t.original);
  expect(trunk(24).run).not.toThrow();
});

test('smoothing requires distinct finite sample times', () => {
  const t = trunk(4);
  expect(t.run).not.toThrow();
  for (const bad of [0, NaN]) {
    t.times[1] = bad;
    expect(t.run).toThrow('expected finite, strictly increasing times');
  }
});
