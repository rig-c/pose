import { expect, spyOn, test } from 'bun:test';
import { Plate } from '@rig-c/core/plate';
import { main } from '../cli.ts';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legScaleOf, supportsOf } from '../src/legs.ts';
import { readMap, type AlternateSet } from '../src/map.ts';
import { readBelowCover, readPelvis } from '../src/pelvis.ts';
import { reduceTolerances } from '../src/run.ts';
import { Problems } from '../src/problems.ts';
import { pointOn, referenceLength } from '../tools/moments-geometry.ts';
import { readReport } from '../tools/moments-inputs.ts';
import { artShows } from '../src/switch.ts';

const root = join(import.meta.dir, '..');
const wave = join(root, 'examples', 'wave');
const map = join(wave, 'map.json');
const rig = join(wave, 'rig');
const shadows = ['constructor', '__proto__'];

function inScratch(check: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'pose-boundaries-'));
  try {
    check(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('leg scale distinguishes a missing sample from a measured zero at the clamp', () => {
  const lengths = [1, 0, 2, 3];
  const scale = () => legScaleOf(lengths, [0.5, 1], 2);
  expect(scale()).toMatchObject({
    scale: [0.5, 0.5, 1, 1], asked: [0.5, 0, 1, 1], low: [[1, 1]], high: [[3, 3]],
    ratio: { min: 0, median: 0.75, max: 1.5 },
  });
  delete lengths[1];
  expect(scale).toThrow('LEGS_MAP: segment has length undefinedpx on frame 1');
  lengths[1] = Infinity;
  expect(scale).toThrow('LEGS_MAP: segment has length Infinitypx on frame 1');
});

test('art clamps only own turns and cannot recover a missing or nonfinite target by clamping', () => {
  const set: AlternateSet = {
    name: 'lift', chains: ['arm'], hides: [], slots: { sleeve: 'up' }, offsets: {}, frames: null,
    pose: { r_shoulder: [0, 0], r_wrist: [1, 0] }, drawn: {}, turn: {},
  };
  for (const name of shadows) {
    const angles = [179, -179, Infinity];
    delete angles[1];
    const targets = new Map([[name, angles]]);
    set.drawn = { [name]: -179 };
    set.turn = {};
    expect(artShows(set, targets, 0, 2)).toBe(true);
    expect(artShows(set, targets, 0, 1)).toBe(false);
    set.turn = { [name]: [-1, 1] };
    expect(artShows(set, targets, 0, 1)).toBe(true);
    expect(artShows(set, targets, 1, 1)).toBe(false);
    expect(artShows(set, targets, 2, 1)).toBe(false);
    expect(artShows(set, targets, 0, NaN)).toBe(false);
  }
});

test('pelvis distinguishes a level edge from a blank plate, missing hips and a vertical span', () => {
  const plate = new Plate(24, 24);
  const point = (x: number, y: number) => ({ state: 'observed' as const, at: [x, y] as [number, number] });
  const hips = { r_hip: point(8, 12), l_hip: point(14, 12) };
  expect(readPelvis(plate, hips, 'silhouette')).toMatchObject({ kind: 'no edge near the hips' });
  for (let x = 4; x < 20; x++) plate.data.set([0, 0, 0, 255], (12 * plate.width + x) * 4);
  const reading = readPelvis(plate, hips, 'silhouette');
  if ('kind' in reading) throw new Error(reading.why);
  expect(Math.abs(reading.tilt)).toBe(0);
  expect(reading.cover).toBe(1);
  expect(readBelowCover(plate, {})).toMatchObject({ reading: { kind: 'no hips' }, detail: null });
  expect(readBelowCover(plate, { ...hips, l_hip: point(8, 20) })).toMatchObject({ reading: { kind: 'hips side-on' }, detail: null });
});

// The map doubles as an invalid pose so even a lost option cannot reach the rig gate.
test('CLI preserves prototype chain names through duplicate detection and map resolution', () => {
  inScratch(dir => {
    const run = (value: string) => {
      let stderr = '';
      const write = spyOn(process.stderr, 'write').mockImplementation(chunk => {
        stderr += String(chunk);
        return true;
      });
      try {
        const status = main(['retarget', '--rig', rig, '--map', map, '--sequence', map,
          '--out', join(dir, 'motion.json'), '--reduce', value]);
        return { status, stderr };
      } finally {
        write.mockRestore();
      }
    };
    for (const name of shadows) {
      const duplicate = run(`2,${name}=1,${name}=1`);
      expect(duplicate.status).toBe(2);
      expect(duplicate.stderr).toContain(`chain "${name}" is given twice`);
      const unknown = run(`2,${name}=1`);
      expect(unknown.status).toBe(1);
      expect(unknown.stderr).toContain(`POSE_REDUCE: --reduce names chain "${name}"`);
    }
    expect(readdirSync(dir)).toEqual([]);
  });
});

test('run resolves only own chain tolerances for prototype names', () => {
  for (const name of shadows) {
    const m = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [
      { name, bones: ['thigh'], joints: ['r_hip', 'r_knee'] },
    ] }), 'map');
    expect(reduceTolerances(m, 2, {}, 'map')('thigh')).toBe(2);
    expect(reduceTolerances(m, 2, { [name]: 1 }, 'map')('thigh')).toBe(1);
    expect(() => reduceTolerances(m, 2, { absent: 1 }, 'map')).toThrow('POSE_REDUCE');
  }
});

test('moments accepts empty folds and collects overflow in scale, score and fold times', () => {
  inScratch(dir => {
    const path = join(dir, 'report.json');
    const read = (value: string, folds: string) => {
      writeFileSync(path, `{"spec":"rig-pose-report/1","scale":{"factor":${value},"pose":1,"rig":1},"options":{"minScore":${value}},"folds":${folds}}`);
      return readReport(path);
    };
    expect(read('1', '[]').folds).toEqual([]);
    expect(() => read('1e999', '[{"slot":"__proto__","attachment":"constructor","times":[1e999]}]'))
      .toThrow(/REPORT_SCALE:.*\nREPORT_OPTIONS:.*\nREPORT_FOLDS:/);
  });
});

test('support names a missing hip frame or mismatched series before measuring lift', () => {
  const hips: [number, number][] = [[0, 0], [0, 0]];
  const ankles: [number, number][] = [[0, 10], [0, 10]];
  const read = () => supportsOf({ r: ankles, l: ankles }, { r: hips, l: hips }, [0, 1], () => 1);
  expect(read().legLength).toEqual({ r: 10, l: 10 });
  delete hips[1];
  expect(read).toThrow(/LEGS_MAP: side "r".*frame 1.*\nLEGS_MAP: side "l".*frame 1/);
  hips.pop();
  expect(read).toThrow('2 ankle and 1 hip samples; support needs 2 of each');
});

test('moments requires a measured positive reference and ignores inherited joints', () => {
  const p = new Problems();
  expect(referenceLength([NaN, 5, 7, 5], 'arm', p)).toEqual([5, 3]);
  expect(p.any).toBe(false);
  expect(referenceLength([NaN], 'arm', p)).toBeNull();
  expect(referenceLength([0, 4], 'leg', p)).toBeNull();
  expect(() => p.throwIfAny()).toThrow(/MOMENTS_DEPTH: bone "arm" has no measured frames.*\nMOMENTS_DEPTH: bone "leg" has a median of 0px/);
  const pose = { neck: { state: 'observed' as const, at: [1, 2] as [number, number] } };
  expect(pointOn(pose, 'neck', 0)).toEqual([1, 2]);
  expect(pointOn(Object.create(pose), 'neck', 0)).toBeNull();
  for (const name of shadows) expect(pointOn(pose, name, 0)).toBeNull();
});
