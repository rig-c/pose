import { expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import { measureFramesCloth, clothStepCount } from '../src/cloth-measure.ts';
import { holdStill } from '../src/clean-holds.ts';
import type { Series } from '../src/clean-model.ts';
import type { Body18 } from '../src/joints.ts';
import { shoulderSequence } from './shoulderlift.test.ts';
import { CLI, run, shoulderSuite } from './shoulderlift-cli.test.ts';

const { shoulderFixture } = shoulderSuite();
const shadows = ['constructor', '__proto__', 'toString'];

function cloth(x = 170, y = 200, blank = false, windowSize?: number) {
  const seq = shoulderSequence(Array(16).fill(0));
  const plates = seq.frames.map((frame, i) => {
    const plate = new Plate(seq.width, seq.height);
    if (!blank) plate.rect(100 + i, 160, 80, 60, [50, 100, 200, 255]);
    const joints = frame.people[0]!.joints;
    joints.l_hip = { state: 'observed', at: [x + i, y] };
    joints.r_hip = { state: 'observed', at: [150 + i, 200] };
    return { plate, name: String(i) };
  });
  const from = seq.frames[0]!.t;
  const windows = windowSize === undefined ? undefined : shadows.map(name => ({ name, from, to: from + windowSize / 4 }));
  return measureFramesCloth(plates, seq, 'pose', 'frames', { alphaMin: 16, windows }).doc;
}

test('cloth requires visible pixels on every frame', () => {
  expect(() => cloth(170, 200, true)).toThrow('CLOTH_EMPTY_FRAME');
  expect(cloth().frames).toHaveLength(16);
});

test('cloth refuses zero width and nonfinite hip coordinates before normalization', () => {
  for (const x of [150, Infinity, NaN]) expect(() => cloth(x)).toThrow('CLOTH_HIP');
  expect(cloth(151).hipWidth.median).toBe(1);
});

test('cloth wraps negative half turns to positive 180 without crossing either neighbour', () => {
  expect(cloth(130).frames[0]!.tilt_deg).toBe(180);
  expect(cloth(130, 201).frames[0]!.tilt_deg).toBeCloseTo(-177.13759, 5);
  expect(cloth(130, 199).frames[0]!.tilt_deg).toBeCloseTo(177.13759, 5);
});

test('cloth windows must exceed the lag search and retain prototype names as own keys', () => {
  expect(() => cloth(170, 200, false, 12)).toThrow('CLOTH_WINDOW');
  const swing = cloth(170, 200, false, 13).skirtSwing!;
  for (const key of shadows) {
    expect(Object.hasOwn(swing, key)).toBe(true);
    expect(swing[key]!.frames).toEqual([0, 12]);
  }
});

test('cloth clock reserves the initial frame and refuses overflow', () => {
  expect(clothStepCount(2 ** 32 - 2, 1, 'idle', 'rig')).toBe(2 ** 32 - 2);
  expect(() => clothStepCount(2 ** 32 - 1, 1, 'idle', 'rig')).toThrow('CLOTH_STEP');
});

function holds(xs: Series, speed = .11, seconds = .5, loop = false) {
  const series = new Map<Body18, Series>([['neck', xs]]);
  // Simulate additional names reaching the body-18 filter from untyped input.
  for (const key of shadows) series.set(key as Body18, xs);
  return holdStill(series, xs.map((_, i) => i / 4), 10, speed, 1, loop, seconds);
}

test('hold speed is strict and only body joints survive prototype-name entries', () => {
  const pair: Series = [[0, 0], [1, 0]];
  expect(holds(pair, .1).holds).toHaveLength(0);
  const result = holds(pair);
  expect([...result.held.keys()]).toEqual(['neck']);
  expect(result.holds.map(h => h.frames)).toEqual([[0, 1]]);
});

test('hold duration includes the final interval but never invents a singleton speed', () => {
  const pair: Series = [[0, 0], [0, 0]];
  expect(holds(pair, .11, .500001).holds).toHaveLength(0);
  expect(holds(pair).holds[0]!.seconds).toBe(.5);
  expect(holds([[0, 0]], .11, 0, true).holds).toHaveLength(0);
});

test('only the loop window can measure speed across separated endpoints', () => {
  const ends: Series = [[0, 0], null, [0, 0]];
  expect(holds(ends, .11, .25).holds).toHaveLength(0);
  expect(holds(ends, .11, .25, true).holds.map(h => h.frames)).toEqual([[0, 0], [2, 2]]);
});

test('shoulder CLI refuses unknown own keys and absent prototype-named bones before emit', () => {
  const f = shoulderFixture();
  const check = (target: object, name: string, code?: string) => {
    writeFileSync(f.config, JSON.stringify({ ...f.c, target }));
    const out = join(f.dir, name + '.json');
    const r = run(CLI, [...f.args, '--shoulder-lift', f.config, '--out', out]);
    expect(r.status, r.stderr).toBe(code ? 1 : 0);
    expect(existsSync(out)).toBe(!code);
    if (code) expect(r.stderr).toContain(code);
    return r.stderr;
  };
  check(f.c.target, 'valid');
  for (const key of shadows) {
    expect(check({ ...f.c.target, [key]: true }, 'key-' + key, 'SHOULDER_LIFT_CONFIG')).toContain(key);
    expect(check({ ...f.c.target, bone: key }, 'bone-' + key, 'SHOULDER_LIFT_RIG')).toContain(key);
  }
}, 30_000);
