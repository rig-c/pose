import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { depthDoc, type DepthFrame } from '../examples/walk/make-depth.ts';
import { readPoseSequence, type PoseSequence } from '../src/pose.ts';

const ROOT = join(import.meta.dir, '..');
const CLI = join(ROOT, 'cli.ts');
const RIG = join(ROOT, 'examples', 'wave', 'rig');
const MAP = join(ROOT, 'examples', 'walk', 'map.json');
const SLOW = 120_000;

const made: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-depth-'));
  made.push(d);
  return d;
}
function cleanup(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

interface Ran {
  status: number;
  stdout: string;
  stderr: string;
}
function cli(args: string[], cliPath = CLI): Ran {
  const r = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
const linesOf = (r: Ran, tag: string): string[] => r.stdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(tag));

/** A fixture through `rig-pose clean --loop --legs 1 --rest 1 --hold off [--depth gait]`: the run, the cleaned file's path and text. */
function cleaned(frames: DepthFrame[], gait: 'walk' | 'run' | null, dir = tempDir(), name = 'fixture'): { ran: Ran; path: string; text: string } {
  const raw = join(dir, `${name}.json`);
  writeFileSync(raw, JSON.stringify(depthDoc(frames, 'examples/walk/make-depth.ts (test/depth.test.ts)')));
  const path = join(dir, `${name}.clean.json`);
  const ran = cli(['clean', '--pose', raw, '--out', path, '--loop', '--legs', '1', '--rest', '1', '--hold', 'off', ...(gait === null ? [] : ['--depth', gait])]);
  return { ran, path, text: ran.status === 0 ? readFileSync(path, 'utf8') : '' };
}
const seqOf = (text: string): PoseSequence => readPoseSequence(text, 'fixture');

export { ROOT, RIG, MAP, SLOW, tempDir, cleanup, cli, linesOf, cleaned, seqOf };
