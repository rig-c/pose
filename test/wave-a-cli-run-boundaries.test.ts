import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasStandaloneHelp } from '../src/cli-help.ts';
import { reduceOf } from '../src/cli-retarget.ts';
import { readRenderDomain } from '../src/run-render.ts';
import { shearRemedy } from '../src/run-remedies.ts';
import type { Rest } from '../src/map.ts';

const cli = join(import.meta.dir, '..', 'cli.ts');

describe('#613 Wave A CLI/run hardening', () => {
  test('hasStandaloneHelp uses per-command switch flags', () => {
    expect(hasStandaloneHelp('retarget', ['--plant-feet', '--help'])).toBe(true);
    expect(hasStandaloneHelp('convert', ['--loop', '--help'])).toBe(false);
    expect(hasStandaloneHelp('pelvis', ['--coco', '--help'])).toBe(false);
    expect(hasStandaloneHelp('extract', ['--verbose', '--help'])).toBe(false);
    expect(hasStandaloneHelp('cloth', ['--summary', '--help'])).toBe(false);
    expect(hasStandaloneHelp('retarget', ['--out', '--help'])).toBe(false);
    expect(hasStandaloneHelp('unknown', ['--help'])).toBe(false);

    const res = spawnSync(process.execPath, [cli, 'convert', '--loop', '--help'], { encoding: 'utf8', timeout: 5_000 });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('unknown flag --loop');
  });

  test('reduceOf trims whitespace in head and per-chain tolerances', () => {
    expect(reduceOf(new Map([['reduce', ' 2 ,arm_r= 3 ']]))).toEqual({ reduce: 2, reduceChains: Object.assign(Object.create(null), { arm_r: 3 }) });
    expect(() => reduceOf(new Map([['reduce', '   ,arm_r=3']]))).toThrow(/first item/);
    expect(() => reduceOf(new Map([['reduce', '2,arm_r=   ']]))).toThrow(/chain "arm_r"/);
  });

  test('readRenderDomain refuses empty frames dir and invalid frames.json cleanly', () => {
    expect(() => readRenderDomain({ meshes: [], frames: '' }, null, true, 'dance')).toThrow(/RENDER_FRAMES: render frames directory is empty/);
    const dir = mkdtempSync(join(tmpdir(), 'wave-a-frames-'));
    try {
      const framesDir = join(dir, 'frames');
      writeFileSync(join(dir, 'frames.json'), '{');
      expect(() => readRenderDomain({ meshes: [], frames: framesDir }, null, true, 'dance')).toThrow(/RENDER_FRAMES: failed to read render frames metadata/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('shearRemedy ignores non-finite shear values', () => {
    const rest: Rest = new Map();
    expect(shearRemedy({ bone: 'arm', shear: NaN }, rest, [])).toBe('');
    expect(shearRemedy({ bone: 'arm', shear: Infinity }, rest, [])).toBe('');
  });
});
