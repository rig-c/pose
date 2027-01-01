import { expect, test } from 'bun:test';
import { buildBasis, evalTrack1D, optimizeBasis, solveLimbPreservingJitter } from '../src/reduce-trunk-basis.ts';
import { clothFigures, compareCloth, gaussSmooth, gradient, reversals, xcorrLag } from '../src/compare-cloth.ts';
import type { ClothTrack, ClothWindow } from '../src/compare-model.ts';

const key = (t: number) => ({ t, v: [0] });
const samples = [0, 1, 2, 3];
const keys = samples.map(key);
const flat = samples.map(() => 0);

test('trunk handles with no interior samples cannot drift between identical knots', () => {
  const basis = buildBasis(keys, samples);
  const sm = optimizeBasis(basis, flat, flat);
  expect(sm.y).toEqual(flat);
  expect(evalTrack1D(sm.keys, [0.5, 1.5, 2.5])).toEqual([0, 0, 0]);
  expect(sm.keys).toEqual(keys);
  expect(solveLimbPreservingJitter(basis, flat, flat, flat)).toEqual(sm);
});

test('trunk basis needs keys and samples, including every own frame', () => {
  expect(evalTrack1D([key(0)], [0])).toEqual([0]);
  expect(() => buildBasis([], samples)).toThrow(/reduce: trunk.*key/);
  expect(() => buildBasis(keys, [])).toThrow(/reduce: trunk.*sample/);
  expect(() => buildBasis(new Array(2), samples)).toThrow(/reduce: trunk.*key 0/);
  expect(() => evalTrack1D(keys, new Array(2))).toThrow(/reduce: trunk.*sample.*0/);
});

test('trunk keys reject inherited values, malformed handles and float32 overflow', () => {
  const curved = { ...key(0), curve: [0.25, 2, 0.75, 2] };
  expect(evalTrack1D([curved, key(1)], [0.5])[0]).toBeCloseTo(1.5);
  const inherited = Object.create(key(0)) as ReturnType<typeof key>;
  expect(() => buildBasis([inherited], samples)).toThrow(/reduce: trunk.*key 0/);
  expect(() => buildBasis([{ ...curved, curve: [0.25, NaN] }, key(1)], samples)).toThrow(/reduce: trunk.*key 0.*curve/);
  expect(() => evalTrack1D([{ t: 0, v: [1e40] }], [0])).toThrow(/reduce: trunk.*key 0.*finite/);
});

test('trunk rejects unordered knots and non-finite samples instead of skipping spans', () => {
  expect(evalTrack1D(keys, samples)).toEqual(flat);
  expect(() => buildBasis([key(0), key(0)], samples)).toThrow(/reduce: trunk.*key 1.*increasing/);
  expect(() => buildBasis(keys, [0, NaN])).toThrow(/reduce: trunk.*sample.*1.*finite/);
  expect(() => evalTrack1D(keys, [2, 1])).toThrow(/reduce: trunk.*sample.*1.*increasing/);
});

test('trunk bounds, jitter and curvature references must cover their frames', () => {
  const b = buildBasis(keys, samples);
  expect(optimizeBasis(b, flat, flat, 1, flat, [0, 0]).y).toEqual(flat);
  expect(() => optimizeBasis(b, flat, [1])).toThrow(/reduce: trunk.*upper/);
  expect(() => optimizeBasis(b, flat, new Array(4))).toThrow(/reduce: trunk.*upper.*0/);
  expect(() => optimizeBasis(b, flat, flat, 1, flat, [0, Infinity])).toThrow(/reduce: trunk.*second.*1/);
  expect(() => solveLimbPreservingJitter(b, [0, NaN, 0, 0], flat, flat)).toThrow(/reduce: trunk.*frame 1/);
});

test('overflow in a trunk step or loss cannot select the lower endpoint by default', () => {
  const b = buildBasis(keys, samples);
  expect(() => optimizeBasis(b, flat, flat, NaN)).toThrow(/reduce: trunk.*weight/);
  expect(() => optimizeBasis(b, flat, flat.map(() => Number.MAX_VALUE))).toThrow(/reduce: trunk.*step/);
  expect(() => optimizeBasis(b, flat, flat, Number.MAX_VALUE, flat, [10, 10])).toThrow(/reduce: trunk.*objective/);
});

const times = Array.from({ length: 80 }, (_, i) => i);
const wave = times.map((i) => Math.sin(i / 4));
const track: ClothTrack = { where: 'reference', unit: 'picture px', hipWidth: 1, times, hip: wave, hem: wave };
const windows = [{ name: '__proto__', from: 0, to: 80 }, { name: 'constructor', from: 0, to: 13 }];
const compare = (render: ClothTrack, ranges: ClothWindow[] = windows, scale = 1, clock = times) =>
  compareCloth({ reference: track, render, windows: ranges }, scale, clock, { reference: 1, render: 1 }, () => 1);

test('cloth windows keep literal names, lag sign, zero variance ties and absent strokes', () => {
  expect(compare(track).result!.windows.map((w) => w.name)).toEqual(['__proto__', 'constructor']);
  expect(compare(track).measures.map((m) => m.overBar)).toEqual([0, 0, 0]);
  const delayed = times.map((i) => Math.sin((i - 2) / 4));
  expect(xcorrLag(wave, delayed).lag).toBeCloseTo(2.148801697553295, 9);
  expect(xcorrLag(wave, delayed, -6, 12, -1).lag).toBeCloseTo(-2.148801697553295, 9);
  const still = wave.map(() => 0);
  expect(clothFigures(still, still, 0, 13, 0.2)).toEqual({ lag: -6, xcorrPeak: 0, swingRatio: null, overshoot: null, strokes: 0 });
  expect(gradient([3])).toEqual([0]);
  expect(gaussSmooth([])).toEqual([]);
});

test('cloth rejects missing, inherited and non-finite frame values', () => {
  expect(() => compare({ ...track, hip: wave.slice(1) })).toThrow(/COMPARE_CLOTH_FRAMES.*hip/);
  const inherited = new Array<number>(80);
  Object.setPrototypeOf(inherited, wave);
  expect(() => compare({ ...track, hem: inherited })).toThrow(/CLOTH_.*hem.*frame 0/);
  expect(() => gradient([NaN])).toThrow(/CLOTH_.*frame 0/);
  expect(() => gaussSmooth(new Array(3))).toThrow(/CLOTH_.*frame 0/);
});

test('cloth rejects overflow before infinite deviation flattens a moving signal', () => {
  const large = wave.map((v) => v * 1e180);
  expect(() => xcorrLag(large, wave)).toThrow(/CLOTH_.*deviation/);
  expect(() => compare({ ...track, hem: large })).toThrow(/CLOTH_.*deviation/);
  expect(() => gradient([-Number.MAX_VALUE, Number.MAX_VALUE])).toThrow(/CLOTH_.*gradient/);
});

test('cloth lag requires an integer range with overlap at every shift', () => {
  expect(xcorrLag([1], [1], 0, 0)).toEqual({ lag: 0, peak: 0 });
  expect(() => xcorrLag([], [])).toThrow(/CLOTH_WINDOW/);
  expect(() => xcorrLag(wave, wave, 2, 1)).toThrow(/CLOTH_WINDOW/);
  expect(() => xcorrLag(wave, wave, 0.5, 1)).toThrow(/CLOTH_WINDOW/);
  expect(() => clothFigures(wave, wave, 0, 12, 0.2)).toThrow(/CLOTH_WINDOW/);
  expect(() => reversals(wave, -1, 80, 0.2)).toThrow(/CLOTH_WINDOW/);
});

test('cloth requires a positive finite stroke after conversion in either unit', () => {
  const rig = { ...track, unit: 'rig world units' as const };
  expect(compare(rig, windows, 2).result!.stroke.render).toBe(0.4);
  expect(() => compare(rig, windows, Number.MIN_VALUE)).toThrow(/COMPARE_CLOTH_SCALE.*stroke/);
  expect(() => compare({ ...track, hipWidth: Number.MIN_VALUE })).toThrow(/COMPARE_CLOTH_SCALE.*stroke/);
  expect(() => clothFigures(wave, wave, 0, 80, 0)).toThrow(/CLOTH_.*stroke/);
});

test('cloth uses only declared units and widths and preserves the missing-torso reading', () => {
  const noTorso = compareCloth({ reference: track, render: track, windows }, null, times, { reference: null, render: 1 }, () => 1);
  expect(noTorso.result).toBeNull();
  expect(noTorso.why).toContain('no length on the reference');
  const inheritedUnit: ClothTrack = Object.assign(Object.create({ unit: track.unit }), {
    where: 'render', hipWidth: 1, times, hip: wave, hem: wave,
  });
  expect(() => compare(inheritedUnit)).toThrow(/COMPARE_CLOTH_UNITS.*render/);
  expect(() => compare({ ...track, hipWidth: 0 })).toThrow(/COMPARE_CLOTH_SCALE.*hip width/);
});

test('cloth identifies the failing side and window and propagates duration errors', () => {
  const render = { ...track, where: 'render', hem: wave.map((v) => v * 1e180) };
  expect(() => compare(render)).toThrow(/CLOTH_GEOMETRY.*render.*__proto__.*deviation/);
  const quiet = { ...track, hem: wave.map((v) => v / 2) };
  const run = (secondsOf: () => number) => compareCloth({ reference: track, render: quiet, windows }, null, times, { reference: 1, render: 1 }, secondsOf);
  expect(run(() => 80).measures[1]!.findings[0]!.seconds).toBe(80);
  expect(() => run(() => NaN)).toThrow(/CLOTH_GEOMETRY.*duration/);
  expect(() => run(() => { throw new Error('duration failed'); })).toThrow('duration failed');
});

test('cloth reports invalid windows together and refuses a non-finite frame rate', () => {
  expect(() => compare(track, windows.map((w) => ({ ...w, to: 12 })))).toThrow(/COMPARE_CLOTH_WINDOW.*__proto__.*\nCOMPARE_CLOTH_WINDOW.*constructor/);
  expect(() => compare(track, new Array(1))).toThrow(/COMPARE_CLOTH_WINDOW.*0/);
  expect(() => compare(track, [{ name: 'A', from: NaN, to: 80 }])).toThrow(/COMPARE_CLOTH_WINDOW.*A/);
  expect(() => compare(track, windows, 1, times.map((t) => t * Number.MIN_VALUE))).toThrow(/COMPARE_CLOTH_TIMES.*fps/);
});
