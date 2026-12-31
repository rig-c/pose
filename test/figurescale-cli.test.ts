import { afterEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { figureScalePath, readFigureScaleRecord } from '../src/figurescalerecord.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { ROOT, fixture, steps, warns, params, clean, sha256, roundTrip, tiedMinimum, tiedMaximum } from './figurescale-fixtures.ts';

const scratch = process.env.POSE404_OUTPUT ?? join(ROOT, 'node_modules', '.cache', 'pose404');
const made: string[] = [];
afterEach(() => { for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true }); });

test.each([['minimum', tiedMinimum, 2, 16], ['maximum', tiedMaximum, 2, 8]] as const)('real CLI output with a normalized %s tie re-enters the reader with deterministic bytes', (_name, make, minFrame, maxFrame) => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'ratio-cli-')); made.push(dir);
  const input = join(dir, 'input.json'), output = join(dir, 'clean.json');
  // Input serialization uses the detector's full double precision, not the pose writer's px rounding.
  writeFileSync(input, JSON.stringify(make()));
  const run = () => spawnSync(process.execPath, [join(ROOT, 'cli.ts'), 'clean', '--pose', input, '--out', output, '--legs', '1', '--rest', '1', '--hold', 'off'], { cwd: ROOT, encoding: 'utf8' });
  const first = run(); expect(first.status).toBe(0); expect(first.stderr).toBe('');
  const bytes = readFileSync(output, 'utf8');
  const loaded = readPoseSequence(bytes, 'CLI double-valued tie output');
  const recordBytes = readFileSync(figureScalePath(output), 'utf8');
  const record = readFigureScaleRecord(recordBytes, 'CLI tie sidecar', loaded.frames.length);
  expect(record.figureScale.minFrame).toBe(minFrame);
  expect(record.figureScale.maxFrame).toBe(maxFrame);
  expect(writePoseSequence(loaded)).toBe(bytes);
  const second = run(); expect(second.status).toBe(0);
  expect(second.stdout).toBe(first.stdout); expect(readFileSync(output, 'utf8')).toBe(bytes);
  expect(readFileSync(figureScalePath(output), 'utf8')).toBe(recordBytes);
});

test('real CLI warns, exits 0, writes the measured record, and repeats identical bytes and lines', () => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'cli-')); made.push(dir);
  const input = join(dir, 'input.json'), out = join(dir, 'clean.json');
  writeFileSync(input, writePoseSequence(fixture(steps(.75))));
  const run = () => spawnSync(process.execPath, [join(ROOT, 'cli.ts'), 'clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1', '--hold', 'off'], { cwd: ROOT, encoding: 'utf8' });
  const first = run();
  expect(first.status).toBe(0); expect(first.stderr).toBe('');
  expect(first.stdout).toContain('CAMERA_UNDECLARED WARN:');
  const bytes = readFileSync(out, 'utf8');
  const loaded = readPoseSequence(bytes, 'CLI output');
  expect(loaded.cleaned).not.toHaveProperty('figureScale');
  const recordBytes = readFileSync(figureScalePath(out), 'utf8');
  const record = readFigureScaleRecord(recordBytes, 'CLI sidecar', loaded.frames.length);
  expect(record.figureScale.source).toBe('measured');
  expect(record.inputSHA256).toBe(sha256(readFileSync(input, 'utf8')));
  expect(record.sequenceSHA256).toBe(sha256(bytes));
  expect(record.person).toBe('a'); expect(record.cameraDeclared).toBe(false);
  const second = run();
  expect(second.status).toBe(0); expect(second.stdout).toBe(first.stdout); expect(readFileSync(out, 'utf8')).toBe(bytes);
  expect(readFileSync(figureScalePath(out), 'utf8')).toBe(recordBytes);
  writeFileSync(input, writePoseSequence(fixture(steps(.75), true)));
  const declared = run();
  expect(declared.status).toBe(0); expect(declared.stdout).not.toContain('CAMERA_UNDECLARED');
  expect(declared.stdout).toContain('FIGURE-SCALE');
  const declaredRecord = readFigureScaleRecord(readFileSync(figureScalePath(out), 'utf8'), 'declared sidecar', 16);
  expect(declaredRecord.cameraDeclared).toBe(true);
  expect(declaredRecord.figureScale).toEqual(record.figureScale);
});


test.each(['primary', 'sidecar'] as const)('blocked %s output is ARG_PATH before either output is written', (blocked) => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'blocked-')); made.push(dir);
  const input = join(dir, 'input.json'), out = join(dir, 'clean.json');
  writeFileSync(input, JSON.stringify(fixture(steps(.75))));
  const target = blocked === 'primary' ? out : figureScalePath(out);
  mkdirSync(target);
  const r = spawnSync(process.execPath, [join(ROOT, 'cli.ts'), 'clean', '--pose', input, '--out', out], { cwd: ROOT, encoding: 'utf8' });
  expect(r.status).toBe(1); expect(r.stdout).toBe('');
  expect(r.stderr).toContain('FAIL  ARG_PATH:'); expect(r.stderr).toContain(target);
  expect(existsSync(blocked === 'primary' ? figureScalePath(out) : out)).toBe(false);
});

test('an unmeasurable CLI input still writes the explicit all-null sidecar', () => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'unknown-cli-')); made.push(dir);
  const input = join(dir, 'input.json'), out = join(dir, 'clean.json');
  writeFileSync(input, JSON.stringify(fixture([1, 1, 1, 1, 1])));
  const r = spawnSync(process.execPath, [join(ROOT, 'cli.ts'), 'clean', '--pose', input, '--out', out], { cwd: ROOT, encoding: 'utf8' });
  expect(r.status).toBe(0); expect(r.stdout).toContain('FIGURE-SCALE unavailable');
  const record = readFigureScaleRecord(readFileSync(figureScalePath(out), 'utf8'), 'unknown CLI sidecar', 5);
  expect(record.figureScale.scale).toEqual([null, null, null, null, null]);
  expect(record.figureScale.variation).toBeNull(); expect(record.sequenceSHA256).toBe(sha256(readFileSync(out, 'utf8')));
});


test('a drifting wave-derived pose passes the real reader, warns and keeps a strict sequence', () => {
  const doc = JSON.parse(readFileSync(join(ROOT, 'examples/wave/pose.json'), 'utf8'));
  delete doc.cleaned;
  for (let i = 0; i < doc.frames.length; i++) {
    const factor = i < Math.floor(doc.frames.length / 2) ? .75 : 1;
    for (const person of doc.frames[i].people) {
      for (const joint of Object.values(person.joints) as Array<{ at?: [number, number] }>) {
        if (joint.at !== undefined) joint.at = [factor * joint.at[0], factor * joint.at[1]];
      }
    }
  }
  const raw = readPoseSequence(JSON.stringify(doc), 'drifting wave, real reader before metric');
  expect(warns(raw)).toBe(true);
  const c = clean(raw, params);
  expect(c.figureScale.variation!).toBeGreaterThan(.24);
  expect(c.figureScale.variation!).toBeLessThan(.26);
  const output = readPoseSequence(writePoseSequence(c.seq), 'drifting wave clean output');
  expect(output.cleaned).not.toHaveProperty('figureScale');
  expect(roundTrip(c).figureScale).toEqual(c.figureScale);
});

test('a blocked sidecar leaves an existing primary output byte-identical', () => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'preserved-')); made.push(dir);
  const input = join(dir, 'input.json'), out = join(dir, 'clean.json');
  writeFileSync(input, JSON.stringify(fixture(steps(.75))));
  const before = 'previous primary output\n'; writeFileSync(out, before);
  mkdirSync(figureScalePath(out));
  const r = spawnSync(process.execPath, [join(ROOT, 'cli.ts'), 'clean', '--pose', input, '--out', out], { cwd: ROOT, encoding: 'utf8' });
  expect(r.status).toBe(1); expect(r.stderr).toContain('ARG_PATH:');
  expect(readFileSync(out, 'utf8')).toBe(before);
});
