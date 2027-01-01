import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readModel, type CompiledDocument } from '@rig-c/core/core';
import { FPS, run as groundedRun, sequence as groundedSequence } from './flight-fixture.ts';
import type { RefCase } from './gate-reference-fixture.ts';

export { add, baseMap } from './gate-stick-fixture.ts';
export { setupDancerRef, setupSecondRef } from './gate-reference-fixture.ts';

export const ROOT = join(import.meta.dir, '..');
export const CLI = join(ROOT, 'cli.ts');
export const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
export const DEG = 180 / Math.PI;
export const SLOW = 60_000;

export const wrap = (d: number): number => {
  let x = d % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
};

export const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-gate-'));
  made.push(d);
  return d;
}

/** #375: reuse #369's generated floor-carried run, not an exam solve. */
export function setupRunRef(rootDir: string): RefCase {
  const dir = join(rootDir, 'run');
  mkdirSync(dir, { recursive: true });
  const posePath = join(dir, 'pose.json');
  writeFileSync(posePath, groundedSequence());
  return {
    name: 'run', dir,
    rigDir: join(ROOT, 'examples', 'wave', 'rig'),
    mapPath: join(ROOT, 'examples', 'walk', 'map.json'),
    posePath, outPath: join(dir, 'motion.json'), buildDir: join(dir, 'build'),
    reportPath: join(dir, 'report.json'),
    // The frontal arm foreshortening needs the existing flip guard to satisfy
    // the standing 45°/frame continuity ceiling; no ceiling is relaxed.
    args: ['--plant-feet', '--stance', '0.07', '--leg-scale', '0.5,1.05', '--floor', '0', '--flip', '45'],
    n: groundedRun().length, dt: 1 / FPS,
  };
}

export interface TrackSpec {
  bone?: string;
  slot?: string;
  property: string;
  keys: Array<{ t: number; v: unknown; curve?: unknown }>;
}

export interface RefRunOutput {
  ref: RefCase;
  tracks: TrackSpec[];
  report: Record<string, unknown>;
  buildDoc: CompiledDocument;
}

export function runReference(ref: RefCase, cliPath = CLI): RefRunOutput {
  const res = spawnSync(
    'bun',
    [
      cliPath,
      'retarget',
      '--rig',
      ref.rigDir,
      '--pose',
      ref.posePath,
      '--map',
      ref.mapPath,
      '--name',
      'dance',
      '--out',
      ref.outPath,
      '--build',
      ref.buildDir,
      '--report',
      ref.reportPath,
      ...ref.args,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`retarget failed on ${ref.name} (exit ${res.status}):\n${res.stderr}`);
  }
  const motion = JSON.parse(readFileSync(ref.outPath, 'utf8')) as {
    animations: Record<string, { tracks: TrackSpec[] }>;
  };
  const report = JSON.parse(readFileSync(ref.reportPath, 'utf8')) as Record<string, unknown>;
  const buildDoc = readModel(readFileSync(join(ref.buildDir, 'skeleton.model.json'), 'utf8'));
  return {
    ref,
    tracks: motion.animations.dance!.tracks,
    report,
    buildDoc,
  };
}
