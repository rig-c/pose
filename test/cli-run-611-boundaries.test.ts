import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertFiniteCameraScale } from '../src/run-camera.ts';
import { replaceBuild } from '../src/run-build.ts';
import { skirtSlotsOf, animationNameOf, windowsOf, num } from '../src/cli-values.ts';
import { Refusal } from '../src/problems.ts';

const cli = join(import.meta.dir, '..', 'cli.ts');
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cli-611-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', timeout: 5_000 });
  if (result.error) throw result.error;
  return result;
}

describe('#611 CLI hardening', () => {
  test('--help is only treated as standalone help on known commands', () => {
    const unknown = run('bogus', '--help');
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain('unknown command "bogus"');

    const asValue = run('retarget', '--out', '--help');
    expect(asValue.status).toBe(2);
    expect(asValue.stderr).toContain('--out needs a value');

    const standalone = run('retarget', '--help');
    expect(standalone.status).toBe(0);
    expect(standalone.stdout).toContain('retarget');
  });

  test('extract reports missing flags in consistent order', () => {
    const res = run('extract');
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('--model is required');
  });

  test('num, skirtSlotsOf, animationNameOf, and windowsOf reject invalid inputs', () => {
    expect(() => num(new Map([['fps', '   ']]), 'fps', 24, (n) => n > 0, 'positive')).toThrow(/--fps is blank/);
    expect(skirtSlotsOf('skirt_a, skirt_b, skirt_a')).toEqual(['skirt_a', 'skirt_b']);
    expect(() => skirtSlotsOf('skirt_a,,skirt_b')).toThrow(/comma-separated slot names/);
    expect(animationNameOf('walk_01')).toBe('walk_01');
    expect(() => animationNameOf('walk 01')).toThrow(/letters, digits/);
    expect(windowsOf('0-1,2-3', '--windows')).toHaveLength(2);
    expect(() => windowsOf('bad', '--windows')).toThrow(/--windows is "bad"/);
  });

  test('cloth rejects blank fps clearly', () => {
    const res = run('cloth', '--rig', 'r', '--map', 'm', '--skirt-slots', 's', '--fps', '   ', '--out', 'o.json');
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('--fps is blank');
  });

  test('pelvis wraps existing directory --out errors cleanly', () => {
    const posePath = join(dir, 'pose.json');
    const keysPath = join(dir, 'keys.json');
    const outDir = join(dir, 'as-dir');
    mkdirSync(outDir);
    writeFileSync(posePath, JSON.stringify({
      spec: 'rig-pose-sequence/1',
      space: { units: 'picture-px', origin: 'top-left', y: 'down' },
      width: 100, height: 100, source: 'test', frames: [{ t: 0, people: [] }],
    }));
    writeFileSync(keysPath, JSON.stringify({ spec: 'rig-pose-pelvis-keys/1', keys: [] }));
    const res = run('pelvis', '--pose', posePath, '--pelvis-keys', keysPath, '--out', outDir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('FAIL');
  });
});

describe('#611 run helpers', () => {
  test('assertFiniteCameraScale accepts finite products and refuses overflow', () => {
    expect(() => assertFiniteCameraScale('cam.json', [{ s: 1 }, { s: 2 }], [{ s: 0.5 }, { s: 3 }])).not.toThrow();
    expect(() => assertFiniteCameraScale('cam.json', [{ s: 1e308 }], [{ s: 10 }])).toThrow(/POSE_CAMERA: --camera cam\.json frame 0/);
  });

  test('replaceBuild rolls back prior build on failure and retains first build on REPORT_INPUTS_CHANGED', () => {
    const target = join(dir, 'build');
    mkdirSync(target);
    writeFileSync(join(target, 'old.txt'), 'keep');
    expect(() => replaceBuild(target, (out) => {
      mkdirSync(out);
      writeFileSync(join(out, 'new.txt'), 'bad');
      throw new Error('boom');
    })).toThrow('boom');
    expect(existsSync(join(target, 'old.txt'))).toBe(true);
    expect(existsSync(join(target, 'new.txt'))).toBe(false);

    const first = join(dir, 'first');
    expect(() => replaceBuild(first, (out) => {
      mkdirSync(out);
      writeFileSync(join(out, 'evidence.txt'), 'saved');
      throw new Refusal([{ code: 'REPORT_INPUTS_CHANGED', text: 'drifted' }]);
    })).toThrow(/REPORT_INPUTS_CHANGED/);
    expect(existsSync(join(first, 'evidence.txt'))).toBe(true);
  });
});
