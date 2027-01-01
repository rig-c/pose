import { expect, test } from 'bun:test';
import { medianAt, savitzkyGolay, smoothPelvis, testedAt, windowAt } from '../src/clean-filters.ts';
import type { Pt as CleanPoint, Series } from '../src/clean-model.ts';
import { readClothForFit, referenceWindows, scoreWindows } from '../src/cloth-fit-windows.ts';
import type { Frame, Pt, RGB } from '../src/pelvis-frame.ts';
import { meanOf, readGarment, thighRoots } from '../src/pelvis-garment.ts';

const cloth: RGB = [20, 40, 60];
const skin: RGB = [150, 150, 150];
const frame: Frame = { w: 48, h: 64, bg: [255, 255, 255], masked: () => false, rgb: (_, y) => y <= 32 ? cloth : skin };

function roots(right: Pt, masked = frame.masked) {
  const garment = readGarment({ ...frame, masked }, [24, 20], 16, [16, 20], [32, 20],
    name => name === 'r_knee' ? right : [32, 52]);
  if ('reading' in garment) throw new Error('kind' in garment.reading ? garment.reading.why : 'expected garment colours');
  return thighRoots(garment);
}

test('garment pixel means cannot use a cache entry from the next row', () => {
  const mean = meanOf(frame);
  expect(mean(0, 32)).toEqual(mean(-0, 32));
  expect(mean(47, 31)).not.toBeNull();
  expect(mean(-1, 32)).toBeNull();
  expect(mean(48, 31)).toBeNull();
  for (const x of [NaN, Infinity, -Infinity, 0.5]) expect(mean(x, 32)).toBeNull();
  const masked = meanOf({ ...frame, masked: () => true });
  expect(masked(0, 32)).toBeNull();
});

test('thigh scans distinguish the frame edge from a masked forearm', () => {
  const read = roots([16, 52]);
  expect(read.root.r?.[1]).toBeCloseTo(32, 0);
  expect(read.roots).toBeCloseTo(0, 10);
  const masked = roots([16, 52], (x, y) => x < 20 && y >= 24 && y < 28);
  expect(masked.rootWhy).toContain("the r thigh's root is behind a forearm");
  const outside = roots([16, -10]);
  expect(outside.root.r).toBeNull();
  expect(outside.root.l).toEqual(read.root.l);
  expect(outside.rootWhy).toEqual([expect.stringMatching(/r thigh.*leaves the frame/)]);
});

test('a collapsed thigh declines by name while the other thigh still reads', () => {
  const collapsed = roots([16, 20]);
  expect(collapsed.root.r).toBeNull();
  expect(collapsed.root.l).toEqual(roots([16, 52]).root.l);
  expect(collapsed.rootWhy).toEqual([expect.stringMatching(/r thigh.*0 px.*positive/)]);
});

test('wide windows are clipped to real frames without signed integer wrap', () => {
  const xs: Series = [[0, 10], null, [2, 14]];
  expect(windowAt(1, xs.length, 5, false)).toEqual([0, 1, 2]);
  for (const size of [2 ** 31 + 1, 2 ** 32 + 1]) {
    expect(windowAt(1, xs.length, size, false)).toEqual([0, 1, 2]);
    expect(medianAt(xs, 1, size, false)).toEqual([1, 12]);
    expect(testedAt(1, xs.length, false, size)).toBe(false);
  }
  expect(windowAt(0, 0, 5, true)).toEqual([]);
});

test('a centred window needs a finite frame on its own time grid', () => {
  expect(windowAt(1, 3, 1, true)).toEqual([1]);
  expect(() => windowAt(1, 3, 2 ** 32 + 1, true)).toThrow(/CLEAN_WINDOW: .*circular/);
  for (const frame of [NaN, Infinity, -Infinity, 0.5, -1, 3]) {
    expect(() => windowAt(frame, 3, 1, true)).toThrow(/CLEAN_WINDOW: .*frame/);
  }
});

test('an invalid width cannot turn a centred window into an empty or one-frame sample', () => {
  expect(windowAt(0, 5, 5, true)).toEqual([3, 4, 0, 1, 2]);
  for (const size of [NaN, Infinity, -Infinity, -0, Number.MIN_VALUE]) {
    expect(() => windowAt(0, 5, size, false)).toThrow(/CLEAN_WINDOW: .*window/);
  }
});

test('smoothing distinguishes explicit gaps from absent frames and coordinate components', () => {
  const gap: Series = [[0, -0], null, [2, 4]];
  const input = Object.assign(gap.slice(), { constructor: 'metadata' });
  Object.defineProperty(input, '__proto__', { value: 'metadata' });
  const unchanged = savitzkyGolay(input, 1, false);
  expect(unchanged).toEqual(gap);
  expect(Object.is(unchanged[0]?.[1], -0)).toBe(true);
  expect(savitzkyGolay(gap, 5, false)[1]).toBeNull();
  expect(savitzkyGolay([], 5, true)).toEqual([]);
  const hole = gap.slice();
  delete hole[1];
  for (const series of [hole, Object.setPrototypeOf(hole.slice(), gap)]) {
    expect(() => savitzkyGolay(series, 5, false)).toThrow(/POSE_JOINT_AT: .*frame 1.*own/);
  }
  const missingY = Object.setPrototypeOf([0], [0, 1]) as CleanPoint;
  for (const point of [missingY, [0, Infinity], [0, NaN]] as CleanPoint[]) {
    expect(() => savitzkyGolay([point], 1, false)).toThrow(/POSE_JOINT_AT: .*frame 0.*finite/);
  }
  for (const size of [NaN, Infinity, -0, Number.MIN_VALUE]) {
    expect(() => savitzkyGolay(gap, size, false)).toThrow(/CLEAN_WINDOW: .*window/);
  }
});

test('pelvis smoothing preserves explicit declines and refuses readings outside the track contract', () => {
  expect(smoothPelvis([179, null, -179], 5, false)).toEqual([179, null, -179]);
  expect(smoothPelvis([null, null], 5, true)).toEqual([null, null]);
  for (const value of [NaN, Infinity, -Infinity, Number.MAX_VALUE, -180]) {
    expect(() => smoothPelvis([0, value], 1, false)).toThrow(/POSE_PELVIS: .*frame 1.*finite/);
  }
  const hole = new Array<number | null>(2);
  hole[0] = null;
  for (const tilt of [hole, Object.setPrototypeOf(hole.slice(), [null, 0])]) {
    expect(() => smoothPelvis(tilt, 5, false)).toThrow(/POSE_PELVIS: .*frame 1.*own/);
  }
});

const signal = Array.from({ length: 25 }, (_, i) => Math.sin(i * Math.PI / 6));
const ranges = { ['__proto__']: { t: [-0, 1] }, constructor: { t: [0, 1] } };
function track(dt = 1 / 24, fps?: number) {
  return JSON.stringify({
    spec: 'rig-c-cloth-track/0', hipWidth: { median: 4, unit: 'picture px' }, fps, skirtSwing: ranges,
    frames: signal.map((x, i) => ({ i, t: i * dt, hip_x: x, hem_mid: x })),
  });
}

test('cloth fit requires a representable time-derived rate even with a usable declared sampling rate', () => {
  expect(readClothForFit(track(), 'reference').fps).toBe(24);
  expect(readClothForFit(track(1 / 24, 12), 'reference').fps).toBe(12);
  expect(() => readClothForFit(track(Number.MIN_VALUE, 24), 'reference'))
    .toThrow(/CLOTH_FIT_WINDOWS: reference.*Infinity.*positive finite/);
  expect(() => readClothForFit(track(4096), 'reference'))
    .toThrow(/CLOTH_FIT_WINDOWS: reference.*0 fps.*positive finite/);
  expect(readClothForFit(track(4096, 24), 'reference').fps).toBe(24);
});

test('cloth fit reads named own window fields and retains literal special report keys', () => {
  const ref = readClothForFit(track(), 'reference');
  const read = (windows: typeof ref.windows) => referenceWindows(ref, windows, 'reference', 'skirt', 1, 25);
  const normal = read(ref.windows);
  const report = scoreWindows(normal, signal, signal, 0.2, 'candidate');
  expect(report.totalScore).toBeCloseTo(0, 10);
  expect(report.checks).toBe(6);
  expect(Object.keys(report.winReports)).toEqual(['__proto__', 'constructor']);
  expect(report.winReports['__proto__']?.frames).toEqual([0, 23]);
  expect(report.winReports['constructor']).toEqual(report.winReports['__proto__']!);
  const inherited = Object.assign(Object.create(ref.windows[0]!), { name: 'inherited' }) as typeof ref.windows[number];
  expect(() => read([inherited])).toThrow(/CLOTH_FIT_WINDOWS: reference.*inherited.*own/);
  const sparse = new Array<typeof inherited>(1);
  expect(() => read(Object.setPrototypeOf(sparse, ref.windows))).toThrow(/CLOTH_FIT_WINDOWS: reference.*index 0/);
});

test('a malformed recorded cloth window cannot disappear beside a valid window', () => {
  const normal = readClothForFit(track(), 'reference');
  const malformed = track().replace('"skirtSwing":{', '"skirtSwing":{"broken":{"t":[0,1e999]},"reversed":{"t":[1,0]},');
  const ref = readClothForFit(malformed, 'reference');
  expect(() => ref.windows).toThrow(/CLOTH_FIT_WINDOWS: reference.*broken.*Infinity.*\nCLOTH_FIT_WINDOWS: reference.*reversed/);
  const explicit = [{ name: 'manual', from: 0, to: 1 }];
  expect(referenceWindows(ref, explicit, 'reference', 'skirt', 1, 25))
    .toEqual(referenceWindows(normal, explicit, 'reference', 'skirt', 1, 25));
});
