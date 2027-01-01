import { expect, spyOn, test } from 'bun:test';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { supportBatches } from '../src/run-boundaries.ts';
import { readRunInputs } from '../src/run-inputs.ts';
import { checkGatedPaths, refreshBuildDirs } from '../src/run-paths.ts';
import * as rigc from '../src/rigc.ts';
import { scaleFitOf } from '../src/retarget-scale.ts';
import { runRetarget, segmentClause, type RetargetArgs } from '../src/run.ts';

const wave = join(import.meta.dir, '..', 'examples', 'wave');
function withWave(check: (args: RetargetArgs, dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'run-pipeline-'));
  // Stop at the first gate. No build or directory removal may start on a conflict.
  const gate = spyOn(rigc, 'gate').mockImplementation(() => { throw Error('reached base gate'); });
  try {
    check({
      rig: join(wave, 'rig'), map: join(wave, 'map.json'), pose: join(wave, 'pose.json'),
      out: join(dir, 'motion.json'), camera: join(dir, 'camera.json'),
      name: 'dance', coco: false, profile: 'spine', minScore: 0.3, flip: 'off', short: 'off',
      bends: 'refuse', bendTolerance: 0, switchTolerance: 25, switchMin: 0.25, switchAt: 'first',
    }, dir);
  } finally {
    gate.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('distinct outputs can share a build directory', () => withWave((a, dir) => {
  const build = join(dir, 'build');
  const out = join(build, 'motion.json');
  expect(() => runRetarget({ ...a, out, build, render: join(build, 'frames') }, () => {})).toThrow('reached base gate');
}));

test('a report cannot replace the motion it describes', () => withWave((a) => {
  writeFileSync(a.out, 'previous motion');
  expect(() => runRetarget({ ...a, report: a.out }, () => {})).toThrow(/ARG_PATH: .*--report .*--out/);
  expect(readFileSync(a.out, 'utf8')).toBe('previous motion');
  expect(existsSync(a.camera!)).toBe(false);
}));

test('the default report cannot silently replace the camera', () => withWave((a, dir) => {
  const camera = join(dir, 'motion.report.json');
  expect(() => runRetarget({ ...a, camera }, () => {})).toThrow(/ARG_PATH: .*--camera .*--report/);
  expect(existsSync(a.out)).toBe(false);
  expect(existsSync(camera)).toBe(false);
}));

test('cleaning a build must not remove a consumed map', () => withWave((a, dir) => {
  const build = join(dir, 'build'), map = join(build, 'map.json');
  mkdirSync(build);
  copyFileSync(a.map, map);
  expect(() => runRetarget({ ...a, build, map }, () => {})).toThrow(/ARG_PATH: .*--build .*--map/);
  expect(readFileSync(map)).toEqual(readFileSync(a.map));
  expect(existsSync(a.out)).toBe(false);
}));

test('a hard-linked camera must not overwrite the pose', () => withWave((a, dir) => {
  const pose = join(dir, 'pose.json');
  copyFileSync(a.pose, pose);
  linkSync(pose, a.camera!);
  expect(() => runRetarget({ ...a, pose }, () => {})).toThrow(/ARG_PATH: .*--camera .*--pose/);
  expect(readFileSync(pose)).toEqual(readFileSync(a.pose));
  expect(existsSync(a.out)).toBe(false);
}));

test('a symlinked parent cannot hide a new motion under render cleanup', () => withWave((a, dir) => {
  const render = join(dir, 'frames'), alias = join(dir, 'alias');
  mkdirSync(render);
  symlinkSync(render, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const out = join(alias, 'new', 'motion.json');
  expect(() => runRetarget({ ...a, render, out }, () => {})).toThrow(/ARG_PATH: .*--render .*--out/);
  expect(existsSync(out)).toBe(false);
}));

test('render cleanup cannot discard a finished build', () => withWave((a, dir) => {
  const render = join(dir, 'frames'), build = join(render, 'build');
  expect(() => runRetarget({ ...a, build, render }, () => {})).toThrow(/ARG_PATH: .*--render .*--build/);
}));

test('motion inside a build must leave the build record intact', () => withWave((a, dir) => {
  const build = join(dir, 'build'), out = join(build, 'retarget.json');
  expect(() => runRetarget({ ...a, build, out }, () => {})).toThrow(/ARG_PATH: .*--out .*--build/);
}));

test('a finite scale segment can overflow its reciprocal at the 95th percentile', () => {
  const fit = (longest: number) => scaleFitOf({
    joints: ['mid_hip', 'neck'], joint: 'mid_hip', bone: 'hip',
    lengths: [0.001, 0.001, longest], factor: 1000,
    series: new Map<string, [number, number][]>([['mid_hip', [[0, 0], [0, 0], [0, 0]]]]), good: new Map(),
    legLength: null, legStraight: null, rigLeg: null, rigHip: null, origin: [[0, 0]],
  });
  expect(segmentClause(fit(0.001))).toContain('1.000×');
  const extreme = fit(1e307);
  expect(Number.isFinite(extreme.segment.ratio)).toBe(true);
  expect(() => segmentClause(extreme)).toThrow(/POSE_SCALE: .*mid_hip → neck.*Infinity.*finite/);
});

test('the render target cannot contain a consumed pose', () => withWave((a, dir) => {
  const render = join(dir, 'frames'), pose = join(render, 'pose.json');
  mkdirSync(render);
  copyFileSync(a.pose, pose);
  expect(() => runRetarget({ ...a, render, pose }, () => {})).toThrow(/ARG_PATH: .*--render .*--pose/);
  expect(readFileSync(pose)).toEqual(readFileSync(a.pose));
}));

test('output paths cannot use one file as a parent of another', () => withWave((a) => {
  expect(() => runRetarget({ ...a, camera: join(a.out, 'camera.json') }, () => {})).toThrow(/ARG_PATH: .*--camera .*--out/);
}));

test('a directory cannot receive the report after motion emission', () => withWave((a, dir) => {
  expect(() => runRetarget({ ...a, report: dir }, () => {})).toThrow(/ARG_PATH: .*--report .*file/);
}));

test('a motion under the build cannot replace the gated skeleton', () => withWave((a, dir) => {
  const build = join(dir, 'build'), out = join(build, 'skeleton.model.json');
  expect(() => runRetarget({ ...a, out, build }, () => {})).toThrow(/ARG_PATH: .*--out .*--build/);
}));

test('the gated model distinguishes source images from copied build pages', () => withWave((a, dir) => {
  const scratch = join(dir, 'scratch'), art = join(dir, 'art'), build = join(dir, 'build');
  mkdirSync(scratch);
  mkdirSync(art);
  writeFileSync(join(art, 'image.png'), 'source');
  const model = join(scratch, 'skeleton.model.json');
  writeFileSync(model, JSON.stringify({ images: [{ page: '../art/image.png' }] }));
  const check = (args: RetargetArgs) => checkGatedPaths(readRunInputs(args), scratch, [{ name: 'copy.png' }], '');
  expect(() => check({ ...a, build })).not.toThrow();
  expect(() => check({ ...a, build: art })).toThrow(/ARG_PATH: .*--build .*rig image/);
  expect(() => check({ ...a, build, out: join(build, 'copy.png') })).toThrow(/ARG_PATH: .*--out .*--build/);
}));

test('a report written after the render can live beside a frame but cannot replace it', () => withWave((a, dir) => {
  const render = join(dir, 'render'), frames = join(dir, 'frames');
  mkdirSync(frames);
  writeFileSync(join(frames, 'frame.png'), 'frame');
  const check = (name: string) => checkGatedPaths(readRunInputs({ ...a, render, report: join(render, name) }), dir, [], frames);
  expect(() => check('summary.json')).not.toThrow();
  expect(() => check('frame.png')).toThrow(/ARG_PATH: .*--report .*--render/);
}));

test('long support spans keep every frame once without one unbounded spread', () => {
  const batches = [...supportBatches([17, 4120])];
  expect(batches.length).toBeGreaterThan(1);
  expect(batches.flat()).toEqual(Array.from({ length: 4104 }, (_, i) => i + 17));
});

test('replacing the build re-plans an existing nested motion directory', () => withWave((a, dir) => {
  const build = join(dir, 'build'), folder = join(build, 'tracks');
  mkdirSync(folder, { recursive: true });
  const inputs = readRunInputs({ ...a, build, out: join(folder, 'motion.json') });
  expect(inputs.makeDirs.has(folder)).toBe(false);
  rmSync(folder, { recursive: true });
  refreshBuildDirs(inputs);
  expect(inputs.makeDirs.get(folder)).toEqual([`--out ${inputs.a.out}`, `--report ${inputs.report}`]);
}));

test('empty frames and JSON holes are refused by the sequence reader before the gate', () => withWave((a, dir) => {
  const pose = join(dir, 'pose.json');
  const seq = JSON.parse(readFileSync(a.pose, 'utf8')) as { frames: unknown[] };
  for (const [frames, code] of [[[], 'POSE_FRAMES'], [[null], 'POSE_FRAME_SHAPE']] as const) {
    writeFileSync(pose, JSON.stringify({ ...seq, frames }));
    expect(() => runRetarget({ ...a, pose }, () => {})).toThrow(code);
  }
  expect(existsSync(a.out)).toBe(false);
}));

test('prototype names are available as animation names when the motion has no own entry', () => withWave((a) => {
  for (const name of ['__proto__', 'constructor']) {
    expect(() => runRetarget({ ...a, name }, () => {})).toThrow('reached base gate');
  }
}));
