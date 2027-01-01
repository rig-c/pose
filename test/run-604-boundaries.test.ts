import { expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileModel } from '@rig-c/core/compile';
import { modelDocument } from '@rig-c/core/model';
import * as rigc from '../src/rigc.ts';
import { runRetarget, type RetargetArgs } from '../src/run.ts';
import type { PoseSequence } from '../src/pose.ts';

const wave = join(import.meta.dir, '..', 'examples', 'wave');
const green = (build: string): rigc.Gate => ({ build, green: true, run: { args: [], status: 0, out: '' }, fails: [], summary: null });

function withRun(check: (a: RetargetArgs, dir: string, gateCalls: () => number) => void, cameraScale = 2) {
  const savedTmp = process.env.TMPDIR;
  const dir = mkdtempSync(join(tmpdir(), 'run-604-'));
  process.env.TMPDIR = dir;
  const gate = spyOn(rigc, 'gate').mockImplementation((rigPath, motion, work) => {
    const build = join(work, 'build');
    const motionPath = join(work, 'motion.json');
    mkdirSync(build, { recursive: true });
    writeFileSync(motionPath, JSON.stringify(motion));
    // Compile a tiny bones-only case in-process. No subprocess gates or renders.
    const compiled = compileModel({ rigPath, motionPath, outDir: build });
    writeFileSync(join(build, 'skeleton.model.json'), modelDocument(compiled.model, '', compiled.atlasText));
    return green(build);
  });
  const version = spyOn(rigc, 'rigcVersion').mockReturnValue({ version: '1.0.0', entry: 'unit' });
  try {
    const pose = join(dir, 'pose.json');
    const seq = JSON.parse(readFileSync(join(wave, 'pose.json'), 'utf8')) as PoseSequence;
    seq.frames = seq.frames.slice(0, 3);
    seq.cleaned!.spikes.untested = [0, 1, 2];
    // Lengthen the figure on the last two frames so its rounded scale exceeds 1.
    for (const frame of seq.frames.slice(1)) {
      for (const side of ['r', 'l'] as const) frame.people[0]!.joints[`${side}_ankle`]!.at![1] += 30;
    }
    seq.camera = seq.frames.map((_, i) => ({ s: i === 0 ? 1 : cameraScale, tx: 0, ty: 0, inliers: 1 }));
    writeFileSync(pose, JSON.stringify(seq));
    check({
      rig: join(wave, 'rig'), map: join(wave, 'map.json'), pose, out: join(dir, 'motion.json'),
      report: join(dir, 'motion.report.json'), camera: join(dir, 'camera.json'),
      name: 'dance', coco: false, profile: 'spine', minScore: 0.3, flip: 'off', short: 'off',
      bends: 'refuse', bendTolerance: 0, switchTolerance: 25, switchMin: 0.25, switchAt: 'first',
    }, dir, () => gate.mock.calls.length);
  } finally {
    version.mockRestore();
    gate.mockRestore();
    if (savedTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = savedTmp;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('finite figure and camera scales write the rounded camera product', () => withRun((a) => {
  expect(runRetarget(a, () => {}).written).toBe(true);
  const { frames } = JSON.parse(readFileSync(a.camera!, 'utf8')) as { frames: { s: number; videoS: number }[] };
  expect(frames[1]!.s).toBeGreaterThan(1);
  expect(frames[1]!.videoS).toBeCloseTo(frames[1]!.s * 2, 6);
}));

test('a finite camera scale whose product overflows refuses before writing outputs', () => withRun((a) => {
  expect(() => runRetarget(a, () => {})).toThrow(/POSE_CAMERA: .*frame 1.*videoS.*Infinity.*finite/);
  for (const path of [a.out, a.report!, a.camera!]) expect(existsSync(path)).toBe(false);
}, Number.MAX_VALUE));

test('a red retained build preserves the prior build and reports the gate failure', () => withRun((a, dir) => {
  const build = join(dir, 'kept');
  const model = join(build, 'skeleton.model.json');
  mkdirSync(build);
  writeFileSync(model, 'prior model');
  const kept = spyOn(rigc, 'buildInto').mockImplementation((_rig, _motion, out) => {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'skeleton.model.json'), 'incomplete model');
    return { ...green(out), green: false, run: { args: [], status: 7, out: '' }, fails: ['FAIL planted retained gate'] };
  });
  try {
    expect(() => runRetarget({ ...a, build }, () => {})).toThrow(/RIG_GATE: .*exit 7[\s\S]*RIGC: FAIL planted retained gate/);
    expect(readFileSync(model, 'utf8')).toBe('prior model');
    expect(readdirSync(dir).some((name) => name.startsWith('.rig-pose-build-'))).toBe(false);
    for (const path of [a.out, a.report!, a.camera!]) expect(existsSync(path)).toBe(false);
    const fresh = join(dir, 'fresh');
    expect(() => runRetarget({ ...a, build: fresh }, () => {})).toThrow(/RIG_GATE: .*exit 7/);
    expect(existsSync(fresh)).toBe(false);
  } finally {
    kept.mockRestore();
  }
}));

test('a green retained build replaces the old build and writes its record', () => withRun((a, dir) => {
  const outputs = [a.out, a.report!, a.camera!];
  expect(runRetarget(a, () => {}).written).toBe(true);
  const before = outputs.map((path) => readFileSync(path));
  const build = join(dir, 'kept');
  const old = join(build, 'old.txt');
  mkdirSync(build);
  writeFileSync(old, 'prior build');
  const kept = spyOn(rigc, 'buildInto').mockImplementation((_rig, _motion, out) => {
    expect(out).toBe(build);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'skeleton.model.json'), 'new model');
    return green(out);
  });
  try {
    expect(runRetarget({ ...a, build }, () => {}).written).toBe(true);
    expect(existsSync(old)).toBe(false);
    expect(readFileSync(join(build, 'skeleton.model.json'), 'utf8')).toBe('new model');
    expect(JSON.parse(readFileSync(join(build, 'retarget.json'), 'utf8'))).toHaveProperty('spec', 'rig-pose-retarget/1');
    expect(outputs.map((path) => readFileSync(path))).toEqual(before);
    expect(readdirSync(dir).some((name) => name.startsWith('.rig-pose-build-'))).toBe(false);
  } finally {
    kept.mockRestore();
  }
}));

test.each([true, false])('changed inputs prevent certification of a green build (prior build: %p)', (prior) => withRun((a, dir) => {
  const build = join(dir, 'kept');
  const model = join(build, 'skeleton.model.json');
  if (prior) {
    mkdirSync(build);
    writeFileSync(model, 'prior model');
  }
  const kept = spyOn(rigc, 'buildInto').mockImplementation((_rig, _motion, out) => {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'skeleton.model.json'), 'new model');
    writeFileSync(a.pose, '{}');
    return green(out);
  });
  try {
    expect(() => runRetarget({ ...a, build }, () => {})).toThrow('REPORT_INPUTS_CHANGED');
    expect(readFileSync(model, 'utf8')).toBe(prior ? 'prior model' : 'new model');
    for (const path of [a.out, a.report!, a.camera!, join(build, 'retarget.json')]) expect(existsSync(path)).toBe(false);
  } finally {
    kept.mockRestore();
  }
}));

test('missing files and a camera hole are refused before the base gate', () => withRun((a, dir, gateCalls) => {
  expect(() => runRetarget({ ...a, pose: join(dir, 'absent.json') }, () => {})).toThrow(/ARG_PATH: --pose .* does not exist/);
  const seq = JSON.parse(readFileSync(a.pose, 'utf8')) as PoseSequence;
  const camera = seq.camera!.map((frame, i) => i === 1 ? null : frame);
  writeFileSync(a.pose, JSON.stringify({ ...seq, camera }));
  expect(() => runRetarget(a, () => {})).toThrow(/POSE_CAMERA: .*camera\[1\].*null/);
  expect(gateCalls()).toBe(0);
  expect(existsSync(a.out)).toBe(false);
}));
