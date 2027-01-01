import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { POSE_SPACE, POSE_SPEC } from '../src/pose-model.ts';
import { bezierPolyline, checkTrack, curveAt, fitTrack, r3, r6, samplesOf, trackAt, worstOf } from '../src/reduce-fit.ts';
import { shoulderUnit } from '../tools/measurement-inputs.ts';
import { measureBands } from '../tools/pelvis-bands.ts';

const max = Number.MAX_VALUE;
const large = 3e38;

test('sample times refuse an overflowing step between finite endpoints', () => {
  expect(samplesOf([-1, 0, 2])).toEqual([-1, 0, 2]);
  expect(() => samplesOf([-max, max])).toThrow(/frame 1.*finite/);
});

for (const [name, round, expected] of [['r3', r3, 1.235], ['r6', r6, 1.234568]] as const) {
  test(`${name} keeps large finite integers finite`, () => {
    expect(round(1.2345678)).toBe(expected);
    expect(round(-1e-8)).toBe(0);
    expect(round(max)).toBe(max);
    expect(round(-max)).toBe(-max);
  });
}

test('dense tracks name the bone and frame that overflow float32', () => {
  const check = (x: number) => checkTrack('arm', 'dense', [0, x], 2);
  expect(() => check(large)).not.toThrow();
  expect(() => check(1e39)).toThrow(/arm.*frame 1.*float32/);
});

test('fitted keys check every channel even on a single frame', () => {
  const fit = (y: number) => fitTrack([0], [0], { targets: [[1, y]], keep: new Set(), tolerance: 1, error: () => 0 });
  expect(fit(-large)).toEqual([{ t: 0, v: [1, -large] }]);
  expect(() => fit(-1e39)).toThrow(/frame 0.*channel 1.*float32/);
});

test('track sampling refuses a value that overflows in the poser', () => {
  const sample = (x: number) => trackAt([{ t: 0, v: [x] }], [0], 1);
  expect(sample(large)).toEqual([[Math.fround(large)]]);
  expect(() => sample(1e39)).toThrow(/float32/);
});

test('direct Bezier polylines refuse float32 overflow at an interior point', () => {
  const flat = (v: number) => bezierPolyline(0, v, 0.25, v, 0.75, v, 1, v);
  expect(flat(large).filter((_, i) => i % 2 === 1)).toEqual(Array(9).fill(Math.fround(large)));
  expect(() => flat(1e39)).toThrow(/point 1.*Infinity.*float32/);
  expect(() => bezierPolyline(-1e39, 0, -1e39, 1, -1e39, 2, -1e39, 3)).toThrow(/point 1.*-Infinity.*float32/);
});

test('curve sampling checks linear endpoints and Bezier handles before float32 conversion', () => {
  const end = { t: 1, v: [2] };
  const sample = (x: number, curve?: number[]) => curveAt({ t: 0, v: [x], curve }, end, 0, 0.5);
  expect(sample(0)).toBe(1);
  expect(sample(0, [0.25, 0.5, 0.75, 1.5])).toBeCloseTo(1);
  expect(() => sample(1e39)).toThrow(/float32/);
  expect(() => sample(0, [0.25, -1e39, 0.75, 1.5])).toThrow(/float32/);
});

test('a fitted key time must fit in float32', () => {
  const fit = (t: number) => fitTrack([t], [t], { targets: [[0]], keep: new Set(), tolerance: 1, error: () => 0 });
  expect(fit(large)[0]!.t).toBe(large);
  expect(() => fit(1e39)).toThrow(/frame 0.*time.*float32/);
});

test('a curve needing handles outside float32 splits into finite keys', () => {
  const times = [0, 1, 2, 3];
  const fit = (peak: number) => {
    const targets = [[0], [peak], [-peak], [0]];
    return fitTrack(times, times, { targets, keep: new Set(), tolerance: 0.01, error: (i, v) => Math.abs(v[0]! - targets[i]![0]!) });
  };
  expect(fit(1)[0]!.curve).toBeDefined();
  expect(fit(large)).toEqual([0, large, -large, 0].map((x, t) => ({ t, v: [x] })));
});

test('a later non-finite error cannot disappear behind an earlier maximum', () => {
  expect(worstOf([], () => 0)).toBeNull();
  expect(worstOf([0, 1], () => 2)).toEqual({ worst: 2, frame: 0 });
  for (const bad of [NaN, Infinity, -Infinity]) {
    expect(() => worstOf([0, 1], i => i === 0 ? 2 : bad)).toThrow(/frame 1.*finite/);
  }
});

test('shoulder widths must have finite reciprocals', () => {
  expect(shoulderUnit(1, 1e-308)).toBe(1e-308);
  expect(() => shoulderUnit(1, Number.MIN_VALUE)).toThrow(/shoulder width.*5e-324.*reciprocal/);
});

test('each window needs a reference hip, including its last frame', () => {
  const bands = (last: number) => measureBands({
    windows: [[0, 1], [2, last]], refHip: [[0, 0], [1, 1], null, null, [2, 3], [3, 5]],
    rigHip: [[0, 0], [1, 1], [1, 1], [1, 1], [2, 3], [3, 5]],
    refWidth: 1, rigWidth: 1, refLeg: 2, rigLeg: 2,
  }, 6, null, { r: 2, l: 2 }, i => [0, i]);
  expect(bands(5)[1]!.vertical.reference).toBe(1);
  expect(() => bands(3)).toThrow(/window 2–3.*reference hip/);
});

// Two frames cannot pass the band-power check, so neither case runs a candidate.
test('smooth_eval refuses an overflowing One Euro sample rate before the band-power check', () => {
  const dir = mkdtempSync(join(tmpdir(), 'smooth-step-'));
  const pose = join(dir, 'pose.json');
  const out = join(dir, 'out');
  const run = (step: number) => {
    const frames = [0, step].map(t => ({ t, people: [{ id: 'a', joints: {} }] }));
    writeFileSync(pose, JSON.stringify({ spec: POSE_SPEC, space: POSE_SPACE, source: 'test', width: 1, height: 1, frames }));
    return spawnSync(process.execPath, [join(import.meta.dir, '../tools/smooth_eval.ts'),
      '--pose', pose, '--rig', dir, '--map', dir, '--out', out], { encoding: 'utf8' });
  };
  try {
    const control = run(1 / 24);
    expect(control.stderr).toContain('the band-power check failed');
    expect(control.status).toBe(1);
    const refused = run(Number.MIN_VALUE);
    expect(refused.stderr).toMatch(/smooth_eval.ts: .*frame 1.*5e-324.*reciprocal/);
    expect(refused.status).toBe(2);
    expect(refused.stdout).toBe('');
    expect(existsSync(out)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
