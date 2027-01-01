import { expect, test } from 'bun:test';
import { checkFeetSpans, measuredPoint, shoulderUnit } from '../tools/measurement-inputs.ts';
import { selfCheck } from '../tools/smooth-band-power.ts';
import { measureBands } from '../tools/pelvis-bands.ts';

test('smoothing needs a measured rig point and a finite shoulder unit', () => {
  expect(selfCheck(313).ok).toBe(true);
  expect(shoulderUnit(0.5, 10)).toBe(5);
  expect(measuredPoint([-1, 2], 'constructor', 0)).toEqual([-1, 2]);
  expect(() => measuredPoint(null, '__proto__', 4)).toThrow('"__proto__" at frame 4 is absent');
  for (const v of [NaN, Infinity, -Infinity]) {
    expect(() => measuredPoint([v, 1], 'hip', 0)).toThrow('finite coordinates');
    expect(() => measuredPoint([1, v], 'hip', 0)).toThrow('finite coordinates');
    expect(() => shoulderUnit(1, v)).toThrow('shoulder width');
  }
  expect(() => shoulderUnit(1, 0)).toThrow('shoulder width');
  expect(() => shoulderUnit(-1, 2)).toThrow('shoulder width');
});

test('pelvis bands include the last frame and exclude jump frames from the ankle range', () => {
  const [band] = measureBands({
    windows: [[0, 2]], refHip: [[0, 0], null, [2, 4]], rigHip: [[0, 0], [2, 4], [4, 8]],
    refWidth: 2, rigWidth: 4, refLeg: 4, rigLeg: 8,
  }, 3, { jumps: [[2, 2]], supports: [] }, { r: 8, l: 8 }, i => [0, i]);
  expect(band?.vertical.ratio).toBe(1);
  expect(band?.lateral.ratio).toBe(1);
  expect(band?.feet).toMatchObject({ lowestFrames: 2, lowest: 1 / 8 });
});

test('pelvis expands only bounded, inclusive jump and support spans', () => {
  expect(() => checkFeetSpans(null, 3)).not.toThrow();
  expect(() => checkFeetSpans({
    jumps: [[0, 0]], supports: [{ side: 'r', frames: [1, 2] }], tracked: [{ side: 'l', frames: [2, 2] }],
  }, 3)).not.toThrow();
  for (const key of ['jumps', 'supports', 'tracked']) {
    const read = (rows: unknown) => checkFeetSpans({ [key]: rows }, 3);
    expect(() => read([])).not.toThrow();
    expect(() => read({})).toThrow(`feet.${key}`);
    expect(() => read(Array(1))).toThrow(`feet.${key}[0]`);
    for (const frames of [[], [0], [0, 1, 2], [-1, 2], [2, 1], [1, 3], [0, 1.5], [NaN, 2], [-Infinity, 0], [0, Infinity]]) {
      expect(() => read([key === 'jumps' ? frames : { side: 'r', frames }])).toThrow(`feet.${key}[0] has frames`);
    }
    if (key !== 'jumps') {
      for (const side of ['__proto__', 'constructor', '']) {
        expect(() => read([{ side, frames: [0, 2] }])).toThrow(`feet.${key}[0].side`);
      }
    }
  }
});
