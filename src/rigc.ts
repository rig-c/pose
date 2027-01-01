/** Gate builds in place so rig-c records image paths relative to the retained build. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readModel, type CompiledDocument } from '@rig-c/core/core';
import { Refusal } from './problems.ts';
import { readFolds, readSeam, type MeshFolds } from './rigc-render.ts';

export { type RigInput, resolveRig, baseMotionOf } from './rigc-input.ts';
export { restOf, slotsOf, slidersOf, attachmentBones } from './rigc-model.ts';
export type { MeshFolds } from './rigc-render.ts';

/**
 * rig-c's own launcher, run under the Bun running this one. It picks rigc's
 * entry the way an install of @rig-c/core does: the spine-core round trip where
 * `@esotericsoftware/spine-core` resolves beside @rig-c/core (this repository's
 * development dependency), rigc's own gate over the model document where it
 * does not (an install of this package), and the gate's report says which ran.
 */
export function rigcCli(): string {
  return fileURLToPath(import.meta.resolve('@rig-c/core/bin/rigc'));
}

export interface RigcRun {
  args: string[];
  status: number;
  out: string;
}

export function runRigc(args: string[]): RigcRun {
  const failed = (reason: string, out = ''): RigcRun => ({
    args, status: 1, out: `${out}${out && !out.endsWith('\n') ? '\n' : ''}rigc: ${args[0]} — ${reason}`,
  });
  try {
    const r = spawnSync(process.execPath, [rigcCli(), ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    if (r.signal) return failed(`terminated by ${r.signal}`, out);
    // Some Bun versions also set error for ordinary refusals. Preserve that exit.
    if (r.status !== null && r.status !== 0) return { args, status: r.status, out };
    if (r.error) return failed(r.error.message, out);
    if (r.status === null) return failed('no exit status', out);
    return { args, status: r.status, out };
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }
}

/** rig-c's version and the entry its launcher picked (`rigc --version`), so a run names the compiler that gated it. */
export function rigcVersion(): { version: string; entry: string } {
  const r = runRigc(['--version']);
  const lines = r.out.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  const version = lines.find((l) => /^\d+\.\d+\.\d+/.test(l));
  if (r.status !== 0 || version === undefined) {
    throw new Refusal([{ code: 'RIGC_VERSION', text: `rigc --version (exit ${r.status}) must report the compiler version, received ${r.out.trim() || 'no output'}` }]);
  }
  const entry = lines.find((l) => l.startsWith('entry:'))?.slice('entry:'.length).trim() ?? 'not stated';
  return { version, entry };
}

export interface Gate {
  run: RigcRun;
  green: boolean;
  /** The `..  N assertions: …` summary line rigc prints, when it printed one. */
  summary: string | null;
  /** Every `FAIL` line, verbatim. */
  fails: string[];
  build: string;
}

/** Build `rig` with `motion` under rigc's gate into `dir/build`; nothing is read from a red build. */
export function gate(rig: string, motion: Record<string, unknown>, dir: string, profile: string, images?: string): Gate {
  const motionPath = join(dir, 'motion.json');
  const text = JSON.stringify(motion, (key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Refusal([{ code: 'MOTION_JSON', text: `${motionPath} "${key}" is ${value}, expected a finite motion value` }]);
    }
    return value;
  }, 2);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(motionPath, `${text}\n`);
  } catch (e) {
    throw new Refusal([{ code: 'RIG_PATH', text: `cannot write ${motionPath}: ${(e as Error).message}` }]);
  }
  return buildInto(rig, motionPath, join(dir, 'build'), profile, join(dir, 'build-report.json'), images);
}

/**
 * `rigc build` of `rig` with the motion spec at `motionPath` into `out`, under
 * rigc's gate (it writes nothing when red). rigc records each source image's
 * path relative to `out` (`images[].page` in the model document), so a build is
 * only right where it was built: the run gates in a scratch directory, and the
 * build `--build` keeps is built again, by rigc, where it will live (#18) —
 * never copied out, which would carry a path climbing from the scratch
 * directory to the filesystem root. --copy-images puts the pages beside it.
 */
export function buildInto(rig: string, motionPath: string, out: string, profile: string, report?: string, images?: string): Gate {
  const run = runRigc(['build', '--rig', rig, '--motion', motionPath, '--out', out, '--profile', profile, '--copy-images', ...(images === undefined ? [] : ['--images', images]), ...(report === undefined ? [] : ['--report', report])]);
  const lines = run.out.split('\n');
  const fails = lines.filter((l) => /^\s*FAIL\s/.test(l) || l.startsWith('rigc compile error')).map((l) => l.trim());
  let green = run.status === 0;
  if (green) {
    const path = join(out, 'skeleton.model.json');
    try {
      const file = statSync(path);
      if (!file.isFile() || file.size === 0) throw new Error('expected a non-empty model file');
    } catch (e) {
      green = false;
      fails.push(`rigc build did not produce ${path}: ${(e as Error).message}`);
    }
  } else if (fails.length === 0 && run.out.trim()) {
    fails.push(run.out.trim());
  }
  return {
    run,
    green,
    summary: lines.find((l) => /assertions: \d+ measured/.test(l))?.replace(/^[\s.]+/, '') ?? null,
    fails,
    build: out,
  };
}

export function readBuild(build: string): CompiledDocument {
  const path = join(build, 'skeleton.model.json');
  try {
    if (!statSync(path).isFile()) throw new Error('expected a regular file');
    return readModel(readFileSync(path, 'utf8'), path);
  } catch (e) {
    throw new Refusal([{ code: 'RIG_BUILD', text: `cannot read ${path}: ${(e as Error).message}` }]);
  }
}

// Optional readings never gate the motion. Keep the launcher's true exit and
// attach a separate diagnostic when its output cannot be used.
function unread(run: RigcRun, error: unknown): RigcRun {
  return { ...run, out: `${run.out}\nrigc: ${error instanceof Error ? error.message : String(error)}` };
}

/** `rigc render --folds` over one animation: which meshes fold, and when. */
export function folds(build: string, animation: string, dir: string, fps: number): { run: RigcRun; meshes: MeshFolds[] | null; frames: string } {
  const out = join(dir, 'render');
  const run = runRigc(['render', '--candidate', build, '--animation', animation, '--folds', '--fps', String(fps), '--out', out]);
  if (run.status !== 0) return { run, meshes: null, frames: out };
  try {
    return { run, ...readFolds(out, animation, fps) };
  } catch (e) {
    return { run: unread(run, e), meshes: null, frames: out };
  }
}

/**
 * `rigc render --seam <a>:<b>,…` over one animation (rig-c/pose#216): its own
 * render, apart from the folds' so a seam refusal cannot cost the fold reading
 * and the fold render's arguments stay what they were. `seam` is the set's
 * `seam.json` text, null when the render did not run green; `frames` is its
 * `frames.json`, for the render domain.
 */
export function seamRender(build: string, animation: string, dir: string, fps: number, pairs: ReadonlyArray<readonly [string, string]>): { run: RigcRun; seam: { text: string; path: string } | null; frames: unknown } {
  const out = join(dir, 'render');
  const run = runRigc(['render', '--candidate', build, '--animation', animation, '--seam', pairs.map(([a, b]) => `${a}:${b}`).join(','), '--fps', String(fps), '--out', out]);
  if (run.status !== 0) return { run, seam: null, frames: null };
  try {
    return { run, ...readSeam(out, animation, fps) };
  } catch (e) {
    return { run: unread(run, e), seam: null, frames: null };
  }
}
